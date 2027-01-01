import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerHooks } from "node:module";
import { createJiti } from "jiti";
import ts from "typescript";

// A `.module.css` import has no loader under node --test; stand it in with a proxy of class names.
registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".module.css")) return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: "export default new Proxy({}, { get: (_, key) => String(key) });",
    };
  },
});

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const {
  CompactionSummaryDetails,
  CommandStatus,
  LiveProcessGroup,
  canGroupTool,
  MessageView,
  PatchDiffFiles,
  ThinkingBlock,
  getThinkingPreview,
  formatToolDuration,
  getModelDisplayName,
  getTokenEstimateText,
  getToolCallInputText,
  readImageUnsupportedModel,
  replaceUserMessageText,
} = await jiti.import("./MessageView.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { splitFinalAssistantBlocks } = await jiti.import("@/lib/message-display");
const { clearExpandedToolCalls, setToolCallExpanded } = await jiti.import("@/lib/tool-call-expansion");
const { parseUnifiedPatch } = await jiti.import("@/lib/patch");

function renderMessage(message, props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(MessageView, { message, ...props }),
    ),
  );
}

test("a collapsed grep card shows what was searched for", () => {
  const html = renderMessage({ role: "assistant", content: [{ type: "toolCall", toolCallId: "grep-preview", toolName: "grep", input: { path: "src", pattern: "TODO" } }] });
  assert.match(html, />TODO<\/span>/);
  assert.doesNotMatch(html, />src<\/span>/);
});

test("browse and search independently disclose results without input parameters", (t) => {
  const calls = [
    ["ls", { path: "/project" }, "(empty directory)"],
    ["grep", { pattern: "useState", path: "/project/src" }, "No matches found"],
    ["find", { pattern: "*.md" }, "hidden file list"],
  ];
  const content = calls.map(([toolName, input]) => ({ type: "toolCall", toolName, toolCallId: toolName, input }));
  const toolResults = new Map(calls.map(([name, , text]) => [name, { role: "toolResult", toolName: name, toolCallId: name, content: [{ type: "text", text }] }]));
  clearExpandedToolCalls();
  t.after(clearExpandedToolCalls);
  const html = renderMessage({ role: "assistant", content }, { toolResults, cwd: "/project" });
  assert.match(textOf(html), /浏览当前目录空目录/);
  assert.match(textOf(html), /搜索useState在 src 中无匹配/);
  assert.match(textOf(html), /搜索\*\.md/);
  assert.equal(html.match(/aria-expanded="false"/g)?.length, 3);
  assert.doesNotMatch(html, /hidden file list|uwork-query-results/);
  setToolCallExpanded("find", true);
  setToolCallExpanded("ls", true);
  const opened = renderMessage({ role: "assistant", content }, { toolResults, cwd: "/project" });
  assert.equal(opened.match(/aria-expanded="true"/g)?.length, 2);
  assert.match(opened, /hidden file list/);
  assert.match(opened, /uwork-query-results[^>]*>空目录/);
  assert.doesNotMatch(opened, /<table|No matches found/);
  setToolCallExpanded("grep", true);
  toolResults.get("grep").content = [{ type: "text", text: "src/a.ts:42: useState" }, { type: "text", text: "src/b.ts:3: useState" }];
  const matches = renderMessage({ role: "assistant", content }, { toolResults, cwd: "/project" });
  assert.match(matches, /src\/a.ts:42: useState\nsrc\/b.ts:3: useState/);
});

test("edits and patch destinations open as individual file links", (t) => {
  const content = [
    { type: "toolCall", toolCallId: "edit", toolName: "edit", input: { path: "lib/a.ts", edits: [{ oldText: "hidden old", newText: "hidden new" }] } },
    { type: "toolCall", toolCallId: "patch", toolName: "apply_patch", input: { input: "*** Begin Patch\n*** Update File: old.ts\n*** Move to: b.ts\n@@\n-x\n+y\n*** Add File: c.ts\n+z\n*** Delete File: gone.ts\n*** End Patch" } },
  ];
  const toolResults = new Map(content.map(({ toolName, toolCallId }) => [toolCallId, { role: "toolResult", toolName, toolCallId, content: [], details: { firstChangedLine: 12 } }]));
  clearExpandedToolCalls();
  t.after(clearExpandedToolCalls);
  const html = renderMessage({ role: "assistant", content }, { toolResults, cwd: "/project", onOpenFile() {} });
  assert.equal(html.match(/uwork-process-file/g)?.length, 3);
  for (const path of ["lib/a.ts", "b.ts", "c.ts"]) assert.ok(html.includes(`aria-description="/project/${path}"`));
  assert.doesNotMatch(html, /hidden old|hidden new|gone.ts|old.ts|aria-expanded|uwork-process-chevron/);
});

test("updates a reused message when its written files change", () => {
  const props = { message: { role: "assistant", content: [] } };
  assert.equal(MessageView.compare(props, props), true);
  assert.equal(MessageView.compare(props, { ...props, writtenFiles: [{ path: "/tmp/result.txt" }] }), false);
});

test("a message's actions are icon buttons, each titled", () => {
  const html = renderMessage({ role: "user", content: "Hi", timestamp: 1 }, { entryId: "entry", onFork: () => {}, onEditContent: () => {} });
  // Icon-only: no text label node, and each button's title says what it does.
  assert.doesNotMatch(html, /message-action-label/);
  for (const title of ["Copy message", "Edit from here — branches within this session"]) {
    assert.ok(html.includes(`title="${title}"`), title);
  }
});

test("a prompt edits from its own entry and never forks from itself", () => {
  const withEntry = renderMessage({ role: "user", content: "Hi", timestamp: 1 }, { entryId: "e1", onFork: () => {}, onEditContent: () => {} });
  assert.ok(withEntry.includes('title="Edit from here — branches within this session"'));
  assert.ok(!withEntry.includes('title="从此处分叉"'), "the fork belongs to the assistant's reply");
  // A run still in flight names only forkEntryId: the prompt has no Edit to offer.
  const forkOnly = renderMessage({ role: "user", content: "Hi", timestamp: 1 }, { forkEntryId: "live-entry", onFork: () => {}, onEditContent: () => {} });
  assert.ok(!forkOnly.includes('title="从此处分叉"'));
  assert.ok(!forkOnly.includes('title="Edit from here — branches within this session"'));
  const message = { role: "user", content: "Hi", timestamp: 1 };
  assert.equal(MessageView.compare({ message, onFork: () => {} }, { message, onFork: () => {}, onEditContent: () => {} }), false);
});

test("matches response model aliases and otherwise includes the provider", () => {
  const names = {
    "gateway:claude-sonnet-5": "Sonnet 5",
    "custom-api:GLM-5.3": "GLM 5.3",
  };

  assert.equal(getModelDisplayName("gateway", "anthropic/claude-sonnet-5", names), "Sonnet 5");
  assert.equal(getModelDisplayName("CUSTOM-API", "glm-5.3", names), "GLM 5.3");
  assert.equal(getModelDisplayName("gateway", "unknown-model", names), "gateway/unknown-model");
});

test("shows thinking content only when expanded", () => {
  const previousWindow = globalThis.window;
  try {
    for (const expanded of [false, true]) {
      globalThis.window = { localStorage: { getItem: () => String(expanded) } };
      const html = renderToStaticMarkup(React.createElement(
        I18nProvider,
        null,
        React.createElement(ThinkingBlock, {
          block: { type: "thinking", thinking: "**Independent reasoning**\n\nDetailed second line." },
          blockIndex: 2,
          duration: 3,
        }),
      ));
      assert.match(html, new RegExp(`aria-expanded="${expanded}"`));
      assert.equal(html.includes("Independent reasoning"), expanded);
      assert.equal(html.includes("Detailed second line."), expanded);
      assert.match(html, />Thinking</);
    }
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("a reply's terminal escape sequences are not shown as text (#1753)", () => {
  const previousWindow = globalThis.window;
  try {
    for (const expanded of [false, true]) {
      globalThis.window = { localStorage: { getItem: () => String(expanded) } };
      const html = renderToStaticMarkup(React.createElement(
        I18nProvider,
        null,
        React.createElement(ThinkingBlock, {
          block: { type: "thinking", thinking: "\x1b[38;5;5mThinking:\x1b[39m \x1b[39m\x1b[2mInteresting: a plan\nSecond\x1b[22m line" },
          blockIndex: 0,
        }),
      ));
      assert.doesNotMatch(html, /\x1b|\[\d+(?:;\d+)*m/);
      assert.equal(html.includes("Thinking: Interesting: a plan"), expanded);
      assert.equal(html.includes("Second line"), expanded);
    }
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  const answer = renderMessage({ role: "assistant", content: [{ type: "text", text: "\x1b[1mDone\x1b[0m: **ok**" }] });
  assert.doesNotMatch(answer, /\x1b|\[\d+m/);
  assert.match(answer, /Done: <strong>ok<\/strong>/);
});

test("renders long expanded thinking in pieces and short thinking as one text node (#1196)", () => {
  const previousWindow = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => "true" } };
  const contentOf = (thinking) => {
    const html = renderToStaticMarkup(React.createElement(
      I18nProvider,
      null,
      React.createElement(ThinkingBlock, { block: { type: "thinking", thinking }, blockIndex: 0 }),
    ));
    return html.match(/class="uwork-process-expanded-body"[^>]*>([\s\S]*)<\/div><\/div><\/div><\/div>$/)[1];
  };
  const piecesOf = (thinking) => {
    const content = contentOf(thinking);
    const pieces = [...content.matchAll(/<div>([^<]*)<\/div>/g)].map((match) => match[1]);
    assert.equal(pieces.map((piece) => `<div>${piece}</div>`).join(""), content);
    assert.ok(pieces.length > 1);
    return pieces;
  };
  try {
    assert.equal(contentOf("First <b>line</b>\n\nSecond line."), "First &lt;b&gt;line&lt;/b&gt;\nSecond line.");

    // The block boundary stands in for the line break at a cut; a line with
    // no break is cut with nothing left out.
    const thinking = "Wait, let me check settings.json again.\n".repeat(2_000);
    assert.equal(piecesOf(thinking).join("\n"), thinking);
    const oneLine = "Wait, let me check settings.json again. ".repeat(2_000);
    assert.equal(piecesOf(oneLine).join(""), oneLine);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("keeps deferred thinking hidden until expanded", () => {
  const html = renderMessage({
    role: "assistant",
    content: [{ type: "thinking", thinking: "Historical first line", deferred: true }],
  });
  assert.doesNotMatch(html, /Historical first line/);
  assert.match(html, /aria-expanded="false"/);
});

test("keys a streaming reply by its request identity across reconnects", () => {
  const source = ts.createSourceFile("ChatWindow.tsx", readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const keys = [];
  (function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === "MessageView") {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      if (attributes.some((attribute) => attribute.name.getText(source) === "isStreaming" && !attribute.initializer)) {
        const key = attributes.find((attribute) => attribute.name.getText(source) === "key");
        keys.push(key?.initializer?.expression?.getText(source));
      }
    }
    ts.forEachChild(node, visit);
  })(source);
  assert.deepEqual(keys, ["streamRateKey(message)"]);
});

test("keys an assistant message's blocks by their place, not the entry id (#1184)", () => {
  // A message of the running turn gets its entry id when the file is read again.
  // A block keyed by it remounted then: open thinking closed, a tool output's
  // scroll went back to the top. ThinkingBlock drops what it loaded for another id.
  const source = ts.createSourceFile("MessageView.tsx", readFileSync(new URL("./MessageView.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const keys = [];
  (function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === "BlockView") {
      const key = node.attributes.properties.find((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === "key");
      keys.push(key?.initializer?.expression?.getText(source));
    }
    ts.forEachChild(node, visit);
  })(source);
  assert.ok(keys.length > 0, "the source renders blocks");
  for (const key of keys) assert.equal(key, "originalIndex");
});

test("marks only the matched text block after splitting thinking and the final answer", () => {
  const message = {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "" },
      { type: "thinking", thinking: "Thinking about the result" },
      { type: "text", text: "Process text" },
      { type: "toolCall", toolCallId: "read-1", toolName: "read", input: {} },
      { type: "text", text: "First answer" },
      { type: "text", text: "Matched pi-cwd-spark answer" },
    ],
  };
  const { processBlocks, answerBlocks } = splitFinalAssistantBlocks(message);
  for (const index of [2, 4, 5]) {
    const searchBlock = message.content[index];
    for (const content of [processBlocks, answerBlocks]) {
      const html = renderMessage({ ...message, content }, { searchBlock });
      assert.equal((html.match(/data-search-target="true"/g) ?? []).length, content.includes(searchBlock) ? 1 : 0);
      if (content.includes(searchBlock)) {
        assert.match(html, new RegExp(`data-search-target="true">(?:(?!data-message-text)[\\s\\S])*${searchBlock.text}`));
      }
    }
  }
});

test("keeps streamed tool input out of collapsed markup while counting it", () => {
  const block = {
    type: "toolCall",
    toolCallId: "call-write-1",
    toolName: "write",
    input: {},
    rawInput: '{"path":"/tmp/file","content":"secret-stream-fragment',
  };
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [block],
  }, { isStreaming: true });

  assert.match(html, /正在写入/);
  assert.match(html, /Generating parameters/);
  assert.doesNotMatch(html, /secret-stream-fragment/);
  assert.equal(getToolCallInputText(block), block.rawInput);
  assert.equal(getTokenEstimateText(block), block.rawInput);
});

test("writes open their file directly even with a remembered expansion and adjacent reads", (t) => {
  const content = ["write", "write_file", "read"].map((toolName, i) => ({
    type: "toolCall", toolName, toolCallId: `fs-${i}`,
    input: i === 1 ? { file_path: "src/b.ts", content: "hidden write" } : { path: `src/${i}.ts`, content: "hidden write" },
  }));
  setToolCallExpanded("fs-0", true);
  t.after(clearExpandedToolCalls);
  const toolResults = new Map(content.map(({ toolCallId, toolName }) => [toolCallId, {
    role: "toolResult", toolCallId, toolName, content: [{ type: "text", text: "hidden result" }],
  }]));
  const html = renderMessage({ role: "assistant", content }, { cwd: "/project", onOpenFile() {}, toolResults });
  assert.equal(html.match(/uwork-process-file/g)?.length, 3);
  assert.equal(html.match(/>写入</g)?.length, 2);
  assert.doesNotMatch(html, /catppuccin-file-icon|fill="#|stroke="#/);
  assert.match(html, /aria-description="\/project\/src\/b.ts"/);
  assert.match(html, />b.ts<\/span>/);
  assert.doesNotMatch(html, /hidden write|hidden result|aria-expanded|uwork-process-chevron/);
});

test("renders write tool content as readable file text", () => {
  const block = {
    type: "toolCall",
    toolCallId: "call-write-file",
    toolName: "write",
    input: { path: "src/example.ts", content: "first line\nsecond line\n" },
  };
  clearExpandedToolCalls();
  setToolCallExpanded(block.toolCallId, true);
  try {
    const html = renderMessage({
      role: "assistant",
      provider: "anthropic",
      model: "claude-test",
      content: [block],
    });

    assert.ok(html.includes("src/example.ts"));
    assert.match(html, /first line\nsecond line\n/);
    assert.ok(!html.includes("<table"));
    assert.doesNotMatch(textOf(html), /"content":/);
  } finally {
    clearExpandedToolCalls();
  }
});

test("a write with another argument or an empty file shows every argument as a row", () => {
  const cases = [
    { id: "call-write-mode", input: { path: "notes.md", content: "text", mode: "append" }, expect: "append" },
    { id: "call-write-empty", input: { path: "empty.txt", content: "" }, expect: "(empty)" },
  ];
  for (const { id, input, expect } of cases) {
    const block = { type: "toolCall", toolCallId: id, toolName: "write", input };
    clearExpandedToolCalls();
    setToolCallExpanded(id, true);
    try {
      const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] });
      assert.ok(textOf(html).includes(expect), id);
      assert.doesNotMatch(textOf(html), /"path":/, id);
    } finally {
      clearExpandedToolCalls();
    }
  }
});

test("streaming input shows the rows pi's partial parse has so far, else its raw text", () => {
  const cases = [
    // A multi-line command cut mid-escape: its lines, not `\n` escapes.
    { id: "call-generic-streaming", toolName: "custom_tool", rawInput: "{\"command\":\"cd /tmp\\nls -l\\", rows: ["command", "cd /tmp\nls -l"] },
    { id: "call-generic-timeout", toolName: "custom_tool", rawInput: "{\"command\":\"sleep 5\",\"timeout\":3", rows: ["timeout", "3"] },
    // Nothing parsed yet, or a nested argument begun: the raw text, as before.
    { id: "call-generic-empty", toolName: "custom_tool", rawInput: "{\"comm", rows: null },
    { id: "call-edit-streaming", toolName: "edit", rawInput: "{\"path\":\"a.ts\",\"edits\":[{\"oldText\":\"x", rows: null },
  ];
  for (const { id, toolName, rawInput, rows } of cases) {
    const block = { type: "toolCall", toolCallId: id, toolName, input: {}, rawInput };
    clearExpandedToolCalls();
    setToolCallExpanded(id, true);
    try {
      const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] });
      if (rows) {
        assert.ok(html.includes("<table"), id);
        for (const text of rows) assert.ok(textOf(html).includes(text), id);
      } else {
        assert.ok(!html.includes("<table"), id);
        assert.ok(textOf(html).includes(getToolCallInputText(block)), id);
      }
    } finally {
      clearExpandedToolCalls();
    }
  }
});

test("a nested argument keeps the JSON body: a row cannot hold a subtree", () => {
  const block = {
    type: "toolCall",
    toolCallId: "call-mcp-nested",
    toolName: "mcp__issues__search",
    input: { query: "open bugs", filter: { labels: ["bug"], assignee: "me" }, limit: 10 },
  };
  clearExpandedToolCalls();
  setToolCallExpanded(block.toolCallId, true);
  try {
    const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] });
    assert.ok(!html.includes("<table"));
    assert.ok(textOf(html).includes('"filter"'));
    assert.ok(textOf(html).includes('"labels"'));
  } finally {
    clearExpandedToolCalls();
  }
});

test("an edit call shows no table: its arguments are a list of patches", () => {
  const input = {
    path: "src/app/page.tsx",
    edits: [{ oldText: "const a = 1", newText: "const a = 2" }],
  };
  const block = { type: "toolCall", toolCallId: "call-edit-nested", toolName: "edit", input };
  clearExpandedToolCalls();
  setToolCallExpanded(block.toolCallId, true);
  try {
    const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] });
    assert.ok(!html.includes("<table"));
  } finally {
    clearExpandedToolCalls();
  }
});

test("a pending edit previews its edits as a diff until the result's diff replaces it (#1625)", (t) => {
  const block = {
    type: "toolCall",
    toolCallId: "call-edit-pending",
    toolName: "edit",
    input: { path: "src/a.ts", edits: [{ oldText: "const keep = 0;\nconst a = 1;", newText: "const keep = 0;\nconst a = 2;" }] },
  };
  setToolCallExpanded(block.toolCallId, true);
  t.after(() => setToolCallExpanded(block.toolCallId, false));
  const message = { role: "assistant", provider: "anthropic", model: "claude-test", content: [block] };

  const pending = textOf(renderMessage(message, { toolResults: new Map() }));
  assert.ok(pending.includes("const a = 1;"));
  assert.ok(pending.includes("const a = 2;"));
  assert.ok(pending.includes("const keep = 0;"));
  assert.ok(!pending.includes('"edits"'), "the diff, not the input JSON");

  const result = {
    role: "toolResult",
    toolCallId: block.toolCallId,
    toolName: "edit",
    content: [{ type: "text", text: "Successfully replaced 1 block(s) in src/a.ts." }],
    details: { diff: "", patch: "--- src/a.ts\n+++ src/a.ts\n@@ -7,1 +7,1 @@\n-const a = 1;\n+const a = 3;\n" },
    isError: false,
  };
  const done = textOf(renderMessage(message, { toolResults: new Map([[block.toolCallId, result]]) }));
  assert.ok(done.includes("const a = 3;"));
  assert.ok(!done.includes("const a = 2;"), "the preview is gone once the result arrives");

  const failed = { ...result, content: [{ type: "text", text: "Could not find the exact text" }], details: undefined, isError: true };
  const error = textOf(renderMessage(message, { toolResults: new Map([[block.toolCallId, failed]]) }));
  assert.ok(error.includes("Could not find the exact text"));
  assert.ok(!error.includes("const a = 2;"));
});

test("an edit in an aborted or failed message gets no preview: pi never runs it", (t) => {
  for (const stopReason of ["aborted", "error"]) {
    const block = {
      type: "toolCall",
      toolCallId: `call-edit-${stopReason}`,
      toolName: "edit",
      input: { path: "src/a.ts", edits: [{ oldText: "const a = 1;", newText: "const a = 2;" }] },
    };
    setToolCallExpanded(block.toolCallId, true);
    t.after(() => setToolCallExpanded(block.toolCallId, false));
    const message = { role: "assistant", provider: "anthropic", model: "claude-test", content: [block], stopReason, errorMessage: "boom" };
    const html = textOf(renderMessage(message, { toolResults: new Map() }));
    assert.ok(!html.includes("const a = 2;"), stopReason);
    assert.ok(!html.includes("const a = 1;"), stopReason);
  }
});

test("a pending edit with no edits to preview shows its input instead of nothing", (t) => {
  const block = { type: "toolCall", toolCallId: "call-edit-other", toolName: "str_replace_editor", input: { path: "f", old_str: "a", new_str: "b" } };
  setToolCallExpanded(block.toolCallId, true);
  t.after(() => setToolCallExpanded(block.toolCallId, false));
  const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] }, { toolResults: new Map() });
  assert.ok(textOf(html).includes("old_str"));
});

test("a read, a subagent and a flat MCP call show one row per argument", (t) => {
  const cases = [
    { id: "call-read-rows", toolName: "read", input: { path: "lib/tool-fields.ts", offset: 120, limit: 80 }, expect: [">path</td>", "lib/tool-fields.ts", ">120</td>"] },
    { id: "call-agent-rows", toolName: "Agent", input: { subagent_type: "Explore", prompt: "Find the parser" }, expect: [">subagent_type</td>", "Find the parser"] },
    { id: "call-mcp-flat-rows", toolName: "mcp__issues__search", input: { query: "open bugs", limit: 10 }, expect: [">query</td>", "open bugs", ">10</td>"] },
  ];
  for (const { id, toolName, input, expect } of cases) {
    const block = { type: "toolCall", toolCallId: id, toolName, input };
    setToolCallExpanded(id, true);
    t.after(() => setToolCallExpanded(id, false));
    const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] });
    assert.ok(html.includes("<table"), id);
    for (const needle of expect) assert.ok(html.includes(needle), `${id}: ${needle}`);
  }
});

test("a long or multi-line value stays inside the card", (t) => {
  const content = Array.from({ length: 40 }, (_, index) => `line ${index}`).join("\n");
  const block = {
    type: "toolCall",
    toolCallId: "call-agent-long",
    toolName: "Agent",
    input: { subagent_type: "a".repeat(200), prompt: content },
  };
  setToolCallExpanded(block.toolCallId, true);
  t.after(() => setToolCallExpanded(block.toolCallId, false));
  const html = renderMessage({ role: "assistant", provider: "anthropic", model: "claude-test", content: [block] });
  // A single-line value wraps in its cell; a value with lines of its own scrolls in a block.
  assert.ok(html.includes("<table"));
  assert.match(html, /overflow-wrap:anywhere/);
  assert.match(html, /calc\(12px \+ var\(--chat-font-size-offset, 0px\)\)/);
  assert.match(html, /max-height:260px/);
  assert.match(html, /overflow:auto/);
  assert.ok(textOf(html).includes("line 39"));
});

test("renders subagents as standard tool calls with only an extra side-panel button", () => {
  const block = {
    type: "toolCall",
    toolCallId: "call-agent-1",
    toolName: "Agent",
    input: {
      subagent_type: "Explore",
      prompt: "Find the parser",
      description: "Find parser",
    },
  };
  const result = {
    role: "toolResult",
    toolCallId: block.toolCallId,
    content: [{ type: "text", text: "Parser is in lib/parser.ts" }],
    details: {
      kind: "pistudio-subagent",
      sessionId: "child-session",
      profile: "Explore",
      description: "Find parser",
      status: "completed",
      runInBackground: false,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [block],
  }, {
    toolResults: new Map([[block.toolCallId, result]]),
    onOpenSubagent() {},
  });

  assert.match(html, /子代理/);
  assert.match(html, /Explore/);
  assert.match(html, /aria-label="View sub-agent work in side panel"/);
  assert.doesNotMatch(html, />completed</);
  assert.doesNotMatch(html, />Find parser</);

  const ordinaryHtml = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [{ ...block, toolCallId: "call-extension-1", toolName: "extension_tool" }],
  }, {
    toolResults: new Map(),
    onOpenSubagent() {},
  });
  assert.doesNotMatch(ordinaryHtml, /View sub-agent work in side panel/);
});

test("file reads stay directly clickable without inline arguments or file contents", () => {
  const content = ["src/demo.ts", "src/example.ts"].map((path, index) => ({
    type: "toolCall", toolCallId: `file-${index}`, toolName: "read", input: { path, offset: 42, limit: 10 },
  }));
  const toolResults = new Map(content.map(({ toolCallId }) => [toolCallId, {
    role: "toolResult", toolCallId, toolName: "read", content: [{ type: "text", text: "file body" }],
  }]));
  const html = renderMessage({ role: "assistant", content }, { cwd: "/project", onOpenFile() {}, toolResults });
  assert.equal(html.match(/uwork-process-file/g)?.length, 2);
  assert.match(html, /aria-description="\/project\/src\/demo.ts"/);
  assert.match(html, />demo.ts<\/span>/);
  assert.doesNotMatch(html, /file body|>offset<|>limit<|uwork-process-chevron/);
  toolResults.get("file-0").isError = true;
  const failed = renderMessage({ role: "assistant", content: content.slice(0, 1) }, { cwd: "/project", onOpenFile() {}, toolResults });
  assert.match(failed, /aria-expanded="false"/);
  assert.doesNotMatch(failed, /uwork-process-file/);
});

test("a command restores its expanded input only for an explicitly opened call", (t) => {
  const block = { type: "toolCall", toolCallId: "call-duration-1", toolName: "bash", input: { command: "make" } };
  const message = { role: "assistant", provider: "anthropic", model: "claude-test", content: [block], timestamp: 1_000_000, durationMs: 4_000 };
  const row = (result) => renderMessage(message, { toolResults: new Map([[block.toolCallId, result]]) });
  const result = { role: "toolResult", toolCallId: block.toolCallId, toolName: "bash", content: [], isError: false };
  const finished = row({ ...result, timestamp: 1_006_400, durationMs: 2_400 });
  assert.match(finished, /执行/);
  assert.doesNotMatch(finished, /make/);
  setToolCallExpanded(block.toolCallId, true);
  t.after(() => setToolCallExpanded(block.toolCallId, false));
  assert.match(row(result), /aria-expanded="true".*<pre>make<\/pre>/);
  assert.match(finished, /aria-expanded="false"/);
  assert.doesNotMatch(finished, /\d+\.\ds/);
});

const COMPLETE_SKILL_EXPANSION = `<skill name="review" location="/skills/review/SKILL.md">
References are relative to /skills/review.

Review the supplied files.
</skill>

src/main.ts`;

test("formats a tool's run time for a person", () => {
  assert.equal(formatToolDuration(400), "0.4s");
  assert.equal(formatToolDuration(59_940), "59.9s");
  assert.equal(formatToolDuration(185_000), "3m 5s");
  assert.equal(formatToolDuration(3_725_000), "1h 2m 5s");
});

test("a finished reply shows no token or cost line", () => {
  const usage = { input: 1_234, output: 567, cacheRead: 85_312, cacheWrite: 12, cost: { total: 0.00362 } };
  const html = renderMessage(
    { role: "assistant", provider: "anthropic", model: "claude-test", content: [{ type: "text", text: "Done." }], stopReason: "stop", usage },
    { turnDurationMs: 10_000 },
  );
  assert.doesNotMatch(html, /↑|↓|R85k|W12|0\.0036|took 10s/);
});

test("renders a provider error when the assistant message has no content", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "openai",
    model: "gpt-test",
    content: [],
    stopReason: "error",
    errorMessage: "OpenAI API error (403): <html>request forbidden</html>",
  });

  assert.match(html, /role="alert"/);
  assert.match(html, /Error: OpenAI API error \(403\)/);
  assert.match(html, /&lt;html&gt;request forbidden&lt;\/html&gt;/);
});

test("renders a truncation notice for stopReason length", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [{ type: "thinking", thinking: "Long reasoning chain" }],
    stopReason: "length",
  });

  assert.match(html, /role="alert"/);
  assert.match(html, /output limit was reached before an answer/i);
  assert.doesNotMatch(html, /follow-up/i);
});

test("keeps the follow-up hint when a truncated response already has text", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [{ type: "text", text: "Partial answer" }],
    stopReason: "length",
  });

  assert.match(html, /Partial answer/);
  assert.match(html, /follow-up/i);
  assert.doesNotMatch(html, /Compact context/);
});

test("offers compaction on an unanswered truncation and keeps its error with the reply", () => {
  let compacted = 0;
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [],
    stopReason: "length",
  }, {
    onCompact: () => { compacted += 1; },
    compactError: "Summarization failed: generation hit the token cap",
  });

  assert.match(html, /Compact context/);
  assert.match(html, /generation hit the token cap/);
  assert.equal(compacted, 0);
});

test("the Compact context button does not hand its click event to the compaction", () => {
  // onClick={onCompact} passed the React click event as the compaction's
  // instructions. The event is not JSON-serializable, so the POST failed with
  // "Converting circular structure to JSON" and nothing was compacted.
  const source = ts.createSourceFile("MessageView.tsx", readFileSync(new URL("./MessageView.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const buttons = [];
  (function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "button"
      && node.getText(source).includes("chat.compactContext")) {
      buttons.push(node);
    }
    ts.forEachChild(node, visit);
  })(source);
  assert.equal(buttons.length, 1, "the truncation notice keeps one Compact context button");
  const onClick = buttons[0].openingElement.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attribute) => attribute.name.getText(source) === "onClick");
  assert.ok(
    onClick?.initializer && ts.isJsxExpression(onClick.initializer)
      && onClick.initializer.expression && ts.isArrowFunction(onClick.initializer.expression),
    "the Compact context button must call the compaction without its click event",
  );
});

test("renders partial assistant content before the provider error", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "openai",
    model: "gpt-test",
    content: [{ type: "text", text: "Partial response" }],
    stopReason: "error",
    errorMessage: "Connection closed",
  });

  assert.match(html, /Partial response/);
  assert.match(html, /Error: Connection closed/);
});

test("a stopped reply says Stopped, never the abort error its provider's client threw", () => {
  for (const errorMessage of ["Request aborted", "This operation was aborted", "OpenAI Responses stream ended before a terminal response event"]) {
    const html = renderMessage({
      role: "assistant",
      provider: "openai",
      model: "gpt-test",
      content: [{ type: "text", text: "Partial response" }],
      stopReason: "aborted",
      errorMessage,
    });
    assert.match(html, /Partial response/);
    assert.match(html, />Stopped</);
    assert.ok(!html.includes(errorMessage), errorMessage);
  }

  // Stopped while it streamed a tool call's arguments: the call never ran, so
  // its card has no result, and the line under it says why.
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [
      { type: "text", text: "Writing the file." },
      { type: "toolCall", toolCallId: "call-stopped-write", toolName: "write", input: { path: "a.txt" } },
    ],
    stopReason: "aborted",
    errorMessage: "This operation was aborted",
  }, { toolResults: new Map() });
  assert.ok(html.indexOf(">Stopped<") > html.indexOf("a.txt"));
});

test("a stopped reply's mark leads its usage line instead of a line of its own", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [{ type: "text", text: "Partial response" }],
    stopReason: "aborted",
    errorMessage: "This operation was aborted",
    usage: { input: 1200, output: 34, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
  }, { turnDurationMs: 12_000 });
  assert.match(html, /<span>Stopped<\/span>/);
  assert.doesNotMatch(html, /↑|↓/);
});

test("marks persisted assistant messages with their source entry", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "openai",
    model: "gpt-test",
    content: [{ type: "text", text: "Select this response" }],
  }, { entryId: "assistant-entry" });

  assert.match(html, /data-message-role="assistant"/);
  assert.match(html, /data-entry-id="assistant-entry"/);
});

test("renders a complete SDK skill expansion as a collapsed skill block, as pi's TUI does", () => {
  const html = renderMessage({
    role: "user",
    content: COMPLETE_SKILL_EXPANSION,
  });

  assert.match(html, /Skill: /);
  assert.match(html, />review</);
  assert.match(html, /<p>src\/main\.ts<\/p>/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /Review the supplied files/);
  assert.doesNotMatch(html, /&lt;skill/);
});

test("a session quoted in a skill's arguments shows as its own block", () => {
  const html = renderMessage({
    role: "user",
    content: COMPLETE_SKILL_EXPANSION.replace(
      "src/main.ts",
      'src/main.ts\n\n<session-reference title="甲" id="01a1d03f-83b1-7311-b88e-4fa7a73ace2f" path="/x.jsonl" messages="2">\nUser: hi\n</session-reference>',
    ),
  });

  assert.match(html, /<p>src\/main\.ts<\/p>/);
  assert.match(html, />甲</);
  assert.equal(html.split('aria-expanded="false"').length, 3);
  assert.doesNotMatch(html, /session-reference/);
  assert.doesNotMatch(html, /User: hi/);
});

test("does not collapse incomplete skill-looking user text", () => {
  const html = renderMessage({
    role: "user",
    content: '<skill name="review" location="/skills/review/SKILL.md">\nordinary user text',
  });

  assert.match(html, /ordinary user text/);
  assert.doesNotMatch(html, /aria-expanded/);
});

test("shows every line of pasted plain text in a user message (#680)", () => {
  const lines = [
    "第1题（看门狗）",
    "嵌入式系统中，看门狗（WatchDog）的基本工作原理是（ ）",
    "A. 监控系统温度，过热时自动降频",
    "B. 计数器自动计数，程序定期将其重置；若程序跑飞计数器溢出，则系统复位重启",
  ];
  const expected = `<p>${lines.join("<br/>")}</p>`;

  for (const lineEnding of ["\n", "\r\n", "\r"]) {
    const html = renderMessage({ role: "user", content: lines.join(lineEnding) });
    assert.ok(html.includes(expected), JSON.stringify(lineEnding));
    assert.doesNotMatch(html, /\r/);
  }

  const listHtml = renderMessage({
    role: "user",
    content: [{ type: "text", text: "1. 看门狗的原理是（ ）\nA. 监控温度\nB. 计数器" }],
  });
  assert.match(listHtml, /<li>看门狗的原理是（ ）<br\/>A\. 监控温度<br\/>B\. 计数器<\/li>/);
});

test("keeps assistant soft line breaks as Markdown paragraphs", () => {
  const html = renderMessage({ role: "assistant", content: [{ type: "text", text: "one\ntwo" }] });

  assert.match(html, /<p>one\ntwo<\/p>/);
  assert.doesNotMatch(html, /<br/);
});

test("renders lone carriage returns in a skill's arguments as line breaks", () => {
  const html = renderMessage({
    role: "user",
    content: COMPLETE_SKILL_EXPANSION.replace("src/main.ts", "src/main.ts\rsrc/app.ts"),
  });

  assert.match(html, /src\/main\.ts<br\/>src\/app\.ts/);
  assert.doesNotMatch(html, /\r/);
});

test("keeps attached images when restoring a compact command for editing", () => {
  const image = {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "QUJDRA==" },
  };
  const restored = replaceUserMessageText({
    role: "user",
    content: [{ type: "text", text: COMPLETE_SKILL_EXPANSION }, image],
  }, "/skill:review src/main.ts");

  assert.deepEqual(restored.content, [
    { type: "text", text: "/skill:review src/main.ts" },
    image,
  ]);
});

test("renders user-message images as fixed sent attachment buttons that open a larger preview", () => {
  const html = renderMessage({
    role: "user",
    content: [
      { type: "text", text: "inspect this" },
      { type: "image", data: "YWJj", mimeType: "image/png" },
    ],
    timestamp: Date.now(),
  });

  assert.match(html, /class="sent-attachments"/);
  assert.match(html, /<button[^>]+class="sent-attachment-image-button"[^>]*aria-label="Preview image"[^>]*>/);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,YWJj"/);
  assert.match(html, /inspect this/);
});

test("renders leading uploaded files as inline blue document links in the bubble", () => {
  const html = renderMessage({
    role: "user",
    content: "@大模型技术原理.pdf @处罚规定.docx 请查收这两份文件",
    timestamp: Date.now(),
  }, { cwd: "/project", onOpenFile() {} });

  assert.doesNotMatch(html, /class="sent-attachments"/);
  assert.equal(html.match(/class="uwork-user-file-link"/g)?.length, 2);
  assert.match(html, /大模型技术原理\.pdf/);
  assert.match(html, /处罚规定\.docx/);
  assert.match(html, /请查收这两份文件/);
  assert.doesNotMatch(html, /class="uwork-user-file-link"[^>]*title=/);
  assert.doesNotMatch(html, /uwork-user-mention-chips/);
});

test("hides pi's image-coordinate hints from the sent message", () => {
  const html = renderMessage({
    role: "user",
    content: "帮我看看这两张图\n\n[Image: original 1179x2556, displayed at 923x2000. Multiply coordinates by 1.28 to map to original image.]\n[Image: original 1179x2556, displayed at 923x2000. Multiply coordinates by 1.28 to map to original image.]",
    timestamp: Date.now(),
  });

  assert.match(html, /帮我看看这两张图/);
  assert.doesNotMatch(html, /Multiply coordinates|displayed at|Image: original/);
});

test("marks apply_patch returned failures as errors even when isError is unset", () => {
  const block = {
    type: "toolCall",
    toolCallId: "call-patch-1",
    toolName: "apply_patch",
    input: {
      input: "*** Begin Patch\n*** Update File: src/a.ts\n-old\n+new\n*** End Patch",
    },
  };
  const failed = {
    role: "toolResult",
    toolCallId: block.toolCallId,
    content: [{ type: "text", text: "apply_patch failed.\nRecovery: MUST read src/a.ts before retrying." }],
    details: {
      result: { appliedFiles: [], failures: [{ filePath: "src/a.ts", message: "context mismatch" }] },
    },
  };
  const html = renderMessage({
    role: "assistant",
    provider: "openai",
    model: "gpt-test",
    content: [block],
  }, { toolResults: new Map([[block.toolCallId, failed]]) });

  assert.match(html, /color:var\(--danger\)/);
  assert.match(html, /修改/);
  assert.doesNotMatch(html, /color:var\(--success\)/);
});

test("collapses a displayed custom message from its header alone", () => {
  const custom = (props) => renderMessage({
    role: "custom",
    customType: "extension",
    display: true,
    timestamp: Date.now(),
    ...props,
  });
  // The header is the card's first button and the only one holding the title.
  const header = (html) => html.slice(0, html.indexOf("</button>"));

  // The header is the toggle, so a message with no `details` can collapse too.
  const shown = custom({ content: [{ type: "text", text: "a message with no details" }] });
  assert.match(header(shown), /aria-expanded="true"/);
  assert.match(header(shown), />extension</);
  // The footer is for details only; it is not a second way to collapse.
  assert.doesNotMatch(shown, /Show details|Hide details/);

  // It starts expanded, as pi's TUI draws a displayed custom message in full.
  assert.match(shown, /a message with no details/);
  // A message with no text (images only) can collapse too.
  assert.match(header(custom({ content: [] })), /aria-expanded="true"/);

  // A message that does carry details keeps that button, for its details.
  assert.match(
    custom({ content: [{ type: "text", text: "a message with details" }], details: { files: ["a.ts"] } }),
    /Show details/,
  );
});

test("renders custom-message images as buttons that open a larger preview", () => {
  const html = renderMessage({
    role: "custom",
    customType: "extension",
    content: [{ type: "image", data: "YWJj", mimeType: "image/png" }],
    timestamp: Date.now(),
  });

  assert.match(html, /<button[^>]+aria-label="Preview image"[^>]*>/);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,YWJj"/);
});

test("shows tool-result images while the tool details stay collapsed", () => {
  const block = {
    type: "toolCall",
    toolCallId: "call-shot-1",
    toolName: "page_screenshot",
    input: { tabId: 7 },
  };
  const result = {
    role: "toolResult",
    toolCallId: block.toolCallId,
    content: [
      { type: "text", text: "captured-1280x720" },
      { type: "image", data: "YWJj", mimeType: "image/png" },
    ],
  };
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [block],
  }, { toolResults: new Map([[block.toolCallId, result]]) });

  assert.match(html, /<button[^>]+aria-label="Preview image"[^>]*>/);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,YWJj"/);
  assert.doesNotMatch(html, /captured-1280x720/);
  assert.doesNotMatch(html, /"tabId"/);
});

test("uses the unanswered truncation notice for an empty length reply", () => {
  // A nearly full context can clamp the output so far that nothing, not even
  // thinking, comes back; the notice must not blame thinking alone.
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [],
    stopReason: "length",
  });

  assert.match(html, /output limit was reached before an answer/i);
  assert.match(html, /nearly full context/i);
  assert.doesNotMatch(html, /follow-up/i);
});

function textOf(html) {
  return html.replace(/<[^>]+>/g, "").replace(/&quot;/g, "\"").replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
}

function codemodeCall(toolCallId, code) {
  return { type: "toolCall", toolCallId, toolName: "codemode", input: { code } };
}

function renderCodemode(block, result) {
  return renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [block],
  }, { toolResults: new Map(result ? [[block.toolCallId, result]] : []) });
}

const CODEMODE_SCRIPT = "// @options: {\"timeoutMs\": 5000}\nconst files = await tools.ls({ path: \".\" });\nreturn files.length;";

test("commands default to collapsed while streaming, grouped, failed or manually run", (t) => {
  const content = ["bash", "powershell", "shell"].map((toolName) => ({
    type: "toolCall", toolName, toolCallId: toolName, input: { command: "private-command", displaySummary: "检查文件" },
  }));
  content[0].rawInput = '{"command":"private-command';
  clearExpandedToolCalls();
  t.after(clearExpandedToolCalls);
  const toolResults = new Map(content.slice(1).map(({ toolCallId }, index) => [toolCallId, {
    role: "toolResult", toolCallId, toolName: toolCallId, isError: index === 0,
    content: [{ type: "text", text: "private-output" }],
  }]));
  const html = renderMessage({ role: "assistant", content }, { toolResults });
  assert.equal(html.match(/uwork-command-status/g)?.length, 3);
  assert.match(html, /正在执行命令/);
  assert.match(html, />执行<.*>检查文件</);
  assert.doesNotMatch(html, /正在检查文件/);
  assert.match(html, /失败/);
  const manual = renderMessage({ role: "bashExecution", command: "private-command", output: "private-output",
    truncated: true, fullOutputPath: "/tmp/output", exitCode: 0 }, { sessionId: "s" });
  assert.match(manual, />执行<.*>命令</);
  assert.equal((html + manual).match(/aria-expanded="false"/g)?.length, 4);
  assert.doesNotMatch(html + manual, /<pre|private-command|private-output/i);
});

test("a nested shell call uses the code label after completion", () => {
  const html = renderCodemode(codemodeCall("script", "await tools.bash({})"), {
    role: "toolResult", content: [{ type: "text", text: "done" }],
    details: { calls: [{ id: "script/1", name: "bash", args: "{}", status: "ok" }] },
  });
  assert.match(html, />代码<.*>运行代码</);
  assert.doesNotMatch(html, /执行命令|运行命令/);
});

test("expanded codemode shows the script and failure output under its activity", (t) => {
  const block = codemodeCall("script", CODEMODE_SCRIPT);
  setToolCallExpanded(block.toolCallId, true);
  t.after(clearExpandedToolCalls);
  const details = { calls: [{ id: "script/1", name: "ls", args: "{}", status: "ok" }] };
  const running = renderCodemode(block, { role: "toolResult", content: [], details });
  assert.match(running, /正在运行代码/);
  assert.doesNotMatch(running, /正在查看目录/);
  const failed = renderCodemode(block, { role: "toolResult", isError: true, details,
    content: [{ type: "text", text: "private-output" }] });
  assert.match(failed, /m6\.5 7-5.*>代码<.*失败/);
  const streaming = renderCodemode({ ...block, input: {}, rawInput: '{"code":"private-script' });
  assert.match(running, /aria-expanded="true".*<pre>.*@options/);
  assert.match(failed, /private-output/);
  assert.match(streaming, /private-script/);
});

test("labels an MCP call server/tool and indents a JSON result", (t) => {
  const block = {
    type: "toolCall",
    toolCallId: "call-mcp-1",
    toolName: "mcp__docs_v2__search",
    input: { query: "codemode" },
  };
  setToolCallExpanded(block.toolCallId, true);
  t.after(() => setToolCallExpanded(block.toolCallId, false));
  const html = renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [block],
  }, {
    toolResults: new Map([[block.toolCallId, {
      role: "toolResult",
      toolCallId: block.toolCallId,
      content: [{ type: "text", text: "{\"hits\":[{\"title\":\"Code mode\"}]}" }],
      details: { server: "docs.v2", tool: "search" },
    }]]),
  });
  const text = textOf(html);
  assert.match(text, /使用 docs\.v2/);
  assert.match(text, /\{\n {2}"hits": \[\n {4}\{\n {6}"title": "Code mode"/);
});

test("keeps the registered name where no result names the server and tool", (t) => {
  // Sanitizing maps docs.v2/search.pages and docs_v2/search_pages to one name, so it is not split.
  const block = { type: "toolCall", toolCallId: "call-mcp-running", toolName: "mcp__docs_v2__search_pages", input: {} };
  const running = textOf(renderMessage({
    role: "assistant",
    provider: "anthropic",
    model: "claude-test",
    content: [block],
  }, { toolResults: new Map() }));
  assert.match(running, /正在使用 docs_v2/);
  assert.doesNotMatch(running, /docs_v2\//);

  // A codemode script's calls carry only that name, which is also what the script calls.
  const script = codemodeCall("call-codemode-mcp", "await tools.mcp__docs_v2__search_pages({})");
  setToolCallExpanded(script.toolCallId, true);
  t.after(() => setToolCallExpanded(script.toolCallId, false));
  const html = renderCodemode(script, {
    role: "toolResult",
    toolCallId: script.toolCallId,
    content: [{ type: "text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" }],
    details: { calls: [{ id: "call-codemode-mcp/1", name: "mcp__docs_v2__search_pages", args: "{}", status: "ok" }] },
  });
  assert.match(textOf(html), /使用 docs_v2/);
  assert.match(html, /aria-expanded="true".*<pre>await tools.mcp__docs_v2__search_pages/);
});

test("collapses the compaction summary to its title and token count, as pi's TUI does (#1026)", () => {
  const summary = "## Goal\n\nShip the parser fix.\n\n<read-files>\nlib/read.ts\n</read-files>\n\n<modified-files>\nlib/changed.ts\n</modified-files>";
  const message = {
    role: "custom",
    customType: "compaction",
    content: summary,
    display: true,
    details: { tokensBefore: 123456, firstKeptEntryId: "kept0001" },
  };
  const html = renderMessage(message);

  assert.match(html, /<button type="button" aria-expanded="false" title="Expand"/);
  assert.match(html, /Conversation compacted/);
  assert.doesNotMatch(html, />\s*compaction\s*</);
  assert.match(html, /class="compaction-toggle"/);
  assert.match(renderMessage({ ...message, timestamp: 1700000000000 }), /class="compaction-time"/);
  assert.ok(html.includes(`Compacted from ${(123456).toLocaleString()} tokens`));
  assert.doesNotMatch(html, /Ship the parser fix|following summary|File context|lib\/read\.ts|lib\/changed\.ts/);
  assert.doesNotMatch(renderMessage({ ...message, details: undefined }), /Compacted from/);

  // What the toggle reveals.
  const details = renderToStaticMarkup(React.createElement(
    I18nProvider,
    null,
    React.createElement(CompactionSummaryDetails, { summary }),
  ));
  // The header already says it was compacted; the summary follows with no sentence restating that.
  assert.doesNotMatch(details, /following summary/);
  assert.match(details, /Ship the parser fix/);
  assert.match(details, /File context: 1 read, 1 modified/);
  assert.match(details, /lib\/read\.ts/);
  assert.match(details, /lib\/changed\.ts/);
});

// ── A tool card's patch: two columns where there is room, one where there is not ──

const EDIT_PATCH = `--- a/src/demo.ts
+++ b/src/demo.ts
@@ -10,3 +10,3 @@
 const keep = true;
-const value = "old";
+const value = "new";
done();
`;

const TWO_COLUMN_GRID = "grid-template-columns:minmax(0, 1fr) minmax(0, 1fr)";

function renderPatchFiles(files, layout) {
  return renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(PatchDiffFiles, { files, layout })),
  );
}

function countIn(haystack, needle) {
  return haystack.split(needle).length - 1;
}

// pi-hashline-edit-pro's insert/replace address lines by anchor and name no file (#1460).
test("a call that names no file is labelled with the one file its result's patch changed", () => {
  const block = { type: "toolCall", toolCallId: "call-insert-path", toolName: "insert", input: { anchor: "kqzmv", direction: "after", text: "x" } };
  const resultWith = (patch) => ({
    role: "toolResult",
    toolCallId: block.toolCallId,
    toolName: "insert",
    content: [{ type: "text", text: "Successfully inserted in src/demo.ts." }],
    details: { patch },
  });
  const render = (result) => renderMessage(
    { role: "assistant", provider: "anthropic", model: "claude-test", content: [block] },
    { toolResults: result ? new Map([[block.toolCallId, result]]) : new Map() },
  );

  const html = render(resultWith(EDIT_PATCH.replace("--- a/", "--- ").replace("+++ b/", "+++ ")));
  assert.match(html, />src\/demo\.ts</);
  assert.doesNotMatch(html, />kqzmv</);

  // No result yet, or a patch over two files: the first argument, as before.
  assert.match(render(undefined), />kqzmv</);
  const onePatch = (file) => `--- ${file}\n+++ ${file}\n@@ -1,1 +1,1 @@\n-old\n+new\n`;
  const twoFiles = onePatch("src/demo.ts") + onePatch("src/other.ts");
  assert.match(render(resultWith(twoFiles)), />kqzmv</);
});

test("a call's own path stays its label over its result's patch", () => {
  const block = { type: "toolCall", toolCallId: "call-edit-own-path", toolName: "edit", input: { path: "src/given.ts" } };
  const result = { role: "toolResult", toolCallId: block.toolCallId, toolName: "edit", content: [{ type: "text", text: "ok" }], details: { patch: EDIT_PATCH } };
  const html = renderMessage(
    { role: "assistant", provider: "anthropic", model: "claude-test", content: [block] },
    { toolResults: new Map([[block.toolCallId, result]]) },
  );
  assert.match(html, />src\/given\.ts</);
});

test("an edit card draws the applied patch in two columns while there is room", () => {
  const block = { type: "toolCall", toolCallId: "call-edit-columns", toolName: "edit", input: { path: "src/demo.ts" } };
  const result = {
    role: "toolResult",
    toolCallId: block.toolCallId,
    toolName: "edit",
    content: [{ type: "text", text: "ok" }],
    details: { patch: EDIT_PATCH },
  };
  setToolCallExpanded(block.toolCallId, true);
  try {
    const html = renderMessage(
      { role: "assistant", provider: "anthropic", model: "claude-test", content: [block] },
      { toolResults: new Map([[block.toolCallId, result]]) },
    );
    assert.ok(html.includes(TWO_COLUMN_GRID), "the card reaches the patch view");
    assert.ok(html.includes("const value = &quot;new&quot;;"));
  } finally {
    clearExpandedToolCalls();
  }
});

test("the same patch in one column: no line twice, the removed line above what replaces it", () => {
  const stacked = renderPatchFiles(parseUnifiedPatch(EDIT_PATCH), "stacked");

  assert.ok(!stacked.includes("grid-template-columns"), "nothing stands beside anything");
  assert.equal(countIn(stacked, "const keep = true;"), 1);
  assert.equal(countIn(stacked, "const value = &quot;old&quot;;"), 1);
  assert.equal(countIn(stacked, "const value = &quot;new&quot;;"), 1);
  assert.ok(stacked.indexOf("&quot;old&quot;;") < stacked.indexOf("&quot;new&quot;;"));

  // The two columns pay for themselves by printing every context line twice.
  const split = renderPatchFiles(parseUnifiedPatch(EDIT_PATCH), "split");
  assert.ok(split.includes(TWO_COLUMN_GRID));
  assert.equal(countIn(split, "const keep = true;"), 2);
});

test("one column names a file section by the file's own path, not by Before and After", () => {
  const files = parseUnifiedPatch(`--- a/one.ts
+++ b/one.ts
@@ -1 +1 @@
-a
+b
--- a/two.ts
+++ b/two.ts
@@ -1 +1 @@
-c
+d
`);
  const html = renderPatchFiles(files, "stacked");

  assert.ok(html.includes("b/one.ts"), "the first file names its section");
  assert.ok(html.includes("b/two.ts"), "the second file names its section");
  assert.ok(!html.includes(">Before<") && !html.includes(">After<"), "two labels over one column read as two columns");
});

test("the layout is the viewport's choice, taken once for both the patch input and the patch result", () => {
  const source = readFileSync(new URL("./MessageView.tsx", import.meta.url), "utf8");

  // The applied-patch card, a result's patch and a pending edit's preview all
  // render through SplitFilesView, so a phone never gets one of each.
  assert.match(source, /const layout: PatchDiffLayout = useIsMobile\(\) \? "stacked" : "split";/);
  assert.equal(countIn(source, "<SplitFilesView"), 3);
});

test("one column numbers a removed line by the old file and every other line by the new one", () => {
  const stacked = renderPatchFiles(parseUnifiedPatch(`--- a/src/demo.ts
+++ b/src/demo.ts
@@ -10,3 +10,4 @@
 const keep = true;
-const value = "old";
+const value = "new";
+const extra = 1;
 done();
@@ -30,1 +31,1 @@
-late
+LATE
`), "stacked");

  const gutter = [...stacked.matchAll(/width:42px[^>]*>(\d*)</g)].map((match) => match[1]);
  // done() is old line 12 but new line 13: the new file's number, as in the file viewer's gutter.
  assert.deepEqual(gutter, ["10", "11", "11", "12", "13", "30", "31"]);
  // The lines between the hunks stay marked, as in the two-column view.
  assert.equal(countIn(stacked, "⋯ 17 unchanged lines"), 1);
});

test("one column names a deleted file's section by its old path", () => {
  const html = renderPatchFiles(parseUnifiedPatch(`--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-bye
--- a/kept.ts
+++ b/kept.ts
@@ -1 +1 @@
-a
+b
`), "stacked");

  assert.ok(html.includes(">a/gone.ts<"));
  assert.ok(!html.includes("/dev/null"));
});

test("a read image the model saw as a placeholder says so under the card, collapsed or not", (t) => {
  const block = { type: "toolCall", toolCallId: "read-image-unsupported", toolName: "read", input: { path: "red.png" } };
  t.after(() => setToolCallExpanded(block.toolCallId, false));
  const message = { role: "assistant", provider: "fake", model: "text-only", content: [block] };
  // What pi 1.6's read tool returns for a model without image input.
  const result = {
    role: "toolResult",
    toolCallId: block.toolCallId,
    toolName: "read",
    content: [{ type: "text", text: "Read image file [image/png]" }, { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }],
    details: { imageUnsupportedByModel: "text-only" },
    isError: false,
  };
  const notice = "[text-only does not support images; it saw a placeholder instead]";
  for (const expanded of [false, true]) {
    setToolCallExpanded(block.toolCallId, expanded);
    const html = renderMessage(message, { toolResults: new Map([[block.toolCallId, result]]) });
    assert.ok(textOf(html).includes(notice), expanded ? "expanded" : "collapsed");
    assert.match(html, /<img/, "the image still shows");
  }

  setToolCallExpanded(block.toolCallId, true);
  const seen = renderMessage(message, { toolResults: new Map([[block.toolCallId, { ...result, details: undefined }]]) });
  assert.ok(!textOf(seen).includes("does not support images"), "a vision model's read has no notice");
});

test("readImageUnsupportedModel reads only a read result's model name", () => {
  assert.equal(readImageUnsupportedModel("read", { imageUnsupportedByModel: "m" }), "m");
  assert.equal(readImageUnsupportedModel("bash", { imageUnsupportedByModel: "m" }), null);
  assert.equal(readImageUnsupportedModel("read", { imageUnsupportedByModel: "" }), null);
  assert.equal(readImageUnsupportedModel("read", { imageUnsupportedByModel: 3 }), null);
  assert.equal(readImageUnsupportedModel("read", undefined), null);
});

test("a live explanation followed by a tool has no invisible reply controls between steps", () => {
  const message = { role: "assistant", content: [
    { type: "text", text: "Drawing the diagram" },
    { type: "toolCall", toolName: "read", toolCallId: "diagram-step", input: { path: "SKILL.md" } },
  ] };
  const live = renderMessage(message, { processMode: "live" });
  assert.match(live, /Drawing the diagram/);
  assert.match(live, /margin-bottom:2px/);
  assert.doesNotMatch(live, /min-height:26px|uwork-process-step-msg/);
  const final = renderMessage({ ...message, content: message.content.slice(0, 1) }, { isLastAssistant: true });
  assert.match(final, /min-height:26px/);
});

test("plan process rows use readable actions without temporary paths or redundant execution prefixes", () => {
  for (const [toolName, input, label] of [
    ["read", { path: ".tmp/plans/untitled/plan.md" }, "查看计划内容"],
    ["bash", { command: "echo ok", displaySummary: "核实问候步骤" }, "核实问候步骤"],
    ["plan", { action: "submit-review" }, "核对计划"],
  ]) {
    const block = { type: "toolCall", toolName, toolCallId: "step", input };
    const result = { role: "toolResult", toolName, toolCallId: "step", content: [] };
    const html = renderMessage({ role: "assistant", content: [block] }, {
      processMode: "folded", toolResults: new Map([["step", result]]),
    });
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /untitled\/plan.md|>更新计划</);
    assert.equal(html.includes(">执行<"), toolName === "bash");
  }
});


test("thinking row previews live reasoning and shows its duration once done", () => {
  const block = { type: "thinking", thinking: "示例进度\n第二行" };
  const render = b => renderMessage({ role: "assistant", content: [b] }, { isStreaming: true });
  const live = render(block);
  assert.match(live, />Thinking</);
  assert.match(live, /uwork-thinking-preview/);
  assert.match(live, /示例进度 第二行/);
  assert.doesNotMatch(live, /uwork-thinking-duration/);
  const finished = render({ ...block, finished: true });
  assert.doesNotMatch(finished, /正在思考|示例进度|uwork-thinking-preview/);
  assert.match(finished, />Thinking</);
  const dated = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(ThinkingBlock, { block: { ...block, finished: true }, duration: 7, blockIndex: 0 })));
  assert.match(dated, /uwork-thinking-duration/);
  assert.match(dated, /for 7s/);
  assert.doesNotMatch(dated, /示例进度/);
  const guessed = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(ThinkingBlock, { block: { ...block, finished: true }, duration: 65, durationEstimated: true, blockIndex: 0 })));
  assert.match(guessed, /about 1m 5s/);
  assert.equal(getThinkingPreview("first line\n" + "第四步".repeat(60)), "…" + "第四步".repeat(40));
});

test("running shell status stays fixed when output arrives", () => {
  const block = { type: "toolCall", toolName: "bash", toolCallId: "s", input: { command: "private-command" } };
  const toolResults = new Map([["s", { role: "toolResult", content: [{ type: "text", text: "a\n\x1b[32mb\x1b[0m" }] }]]);
  const render = clock => renderMessage({ role: "assistant", content: [block] }, { toolResults, toolClocks: new Map([["s", clock]]) });
  assert.match(render({ startedAt: 0 }), /正在执行命令/);
  assert.doesNotMatch(render({ startedAt: 0 }), /uwork-live-process-text|private-command|a b/);
  assert.doesNotMatch(render({ durationMs: 100 }), /uwork-live-process-text|a b|private-command/);
});

test("visible thoughts, prose, changes and failed calls break a tool run", () => {
  const results = new Map([["bad", { isError: true }]]);
  for (const toolName of ["edit", "write", "apply_patch"]) {
    assert.equal(canGroupTool({ type: "toolCall", toolName }, results), false);
  }
  for (const type of ["thinking", "text"]) assert.equal(canGroupTool({ type }, results), false);
  assert.equal(canGroupTool({ type: "toolCall", toolName: "bash", toolCallId: "bad" }, results), false);
  assert.equal(canGroupTool({ type: "toolCall", toolName: "read" }, results), true);
});

test("finished history folds progress, while interrupted turns and search hits show it", () => {
  const source = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
  const group = source.slice(source.indexOf("function formatProcessTime("), source.indexOf("function getFallbackTurnDurationMs")) +
    source.slice(source.indexOf("function ProcessDetailsGroup("), source.indexOf("/** Whether this page"));
  const js = ts.transpileModule(group, {
    fileName: "group.tsx", compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const Details = new Function("React", "ProcessDisclosure",
    "const { useState, useLayoutEffect, useRef } = React; const formatTurnDuration = String;" +
    js + "\nreturn ProcessDetailsGroup;")(React, ({ open, children }) => open ? children : null);
  const render = props => renderToStaticMarkup(React.createElement(Details, {
    t: key => key, messageCount: 18, toolCallCount: 30, durationMs: 383000, ...props,
  }, () => "生成预览，检查排版"));
  assert.match(render({ hasThinking: true }), /aria-expanded="false".*uwork-turn-worked-icon.*思考了 6m 23s/);
  assert.match(render({}), /uwork-turn-worked-icon.*用时 6m 23s/);
  assert.doesNotMatch(render({}), /思考了/);
  assert.doesNotMatch(render({}), /生成预览/);
  assert.match(render({ defaultExpanded: true }), /生成预览/);
  assert.match(render({ reveal: true }), /生成预览/);
  assert.equal(render({ live: "正在检查排版" }), "正在检查排版");
});

test("live and expanded history keep prose between independent collapsed groups", async () => {
  const source = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
  const steps = await jiti.import("@/lib/process-steps");
  const { getFinalAnswerViews } = await jiti.import("@/lib/turn-views");
  const helpers = source.slice(source.indexOf("function appendProcessRows("), source.indexOf("const StreamingReply =")) +
    source.slice(source.indexOf("function renderProcessRows("), source.indexOf("const NOTICE_MIN_HEIGHT_PX"));
  const js = ts.transpileModule(helpers, {
    fileName: "process.tsx", compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const { appendProcessRows, renderProcessRows } = new Function("React", "Fragment", "LiveProcessGroup", "steps",
    "const { canGroupTool, splitAssistantBlockMessage, processRuns, recoveredReads } = steps;\n" + js +
    "\nreturn { appendProcessRows, renderProcessRows };")(React, React.Fragment, LiveProcessGroup, steps);
  const text = text => ({ type: "text", text });
  const thought = { type: "thinking", thinking: "hidden detail" };
  const progress = [{ thought: true, render: () => "old reasoning" }];
  const liveHtml = () => renderToStaticMarkup(React.createElement(React.Fragment, null,
    ...renderProcessRows(progress, new Map(), undefined, true)));
  assert.match(liveHtml(), /正在思考/);
  for (const caption of ["设置太阳和月球", "验证小测验"]) {
    progress.push({ tool: { toolCallId: caption, toolName: "bash", input: { displaySummary: caption } }, render: () => "raw command" });
  }
  assert.match(liveHtml(), /验证小测验/);
  assert.doesNotMatch(liveHtml(), /正在思考|old reasoning|raw command|设置太阳和月球/);
  progress.push({ render: () => "下一段进度" });
  assert.match(liveHtml(), /已执行 2 条命令.*下一段进度/);
  const read = id => ({ type: "toolCall", toolCallId: id, toolName: "read", input: { path: id } });
  const message = { role: "assistant", content: [
    text("先检查模板"), thought, read("a"), thought, read("b"),
    text("已核对格式"), thought, read("c"), text("报告已完成"),
  ] };
  const { answer, process } = getFinalAnswerViews(new WeakMap(), message);
  const results = new Map(["a", "b", "c"].map(id => [id, { content: [] }]));
  assert.deepEqual(answer.content, [text("报告已完成")]);
  for (const live of [true, false]) {
    const rows = [];
    const render = (part, offset) => React.createElement(MessageView, {
      message: part, blockOffset: offset, processMode: "live", toolResults: results,
    });
    appendProcessRows(rows, live ? message : process, results, render, live);
    const html = renderToStaticMarkup(React.createElement(I18nProvider, null,
      ...renderProcessRows(rows, results, undefined, live), live ? null : render(answer, 0)));
    assert.match(html, /先检查模板.*2 个文件.*已核对格式.*1 个文件.*报告已完成/s);
    assert.equal(html.match(/报告已完成/g)?.length, 1);
    assert.equal(html.match(/uwork-live-process-group/g)?.length, 2);
    assert.doesNotMatch(html, /hidden detail|uwork-process-timeline/);
  }
});

test("a folded step keeps its useful command description while the next thought streams", () => {
  const tool = { type: "toolCall", toolName: "bash", toolCallId: "cmd-a", input: { displaySummary: "查看模板源码" } };
  const html = renderToStaticMarkup(React.createElement(LiveProcessGroup,
    { tools: [tool], results: new Map([["cmd-a", {}]]), active: true, current: true },
    () => assert.fail("details should remain collapsed")));
  assert.match(html, /aria-expanded="false".*uwork-shimmer-text.*查看模板源码/);
});

test("consecutive commands keep a fixed running label and count Codemode separately in first-use order", () => {
  const tools = ["bash", "read", "codemode", "codemode"].map((toolName, i) => ({
    type: "toolCall", toolName, toolCallId: String(i), input: { command: "raw-command" },
  }));
  const results = new Map(tools.map(tool => [tool.toolCallId, { content: [{ type: "text", text: "最新输出" }] }]));
  const render = clocks => renderToStaticMarkup(React.createElement(LiveProcessGroup,
    { tools, results, active: true, current: Boolean(clocks), clocks }, () => assert.fail("details mounted while closed")));
  const running = render(new Map([["3", { startedAt: 10 }]]));
  assert.match(running, /aria-expanded="false".*正在运行代码/);
  assert.doesNotMatch(running, /raw-command|最新输出|uwork-live-process-text/);
  assert.match(render(), />已执行 1 条命令，读取 1 个文件，运行代码 2 次/);
  const onlyCode = renderToStaticMarkup(React.createElement(LiveProcessGroup, { tools: tools.slice(2), results }, () => null));
  assert.match(onlyCode, />代码<.*>调用 2 次</);
  assert.doesNotMatch(onlyCode, /Codemode|×2/);
});

test("a generated local image waits for file verification without a duplicate inline preview", () => {
  const html = renderMessage({ role: "assistant", content: [{ type: "text", text: "![chart](chart.png)" }] }, {
    cwd: "/work", writtenFiles: [{ filePath: "/work/chart.png" }], onOpenFile() {},
  });
  assert.match(html, /uwork-file-cards/);
  assert.doesNotMatch(html, /<img |chart\.png\?type=read|>预览</);
});

test("running commands show a live clock and huge output starts bounded with a Show all control", (t) => {
  const id = "call-command-process-opt";
  const running = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(CommandStatus, { label: "make", running: true, codemode: false, id, clock: { startedAt: performance.now() - 1500 } })));
  assert.match(running, /正在执行命令/);
  assert.match(running, /uwork-shimmer-text/);
  assert.match(running, /\d+\.\ds/);
  setToolCallExpanded(id, true);
  t.after(() => setToolCallExpanded(id, false));
  const huge = "x".repeat(25_000);
  const finished = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(CommandStatus, { label: "make", running: false, id, output: huge })));
  assert.match(finished, /uwork-detail-more/);
  assert.match(finished, /Show all/);
  assert.ok(!finished.includes("x".repeat(20_001)));
  assert.ok(finished.length < 22_000);
});
