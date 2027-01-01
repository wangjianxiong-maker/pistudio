import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { TurnWrittenFiles, WrittenFileCard } = await jiti.import("./TurnWrittenFiles.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

function render(props) {
  return renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(TurnWrittenFiles, props)),
  );
}

function renderVerified({ files, onOpenFile }) {
  const meta = { size: 1024, mtime: new Date().toISOString() };
  return renderToStaticMarkup(React.createElement(I18nProvider, null, files.map(({ filePath }) =>
    React.createElement(WrittenFileCard, { key: filePath, filePath, meta, onOpenFile }))));
}

test("unverified files have no clickable card", () => {
  assert.doesNotMatch(render({ cwd: "/work", files: [{ filePath: "/work/missing.pdf" }] }), /button|missing/);
});

test("renders a button per file showing the basename without a path tooltip", () => {
  const html = renderVerified({
    files: [{ filePath: "/abs/out/report.html" }, { filePath: "/abs/out/data.json" }],
    onOpenFile() {},
  });
  assert.match(html, /<button/);
  assert.match(html, /report\.html/);
  assert.match(html, /data\.json/);
  assert.doesNotMatch(html, /title=|\/abs\/out\//);
});

test("only the final cards opt into colored language and document badges", async () => {
  const { ZCodeFileBadgeIcon } = await jiti.import("./ZCodeFileIcon.tsx");
  const files = ["app.ts", "report.docx", "notes.txt"].map(filePath => ({ filePath }));
  for (const { filePath } of files) {
    const inline = renderToStaticMarkup(React.createElement(ZCodeFileBadgeIcon, { fileName: filePath }));
    assert.match(inline, /class="catppuccin-file-icon"/);
    assert.match(inline, /mask:.*catppuccin/);
    assert.doesNotMatch(inline, /is-colored|fill="#/);
  }
  const cards = renderVerified({ files, onOpenFile() {} });
  assert.match(cards, /catppuccin-file-icon is-colored/);
  assert.equal(cards.match(/fill="#/g)?.length, 2);
});

test("renders nothing when no files were written", () => {
  assert.equal(render({ files: [], onOpenFile() {} }), "");
});

test("inline mentions need a matching modification time, explicit outputs do not", async () => {
  const { matchesTurn } = await jiti.import("./answer-files.ts");
  const { collectTurnDisplayFiles } = await jiti.import("@/lib/turn-written-files.ts");
  const files = collectTurnDisplayFiles([{ type: "toolCall", toolName: "bash", toolCallId: "a" }],
    new Map([["a", { isError: false }]]), '旧的 `会议纪要.docx`，新文件 `大模型介绍.pdf`\n:::zcode-file-citation{path="大模型介绍.pptx" purpose="output"}',
    "/work", { start: 10000, end: 30000 });
  const meta = ms => ({ size: 42, mtime: new Date(ms).toISOString() });
  assert.equal(files.length, 3);
  assert.equal(matchesTurn(files[0], meta(1000)), true);
  assert.equal(matchesTurn(files[1], meta(1000)), false);
  assert.equal(matchesTurn(files[2], meta(20000)), true);
  assert.equal(matchesTurn(files[1], meta(40000)), false);
});

test("verified outputs include uncommon formats without treating commands and examples as files", async () => {
  const { collectTurnDisplayFiles } = await jiti.import("@/lib/turn-written-files.ts");
  const calls = [{ type: "toolCall", toolName: "bash", toolCallId: "a" }];
  const results = new Map([["a", { isError: false }]]);
  const answer = "[音频](a.opus) [压缩包](files.zip) [模型](scene.glb) [表格](table.tsv) " +
    "`export.customformat` `make.py` `*.wav` `2.0` `https://example.org/a.mov`\n```sh\n`example.zip`\n```";
  const files = collectTurnDisplayFiles(calls, results, answer, "/work", { start: 10, end: 20 });
  assert.deepEqual(files.map(f => f.filePath), ["a.opus", "files.zip", "scene.glb", "table.tsv", "export.customformat"].map(p => "/work/" + p));
  assert.deepEqual(files.at(-1).modifiedDuring, [10, 20]);
});

test("proof screenshots, credentials, project references and intermediate files are not deliveries", async () => {
  const { collectTurnDisplayFiles } = await jiti.import("@/lib/turn-written-files.ts");
  const files = ["技能页预览/深色.png", "截图.png", "Screen Shot.png", "preview.png", "frames/003.png",
    "编辑器验证.png", "docs/agents/sessions.md", "admin-password.txt", "main.typ", "report.pdf", "poster.png", "report.md"];
  const result = collectTurnDisplayFiles([], new Map(), files.map(path => "[file](" + path + ")").join(" "),
    "/work", {start: 10000, end: 20000});
  assert.deepEqual(result.map(f => f.filePath), ["/work/report.pdf", "/work/poster.png", "/work/report.md"]);
  assert.ok(result.every(f => f.modifiedDuring));
  const explicit = collectTurnDisplayFiles([], undefined, '::zcode-file-citation{path="截图.png" purpose="output"}', "/work");
  assert.deepEqual(explicit, [{filePath:"/work/截图.png"}]);
});

test("video cards include all preview formats and downloadable video containers", async () => {
  const { VIDEO_EXT_TO_MIME } = await jiti.import("@/lib/file-types.ts");
  const { collectTurnDisplayFiles } = await jiti.import("@/lib/turn-written-files.ts");
  const { getFileTypeMeta } = await jiti.import("./ZCodeFileIcon.tsx");
  for (const ext of [...Object.keys(VIDEO_EXT_TO_MIME), "mkv", "avi", "MP4"]) {
    const name = "render." + ext;
    const files = collectTurnDisplayFiles([], undefined, "[视频](" + name + ")", "/work");
    assert.deepEqual(files, [{ filePath: "/work/" + name }]);
    assert.equal(getFileTypeMeta(name).categoryLabel, "视频");
    assert.ok(renderVerified({ files, onOpenFile() {} }).includes(name));
  }
});

test("cards and links share an in-flight check and recheck after deletion", async t => {
  const { checkAnswerFile } = await jiti.import("./answer-files.ts");
  const meta = { size: 0, mtime: new Date().toISOString() };
  const request = t.mock.method(globalThis, "fetch", async () => Response.json(meta));
  const check = () => checkAnswerFile("/work/文档.pdf", "/work");
  assert.deepEqual(await Promise.all([check(), check()]), [meta, meta]);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(await checkAnswerFile("/work2/文档.pdf", "/work"), null);
  assert.equal(request.mock.callCount(), 1);
  request.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  assert.equal(await check(), null);
  assert.equal(request.mock.callCount(), 2);
});
