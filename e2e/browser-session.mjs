// Run with node --experimental-strip-types after playwright install --only-shell chromium.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createJiti } from "jiti";
const { BrowserSession } = await createJiti(import.meta.url).import(
  "../lib/browser-session.ts",
);
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html;charset=utf-8" });
  res.end(
    `<title>Browser fixture</title><body style="height:2400px;margin:0"><input style="width:250px;height:50px" aria-label="Name"><button onclick="document.querySelector('p').innerText = document.querySelector('input').value">Submit</button><p>${"z".repeat(350)}</p><input type=password value='hidden-secret'><a href='/second'>Next</a><b>${req.url}</b><i>${req.headers.cookie || "fresh"}</i><script>document.cookie='fixture=yes'</script>`,
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const a = new BrowserSession(() => true),
  b = new BrowserSession(() => true);
const start = Date.now();
try {
  for (const session of [a, b]) {
    const { ticket } = session.issue();
    assert.equal(session.begin("invalid"), false);
    assert.equal(session.begin(ticket), true);
    assert.equal(session.begin(ticket), false);
    const snapshot = (await session.model({ action: "goto", url })).data;
    assert.match(snapshot.text, /fresh/);
    assert.ok(!JSON.stringify(snapshot).includes("hidden-secret"));
  }
  console.log("two isolated sessions", Date.now() - start, "ms");
  const before = (await a.model({ action: "snapshot" })).data;
  const view = () => a.panel({ action: "view" });
  await view();
  await new Promise((r) => setTimeout(r, 350));
  let state = await view();
  assert.ok(state.image.length > 1000);
  const input = (action, params = {}) =>
    a.panel({ action, tab: state.tab, epoch: state.epoch, ...params });
  await assert.rejects(input("pointer", { x: 50, y: 20 }), /接管/);
  state = await input("take");
  let finished = false;
  const pending = a
    .model({ action: "goto", url: url + "must-not-replay" })
    .then((v) => {
      finished = true;
      return v;
    });
  await input("pointer", { x: 50, y: 20 });
  await input("insert", { text: "中文接管" });
  assert.equal(finished, false);
  await input("give");
  const refreshed = (await pending).data;
  assert.equal(refreshed.url, url);
  assert.equal(refreshed.elements[0].value, "中文接管");
  await assert.rejects(
    a.model({ action: "click", ref: before.elements[1].ref }),
    /失效/,
  );
  const clicked = await a.model({
    action: "click",
    ref: refreshed.elements[1].ref,
  });
  assert.match(clicked.data.text, /中文接管/);
  state = await input("take");
  state = await input("open", { url: url + "second" });
  assert.equal(state.tabs.length, 2);
  state = await input("goto", { url: url + "third" });
  state = await input("back");
  assert.equal(state.url, url + "second");
  state = await input("forward");
  assert.equal(state.url, url + "third");
  state = await input("reload");
  state = await input("switch", {
    target: state.tabs.find((t) => !t.active).id,
  });
  assert.equal(state.url, url);
  state = await input("close");
  assert.equal(state.tabs.length, 1);
  const waiting = a.model({ action: "snapshot" });
  a.end();
  await assert.rejects(waiting);
  await assert.rejects(a.model({ action: "snapshot" }));
  console.log(
    "live frame, takeover, Chinese input, stale ref, navigation, cancellation passed",
  );
  const c = new BrowserSession(() => true);
  try {
    const { ticket } = c.issue();
    assert.ok(c.begin(ticket));
    const opened = (await c.model({ action: "goto", url })).data;
    await c.panel({ action: "view" });
    await new Promise((r) => setTimeout(r, 350));
    let frame = await c.panel({ action: "view" });
    assert.ok(frame.image?.length > 1000);
    const control = (action, data = {}) =>
      c.panel({ action, tab: frame.tab, epoch: frame.epoch, ...data });
    const waiting = c.model({ action: "wait", ms: 1300 });
    await new Promise((r) => setTimeout(r, 700));
    const started = Date.now();
    const during = await c.panel({ action: "view" });
    assert.ok(Date.now() - started < 400, "viewing does not wait behind the model action");
    assert.ok(during.image?.length > 1000);
    const taking = control("take");
    // The pending human takeover stops new model calls before it reaches the queue.
    assert.equal((await c.panel({ action: "view" })).manual, true);
    let clicked = false;
    let clickedData;
    const nextClick = Promise.resolve().then(async () => {
      await waiting;
      clickedData = await c.model({
        action: "click",
        ref: opened.elements[1].ref,
      });
      clicked = true;
      return clickedData;
    });
    await taking;
    frame = await c.panel({ action: "view" });
    assert.equal(frame.manual, true);
    assert.equal(clicked, false, "new AI click waits for handback");
    await control("pointer", { x: 50, y: 20 });
    await control("insert", { text: "中文接管" });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(clicked, false, "manual input does not release AI");
    await control("give");
    const resumed = await nextClick;
    assert.equal(resumed.data.note.includes("用户已交还控制"), true);
    assert.ok(resumed.data.elements.some((e) => e.value === "中文接管"));
    assert.equal(
      resumed.data.text.includes("中文接管"),
      false,
      "blocked click did not submit the page",
    );
    const submitted = await c.model({
      action: "click",
      ref: resumed.data.elements.find((e) => e.role === "button").ref,
    });
    assert.ok(submitted.data.text.includes("中文接管"));
    const resized = await c.panel({
      action: "resize",
      width: 800,
      height: 500,
    });
    assert.equal(resized.width, 800);
    assert.equal(resized.height, 500);
    console.log(
      "takeover blocks queued AI click, handback refreshes, resize passed",
    );
  } finally {
    await c.close();
  }
} finally {
  await a.close();
  await b.close();
  server.close();
}
