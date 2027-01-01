import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const { sessionOutput, readSessionOutput, outputAutoOpen } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./session-output.ts");
const request = folder => ({ role: "custom", customType: "plan-context", display: false,
  content: `[PLAN MODE] Entered plan mode.\n\nRequirement: 需求${folder}\nPlan manifest file: /work/.tmp/plans/${folder}/plan.md` });
const register = { role: "toolResult", toolName: "plan", details: { action: "register-doc", fileName: "design.md" } };
const user = { role: "user", content: "/skill:docx 整理" };

test("lists old and current plans by topic and actual registered path, newest first", () => {
  const data = sessionOutput([request("a"), register, register, user, request("b"), register], "/work");
  assert.deepEqual(data.plans.map(p => [p.label, p.path]), [
    ["需求b", "/work/.tmp/plans/b/design.md"], ["需求a", "/work/.tmp/plans/a/design.md"],
  ]);
  assert.deepEqual(data.files, []);
});

test("deduplicates outputs and skills, ignores failed writes and separates plan documents", () => {
  const call = (id, path, toolName = "write") => ({ type: "toolCall", toolName, toolCallId: id, input: { path } });
  const data = sessionOutput([user, { role: "assistant", content: [call("a", "a.md"), call("b", "b.md"), call("c", "/skills/docx/SKILL.md", "read")] },
    { role: "toolResult", toolCallId: "a", toolName: "write" },
    { role: "toolResult", toolCallId: "b", toolName: "write", isError: true },
    { role: "toolResult", toolName: "mcp__s__open", details: { server: "s", tool: "open" } },
    { role: "assistant", content: [{ type: "text", text: "[文件](a.md) [计划](/work/.tmp/plans/old/plan.md)" }] },
  ], "/work");
  assert.deepEqual(data.files, ["/work/a.md"]);
  assert.deepEqual(data.skills, ["docx"]);
  assert.deepEqual(data.connections, ["s"]);
  assert.equal(data.plans[0].path, "/work/.tmp/plans/old/plan.md");
});

test("a rendered video in the final answer is verified against the turn, not every frame", () => {
  const data = sessionOutput([
    { ...user, timestamp: 10000 },
    { role: "assistant", content: [{ type: "toolCall", toolName: "bash", toolCallId: "render" }] },
    { role: "toolResult", toolCallId: "render", toolName: "bash" },
    { role: "assistant", timestamp: 30000, content: [{ type: "text", text: "**`daguanlou.mp4`**（位于 `/work/`）\n`frames/` 和 `animate.py`" }] },
  ], "/work");
  assert.deepEqual(data.files, ["/work/daguanlou.mp4"]);
  for (const path of data.files) assert.deepEqual(data.candidates.get(path)[0].modifiedDuring, [10000, 30000]);
});

test("a project updated in another render is listed once, excluding changes between turns", async t => {
  const turn = start => [
    { ...user, timestamp: start },
    { role: "assistant", content: [{ type: "toolCall", toolName: "bash", toolCallId: "render" }] },
    { role: "toolResult", toolCallId: "render", toolName: "bash" },
    { role: "assistant", timestamp: start + 5000, content: [{ type: "text", text: "`scene.blend`" }] },
  ];
  const messages = [...turn(10000), ...turn(30000)];
  let modified;
  t.mock.method(globalThis, "fetch", async url => url.startsWith("/api/sessions/")
    ? Response.json({ context: { messages, hasMore: false } })
    : Response.json({ size: 42, mtime: new Date(modified).toISOString() }));
  for (modified of [12000, 22000, 33000]) {
    const output = await readSessionOutput("id", "/work", null, new AbortController().signal);
    assert.deepEqual(output.files, modified === 22000 ? [] : ["/work/scene.blend"]);
  }
});

test("keeps the selected branch and joins a plan across pages", async t => {
  const signal = new AbortController().signal;
  const pages = [];
  t.mock.method(globalThis, "fetch", async (path, opts) => {
    const params = new URL(path, "http://localhost").searchParams;
    assert.equal(opts.signal, signal);
    assert.equal(params.get("leafId"), "branch");
    const cursor = params.get("before");
    pages.push(cursor);
    return Response.json({ context: { hasMore: !cursor, oldestEntryId: "first", messages: cursor ? [request("a")] : [register] } });
  });
  const data = await readSessionOutput("id", "/work", "branch", signal);
  assert.deepEqual(pages, [null, "first"]);
  assert.equal(data.plans[0].label, "需求a");
});

test("only new documents auto-open, never the summary", () => {
  const base = { topic: "", plans: [], files: [], skills: [], connections: [] };
  const first = outputAutoOpen(null, base);
  assert.deepEqual(first.seen.docs, []);
  assert.equal(first.plan, null);
  assert.equal(first.file, null);
  const loadedPlan = outputAutoOpen(null, { ...base, plans: [{ path: "/work/.tmp/plans/a/design.md", label: "需求", name: "design.md" }] });
  assert.ok(!("openSummary" in loadedPlan));
  assert.equal(loadedPlan.plan, null, "an old plan never opens the document by itself");
  const planOnly = outputAutoOpen(first.seen, {
    ...base,
    topic: "需求", plans: [{ path: "/work/.tmp/plans/a/design.md", label: "需求", name: "design.md" }],
  });
  assert.ok(!("openSummary" in planOnly));
  assert.equal(planOnly.plan, "/work/.tmp/plans/a/design.md");
  const file = outputAutoOpen(planOnly.seen, { ...base, files: ["/work/report.docx"], skills: ["docx"] });
  assert.ok(!("openSummary" in file));
  assert.equal(file.plan, null);
  assert.equal(file.file, "/work/report.docx");
  const unchanged = outputAutoOpen(file.seen, { ...base, files: ["/work/report.docx"], skills: ["docx"] });
  assert.equal(unchanged.file, null);
  const samePlan = outputAutoOpen(planOnly.seen, {
    ...base,
    plans: [{ path: "/work/.tmp/plans/a/design.md", label: "需求", name: "design.md" }],
  });
  assert.equal(samePlan.plan, null);
  const metadata = outputAutoOpen(first.seen, { ...base, topic: "新主题", skills: ["docx"], connections: ["documents"] });
  assert.deepEqual(metadata, first);
});
