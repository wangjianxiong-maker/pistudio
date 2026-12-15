import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const chatWindow = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const chatInput = await readFile(new URL("./ChatInput.tsx", import.meta.url), "utf8");
const globalsCss = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

const constant = (name) => Number(chatWindow.match(new RegExp(`const ${name} = (\\d+);`))[1]);

test("the composer's column centres in the transcript's box, its scrollbar gutter included (#1991)", () => {
  // The transcript: a scroll container with a stable gutter and no side
  // padding of its own, the minimap beside it, 16px padding inside it, and
  // the column centred in what is left.
  // The transcript's scroll container reserves the gutter in globals.css, and
  // carries no padding or border of its own: border box less content box is the
  // gutter alone, so the column centres in what the gutter leaves.
  assert.match(globalsCss, /scrollbar-gutter: stable;/);
  assert.match(chatWindow, /const CHAT_COLUMN_PADDING = 16;/);
  assert.match(chatWindow, /padding: `0 \$\{CHAT_COLUMN_PADDING\}px`/);

  // The composer still adds the measured gutter to its right padding.
  assert.match(chatInput, /--chat-scrollbar/);
});
