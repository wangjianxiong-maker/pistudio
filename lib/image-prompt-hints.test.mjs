import test from "node:test";
import assert from "node:assert/strict";
import { stripImagePromptHints } from "./image-prompt-hints.ts";

test("strips appended image resize and conversion hints from user text", () => {
  const text = "@辞职信.docx 帮我看看这两张图\n\n[Image: original 1179x2556, displayed at 923x2000. Multiply coordinates by 1.28 to map to original image.]\n[Image converted from image/heic to image/png.]";
  assert.equal(stripImagePromptHints(text), "@辞职信.docx 帮我看看这两张图");
});

test("keeps the user's own text and image-free lines intact", () => {
  assert.equal(stripImagePromptHints("普通内容\n\n第二段"), "普通内容\n\n第二段");
  assert.equal(stripImagePromptHints(""), "");
  assert.equal(stripImagePromptHints("\n\n[Image: original 10x20, displayed at 5x10. Multiply coordinates by 2.00 to map to original image.]"), "");
});
