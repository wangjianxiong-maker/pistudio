# PiStudio

[中文](../README.md)

Local browser UI for the [pi coding agent](https://github.com/earendil-works/pi). PiStudio uses the same local configuration and session files as pi, so you can browse and resume conversations, run agent turns, configure models and resources, and inspect project files from a browser.

**[Try the interactive demo →](https://wangjianxiong-maker.github.io/pistudio/)** The real PiStudio UI runs entirely in your browser, with sample sessions, files and models. There is nothing to install; replies are pre-written and no model is called.

## Features

- **Session workspace**: sessions grouped by project, with running state, context usage, cost and compaction details; rename, export, archive, delete.
- **Two ways to branch**: **New session** starts an independent session file from an earlier message; **Edit from here** branches inside the current session.
- **Reference another session**: type `#` in the composer, pick a conversation, and carry its bounded transcript into this message.
- **Project files**: browse, upload, inspect Git diffs, preview source, Markdown, images, audio, PDFs and DOCX; edit text files in place with a version check before writing.
- **Git worktrees**: switch checkouts from the sidebar while sessions of the same repository stay grouped.
- **Terminal**: a built-in terminal panel that follows the theme, font size and keybindings.
- **Models and credentials**: sign in to a provider or paste an API key, switch models on and off, edit `models.json`, test a model.
- **Settings**: model settings, message channels, behaviour and tools, subagents, plugins, MCP servers, skills, usage, archives.
- **Scheduled automations**: a cron entry opens a session and runs a task, keeping each run's status and result.
- **Message channels**: connect a session to Feishu, WeCom, DingTalk or your own webhook.
- **Goal and plan mode**: integrates pi's `/goal` and `/plan` extensions, showing the goal and plan progress in the conversation.
- **MCP apps**: when an MCP server offers a UI, it opens as a sandboxed iframe panel wired to the tool call.
- **Plugins**: a plugin marketplace, Claude plugin import, and plugin-provided panels and file openers.
- **Subagents**: watch a subagent's run in its own tab.
- **Usage**: provider quotas, cost, tokens and tool-call counts.
- **Desktop app**: `packaging/desktop` packages the server with Tauri and a bundled Node runtime.
- **Languages**: Simplified Chinese, English, Traditional Chinese and Korean; the first load follows the browser, and Settings → General → Language changes it.

## Quick Start

PiStudio requires Node.js 22.19.0 or newer. Check your version with `node --version`, then run:

```bash
npx @wangjianxiong/pistudio@latest
```

The CLI opens a browser after the server is ready. If it does not, open [http://127.0.0.1:30141](http://127.0.0.1:30141). PiStudio listens only on `127.0.0.1` by default.

If no model provider is configured yet, open the **Models** panel to sign in or add an API key.

To install the `pistudio` command globally:

```bash
npm install -g @wangjianxiong/pistudio@latest
pistudio
```

Commands:

```bash
pistudio version          # print the installed version
pistudio status           # list running servers
pistudio stop [--port N]  # stop a running server
pistudio open [--port N]  # open a running server in the browser
pistudio update [--check] # update a global npm install
```

To update, run `pistudio stop`, then `pistudio update` (or run the same install command again). To uninstall, run `npm uninstall -g @wangjianxiong/pistudio`.

## Configuration

For port and hostname, command-line options override the corresponding environment variables. Either `--no-open` or `PI_STUDIO_NO_OPEN=1` disables automatic browser opening. Run `pistudio --help` (or `-h`) to print startup options and exit without starting the server. Unknown options exit with an error.

| Option or environment variable | Purpose | Default |
| --- | --- | --- |
| `--help`, `-h` | Print startup options and exit | — |
| `--port <port>`, `-p <port>`, or `PORT` | Server port | `30141` |
| `--hostname <host>`, `-H <host>`, or `PI_STUDIO_HOSTNAME` | Bind hostname | `127.0.0.1` |
| `--no-open` or `PI_STUDIO_NO_OPEN=1` | Do not open a browser automatically | Browser opens |
| `PI_STUDIO_APP_NAME` | PWA manifest `name` and `short_name`; surrounding whitespace is trimmed, empty values use the default | `PiStudio` |
| `PI_STUDIO_SKIP_VERSION_CHECK=1` | Disable PiStudio update checks | Unset |
| `PI_STUDIO_ALLOWED_HOSTS` | Additional exact proxy or custom hostnames, comma-separated | Unset |
| `PI_STUDIO_FRAME_ANCESTORS` | Other origins allowed to embed PiStudio in an iframe, comma-separated CSP sources such as `https://portal.example` or `http://localhost:*` | Same origin only |
| `PI_STUDIO_PASSWORD` | Enable browser password login; API clients may use Basic Auth with username `pi` | Authentication disabled |
| `PI_STUDIO_IDLE_TIMEOUT_MS` | Session idle timeout in milliseconds, up to `2147483647`; `0` disables idle shutdown; invalid or out-of-range values use the default | `600000` (10 min) |
| `PI_STUDIO_SHUTDOWN_DEADLINE_MS` | How long extensions get to handle `session_shutdown` before a closing session is disposed anyway, in milliseconds up to `2147483647`; `0`, invalid or out-of-range values use the default | `5000` (5 s) |
| `PI_CODEMODE_MAX_WORKERS` | pi's limit on codemode scripts running at once, shared by every session and subagent in the server; pi's own default is `2`, and pistudio sets `8` when the variable is unset or empty. Each script may use up to 256 MB | `8` |

Set `PI_STUDIO_APP_NAME` before starting the server (for example, `PI_STUDIO_APP_NAME='Work Pi' pistudio`). After changing it, restart the server to serve the new manifest; no rebuild is required. Updates to the name of an already installed PWA are managed by the browser and are not guaranteed to appear immediately. This does not change the page title or icons.

For example:

```bash
pistudio --help
pistudio -p 8080 -H 0.0.0.0 --no-open
```

### Remote Access

Binding to a non-loopback address exposes an agent that can execute high-privilege actions. On a trusted LAN, require a long random password:

```bash
PI_STUDIO_PASSWORD='a-long-random-password' pistudio --hostname 0.0.0.0
```

Password authentication does not encrypt the connection. Do not expose PiStudio over plain HTTP to the internet; use HTTPS through a trusted reverse proxy or a trusted VPN. If a reverse proxy sends an external hostname, add that exact name to `PI_STUDIO_ALLOWED_HOSTS`. This allow-list does not change the address PiStudio binds to.

With many chats, terminals or file previews active at once, plain HTTP limits the browser to six connections and requests start to wait; see [Serving PiStudio over HTTP/2](./docs/http2.md).

### Docker

Each release publishes an image to `ghcr.io/wangjianxiong-maker/pistudio`. See [Running PiStudio in Docker](./docs/docker.md) for it, the Compose example and which volumes to keep.

### HTTP Proxy

Server-side model and API requests honor the standard `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables.

On macOS or Linux:

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @wangjianxiong/pistudio@latest
```

On Windows PowerShell:

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @wangjianxiong/pistudio@latest
```

## Notes

- **Agent data**: PiStudio reads pi data from `~/.pi/agent` by default, including session files under `sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl`. Set `PI_CODING_AGENT_DIR` to use another pi agent directory.
- **Filesystem access**: PiStudio must be able to read the agent data directory and the working directories recorded by its sessions. Run PiStudio in the same filesystem environment as pi when sharing existing sessions.
- **Shared configuration**: the Models panel uses pi's model, settings, and credential storage, so changes are visible to both interfaces. An open session applies a saved edit of its model when you select the model again.
- **File access boundary**: the file browser is limited to working directories selected in PiStudio and project or session roots it already knows about; it is not a general filesystem browser.
- **Git worktrees**: see [Worktrees in PiStudio](./docs/worktrees.md) for switcher visibility, worktree creation, and removal behavior.
- **Web cards for extensions**: a pi extension can draw its tool calls and commands as cards in the chat or a side tab, and keeps its TUI in the pi CLI. Try the two examples, then start a new session; it tells you what to run:

  ```bash
  pi install ./examples/pi-ask-user
  pi install ./examples/pi-tic-tac-toe
  ```

  `/ask-user-demo` has the agent ask you multiple-choice questions in a card; `/tic-tac-toe` opens a board you play against the agent. Writing your own: [Integration Hooks](./docs/integrations.md#web-cards-for-extension-tools-and-commands).
- **Integration hooks**: apps that embed PiStudio can replace the session row's context menu, and server-side pi extensions can keep a session from idle shutdown; see [Integration Hooks](./docs/integrations.md).

## Development

```bash
npm install
npm run dev
```

The development server runs at [http://127.0.0.1:30141](http://127.0.0.1:30141). Run the common checks with:

```bash
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

Do not run `next build` or `npm run build` during normal development. It writes to `.next/` and can interfere with the development server; leave builds for release work.

Before starting on a feature, read [Contributing](./CONTRIBUTING.md) for what is in scope and the pull request checklist.

Contributor guides: [Internationalization](./docs/i18n.md) and [Release process](./docs/release.md).

## Repository Layout

```text
app/             Next.js UI and API routes
components/      React UI components
hooks/           Client state and interaction hooks
lib/             Session, agent, model, file, Git, and security logic
public/          Static assets and PWA files
bin/             npm CLI entrypoint and launch option parsing
docs/            Focused user and contributor guides
demo/            Static browser demo published to GitHub Pages (see demo/README.md)
```

See [AGENTS.md](./AGENTS.md) for the architecture notes, API routes and topic notes.

## License

[MIT](./LICENSE)
