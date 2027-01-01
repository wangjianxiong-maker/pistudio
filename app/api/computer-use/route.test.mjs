import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { POST } = await jiti.import("./route.ts");
const { POST: login } = await jiti.import("../web-auth/route.ts");
const { proxy } = await jiti.import("../../../proxy.ts");
const root = "https://192.0.2.1";
let cookie = "";
function request(body, { native = false, origin = root, path = "computer-use", site = root } = {}) {
  const json = JSON.stringify(body);
  return new NextRequest(site + "/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(json)),
      host: new URL(site).host,
      ...(native ? {} : { origin }),
      cookie,
    },
    body: json,
  });
}
function post(body, options) {
  const req = request(body, options),
    gate = proxy(req);
  return gate.status === 200 ? POST(req) : gate;
}
test("remote Mac requires Web login, HTTPS, one-time pairing and a separate device proof", async (t) => {
  const original = process.env.PI_STUDIO_PASSWORD;
  t.after(() => {
    if (original === undefined) delete process.env.PI_STUDIO_PASSWORD;
    else process.env.PI_STUDIO_PASSWORD = original;
  });
  delete process.env.PI_STUDIO_PASSWORD;
  assert.equal((await post({ action: "code" })).status, 403);
  const password = randomBytes(32).toString("hex");
  process.env.PI_STUDIO_PASSWORD = password;
  assert.equal((await post({ action: "code" })).status, 401);
  const result = await login(request({ password }, { native: true, path: "web-auth" }));
  assert.equal(result.status, 200);
  cookie = result.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (await post({ action: "code" }, { site: "http://192.0.2.1", origin: "http://192.0.2.1" })).status,
    403,
  );
  assert.equal((await post({ action: "start" })).status, 403);
  const { code } = await (await post({ action: "code" })).json();
  assert.ok(code);
  const proof = randomBytes(32).toString("base64"),
    pair = { action: "pair", code, proof };
  assert.equal((await post(pair, { native: true })).status, 200);
  assert.equal((await post(pair, { native: true })).status, 409);
  assert.equal((await post({ action: "poll", proof: "invalid" }, { native: true })).status, 403);
  const wait = post({ action: "poll", proof, ax: true, screen: false, name: "Test Mac" }, { native: true });
  await new Promise((resolve) => setImmediate(resolve));
  const status = await (await post({ action: "status" })).json();
  assert.equal(status.name, "Test Mac");
  assert.equal(status.remote, true);
  assert.equal(status.authorized, false);
  assert.equal((await post({ action: "revoke" })).status, 200);
  assert.equal((await (await wait).json()).action, "quit");
  assert.equal((await post({ action: "poll", proof }, { native: true })).status, 403);
});
