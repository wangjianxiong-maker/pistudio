import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { POST } = await jiti.import("./route.ts");
const { browserHub, BrowserSession } = await jiti.import(
  "../../../lib/browser-session.ts",
);
const origin = "http://127.0.0.1:30141";
function call(payload, headers = {}) {
  const body = JSON.stringify(payload);
  return POST(
    new Request(origin + "/api/browser-use", {
      method: "POST",
      body,
      headers: {
        origin,
        host: new URL(origin).host,
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
        ...headers,
      },
    }),
  );
}

test("external origins and forwarded requests cannot open a browser", async () => {
  const req = { action: "issue", session: "example" };
  for (const headers of [
    { origin: "https://example.com" },
    { "x-forwarded-for": "192.0.2.2" },
    { forwarded: "for=192.0.2.2" },
    { host: "example.org", origin: "http://example.org" },
  ]) {
    assert.equal((await call(req, headers)).status, 403);
  }
});

test("a browser requires both the right session and panel key, plus an admitted turn", async (t) => {
  let allowed = true;
  const live = new BrowserSession(() => allowed);
  browserHub.sessions.set("test-browser", live);
  t.after(() => browserHub.remove("test-browser"));
  let frames = 0;
  live.control.view = async () => ({ revision: ++frames });
  const { ticket, key } = live.issue();
  const req = { session: "test-browser", action: "view", key };
  assert.equal((await call(req)).status, 409);
  assert.ok(live.begin(ticket));
  assert.equal(live.begin(ticket), false);
  assert.equal((await call({ ...req, session: "other" })).status, 410);
  assert.equal((await call({ ...req, key: ticket })).status, 410);
  assert.equal((await call(req)).status, 200);
  assert.equal((await call({ ...req, action: "pointer" })).status, 409);
  assert.equal((await call({ ...req, action: "take" })).status, 200);
  assert.equal((await call({ ...req, action: "evaluate" })).status, 409);
  allowed = false;
  assert.equal((await call(req)).status, 409);
  assert.equal(frames, 2);
  assert.equal((await call({ ...req, action: "dispose" })).status, 200);
  assert.equal((await call(req)).status, 410);
});

test("an unused ticket expires even for a writable main session", async (t) => {
  const live = new BrowserSession(() => true);
  t.after(() => live.close());
  const { ticket } = live.issue();
  const future = Date.now() + 61000;
  t.mock.method(Date, "now", () => future);
  assert.equal(live.begin(ticket), false);
});
