import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { ControlDevice, ControlHub } = await jiti.import(
  "./computer-control.ts",
);
const status = { protocol: 2, ax: true, screen: true, name: "Test Mac" };

test("Cua tickets are single-use, session-bound and revoked on stop", () => {
  const hub = new ControlHub();
  let enabled = true;
  const ticket = hub.cua.issue("main", () => enabled);
  assert.equal(hub.cua.current("main"), undefined);
  assert.equal(hub.cua.begin("other", ticket), false);
  assert.equal(hub.cua.begin("main", "copied marker"), false);
  assert.equal(hub.cua.begin("main", ticket), true);
  assert.equal(hub.cua.begin("main", ticket), false);
  const { signal } = hub.cua.current("main");
  hub.cua.stop("main", "old ticket");
  hub.stop("other");
  assert.equal(signal.aborted, false);
  enabled = false;
  assert.equal(hub.cua.current("main"), undefined);
  hub.stop("main");
  assert.equal(signal.aborted, true);
  assert.equal(hub.cua.begin("main", ticket), false);
  assert.throws(() => hub.cua.issue("main", () => false));
});

test("pairing codes expire, have a retry budget and cannot be reused", (t) => {
  const hub = new ControlHub(),
    proof = "x".repeat(44);
  const expired = hub.issueCode();
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 120001);
  assert.throws(() => hub.pair(expired, proof));
  clock.mock.restore();
  const bad = hub.issueCode();
  for (let n = 0; n < 5; n++) assert.throws(() => hub.pair("wrong", proof));
  assert.throws(() => hub.pair(bad, proof));
  const code = hub.issueCode();
  hub.pair(code, proof);
  assert.throws(() => hub.pair(code, proof));
  const remote = hub.remote;
  assert.notEqual(remote.proofHash, proof);
  hub.revoke();
  assert.equal(hub.remote, undefined);
});
async function approved(allowed = () => true) {
  const device = new ControlDevice("mock", false);
  const first = device.poll(status);
  const approval = device.authorize("session", allowed);
  const { action, id, lease } = await first;
  assert.equal(action, "authorize");
  const poll = device.poll({
    ...status,
    id,
    lease,
    result: { authorized: true },
  });
  const ticket = await approval;
  return { device, lease, poll, ticket };
}
test("only the approved session and explicitly selected turn may observe, input ends on abort", async () => {
  const { device, lease, poll, ticket } = await approved();
  assert.equal(device.begin("other", true), false);
  await assert.rejects(device.execute("session", { action: "observe" }));
  assert.equal(device.begin("session", true, ticket), true);
  await assert.rejects(device.execute("other", { action: "observe" }));
  await assert.rejects(device.execute("session", { action: "shell" }));
  const observe = device.execute("session", { action: "observe" }),
    msg = await poll;
  assert.equal(msg.lease, lease);
  const next = device.poll({
    ...status,
    lease,
    id: msg.id,
    result: { observation: "one" },
  });
  assert.deepEqual(await observe, { observation: "one" });
  const cancel = new AbortController();
  const click = device.execute(
    "session",
    { action: "click", observation: "one" },
    cancel.signal,
  );
  assert.equal((await next).action, "click");
  cancel.abort();
  await assert.rejects(click);
  assert.equal((await device.poll({ ...status, lease })).action, "stop");
  await assert.rejects(device.execute("session", { action: "click" }));
});
test("missing reply never repeats an input, even if a helper polls again", async () => {
  const { device, lease, poll, ticket } = await approved();
  device.begin("session", true, ticket);
  const click = device.execute("session", { action: "click" });
  await poll;
  assert.equal((await device.poll({ ...status, lease })).action, "stop");
  await assert.rejects(click);
});
test("disable, idle expiration, denied permissions and normal prompts cancel access", async (t) => {
  let enabled = true;
  const a = await approved(() => enabled);
  enabled = false;
  assert.equal(a.device.begin("session", true, a.ticket), false);
  await a.poll;
  const b = await approved();
  assert.equal(b.device.begin("session", false), false);
  await b.poll;
  const c = await approved();
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 301000);
  assert.equal(c.device.begin("session", true, c.ticket), false);
  await c.poll;
  const d = new ControlDevice("mock", false);
  const first = d.poll({ ...status, ax: false });
  await assert.rejects(d.authorize("session", () => true));
  d.close();
  await first;
});

test("a copied marker cannot activate an authorized turn without its request ticket", async () => {
  const { device, poll } = await approved();
  assert.equal(device.begin("session", true, undefined), false);
  await assert.rejects(device.execute("session", { action: "listApps" }));
  await poll;
  device.close();
});
test("a window-only helper cannot silently grant cross-app control", async () => {
  const device = new ControlDevice("legacy", false);
  const pending = device.poll({ ax: true, screen: true });
  await assert.rejects(
    device.authorize("session", () => true),
    /更新/,
  );
  device.close();
  await pending;
});
