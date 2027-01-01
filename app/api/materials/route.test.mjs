import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "pi-materials-")));
const agent = join(root, "agent");
const sessions = join(agent, "sessions", "project");
fs.mkdirSync(sessions, { recursive: true });
const previous = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agent;
test.after(() => {
  if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
});
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { GET, POST } = await jiti.import("./route.ts");
const { POST: upload, GET: download } = await jiti.import("../files/[...path]/route.ts");
const { NextRequest } = await jiti.import("next/server");
const { encodeFilePathForApi } = await jiti.import("../../../lib/file-paths.ts");
const { buildAtMentionsText } = await jiti.import("../../../lib/file-fuzzy.ts");
const { invalidateSessionListCache } = await jiti.import("../../../lib/session-reader.ts");
const url = "http://localhost/api/materials";
const post = (action, ids, value) =>
  POST(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, ids, value }),
    }),
  );
async function list() {
  const result = await (await GET(new Request(url))).json();
  assert.equal(result.errors, 0);
  return result.items;
}
function fileRequest(path, type, body) {
  const encoded = encodeFilePathForApi(path);
  return (body ? upload : download)(
    new NextRequest(`http://localhost/api/files/${encoded}?type=${type}&conflict=error`, {
      method: body ? "POST" : "GET",
      headers: { host: "localhost" },
      body,
    }),
    { params: Promise.resolve({ path: encoded.split("/").map(decodeURIComponent) }) },
  );
}

test("upload, conflicts, metadata persistence, download, hide and reference checks", async () => {
  const { directory } = await (await post("upload")).json();
  assert.equal(directory, join(agent, "materials-files"));
  const name = "测试 资料.txt";
  const form = new FormData();
  form.append("files", new File(["hello"], name));
  form.append("paths", name);
  assert.equal((await fileRequest(directory, "upload", form)).status, 200);
  assert.equal((await fileRequest(directory, "upload", form)).status, 409);
  const file = (await list()).find((f) => f.name === name);
  assert.ok(file.uploaded);
  assert.equal(await (await fileRequest(file.path, "download")).text(), "hello");
  const { paths } = await (await post("resolve", [file.id])).json();
  assert.equal(buildAtMentionsText(paths.map((path) => ({ path, isDir: false }))), `@"${file.path}" `);
  for (const key of ["favorite", "hidden"]) {
    for (const value of [true, false]) {
      assert.ok((await post(key, [file.id], value)).ok);
      assert.equal((await list()).find((item) => item.id === file.id)[key], value);
      assert.equal(fs.readFileSync(file.path, "utf8"), "hello");
    }
  }
  assert.equal((await post("resolve", [file.path])).status, 400);
  fs.unlinkSync(file.path);
  assert.equal((await post("resolve", [file.id])).status, 404);
  assert.equal((await GET(new Request(url + "?offset=-1"))).status, 400);
});

test("active branch includes earlier outputs, excludes helpers and escaped links, tracks multiple sources", async () => {
  const cwd = join(root, "workspace");
  fs.mkdirSync(join(cwd, "other"), { recursive: true });
  for (const name of [
    "report.pdf",
    "other/report.pdf",
    "helper.py",
    "source.ts",
    "export.py",
    "more.txt",
    "log.json",
  ])
    fs.writeFileSync(join(cwd, name), "data");
  fs.writeFileSync(join(root, "private.pdf"), "private");
  if (process.platform !== "win32") fs.symlinkSync(join(root, "private.pdf"), join(cwd, "escaped.pdf"));
  const timestamp = new Date().toISOString();
  function save(id, answer) {
    const entries = [
      { type: "session", version: 3, timestamp, id, cwd },
      {
        type: "message",
        id: "1",
        parentId: null,
        timestamp,
        message: { role: "user", content: "写报告", timestamp: Date.now() },
      },
      {
        type: "message",
        id: "2",
        parentId: "1",
        timestamp,
        message: { role: "assistant", content: [{ type: "text", text: answer }], timestamp: Date.now() },
      },
      {
        type: "compaction",
        id: "3",
        parentId: "2",
        timestamp,
        summary: "已压缩",
        firstKeptEntryId: "2",
        tokensBefore: 100,
      },
      {
        type: "message",
        id: "4",
        parentId: "3",
        timestamp,
        message: { role: "user", content: "下一步", timestamp: Date.now() },
      },
    ];
    fs.writeFileSync(join(sessions, `${id}.jsonl`), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
    invalidateSessionListCache();
  }
  save(
    "a",
    "[报告](report.pdf) [另一个](other/report.pdf) [辅助](helper.py) [源文件](source.ts) [日志](log.json) [链接](escaped.pdf) [外部](../private.pdf)",
  );
  save("b", '[重复](report.pdf) ::zcode-file-citation{path="export.py" purpose="output"}');
  globalThis.__piAllowedRootsCache = undefined;
  const items = await list();
  assert.deepEqual(items.map((item) => item.name).sort(), ["export.py", "report.pdf", "report.pdf"]);
  assert.equal(items.find((item) => item.path === join(cwd, "report.pdf")).sources.length, 2);
  save("b", "[更新](more.txt)");
  const updated = await list();
  assert.deepEqual(updated.map((item) => item.name).sort(), ["more.txt", "report.pdf", "report.pdf"]);
  assert.equal((await post("resolve", [items.find((item) => item.name === "export.py").id])).ok, false);
  fs.unlinkSync(join(sessions, "b.jsonl"));
  invalidateSessionListCache();
  assert.equal((await list()).length, 2);
  assert.equal((await post("resolve", [updated.find((item) => item.name === "more.txt").id])).ok, false);
  assert.equal(
    (
      await post(
        "resolve",
        items.filter((item) => item.name === "report.pdf").map((item) => item.id),
      )
    ).ok,
    true,
  );
});
