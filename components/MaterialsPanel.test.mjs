import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { MaterialsPanel, Cover } = await jiti.import("./MaterialsPanel.tsx");

test("document and project covers show real previews in place of placeholder sheets", () => {
  const file = (name) => ({
    id: "abc",
    path: "/work/" + name,
    name,
    modified: 9,
    size: 500,
    cwd: "/work",
    sources: [],
  });
  const cover = (name, movie) => renderToStaticMarkup(createElement(Cover, { file: file(name), movie }));
  assert.match(cover("实验.pdf"), /api\/materials\?cover=abc&amp;v=9/);
  assert.match(cover("实验.docx"), /<iframe.*cover=1/);
  assert.match(cover("demo.blend", file("demo.mp4")), /<video.*demo\.mp4/);
  assert.match(cover("demo.blend"), /mat-sheet/);
});
const { groupMaterials, filterMaterials, mergeMaterial, materialType } = await jiti.import("../lib/materials.ts");

test("materials uses the automation and plugin layout with search, filters, upload and grid by default", () => {
  const html = renderToStaticMarkup(createElement(MaterialsPanel, { onUse: () => {} }));
  assert.match(html, /automations-page scrollbar-subtle materials-page/);
  assert.match(html, /automations-container iwork-store-container/);
  for (const text of [
    "资料空间",
    "搜索资料或来源",
    "任务",
    "文档",
    "表格",
    "演示文稿",
    "图片",
    "网页",
    "创建",
    "收藏",
    "筛选与排序",
    "列表视图",
    "卡片视图",
  ])
    assert.ok(html.includes(text));
});

test("filter by name, source, type and favorites, preserving the full list and hiding removed files", () => {
  const items = new Map();
  const base = {
    id: "1",
    name: "Report 12.pdf",
    size: 200,
    modified: 1,
    favorite: true,
    hidden: false,
    uploaded: false,
    sources: [{ id: "a", title: "调研" }],
  };
  mergeMaterial(items, base);
  mergeMaterial(items, { ...base, sources: [{ id: "b", title: "编辑" }] });
  mergeMaterial(items, {
    ...base,
    id: "2",
    name: "report 2.mp4",
    sources: [],
    uploaded: true,
    favorite: false,
    modified: 2,
    size: 100,
  });
  mergeMaterial(items, { ...base, id: "3", name: "隐藏.png", hidden: true });
  const visible = filterMaterials([...items.values()], "", "全部", "", "最新修改");
  const tasks = groupMaterials(visible, true);
  assert.deepEqual([...tasks.keys()], ["a", "b"]);
  assert.equal(tasks.get("b").title, "编辑");
  assert.equal(tasks.get("a").files[0].id, "1");
  assert.equal(groupMaterials(visible, false).get("all").files.length, 2);
  const ids = (query = "", tab = "全部", kind = "", sort = "最新修改") =>
    filterMaterials([...items.values()], query, tab, kind, sort).map((f) => f.id);
  assert.deepEqual(ids("REPORT"), ["2", "1"]);
  assert.deepEqual(ids("编辑", "对话生成", "文档"), ["1"]);
  assert.deepEqual(ids("调研", "收藏"), ["1"]);
  assert.deepEqual(ids("", "我上传的", "音视频"), ["2"]);
  assert.deepEqual(ids("", "已隐藏"), ["3"]);
  assert.deepEqual(ids("", "全部", "", "大小"), ["1", "2"]);
  assert.deepEqual(ids("", "全部", "", "名称"), ["2", "1"]);
  assert.equal(materialType("scene.blend"), "设计与 3D");
  assert.equal(materialType("data.XLSX"), "表格");
  assert.equal(materialType("slides.pptx"), "演示文稿");
  assert.equal(materialType("report.html"), "网页");
});
