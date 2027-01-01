---
name: control-browser
description: Use the built-in browser_use tool in PiStudio to open pages, read their contents, click, type and verify results. When 浏览器操作 is selected, use this instead of shell curl or computer control for web tasks.
---

Use `browser_use` only if it is available for this explicitly authorized browser turn. Otherwise do not attempt to call it. If the user wants browser control, ask them to select 浏览器操作 from the + menu. Do not call shell commands or `computer_use` for web pages, and do not look for `mcp__node_repl__js`.

Typical workflow:

1. `browser_use` action `open` with the user's URL. It opens the embedded PiStudio panel and returns page text plus interactive elements with `ref` values.
2. Act with `click`, `fill`, `press` or `select` using the latest `ref`. Each action returns a new snapshot; use its updated refs. Never guess a selector or use an old ref.
3. Use `snapshot` to re-read the page, `scroll` or `wait` when content loads, and `tabs` / `switch` for multiple tabs. Use `screenshot` only when visual layout matters.
4. Verify the expected page change after actions and report what you actually see. Respect confirmation prompts, avoid destructive actions and never enter passwords or payment details unless the user explicitly provides them for that page.
