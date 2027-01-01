import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { progressInstructions } = await createJiti(import.meta.url).import("./progress-instructions.ts");

test("progress guidance appends once to user turns without adding transcript messages", () => {
  let beforeStart;
  progressInstructions({ on(name, fn) {
    if (name === "before_agent_start") beforeStart = fn;
  } });
  const turn = { messageType: "user", prompt: "检查报告", systemPrompt: "project instructions" };
  const result = beforeStart(turn);
  assert.deepEqual(Object.keys(result), ["systemPrompt"]);
  assert.ok(result.systemPrompt.startsWith(turn.systemPrompt + "\n\n"));
  assert.match(result.systemPrompt, /ordinary visible assistant text/);
  assert.match(result.systemPrompt, /Skip updates for simple requests/);
  assert.equal(beforeStart({ ...turn, ...result }), undefined);
  assert.equal(beforeStart({ ...turn, messageType: "custom" }), undefined);
});

test("resolve verified plugin references relative to each document without following escapes", async t => {
  const { mkdtemp, mkdir, writeFile, symlink, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { skillDocumentLinks } = await createJiti(import.meta.url).import("./skill-document-links.ts");
  const dir = await mkdtemp(join(tmpdir(), "pi-links-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "spreadsheets");
  const target = join(root, "scripts/README.md");
  await mkdir(join(root, "skills/xlsx/docs"), { recursive: true });
  await mkdir(join(root, "scripts"));
  await writeFile(target, "ok");
  await writeFile(join(dir, "outer"), "no");
  await symlink(join(dir, "outer"), join(root, "escape"));
  for (const [name, prefix] of [["SKILL.md", "../../"], ["docs/ref.md", "../../../"]]) {
    const file = join(root, "skills/xlsx", name);
    await writeFile(file, "");
    const link = "[launcher](" + prefix + "scripts/README.md)";
    const links = text => skillDocumentLinks(file, text, [root]);
    assert.ok(links(link).includes(target));
    assert.equal(links("[x](" + prefix + "escape) [x](https://example.org) [x](missing) [x](" + target + ")"), "");
    assert.equal(links("\x60" + link + "\x60\n~~~\n" + link + "\n~~~"), "");
  }
});
