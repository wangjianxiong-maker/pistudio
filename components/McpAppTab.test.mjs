import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./McpAppTab.tsx", import.meta.url), "utf8");
function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return source.slice(from, to);
}

// Run the tab's actual request handler against a simulated iframe transport.
function mount(server) {
  const frame = {};
  const messages = [];
  const links = [];
  const context = {
    server, documentViewer: server === "documents", widgetKey: server,
    iframeRef: { current: { contentWindow: frame } }, latestTabRef: { current: { server } },
    containerRef: { current: { getBoundingClientRect: () => ({ width: 600, height: 500 }), getClientRects: () => [{}] } },
    useRef: current => ({ current }), useState: () => [null, url => links.push(url)], useCallback: fn => fn,
    postToIframe: msg => messages.push(JSON.parse(JSON.stringify(msg))), readWidgetState: () => null,
    detectHostTheme: () => "light", navigator: { language: "zh-CN" }, process: { env: {} }, URL,
  };
  const script = [
    section("function isRecord(", "function detectHostTheme("),
    section("const FORWARDED_RPC_METHODS", "export function McpAppTab"),
    section("const fullPanelOnly =", "const iframeSrc ="),
    section("const buildHostContext =", "const flushToolNotifications ="),
    section("const replyResult =", "const detachEditor ="),
    "globalThis.receive = handleMessage; globalThis.context = buildHostContext;",
  ].join("\n");
  vm.runInNewContext(stripTypeScriptTypes(script), context);
  function send(method, params = {}, source = frame) {
    messages.length = 0;
    context.receive({ source, data: { jsonrpc: "2.0", id: 1, method, params } });
    return messages;
  }
  return { send, links, current: context.context };
}

test("Zotero setup switches from the preview to its full panel and stays there on resize", () => {
  const { send, current } = mount("zotero");
  const init = send("ui/initialize")[0].result.hostContext;
  assert.equal(init.displayMode, "inline");
  assert.deepEqual(init.availableDisplayModes, ["inline", "fullscreen"]);
  const [reply, change] = send("ui/request-display-mode", { mode: "fullscreen" });
  assert.equal(reply.result.mode, "fullscreen");
  assert.equal(change.method, "ui/notifications/host-context-changed");
  assert.equal(change.params.displayMode, "fullscreen");
  assert.equal(current().displayMode, "fullscreen");
  assert.equal(send("ui/request-display-mode", { mode: "fullscreen" }).length, 1);
  assert.equal(send("ui/request-display-mode", { mode: "inline" })[1].params.displayMode, "inline");
});

test("unrelated frames and unsupported modes cannot change the tab", () => {
  const { send, current } = mount("documents");
  assert.equal(send("ui/request-display-mode", { mode: "inline" }, {}).length, 0);
  for (const mode of ["inline", "pip"]) {
    assert.equal(send("ui/request-display-mode", { mode })[0].result.mode, "fullscreen");
    assert.equal(current().displayMode, "fullscreen");
  }
});

test("the official download link is offered without a popup gesture, non-web schemes are rejected", () => {
  const { send, links } = mount("zotero");
  const url = "https://www.zotero.org/download/";
  send("ui/open-link", { url });
  assert.equal(send("ui/open-link", { url: "file:///tmp/example" })[0].result.isError, true);
  assert.deepEqual(links, [url]);
});
