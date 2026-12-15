import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { modelIconChanges, modelIconKey, resolveCustomIcon } from "./model-icons.ts";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { readProviderIcons, writeProviderIcons } = await jiti.import("../lib/provider-icons-store.ts");

test("model icons round-trip independently and clearing one restores the provider", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-model-icons-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = modelIconKey("relay", "abc/fast");
  const b = modelIconKey("relay", "slow");
  assert.notEqual(a, modelIconKey("relay/abc", "fast"));
  writeProviderIcons({ relay: "symbol:google", [a]: "symbol:qwen", [b]: "https://example.com/b.png" }, dir);
  const icons = readProviderIcons(dir);
  assert.equal(resolveCustomIcon(icons, "relay", "abc/fast"), "symbol:qwen");
  assert.equal(resolveCustomIcon(icons, "relay", "slow"), "https://example.com/b.png");
  assert.equal(resolveCustomIcon(icons, "relay"), "symbol:google");
  assert.equal(resolveCustomIcon(icons, "other", "abc/fast"), undefined);
  delete icons[a];
  writeProviderIcons(icons, dir);
  assert.equal(resolveCustomIcon(readProviderIcons(dir), "relay", "abc/fast"), "symbol:google");
});

test("saved model icons follow provider and model renames, swaps and deletions", () => {
  const config = (provider, ids) => ({ providers: { [provider]: { models: ids.map((id) => ({ id })) } } });
  const saved = config("relay", ["a", "b", "c"]);
  const a = modelIconKey("relay", "a"), b = modelIconKey("relay", "b");
  const icons = { [a]: "symbol:qwen", [b]: "symbol:kimi", relay: "symbol:google" };
  const source = (_, index) => ({ providerId: "relay", modelId: saved.providers.relay.models[index].id });
  assert.equal(modelIconChanges(saved, saved, icons, source).size, 0);
  assert.deepEqual(modelIconChanges(saved, config("relay", ["b", "a"]), icons, source), new Map([[a, icons[b]], [b, icons[a]]]));
  assert.deepEqual(modelIconChanges(saved, config("new", ["fast"]), icons, source), new Map([
    [a, null], [b, null], [modelIconKey("new", "fast"), icons[a]],
  ]));
});
