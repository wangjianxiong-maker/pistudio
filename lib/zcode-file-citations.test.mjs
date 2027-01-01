import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  encodeCitationHref,
  extractZCodeFileCitations,
  normalizeZCodeFileCitations,
} = await jiti.import("./zcode-file-citations.ts");
const { resolveLocalFileLink } = await jiti.import("./file-links.ts");
const { collectTurnDisplayFiles } = await jiti.import("./turn-written-files.ts");

test("normalizeZCodeFileCitations rewrites output citation with CJK path into clickable markdown link", () => {
  const input =
    '交付文件：::zcode-file-citation{path="/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53/AI产品市场分析报告.docx" purpose="output"} (生成脚本 `generate.js`)';
  const normalized = normalizeZCodeFileCitations(input);

  assert.equal(
    normalized,
    "交付文件：[AI产品市场分析报告.docx](file:///Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53/AI%E4%BA%A7%E5%93%81%E5%B8%82%E5%9C%BA%E5%88%86%E6%9E%90%E6%8A%A5%E5%91%8A.docx) (生成脚本 `generate.js`)",
  );

  const match = normalized.match(/\[[^\]]+\]\(([^)]+)\)/);
  assert.ok(match);
  const resolved = resolveLocalFileLink(match[1], "/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53");
  assert.deepEqual(resolved, {
    path: "/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53/AI产品市场分析报告.docx",
    target: undefined,
  });
});

test("normalizeZCodeFileCitations handles page/slide/sheet locators, spaces, single colon, and bracket labels", () => {
  const doc = normalizeZCodeFileCitations(
    '::zcode-file-citation{path="/tmp/my report (v2).docx" purpose="source" artifact_kind="document" page_number=4}',
  );
  assert.equal(doc, "[my report (v2).docx · 第 4 页](file:///tmp/my%20report%20%28v2%29.docx#page=4)");
  const docHref = doc.slice(doc.indexOf("](") + 2, -1);
  assert.deepEqual(resolveLocalFileLink(docHref, "/tmp"), {
    path: "/tmp/my report (v2).docx",
    target: { page: 4, lines: undefined },
  });

  const deck = normalizeZCodeFileCitations(
    ':zcode-file-citation{path="/tmp/deck.pptx" purpose="source" artifact_kind="presentation" slide_number=3 label="ARR by segment chart"}',
  );
  assert.equal(
    deck,
    "[deck.pptx · 第 3 页 · ARR by segment chart](file:///tmp/deck.pptx#page=3)",
  );

  const sheet = normalizeZCodeFileCitations(
    '::zcode-file-citation{path="/tmp/book.xlsx" purpose="source" artifact_kind="workbook" sheet="Revenue Model" range="C27"}',
  );
  assert.equal(sheet, "[book.xlsx · Revenue Model!C27](file:///tmp/book.xlsx)");

  const customLabel = normalizeZCodeFileCitations(
    '::zcode-file-citation[市场报告]{path="reports/summary.pdf" purpose="output"}',
  );
  assert.equal(customLabel, "[市场报告](reports/summary.pdf)");
});

test("normalizeZCodeFileCitations leaves inline code and fenced code blocks untouched", () => {
  const md = [
    "示例：`::zcode-file-citation{path=\"/tmp/in-code.docx\" purpose=\"output\"}`",
    "",
    "```text",
    "::zcode-file-citation{path=\"/tmp/in-fence.docx\" purpose=\"output\"}",
    "```",
    "",
    "真实引用：::zcode-file-citation{path=\"/tmp/real.docx\" purpose=\"output\"}",
  ].join("\n");

  const citations = extractZCodeFileCitations(md);
  assert.deepEqual(
    citations.map((c) => c.path),
    ["/tmp/real.docx"],
  );

  const normalized = normalizeZCodeFileCitations(md);
  assert.ok(normalized.includes('`::zcode-file-citation{path="/tmp/in-code.docx" purpose="output"}`'));
  assert.ok(normalized.includes('::zcode-file-citation{path="/tmp/in-fence.docx" purpose="output"}'));
  assert.ok(normalized.includes("真实引用：[real.docx](file:///tmp/real.docx)"));
});

test("encodeCitationHref round-trips Windows paths through resolveLocalFileLink", () => {
  const href = encodeCitationHref("C:\\Users\\Alice\\My Report.docx", 2);
  assert.equal(href, "file:///C:/Users/Alice/My%20Report.docx#page=2");
  assert.deepEqual(resolveLocalFileLink(href, "C:\\Users\\Alice"), {
    path: "C:/Users/Alice/My Report.docx",
    target: { page: 2, lines: undefined },
  });
});

test("collectTurnDisplayFiles surfaces output zcode-file-citation and ignores source citations and glob patterns", () => {
  const cwd = "/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53";
  const answer =
    '参考 ::zcode-file-citation{path="/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53/input.docx" purpose="source"}，' +
    '交付文件：::zcode-file-citation{path="/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53/AI产品市场分析报告.docx" purpose="output"} ' +
    "(生成脚本 `generate.js`，配图 `*.png` 同目录)";
  const content = [
    { type: "toolCall", toolCallId: "t1", toolName: "bash", input: { command: "node generate.js" } },
  ];
  const toolResults = new Map([
    ["t1", { role: "toolResult", toolCallId: "t1", toolName: "bash", content: [{ type: "text", text: "ok" }], isError: false }],
  ]);

  const files = collectTurnDisplayFiles(content, toolResults, answer, cwd);
  assert.deepEqual(files, [
    { filePath: "/Users/wangjianxiong/.pi/workspace/20261211-144106-1aaf53/AI产品市场分析报告.docx" },
  ]);
});

test("three-colon output citations resolve once and skip examples", () => {
  const directive = ':::zcode-file-citation{path="大模型介绍.pptx" purpose="output"}';
  const text = `${directive}\n\n\`${directive}\`\n\n\`\`\`md\n${directive}\n[example](example.pdf)\n\`\`\``;
  assert.deepEqual(extractZCodeFileCitations(text).map(item => item.path), ["大模型介绍.pptx"]);
  assert.ok(!normalizeZCodeFileCitations(text).split("\n")[0].includes("zcode-file-citation"));
  assert.deepEqual(collectTurnDisplayFiles([], new Map(), text, "/work", {}), [{ filePath: "/work/大模型介绍.pptx" }]);
});

test("only the white paper and its preview are delivered, even when helpers still exist", () => {
  const paths = ["generate_diagrams.py", "generate.js", "fix_toc_numbers.py", "build.sh", "draft.docx", "fig.png"];
  const calls = paths.map(path => ({ type: "toolCall", toolName: "write", toolCallId: path, input: { path } }));
  const results = new Map(paths.map(path => [path, { isError: false }]));
  const collect = text => collectTurnDisplayFiles(calls, results, text, "/work", { start: 10, end: 20 }).map(f => f.filePath);
  assert.deepEqual(collect('::zcode-file-citation{path="白皮书.docx" purpose="output"}\n::zcode-file-citation{path="白皮书（预览）.pdf" purpose="output"}\n[脚本](generate.js)'),
    ["/work/白皮书.docx", "/work/白皮书（预览）.pdf"]);
  assert.deepEqual(collect("处理完毕"), []);
  assert.deepEqual(collect('::zcode-file-citation{path="build.sh" purpose="output"}'), ["/work/build.sh"]);
});
