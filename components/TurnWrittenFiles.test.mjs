import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { TurnWrittenFiles } = await jiti.import("./TurnWrittenFiles.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

function render(props) {
  return renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(TurnWrittenFiles, props)),
  );
}

test("renders a button per file showing the basename and full path", () => {
  const html = render({
    files: [{ filePath: "/abs/out/report.html" }, { filePath: "/abs/out/data.json" }],
    onOpenFile() {},
  });
  assert.match(html, /<button/);
  assert.match(html, /report\.html/);
  assert.match(html, /data\.json/);
  assert.match(html, /title="\/abs\/out\/report\.html"/);
  assert.match(html, /title="\/abs\/out\/data\.json"/);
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
  const cards = render({ files, onOpenFile() {} });
  assert.match(cards, /catppuccin-file-icon is-colored/);
  assert.equal(cards.match(/fill="#/g)?.length, 2);
});

test("renders nothing when no files were written", () => {
  assert.equal(render({ files: [], onOpenFile() {} }), "");
});
