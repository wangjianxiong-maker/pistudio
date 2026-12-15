import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { parseLeadingUserMentions, pluginInvocationDisplay } = await jiti.import("./user-message-mentions.ts");
const { collectTurnDisplayFiles } = await jiti.import("./turn-written-files.ts");

test("parses leading skill, plugin, command, and file mention tokens", () => {
  const res = parseLeadingUserMentions(
    '[使用插件：Documents] /skill:docx /compact @reports/周报.docx @"docs/my file.pdf" 帮我生成一份周报',
  );
  assert.deepEqual(res.tokens, [
    { kind: "plugin", label: "Documents", raw: "[使用插件：Documents]" },
    { kind: "skill", label: "docx", raw: "/skill:docx" },
    { kind: "command", label: "compact", raw: "/compact" },
    { kind: "file", label: "周报.docx", raw: "@reports/周报.docx", filePath: "reports/周报.docx" },
    { kind: "file", label: "my file.pdf", raw: '@"docs/my file.pdf"', filePath: "docs/my file.pdf" },
  ]);
  assert.equal(res.rest, "帮我生成一份周报");
});

test("leaves plain text and ordinary @handle untouched", () => {
  assert.deepEqual(parseLeadingUserMentions("你好，帮我查一下"), {
    tokens: [],
    rest: "你好，帮我查一下",
  });
  assert.deepEqual(parseLeadingUserMentions("@alice 请看下"), {
    tokens: [],
    rest: "@alice 请看下",
  });
});

test("collectTurnDisplayFiles collects MCP open_document and markdown local links alongside writes", () => {
  const content = [
    { type: "toolCall", toolCallId: "1", toolName: "write", input: { file_path: "script.py" } },
    { type: "toolCall", toolCallId: "2", toolName: "mcp__documents__open_document", input: { path: "文档自动化流程优化项目周报.docx" } },
  ];
  const toolResults = new Map([
    ["1", { role: "toolResult", toolCallId: "1", content: [{ type: "text", text: "ok" }] }],
    ["2", { role: "toolResult", toolCallId: "2", content: [{ type: "text", text: "ok" }] }],
  ]);
  const answerText = "已生成 [文档自动化流程优化项目周报.docx](文档自动化流程优化项目周报.docx) 和 [图表](out/chart.png) 以及 [外部链接](https://example.com/a.pdf)";
  const files = collectTurnDisplayFiles(content, toolResults, answerText, "/workspace");
  assert.deepEqual(
    files.map((f) => f.filePath),
    [
      "/workspace/script.py",
      "/workspace/文档自动化流程优化项目周报.docx",
      "/workspace/out/chart.png",
    ],
  );
});

test("restores a plugin chip from either the command or its complete saved expansion", () => {
  const plugin = { displayName: "PhotoCraft", commands: ["open"], patterns: [
    { command: "open", before: "Use the editor. Input `", after: "` may be a file." },
  ] };
  const expected = { label: "PhotoCraft", command: "open", args: "画一个图" };
  assert.deepEqual(pluginInvocationDisplay("/open 画一个图", [plugin]), expected);
  assert.deepEqual(pluginInvocationDisplay("Use the editor. Input `画一个图` may be a file.\n", [plugin]), expected);
  assert.equal(pluginInvocationDisplay("Use the editor. Input `画一个图`", [plugin]), null);
  assert.equal(pluginInvocationDisplay("/open 画一个图", [plugin, { ...plugin, displayName: "Other" }]), null);
});

test("an expanded skill belongs to its installed plugin only when its source is inside that plugin", () => {
  const plugin = { displayName: "Word文档", commands: [], skills: ["docx"], installPath: "/plugins/documents", patterns: [] };
  const expanded = (directory) => `<skill name="docx" location="${directory}/skills/docx/SKILL.md">\nReferences are relative to ${directory}/skills/docx.\n\nInstructions\n</skill>\n\n做一个文档`;
  assert.deepEqual(pluginInvocationDisplay(expanded(plugin.installPath), [plugin]), {
    label: "Word文档", command: "skill:docx", args: "做一个文档",
  });
  assert.equal(pluginInvocationDisplay(expanded("/plugins/documents-other"), [plugin]), null);
});
