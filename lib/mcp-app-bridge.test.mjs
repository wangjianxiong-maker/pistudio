import assert from "node:assert/strict";
import test from "node:test";
import { adaptDocumentAsset, McpAppTransportBridge } from "./mcp-app-bridge.ts";

test("panel requests share the session transport without delivering their replies to the SDK", async () => {
  const sent = [];
  const listeners = new Set();
  const deliver = (message) => { for (const listener of listeners) listener(message); };
  const transport = {
    async send(message) { sent.push(message); },
    onClose() { return () => {}; },
    onMessage(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const bridge = new McpAppTransportBridge("editor", transport);
  const sdkMessages = [];
  transport.onMessage((message) => sdkMessages.push(message));
  await transport.send({ id: 1, method: "tools/list" });
  const discovery = { id: 1, result: { tools: [
    { name: "open_editor", _meta: { ui: { resourceUri: "ui://editor/panel" } } },
    { name: "poll", _meta: { ui: { visibility: ["app"] } } },
  ] } };
  deliver(discovery);
  assert.equal(bridge.findTool("mcp__editor__open_editor").resourceUri, "ui://editor/panel");
  assert.equal(bridge.findTool("open_editor"), null);
  await assert.rejects(bridge.callJsonRpc("tools/call", { name: "other" }));
  const abort = new AbortController();
  const poll = bridge.callJsonRpc("tools/call", { name: "poll" }, { signal: abort.signal });
  const pollId = sent.at(-1).id;
  const read = bridge.callJsonRpc("resources/read", { uri: "ui://editor/panel" });
  deliver({ id: sent.at(-1).id, result: { contents: [] } });
  assert.deepEqual(await read, { contents: [] });
  abort.abort();
  await assert.rejects(poll, /aborted/i);
  assert.equal(sent.at(-1).params.requestId, pollId);
  deliver({ id: pollId, result: {} });
  assert.deepEqual(sdkMessages, [discovery]);
});

test('only the spreadsheet reader assets are adapted for opaque-origin workers', () => {
  const bundle = 'new Worker(globalThis.__officeXlsxWorkerUrl,{type:"module"})';
  const worker = 'new URL("duke_sheets_wasm_bg.wasm",import.meta.url)';
  assert.equal(adaptDocumentAsset('ui://spreadsheets/assets/bundle-0.txt', bundle),
    'new Worker(globalThis.__officeXlsxWorkerUrl)');
  assert.equal(adaptDocumentAsset('ui://spreadsheets/assets/xlsx-worker.js', worker),
    'new URL("duke_sheets_wasm_bg.wasm",self.location.href)');
  assert.equal(adaptDocumentAsset('ui://spreadsheets/file/abc/0', worker), worker);
  assert.equal(adaptDocumentAsset('ui://presentations/assets/bundle-0.txt', bundle), bundle);
});

test('PDF worker loads as a self-contained script without modifying document bytes', () => {
  const worker = 'var base=import.meta.url;globalThis.pdfjsWorker={WorkerMessageHandler};export{WorkerMessageHandler};';
  assert.equal(adaptDocumentAsset('ui://pdf/assets/pdf-worker.js', worker),
    'var base=self.location.href;globalThis.pdfjsWorker={WorkerMessageHandler};');
  assert.equal(adaptDocumentAsset('ui://pdf/assets/bundle-0.txt', 'create({port:new Worker(e,{type:"module"})})'),
    'create({port:new Worker(e)})');
  assert.equal(adaptDocumentAsset('ui://pdf/file/1', worker), worker);
});

test('only Excalidraw can request its own diagram IDs', async () => {
  const sent = [];
  const makeBridge = server => new McpAppTransportBridge(server, {
    async send(message) { sent.push(message); },
    onMessage() { return () => {}; },
    onClose() { return () => {}; },
  });
  const uri = 'excalidraw://document/test-1';
  const bridge = makeBridge('excalidraw');
  await assert.rejects(makeBridge('pdf').callJsonRpc('resources/read', { uri }));
  await assert.rejects(bridge.callJsonRpc('resources/read', { uri: uri + '/..' }));
  assert.equal(sent.length, 0);
  const controller = new AbortController();
  const read = bridge.callJsonRpc('resources/read', { uri }, { signal: controller.signal });
  assert.equal(sent[0].params.uri, uri);
  controller.abort();
  await assert.rejects(read, /aborted/i);
});


test("document import can open the copy only through an explicitly app-visible opener", async () => {
  for (const server of ["pdf", "documents", "presentations", "spreadsheets", "other"]) {
    let receive;
    const sent = [];
    const transport = {
      async send(message) { sent.push(message); },
      onClose() { return () => {}; },
      onMessage(listener) { receive = listener; return () => {}; },
    };
    const bridge = new McpAppTransportBridge(server, transport);
    await transport.send({ id: 1, method: "tools/list" });
    receive({ id: 1, result: { tools: [
      { name: "open_document", _meta: { ui: { visibility: ["model", "app"] } } },
      { name: "read_document", _meta: { ui: { visibility: ["model"] } } },
    ] } });
    await assert.rejects(bridge.callJsonRpc("tools/call", { name: "read_document" }), /not exposed/);
    const opened = bridge.callJsonRpc("tools/call", { name: "open_document" });
    if (server === "other") await assert.rejects(opened, /not exposed/);
    else {
      receive({ id: sent.at(-1).id, result: { ok: true } });
      assert.deepEqual(await opened, { ok: true });
    }
  }
});

test('Word fits pages to the canvas padding without changing document margins or other viewers', () => {
  const css = '.docx-scroll {\n  padding: 16px;\n} section.office-docx { padding: 16px; }';
  const js = 'var other=16;var pad=16,view=(0,A.forwardRef)(function(){return (size.width-pad*2)/page.width})';
  assert.equal(adaptDocumentAsset('ui://documents/assets/panel.css', css), css.replace('16px', '4px'));
  assert.equal(adaptDocumentAsset('ui://documents/assets/bundle-0.txt', js), js.replace('pad=16', 'pad=4'));
  assert.equal(adaptDocumentAsset('ui://documents/file/abc/0', js), js);
  assert.equal(adaptDocumentAsset('ui://pdf/assets/panel.css', css), css);
});
