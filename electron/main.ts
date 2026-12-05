import { app, autoUpdater as nativeUpdater, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell, utilityProcess } from "electron";
import path from "path";
import { appendFileSync, mkdirSync } from "fs";
import { spawn } from "child_process";
import net from "net";
import { createTray } from "./tray";
import { waitForNextServerReady } from "./server-wait";
import { killProcessDescendants, killProcessTree } from "./process-tree";
import { pickApiKeys } from "./env-filter";
import { choosePort } from "./port-selection";
import { prepareWritableStandalone } from "./standalone-runtime";
import { getNextRestartState, type ServerState } from "./restart-policy";
import { getNextCrashReloadState } from "./crash-recovery";
import { loadPageWithRetry } from "./navigation";
import { formatElectronLogLine, deriveScope, type ElectronLogLevel } from "./log-format";
import {
  createUpdateInstallState,
  createUpdateStatusPayload,
  decideQuitAndInstall,
  markUpdateDownloaded,
  transitionUpdateStatus,
  type UpdateInstallState,
  type UpdateStatusPayload,
} from "./update-install-gate";
import { stageMacUpdate } from "./update-mac-staging";
import { launchWindowsInstaller } from "./update-windows-installer";
import { buildElectronCspHeader } from "./csp";
import { getAppIconPath } from "./app-icon";
import { applyTitleBarOverlayTheme } from "./title-bar-overlay";
import {
  buildContextMenuTemplate,
  decideWindowCloseAction,
  isCloseAction,
  readCloseActionFromDisk,
  type CloseAction,
} from "./window-options";
import {
  ServerProcess,
  wrapChildServerProcess,
  wrapUtilityServerProcess,
} from "./server-process";

// ---------------------------------------------------------------------------
// Single Instance Lock
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let mainWindow: BrowserWindow | null = null;
let nextProcess: ServerProcess | null = null;
let isQuitting = false;
let closeAction: CloseAction | null = null;
let logFilePath: string | null = null;
const DEFAULT_PORT = 30141;
let serverState: ServerState = "starting";
let activePort: number | null = null;
let startupUiReady = false;
let restartAttempts: number[] = [];
let updateInstallState: UpdateInstallState = createUpdateInstallState();
let updateStatus: UpdateStatusPayload = createUpdateStatusPayload(app.getVersion());
let autoUpdaterInitialized = false;
let checkInFlight = false;
let downloadInFlight = false;
let interactiveUpdateCheck = false;
let installInFlight = false;
let macUpdateStaged = false;
let downloadedInstallerPath: string | null = null;

export function setQuitting(val: boolean) {
  isQuitting = val;
}

function broadcastUpdateStatus(nextStatus: UpdateStatusPayload) {
  updateStatus = nextStatus;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("update-status", updateStatus);
  }
}

async function ensureAutoUpdaterInitialized() {
  const { autoUpdater } = await import("electron-updater");
  if (autoUpdaterInitialized) {
    return autoUpdater;
  }
  autoUpdaterInitialized = true;
  // 不自动下载：让用户决定是否下载（避免流量敏感环境静默下载大文件，
  // 也避免渲染进程 XSS 触发 quitAndInstall 路径）。
  autoUpdater.autoDownload = false;
  // “Later” must also defer installation across a normal app quit.
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.on("checking-for-update", () => {
    logInfo("autoUpdater checking-for-update");
    broadcastUpdateStatus(transitionUpdateStatus(updateStatus, { type: "checking" }));
  });

  autoUpdater.on("update-available", (info) => {
    logInfo("autoUpdater update-available", info);
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, { type: "available", version: info.version })
    );
    // Notify renderer (if window is alive) for in-app banner
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("update-available", { version: info.version });
    }
    // Interactive checks from SettingsModal / tray already present the in-app
    // update card; only show the native dialog for background startup checks.
    if (interactiveUpdateCheck) {
      return;
    }
    // 弹 dialog 问用户是否下载（因为 autoDownload=false）
    // Fallback dialog: works with or without a parent window（与 update-downloaded 一致）
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options = {
      type: "info" as const,
      title: "Update Available",
      message: `A new version (${info.version}) is available.`,
      detail: "Download and install now? The app will restart after download completes.",
      buttons: ["Download", "Later"],
      defaultId: 0,
      cancelId: 1,
    };
    const dialogPromise = parent
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options);
    dialogPromise
      .then(({ response }) => {
        logInfo("Update download dialog response", { response });
        if (response === 0 && !downloadInFlight && !updateInstallState.updateDownloaded) {
          downloadInFlight = true;
          broadcastUpdateStatus(
            transitionUpdateStatus(updateStatus, {
              type: "downloading",
              percent: 0,
              transferred: 0,
              total: 0,
            })
          );
          autoUpdater
            .downloadUpdate()
            .catch((err: unknown) => {
              logError(
                "Auto-update download failed",
                err instanceof Error ? err : new Error(String(err))
              );
            })
            .finally(() => {
              downloadInFlight = false;
            });
        }
      })
      .catch((err: unknown) => {
        logError(
          "Update dialog failed",
          err instanceof Error ? err : new Error(String(err))
        );
      });
  });

  autoUpdater.on("update-not-available", (info) => {
    logInfo("autoUpdater update-not-available", info);
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, { type: "not-available", version: info.version })
    );
  });

  autoUpdater.on("download-progress", (info) => {
    logInfo("autoUpdater download-progress", {
      percent: info.percent,
      transferred: info.transferred,
      total: info.total,
    });
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, {
        type: "downloading",
        percent: info.percent,
        transferred: info.transferred,
        total: info.total,
      })
    );
  });

  autoUpdater.on("update-downloaded", (info) => {
    logInfo("autoUpdater update-downloaded", info);
    downloadInFlight = false;
    downloadedInstallerPath = info.downloadedFile;
    updateInstallState = markUpdateDownloaded(updateInstallState, info.version);
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, { type: "downloaded", version: info.version })
    );
    mainWindow?.webContents.send("update-downloaded", { version: info.version });
    // mainWindow 可能已被销毁（用户关闭到托盘后退出）；fallback 到无父窗口版本
    // 让用户仍能看到提示，而非抛 "Cannot read properties of null"。
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options = {
      type: "info" as const,
      title: "Update Downloaded",
      message: `Version ${info.version} has been downloaded. Restart to install the update.`,
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
    };
    const showPromise = parent
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options);
    showPromise
      .then(({ response }) => {
        logInfo("Update restart dialog response", { response });
        if (response === 0) {
          void runQuitAndInstall();
        }
      })
      .catch((err: unknown) => {
        logError(
          "Update restart dialog failed",
          err instanceof Error ? err : new Error(String(err))
        );
      });
  });

  autoUpdater.on("error", (err) => {
    logError("autoUpdater error", err);
    downloadInFlight = false;
    if (installInFlight && process.platform === "darwin" && !macUpdateStaged) return;
    if (installInFlight) {
      installInFlight = false;
      setQuitting(false);
    }
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, {
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      })
    );
  });

  return autoUpdater;
}

async function runQuitAndInstall(): Promise<{ ok: boolean; version?: string | null }> {
  const decision = decideQuitAndInstall(updateInstallState);
  if (!decision.allowed) return { ok: false };
  if (installInFlight) return { ok: true };
  installInFlight = true;
  try {
    const autoUpdater = await ensureAutoUpdaterInitialized();
    if (process.platform === "darwin" && !macUpdateStaged) {
      await stageMacUpdate(nativeUpdater);
      macUpdateStaged = true;
    }
    if (process.platform === "win32") {
      // NSIS is already verified by electron-updater. Wait for the installer
      // process to start before quitting so a launch failure remains retryable.
      const installerPath = downloadedInstallerPath;
      if (!installerPath) throw new Error("Missing downloaded NSIS installer path");
      await launchWindowsInstaller(installerPath);
      app.quit();
      return { ok: true, version: decision.version };
    }
    // Native macOS quitAndInstall can close windows before before-quit fires.
    setQuitting(true);
    autoUpdater.quitAndInstall();
    // BaseUpdater may emit an error synchronously without throwing or quitting.
    if (!installInFlight) return { ok: false };
    return { ok: true, version: decision.version };
  } catch (error) {
    installInFlight = false;
    setQuitting(false);
    const message = error instanceof Error ? error.message : String(error);
    logError("Update installation failed", error);
    broadcastUpdateStatus(transitionUpdateStatus(updateStatus, { type: "error", message }));
    return { ok: false };
  }
}

async function runCheckForUpdates(options?: {
  interactive?: boolean;
}): Promise<UpdateStatusPayload> {
  if (!app.isPackaged) {
    logInfo("checkForUpdates skipped: app is not packaged");
    broadcastUpdateStatus(transitionUpdateStatus(updateStatus, { type: "unsupported" }));
    return updateStatus;
  }
  if (
    updateInstallState.updateDownloaded ||
    updateStatus.status === "downloaded" ||
    updateStatus.status === "downloading" ||
    downloadInFlight ||
    checkInFlight
  ) {
    logInfo("checkForUpdates skipped: update already in progress or downloaded", {
      status: updateStatus.status,
      checkInFlight,
      downloadInFlight,
    });
    return updateStatus;
  }
  checkInFlight = true;
  if (options?.interactive) {
    interactiveUpdateCheck = true;
  }
  try {
    const autoUpdater = await ensureAutoUpdaterInitialized();
    logInfo("Checking for updates");
    await autoUpdater.checkForUpdates();
  } catch (err) {
    logError("Auto-update check failed:", err);
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, {
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      })
    );
  } finally {
    checkInFlight = false;
    interactiveUpdateCheck = false;
  }
  return updateStatus;
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------
function getLogFilePath(): string {
  if (!logFilePath) {
    const logDir = app.getPath("logs");
    mkdirSync(logDir, { recursive: true });
    logFilePath = path.join(logDir, "main.log");
  }
  return logFilePath;
}

function writeLog(level: ElectronLogLevel, message: string, detail?: unknown) {
  try {
    appendFileSync(
      getLogFilePath(),
      formatElectronLogLine({ level, source: "electron-main", scope: deriveScope(message), message, detail }),
      "utf8",
    );
  } catch {
    // Avoid failing app startup because diagnostics cannot be written.
  }
}

function logInfo(message: string, detail?: unknown) {
  console.log(message, detail ?? "");
  writeLog("info", message, detail);
}

function logError(message: string, detail?: unknown) {
  console.error(message, detail ?? "");
  writeLog("error", message, detail);
}

function startupPageUrl(state: "starting" | "error" | "stopped", message?: string): string {
  const url = new URL(`file://${path.join(__dirname, "startup.html").replace(/\\/g, "/")}`);
  const hash = new URLSearchParams({ state });
  if (message) {
    hash.set("message", message);
  }
  url.hash = hash.toString();
  return url.toString();
}

function showStartupState(state: "starting" | "error" | "stopped", message?: string) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.loadURL(startupPageUrl(state, message));
}

let startupStartedAt = Date.now();

function logStartupTiming(stage: string, detail?: unknown) {
  logInfo(`Startup timing: ${stage}`, { elapsedMs: Date.now() - startupStartedAt, detail });
}

// ---------------------------------------------------------------------------
// Port finding
// ---------------------------------------------------------------------------
function reservePort(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      server.close(() => resolve(addr && typeof addr === "object" ? addr.port : port));
    });
    server.on("error", reject);
  });
}

// ---------------------------------------------------------------------------
// Next.js server lifecycle
// ---------------------------------------------------------------------------
function startNextServer(port: number): ServerProcess {
  const isDev = !app.isPackaged;

  if (isDev) {
    // Dev: use 'node' (not process.execPath which is electron.exe) to start next dev
    const nextBin = require.resolve("next/dist/bin/next", { paths: [app.getAppPath()] });
    const proc = spawn("node", [nextBin, "dev", "-p", String(port)], {
      cwd: app.getAppPath(),
      env: {
        ...pickApiKeys(process.env),
        NODE_ENV: process.env.NODE_ENV ?? "development",
        PORT: String(port),
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: "pipe",
    });
    return monitorNextServerProcess(
      wrapChildServerProcess(proc, killProcessTree),
      "Next.js dev server",
    );
  }

  // Production: macOS uses a background Electron utility process so the
  // server does not appear as a second bouncing app in the Dock. Other
  // platforms retain the ELECTRON_RUN_AS_NODE standalone path.
  const packagedDir = path.join(process.resourcesPath, "standalone");
  const standaloneDir = process.platform === "linux" && process.env.APPIMAGE
    ? prepareWritableStandalone(packagedDir, path.join(app.getPath("userData"), "standalone-cache", app.getVersion()))
    : packagedDir;
  const serverScript = path.join(standaloneDir, "server.js");
  const serverEnv = {
    ...pickApiKeys(process.env),
    NODE_ENV: process.env.NODE_ENV ?? "production",
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
  };
  const proc = process.platform === "darwin"
    ? (() => {
        const utility = utilityProcess.fork(serverScript, [], {
          cwd: standaloneDir,
          env: serverEnv,
          stdio: "pipe",
          serviceName: "Pi Agent Next Server",
        });
        return wrapUtilityServerProcess(utility, (process) => {
          const pid = process.pid;
          const descendantError = pid
            ? killProcessDescendants(pid, "SIGKILL")
            : null;
          process.kill();
          return descendantError;
        });
      })()
    : wrapChildServerProcess(
        spawn(process.execPath, [serverScript], {
          cwd: standaloneDir,
          env: {
            ...serverEnv,
            ELECTRON_RUN_AS_NODE: "1",
          },
          stdio: "pipe",
        }),
        killProcessTree,
      );
  logInfo("Starting packaged Next.js server", { standaloneDir, serverScript, port });
  return monitorNextServerProcess(proc, "Packaged Next.js server");
}

function monitorNextServerProcess(proc: ServerProcess, label: string): ServerProcess {
  proc.stdout?.on("data", (d: Buffer) => logInfo(`[Next] ${d.toString().trim()}`));
  proc.stderr?.on("data", (d: Buffer) => logError(`[Next] ${d.toString().trim()}`));
  proc.on("exit", (code, signal) => handleNextProcessExit(label, code, signal));
  proc.on("error", (err) => handleNextProcessError(label, err));
  return proc;
}

async function restartNextServer(label: string) {
  const nextRestart = getNextRestartState({ now: Date.now(), attempts: restartAttempts, serverState, isQuitting });
  restartAttempts = nextRestart.attempts;

  if (!nextRestart.shouldRestart) {
    logError("Next.js server exited too often; automatic restart disabled", {
      attempts: nextRestart.attempts,
      windowMs: 60_000,
      label,
    });
    serverState = "stopped";
    showStartupState("stopped", `${label} 已退出`);
    return;
  }

  try {
    serverState = "starting";
    activePort = null;
    showStartupState("starting", "正在重新启动本地服务");
    const port = await choosePort({ startPort: DEFAULT_PORT, reservePort });
    activePort = port;
    nextProcess = startNextServer(port);
    await waitForNextServerReady(port, nextProcess, { requireHttpHealth: app.isPackaged });
    await showApp(port);
  } catch (err) {
    logError("Failed to restart Next.js server", err);
    serverState = "stopped";
    cleanup();
    activePort = null;
    showStartupState("stopped", "本地服务重启失败");
  }
}

function handleNextProcessExit(label: string, code: number | null, signal: NodeJS.Signals | null) {
  logInfo(`${label} exited`, { code, signal, serverState, isQuitting });

  if (isQuitting || serverState === "stopped") {
    return;
  }

  nextProcess = null;

  if (serverState === "starting") {
    serverState = "stopped";
    showStartupState("error", "本地服务启动失败");
    return;
  }

  void restartNextServer(label);
}

function handleNextProcessError(label: string, err: Error) {
  logError(`${label} process error`, err);

  if (isQuitting || serverState === "stopped") {
    return;
  }

  nextProcess = null;

  if (serverState === "starting") {
    serverState = "stopped";
    showStartupState("error", err.message);
    return;
  }

  void restartNextServer(label);
}

function cleanup() {
  const proc = nextProcess;
  nextProcess = null;

  if (proc && !proc.killed) {
    logInfo("Killing Next.js server process");
    const error = proc.terminate();
    if (error) {
      logError("Failed to kill Next.js server process tree", error);
    }
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
/** Creates and configures the primary Electron BrowserWindow, including CSP, navigation guards, context menu, and close behavior. */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#0c1118",       // --bg-elevated (dark)
      symbolColor: "#d9deea", // --text (dark)
      height: 36,
    },
    title: "Pi Agent Desktop",
    icon: nativeImage.createFromPath(getAppIconPath(app.getAppPath())),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      // Electron 官方强烈推荐启用 sandbox：显著缩小渲染进程攻击面。
      // preload 只用 contextBridge + ipcRenderer.{on,off,invoke,send}，
      // 这些 API 在 sandbox 模式下都可用，不会破坏功能。
      sandbox: true,
    },
  });

  installNavigationGuards(mainWindow);
  installCrashRecovery(mainWindow);
  installContextMenu(mainWindow);

  // Inject a Content-Security-Policy header into every response loaded in the
  // main window's session. Next.js does not emit CSP on its own, so without
  // this a single XSS (e.g. from a compromised npm package or local route)
  // could drive the preload-exposed electronAPI (quitAndInstall, select
  // directory, ...). The port is re-read on every callback so restarts / port
  // switches pick up the new value automatically. Policy builder mirrors
  // lib/csp.ts (see electron/csp.ts). startup.html ships its own stricter
  // CSP via a meta tag and is unaffected.
  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const port = activePort ?? 0;
    const csp = buildElectronCspHeader(port);
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp],
      },
    });
  });

  showStartupState("starting");

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("close", (e) => {
    const effectiveCloseAction = closeAction ?? readCloseActionFromDisk();
    const decision = decideWindowCloseAction({
      isQuitting,
      closeAction: effectiveCloseAction,
    });
    if (decision === "hide-to-tray") {
      e.preventDefault();
      mainWindow?.hide();
    } else if (decision === "quit-app") {
      isQuitting = true;
      setTimeout(() => app.quit());
    }
  });

  mainWindow.on("closed", () => {
    startupUiReady = false;
    mainWindow = null;
  });
}

async function showApp(port: number): Promise<void> {
  activePort = port;
  logStartupTiming("loading app url", { port });
  const window = mainWindow;
  const proc = nextProcess;
  if (!window || window.isDestroyed()) {
    throw new Error("Main window unavailable while loading app URL");
  }
  if (!proc) {
    throw new Error("Next.js server process unavailable while loading app URL");
  }

  const navigationAbort = new AbortController();
  const abortForProcessExit = () => {
    navigationAbort.abort(new Error("App navigation cancelled: Next.js server process exited"));
  };
  const abortForWindowClose = () => {
    navigationAbort.abort(new Error("App navigation cancelled: main window was destroyed"));
  };
  const abortForQuit = () => {
    navigationAbort.abort(new Error("App navigation cancelled: application is quitting"));
  };
  proc.once("exit", abortForProcessExit);
  proc.once("error", abortForProcessExit);
  window.once("closed", abortForWindowClose);
  app.once("before-quit", abortForQuit);

  const assertCurrentNavigation = () => {
    if (isQuitting) {
      throw new Error("App navigation cancelled: application is quitting");
    }
    if (mainWindow !== window) {
      throw new Error("App navigation cancelled: main window changed");
    }
    if (window.isDestroyed()) {
      throw new Error("App navigation cancelled: main window was destroyed");
    }
    if (nextProcess !== proc) {
      throw new Error("App navigation cancelled: Next.js server process changed");
    }
    if (proc.exitCode !== null) {
      throw new Error("App navigation cancelled: Next.js server process exited");
    }
    if (serverState !== "starting") {
      throw new Error(`App navigation cancelled from server state: ${serverState}`);
    }
  };

  try {
    await loadPageWithRetry(
      `http://127.0.0.1:${port}`,
      async (url) => {
        assertCurrentNavigation();
        await window.loadURL(url);
      },
      {
        signal: navigationAbort.signal,
        cancelAttempt: () => {
          if (!window.isDestroyed()) {
            window.webContents.stop();
          }
        },
        shouldRetry: () => {
          try {
            assertCurrentNavigation();
            return true;
          } catch {
            return false;
          }
        },
      }
    );
  } finally {
    proc.off("exit", abortForProcessExit);
    proc.off("error", abortForProcessExit);
    window.off("closed", abortForWindowClose);
    app.off("before-quit", abortForQuit);
  }
  assertCurrentNavigation();
  serverState = "ready";
}

function isAllowedAppUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);

    if (parsed.protocol === "file:") {
      return parsed.pathname.endsWith("/startup.html");
    }

    return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" && parsed.port === String(activePort);
  } catch {
    return false;
  }
}

// Recover from renderer process crashes: without a handler here the window
// stays blank forever after the renderer dies (OOM, GPU crash, ...).
// Auto-reload is bounded by crash-recovery.ts to avoid crash loops.
function installCrashRecovery(window: BrowserWindow) {
  let reloadAttempts: number[] = [];
  window.webContents.on("render-process-gone", (_event, details) => {
    logError("Renderer process gone", details);
    const next = getNextCrashReloadState({
      now: Date.now(),
      reason: details.reason,
      attempts: reloadAttempts,
      isQuitting,
    });
    reloadAttempts = next.attempts;
    if (!next.shouldReload) {
      logError("Renderer crash auto-reload skipped", { reason: details.reason });
      // 达到自动 reload 上限后窗口会一直白屏；复用 startup.html 给出可见提示
      // （与 server 退出路径的 showStartupState("stopped", …) 兜底一致）。
      // clean-exit / isQuitting 属于正常退出流程，不应展示"已停止"错误页；
      // 纯函数对这两种情况在达到上限判断之前就直接返回 false，因此这里的
      // 条件恰好只命中"崩溃次数达上限"这一种情况。
      if (details.reason !== "clean-exit" && !isQuitting && !window.isDestroyed()) {
        showStartupState("stopped", "页面多次崩溃，已停止自动恢复");
      }
      return;
    }
    if (window.isDestroyed()) {
      return;
    }
    logInfo("Reloading renderer after crash");
    window.webContents.reload();
  });
}

/** Attaches the native right-click context menu (Cut/Copy/Paste/Select All/Copy Link) to a BrowserWindow. */
function installContextMenu(window: BrowserWindow) {
  window.webContents.on("context-menu", (_event, params) => {
    if (window.isDestroyed()) return;
    const template = buildContextMenuTemplate(params, {
      locale: app.getLocale(),
      onCopyLink: (url) => clipboard.writeText(url),
    });
    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window });
  });
}

function installNavigationGuards(window: BrowserWindow) {
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedAppUrl(url)) {
      event.preventDefault();
      logError("Blocked navigation", { url });
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url).catch((err) => logError("Failed to open external URL", err));
    } else {
      logError("Blocked window open", { url });
    }
    return { action: "deny" };
  });
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------
/** Registers Electron main-process IPC handlers for directory selection, updates, theme, and window close action. */
function registerIpcHandlers() {
  ipcMain.handle("select-directory", async () => {
    const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, {
          properties: ["openDirectory"],
        })
      : await dialog.showOpenDialog({
          properties: ["openDirectory"],
        });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("get-app-info", () => {
    return {
      version: app.getVersion(),
      isPackaged: app.isPackaged,
      platform: process.platform,
    };
  });

  ipcMain.handle("get-update-status", () => {
    return updateStatus;
  });

  ipcMain.handle("check-for-updates", async () => {
    logInfo("checkForUpdates requested from renderer");
    return runCheckForUpdates({ interactive: true });
  });

  ipcMain.handle("download-update", async () => {
    logInfo("downloadUpdate requested from renderer");
    if (!app.isPackaged) {
      return { ok: false, error: "Updates are only available in packaged builds" };
    }
    if (updateInstallState.updateDownloaded || downloadInFlight) {
      return { ok: true };
    }
    downloadInFlight = true;
    broadcastUpdateStatus(
      transitionUpdateStatus(updateStatus, {
        type: "downloading",
        percent: updateStatus.percent ?? 0,
        transferred: updateStatus.transferred ?? 0,
        total: updateStatus.total ?? 0,
      })
    );
    try {
      const autoUpdater = await ensureAutoUpdaterInitialized();
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      logError("Manual update download failed:", err);
      const message = err instanceof Error ? err.message : String(err);
      broadcastUpdateStatus(transitionUpdateStatus(updateStatus, { type: "error", message }));
      return { ok: false, error: message };
    } finally {
      downloadInFlight = false;
    }
  });

  ipcMain.handle("quit-and-install", async () => {
    logInfo("quitAndInstall requested from renderer");
    return runQuitAndInstall();
  });

  ipcMain.on("set-theme", (_event, isDark: boolean) => {
    applyTitleBarOverlayTheme(mainWindow, isDark);
  });

  ipcMain.on("set-close-action", (_event, action: unknown) => {
    if (isCloseAction(action)) {
      closeAction = action;
    }
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
// Observability only: record child process deaths (GPU, utility, ...).
// No auto-reload here — Electron already falls back to software rendering
// when the GPU process dies, and blindly reloading risks crash loops;
// renderer crashes have their own bounded recovery in installCrashRecovery.
app.on("child-process-gone", (_event, details) => {
  logError("Child process gone", {
    type: details.type,
    reason: details.reason,
    exitCode: details.exitCode,
  });
});

app.on("before-quit", () => {
  logInfo("before-quit");
  isQuitting = true;
  cleanup();
});

app.on("window-all-closed", () => {
  // Do nothing — keep running in tray
});

app.on("activate", () => {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  startupStartedAt = Date.now();
  logStartupTiming("app ready");
  registerIpcHandlers();

  try {
    const port = await choosePort({ startPort: DEFAULT_PORT, reservePort });
    logStartupTiming("port selected", { port });
    serverState = "starting";
    activePort = port;
    logInfo(`Using port ${port}`);

    createWindow();
    logStartupTiming("window created");
    createTray(mainWindow!, {
      onOpenSettings: (tab = "general") => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("open-settings", { tab });
        }
      },
      onCheckForUpdates: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("open-settings", { tab: "about" });
        }
        void runCheckForUpdates({ interactive: true });
      },
    });
    startupUiReady = true;

    nextProcess = startNextServer(port);
    logStartupTiming("next process spawned");
    logInfo("Waiting for Next.js server...");

    await waitForNextServerReady(port, nextProcess, { requireHttpHealth: app.isPackaged });
    logStartupTiming("next server ready");
    logInfo("Next.js server is ready");
    await showApp(port);

    // Auto-update check (production only, delayed 30s)
    if (app.isPackaged) {
      setTimeout(() => {
        void runCheckForUpdates();
      }, 30_000);
    }
  } catch (err) {
    serverState = "stopped";
    cleanup();
    activePort = null;
    const message = err instanceof Error ? err.message : String(err);
    logError("Failed to start:", err);

    if (startupUiReady) {
      showStartupState("error", message);
      return;
    }

    dialog.showErrorBox("启动失败", message);
    app.quit();
  }
});
