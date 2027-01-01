import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { createJiti } from "jiti";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith("/office-home.css")) return nextLoad(url, context);
    return { format: "module", shortCircuit: true, source: "export {};" };
  },
});
const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { OfficeSuggestions, taskBatches } = await jiti.import("./OfficeSuggestions.tsx");

test("each batch offers three distinct prompts that work without attachments", () => {
  const titles = new Set();
  for (const batch of taskBatches) {
    assert.equal(batch.length, 3);
    for (const [title, prompt, Icon] of batch) {
      assert.ok(!titles.has(title));
      titles.add(title);
      assert.doesNotMatch(prompt, /上传|附件|我提供的|根据现有材料|请填写|\{\{/);
      assert.match(renderToStaticMarkup(createElement(Icon)), /<svg/);
    }
  }
});

test("desktop and mobile show short choices and keep full prompts out of the initial view", () => {
  for (const mobile of [false, true]) {
    const html = renderToStaticMarkup(createElement(OfficeSuggestions, { mobile, onPick: assert.fail }));
    assert.match(html, /换一批/);
    assert.equal(html.match(/office-suggestion-label/g)?.length, 3);
    for (const [title, prompt] of taskBatches[0]) {
      assert.ok(html.includes(title));
      assert.ok(!html.includes(prompt));
    }
  }
});
