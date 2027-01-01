# PiStudio

[English](./docs/README.en.md)

pi 编程智能体的本地浏览器工作台。PiStudio 与 pi 共用 `~/.pi/agent` 里的会话、模型、凭据和设置，既能浏览、继续 pi 的对话，也能直接在浏览器里运行智能体、配置模型、查看项目文件、开终端。

## 功能

- **会话工作区**：按项目分组的会话，带运行状态、上下文占用、花费和压缩记录；可重命名、导出、归档、删除。
- **两种分支方式**：**新会话**从某条消息另起一个独立会话文件；**从此处编辑**在当前会话里建分支。
- **引用其他会话**：在输入框敲 `#` 选中一个对话，把它有限长度的转录作为上下文带进这条消息。
- **项目文件**：浏览、上传、看 Git diff，预览源码、Markdown、图片、音频、PDF、DOCX；文本文件可直接编辑，写入前校验版本。
- **Git worktrees**：侧栏切换 checkout，同一仓库的会话仍然归在一组。
- **终端**：内置终端面板，跟随主题、字号和快捷键。
- **模型与凭据**：登录 provider 或填 API key，开关启用的模型，编辑 `models.json`，测试连通性。
- **设置**：模型设置、消息通道、行为与工具、子智能体、插件、MCP 服务器、技能、使用统计、归档管理。
- **定时任务**：cron 到点自动开一个会话执行任务，保留每次运行的状态和结果。
- **消息通道**：把会话接到飞书、企业微信、钉钉或自定义 webhook。
- **目标 / 计划模式**：集成 pi 的 `/goal`、`/plan` 扩展，在对话里显示目标与计划进度。
- **MCP 应用**：MCP 服务器提供界面时，以沙箱 iframe 面板打开，与工具调用联动。
- [电脑控制与浏览器操作](docs/computer-use.md) 支持按任务操作多个 Mac 应用，以及自带 Chromium 的内置浏览器面板。
- **插件**：插件市场、Claude 插件导入、插件自带的面板与文件打开器。
- **子智能体**：独立标签页查看子智能体的运行过程。
- **使用统计**：provider 额度、花费、token 和工具调用次数。
- **桌面应用**：`packaging/desktop` 是 Tauri 打包，内嵌 Node 运行时。
- **多语言**：简体中文、English、繁體中文、한국어，首次跟随浏览器语言，可在 设置 → 通用 → 语言 里改。

## 快速开始

需要 Node.js 22.19.0 或更高版本。先确认版本：

```bash
node --version
```

macOS（Apple Silicon）桌面应用也可以用 Homebrew 安装：

```bash
brew install --cask wangjianxiong-maker/pistudio/pistudio
```

新版 Homebrew 如果提示 tap 未受信任，先执行 `brew trust wangjianxiong-maker/pistudio`。之前从 DMG 手动装过旧版时，首次改用 Homebrew 需要加 `--force` 覆盖；之后升级用 `brew upgrade --cask pistudio`。其他平台可以从 [Releases](https://github.com/wangjianxiong-maker/pistudio/releases) 下载安装包。

然后直接运行：

```bash
npx @wangjianxiong/pistudio@latest
```

CLI 会在服务器就绪后打开浏览器。如果没打开，访问 [http://127.0.0.1:30141](http://127.0.0.1:30141)。默认只监听 `127.0.0.1`。

还没配置模型时，打开「模型设置」登录 provider 或填 API key。

全局安装命令：

```bash
npm install -g @wangjianxiong/pistudio@latest
pistudio
```

命令：

```bash
pistudio version          # 打印已安装版本
pistudio status           # 列出正在运行的服务
pistudio stop [--port N]  # 停止一个服务
pistudio open [--port N]  # 在浏览器里打开一个服务
pistudio update [--check] # 更新全局安装
```

更新时先 `pistudio stop`，再 `pistudio update`（或重新执行安装命令）。卸载用 `npm uninstall -g @wangjianxiong/pistudio`。

## 配置

端口和主机名：命令行选项优先于环境变量。`--no-open` 或 `PI_STUDIO_NO_OPEN=1` 关闭自动打开浏览器。`pistudio --help`（或 `-h`）打印启动选项后退出；未知选项报错退出。

| 选项或环境变量 | 用途 | 默认值 |
| --- | --- | --- |
| `--help`, `-h` | 打印启动选项并退出 | — |
| `--port <port>`, `-p <port>`, 或 `PORT` | 服务端口 | `30141` |
| `--hostname <host>`, `-H <host>`, 或 `PI_STUDIO_HOSTNAME` | 绑定主机名 | `127.0.0.1` |
| `--no-open` 或 `PI_STUDIO_NO_OPEN=1` | 不自动打开浏览器 | 自动打开 |
| `PI_STUDIO_APP_NAME` | PWA manifest 的 `name` 和 `short_name`，首尾空白会去掉，空值用默认名 | `PiStudio` |
| `PI_STUDIO_SKIP_VERSION_CHECK=1` | 关闭版本检查 | 未设置 |
| `PI_STUDIO_ALLOWED_HOSTS` | 额外允许的代理或自定义主机名，逗号分隔 | 未设置 |
| `PI_STUDIO_FRAME_ANCESTORS` | 允许用 iframe 嵌入的其他来源，逗号分隔的 CSP 源，如 `https://portal.example` | 仅同源 |
| `PI_STUDIO_PASSWORD` | 开启浏览器密码登录；API 客户端可用 Basic Auth，用户名 `pi` | 不启用认证 |
| `PI_STUDIO_IDLE_TIMEOUT_MS` | 会话空闲超时（毫秒，上限 `2147483647`），`0` 表示不因空闲关闭 | `600000`（10 分钟） |
| `PI_STUDIO_SHUTDOWN_DEADLINE_MS` | 关闭时留给扩展处理 `session_shutdown` 的时间（毫秒） | `5000`（5 秒） |
| `PI_CODEMODE_MAX_WORKERS` | pi 的 Code mode 同时运行脚本数上限，全服务共享；pi 默认 `2`，此处未设置时为 `8`，每个脚本最多 256 MB | `8` |

`PI_STUDIO_APP_NAME` 只在启动时读取，修改后重启生效，不需要重新构建。已安装 PWA 的名称是否更新由浏览器决定。它不改变页面标题和图标。

示例：

```bash
pistudio --help
pistudio -p 8080 -H 0.0.0.0 --no-open
```

### 远程访问

绑定到非回环地址等于把这个能执行高权限操作的智能体暴露到网络上。在可信局域网里也请设一个长随机密码：

```bash
PI_STUDIO_PASSWORD='your-long-random-password' pistudio --hostname 0.0.0.0
```

密码认证不加密连接。不要把 PiStudio 以明文 HTTP 暴露到公网，走 HTTPS 反向代理或可信 VPN。反向代理传入外部主机名时，把该主机名原样加入 `PI_STUDIO_ALLOWED_HOSTS`；这个白名单不改变监听地址。

同时开很多对话、终端或文件预览时，明文 HTTP 会让浏览器限制在 6 个连接、请求开始排队；见 [HTTP/2](./docs/http2.md)。

### Docker

每次发版都会发布镜像到 `ghcr.io/wangjianxiong-maker/pistudio`。用法、Compose 示例和需要保留的卷见 [Running PiStudio in Docker](./docs/docker.md)。

### HTTP 代理

服务端的模型和 API 请求遵循标准的 `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY`：

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @wangjianxiong/pistudio@latest
```

Windows PowerShell：

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @wangjianxiong/pistudio@latest
```

## 说明

- **智能体数据**：默认读取 `~/.pi/agent`，包括 `sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl`。用 `PI_CODING_AGENT_DIR` 指定别的目录。
- **文件访问**：PiStudio 需要能读智能体目录，以及会话记录过的工作目录。要和 pi 共享已有会话，就在同一套文件系统环境里运行。
- **共享配置**：模型面板写的是 pi 的模型、设置和凭据存储，两边看到的是同一份；已打开的会话在重新选择模型后才应用保存的修改。
- **文件边界**：文件浏览器只覆盖在 PiStudio 里选定的工作目录和它已知的项目／会话根目录，不是通用文件系统浏览器。
- **Git worktrees**：切换器的可见性、创建和删除行为见 [Worktrees](./docs/worktrees.md)。
- **扩展的网页卡片**：pi 扩展可以把自己的工具调用和命令画成聊天里的卡片或侧栏标签页，TUI 仍留在 pi CLI。先跑示例：

  ```bash
  pi install ./examples/pi-ask-user
  pi install ./examples/pi-tic-tac-toe
  ```

  新开一个会话，它会告诉你可以执行什么。`/ask-user-demo` 让智能体用卡片问你多选题；`/tic-tac-toe` 打开一个和智能体对弈的棋盘。自己写： [Integration Hooks](./docs/integrations.md#web-cards-for-extension-tools-and-commands)。
- **集成钩子**：嵌入 PiStudio 的应用可以替换会话行的右键菜单；服务端的 pi 扩展可以阻止会话因空闲被关闭，见 [Integration Hooks](./docs/integrations.md)。

## 开发

```bash
npm install
npm run dev
```

开发服务器在 [http://127.0.0.1:30141](http://127.0.0.1:30141)。常用检查：

```bash
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

日常开发不要跑 `next build` 或 `npm run build`：它写 `.next/`，会干扰开发服务器，构建留给发版。

动手前先读 [Contributing](./CONTRIBUTING.md)，了解范围与 PR 清单。进阶指南：[国际化](./docs/i18n.md)、[发布流程](./docs/release.md)。

## 目录结构

```text
app/             Next.js 界面与 API 路由
components/      React 组件
hooks/           客户端状态与交互
lib/             会话、智能体、模型、文件、Git、安全逻辑
public/          静态资源与 PWA 文件
bin/             npm CLI 入口与启动参数解析
docs/            用户与贡献者指南
packaging/       Tauri 桌面应用打包
```

架构说明、API 路由和分主题笔记见 [AGENTS.md](./AGENTS.md)。

## 许可

[MIT](./LICENSE)
