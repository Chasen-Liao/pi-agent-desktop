import { copyFileSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";

export function prepareWritableStandalone(sourceDir: string, targetDir: string): string {
  mkdirSync(path.join(targetDir, ".next", "cache"), { recursive: true });
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    if (entry.name === "server.js" || entry.name === ".next") continue;
    const target = path.join(targetDir, entry.name);
    rmSync(target, { force: true });
    symlinkSync(path.join(sourceDir, entry.name), target, entry.isDirectory() ? "dir" : "file");
  }
  copyFileSync(path.join(sourceDir, "server.js"), path.join(targetDir, "server.js"));
  for (const entry of readdirSync(path.join(sourceDir, ".next"), { withFileTypes: true })) {
    if (entry.name === "cache") continue;
    const target = path.join(targetDir, ".next", entry.name);
    rmSync(target, { force: true });
    symlinkSync(path.join(sourceDir, ".next", entry.name), target, entry.isDirectory() ? "dir" : "file");
  }
  return targetDir;
}
