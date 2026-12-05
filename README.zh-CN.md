<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> · <a href="README.ja.md">日本語</a>
</p>

---

<div align="center">

<a href="https://github.com/Chasen-Liao/pi-agent-desktop">
  <img src="public/logo.png" alt="Pi Agent Desktop logo" width="160" height="160" style="border-radius:20%" />
</a>

# Pi Agent Desktop

**目标：做出个人极简版 Codex** — [Pi 编程智能体](https://github.com/badlogic/pi-mono) 的原生桌面客户端，基于 Electron 构建，提供比浏览器更原生的使用体验。

[![Release](https://img.shields.io/github/v/release/Chasen-Liao/pi-agent-desktop?color=orange&logo=github)](https://github.com/Chasen-Liao/pi-agent-desktop/releases)
[![License](https://img.shields.io/github/license/Chasen-Liao/pi-agent-desktop?color=blue)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Chasen-Liao/pi-agent-desktop?style=flat&logo=github&color=yellow)](https://github.com/Chasen-Liao/pi-agent-desktop/stargazers)
[![Downloads](https://img.shields.io/github/downloads/Chasen-Liao/pi-agent-desktop/total?color=green)](https://github.com/Chasen-Liao/pi-agent-desktop/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/Chasen-Liao/pi-agent-desktop/releases)
[![Landing](https://img.shields.io/badge/Landing-GitHub%20Pages-111111?logo=githubpages)](https://chasen-liao.github.io/pi-agent-desktop/)

<video src="docs/assets/generated/demo.mp4" poster="docs/assets/generated/demo-poster.webp" width="900" autoplay muted loop playsinline aria-label="Pi Agent Desktop 演示视频">
  <source src="docs/assets/generated/demo.mp4" type="video/mp4" />
</video>

</div>

> **上游项目**：本项目衍生自 [pi-web](https://github.com/agegr/pi-web)，侧重于桌面端体验的优化与功能增强。

<!-- BEGIN AICODEMIRROR PROMOTION: copy and invitation URL are maintained in this block. -->
<table align="center" width="100%">
  <tr>
    <td align="center">
      <p><strong>合作推广</strong></p>
      <img src="docs/assets/aicodemirror-logo.png" alt="AICodeMirror" width="260" />
      <p>了解 AICodeMirror，查看可用模型与服务</p>
      <p><a href="https://www.aicodemirror.ai/register?invitecode=4YJ7K1" rel="noopener noreferrer"><strong>通过我的邀请链接了解 ↗</strong></a></p>
      <p><sub>此链接包含作者邀请码，具体服务与活动以平台页面为准</sub></p>
    </td>
  </tr>
</table>
<!-- END AICODEMIRROR PROMOTION -->

## 目录

- [特性](#特性)
- [下载安装](#下载安装)
- [开发](#开发)
- [项目结构](#项目结构)
- [技术栈](#技术栈)
- [致谢](#致谢)
- [协作](#协作)
- [许可](#许可)

## 特性

### 🖥️ 桌面体验

| 功能 | 说明 |
| --- | --- |
| **原生桌面应用** | 基于 Electron 的独立窗口应用，支持系统托盘、最小化到托盘 |
| **原生工作区界面** | Apple 风格桌面布局、液态思考球与更紧凑的消息输入体验 |
| **自动更新** | 支持 GitHub Releases 自动检查更新 |
| **快捷键** | <kbd>Ctrl</kbd>+<kbd>B</kbd> 切换左侧边栏，<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>B</kbd> 切换右侧面板 |

### 💬 会话与对话

| 功能 | 说明 |
| --- | --- |
| **会话浏览器** | 按工作目录分组展示所有 Pi 会话 |
| **实时对话** | 通过 SSE 流式输出与智能体实时交互 |
| **运行中消息队列** | <kbd>Enter</kbd> 立即 steer，<kbd>Alt</kbd>+<kbd>Enter</kbd> 排队；支持拖拽与键盘重排 Follow-up |
| **会话内分支** | 回退到任意节点继续对话，分支保存在同一文件内 |
| **分支导航器** | 可视化切换同一会话内的各个分支 |
| **会话分叉与克隆** | API/UI 支持从任意节点 Branch，或将会话 Clone 到普通目录或 Git Worktree（新分支） |
| **会话导出** | 一键导出为 HTML / Markdown 格式 |
| **模型切换** | 对话中途随时切换模型；选择器加载本机 Pi 扩展动态注册的 provider |
| **用量与额度** | 点击状态栏打开面板，查看会话 Token、缓存用量、上下文容量及支持的 provider 额度和重置时间 |

### 🤖 智能体能力

| 功能 | 说明 |
| --- | --- |
| **Agent 模式** | 支持 Plan / Ask / Full 三种安全模式与 Ask 工具拦截确认 |
| **Extension UI Bridge** | 原生弹窗支持 Extension `confirm` / `select` / `input` / `editor` / `notify` 交互 |
| **项目信任机制** | Project Trust 409 握手与授权弹窗 |
| **工具面板** | 控制智能体可使用的工具 |
| **长期记忆 LTM** | 项目级 SQLite 记忆（`memory_save` / `memory_recall` / `memory_forget`），跨会话检索；中文/日韩走 FTS5 trigram；`agent_end` 与 compact 前自动观察写入 |

### ⚙️ 配置与管理

| 功能 | 说明 |
| --- | --- |
| **MCP 服务器管理** | 支持全局（`~/.pi/agent/mcp.json`）与项目（`<cwd>/.pi/mcp.json`）MCP 配置与 UI 管理 |
| **扩展与 Skill 管理** | 统一 UI 管理全局和项目扩展、Skill 启用与诊断 |
| **AgentMode 持久化** | 自动写入 `.jsonl` 自定义 `desktop_agent_mode` 节点，重载恢复历史模式 |
| **界面语言** | 中 / 英，可跟随系统 |
| **文件浏览** | 侧边栏内置文件浏览器和查看器 |

## 下载安装

前往 [Releases](https://github.com/Chasen-Liao/pi-agent-desktop/releases) 页面下载最新版安装程序。

| 平台 | 安装包 |
| --- | --- |
| 🪟 Windows | `Pi-Agent-Desktop-Setup-x.x.x.exe` |
| 🍎 macOS（Universal，Intel + Apple Silicon） | `Pi-Agent-Desktop-x.x.x-mac-universal.dmg`（ZIP 供自动更新） |
| 🐧 Linux x64 | `Pi-Agent-Desktop-x.x.x-linux-amd64.deb` 或 AppImage |

## 开发

<details>
<summary><strong>展开开发命令</strong></summary>

```bash
# 安装依赖
npm install

# 开发模式（浏览器）
npm run dev          # http://localhost:30141

# 开发模式（Electron 桌面窗口）
npm run dev:electron

# 类型检查
npx tsc --noEmit

# 代码检查
npm run lint

# 单测（含 middleware.test.ts；不要去掉 --test-force-exit）
npm test

# Windows CI 子集（路径 / Electron）
npm run test:windows

# macOS CI 子集（路径 / Electron / 打包配置）
npm run test:macos

# 构建当前系统安装包（Windows NSIS / Linux DEB + AppImage；macOS 请用下一行）
npm run dist

# 构建 Intel + Apple Silicon Universal macOS 安装包
npm run dist:mac

# GitHub Release：推 vX.Y.Z tag，由 Actions 打三端（见 docs/RELEASING.md）
```

</details>

## 项目结构

<details>
<summary><strong>展开项目结构</strong></summary>

```
app/
  api/
    sessions/      # 读取会话文件
    agent/         # 发送命令、SSE 事件流
    memory/        # 长期记忆 recall / remember / forget / stats / health
    files/         # 文件内容读取
    models/        # 可用模型列表与默认模型
    models-config/ # 读写 models.json
    skills/        # 技能搜索与安装
    auth/          # 登录与 API Key 管理
    mcp/           # MCP 服务器配置读写
    extensions/    # 扩展管理
    trust/         # 项目信任握手
    desktop-settings/ # 桌面级设置
    default-cwd/   # 默认工作目录
    select-directory/ # 目录选择器
    statusline/    # 状态栏数据
    home/          # 首页数据
    health/        # 健康检查
components/        # UI 组件
electron/          # Electron 主进程
hooks/             # React Hooks（会话管理、面板布局等）
lib/
  ltm/               # 长期记忆（SQLite + MemoryService + hooks）
  i18n/              # 界面文案（en / zh-CN / system）
  session-reader.ts  # 解析 .jsonl 会话文件
  session-branch-clone.ts # 会话分叉与克隆参数及 header
  git-worktree.ts    # Git Worktree 创建、身份校验与清理
  rpc-manager.ts     # 管理 AgentSession 生命周期
  normalize.ts       # 规范化 toolCall 字段名
  types.ts
scripts/
  ensure-standalone-next-runtimes.mjs             # 补齐 Turbopack runtime
  ensure-standalone-pi-runtime.mjs                # 补齐 Pi 运行时依赖闭包
  ensure-standalone-macos-universal-runtimes.mjs  # 补齐两套 macOS Sharp 运行时
  dereference-standalone-symlinks.mjs             # 打包前落实 standalone 符号链接
  smoke-standalone-server.mjs                      # standalone 服务器冒烟测试
  smoke-packaged-standalone.mjs                    # 打包后应用冒烟测试
```

</details>

## 技术栈

[![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Electron](https://img.shields.io/badge/Electron-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)

打包：electron-builder（Windows NSIS · macOS Universal DMG + ZIP · Linux DEB + AppImage）· 通信：SSE 实时流式传输

## 致谢

- [pi-mono](https://github.com/badlogic/pi-mono) — Pi 编程智能体核心
- [pi-web](https://github.com/agegr/pi-web) — 上游 Web 界面项目

## 协作

报 Issue、提 PR、合并方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。新功能用 `dev/` 或 `future/` 分支。发版见 [docs/RELEASING.md](docs/RELEASING.md)。

## 许可

MIT License

## Star History

<a href="https://www.star-history.com/?repos=Chasen-Liao%2Fpi-agent-desktop&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=Chasen-Liao/pi-agent-desktop&type=date&theme=dark&legend=top-left&sealed_token=aFn-TCmARmvfk1wIdKSpOk7h46vafl3D-moDORISvD96gQ2y3nR3DvatGktptaV93Dz0ULxRvLxCT5yJ3_FzrPGXVjg7f-tJTmKpafiODarLHzonGBnXQw" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Chasen-Liao/pi-agent-desktop&type=date&legend=top-left&sealed_token=aFn-TCmARmvfk1wIdKSpOk7h46vafl3D-moDORISvD96gQ2y3nR3DvatGktptaV93Dz0ULxRvLxCT5yJ3_FzrPGXVjg7f-tJTmKpafiODarLHzonGBnXQw" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=Chasen-Liao/pi-agent-desktop&type=date&legend=top-left&sealed_token=aFn-TCmARmvfk1wIdKSpOk7h46vafl3D-moDORISvD96gQ2y3nR3DvatGktptaV93Dz0ULxRvLxCT5yJ3_FzrPGXVjg7f-tJTmKpafiODarLHzonGBnXQw" />
 </picture>
</a>
