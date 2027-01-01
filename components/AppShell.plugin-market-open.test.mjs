import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");

function callbackBody(name, nextName) {
  const start = source.indexOf(`const ${name} = useCallback`);
  const end = source.indexOf(`\n  const ${nextName}`, start);
  assert.notEqual(start, -1, `${name} callback not found`);
  assert.notEqual(end, -1, `${nextName} callback not found after ${name}`);
  return source.slice(start, end);
}

function mountComposer() {
  const callbacks = [
    callbackBody("handleComposerReady", "selectComposerApp"),
    callbackBody("handleOpenSidePanePlugin", "selectPanelTab"),
  ].join("\n");
  const added = [];
  const connected = [];
  const state = { pluginTabs: [], activeFileTabId: null, rightPanelOpen: false };
  const context = vm.createContext({
    useCallback: (callback) => callback,
    pendingPanelPlugin: { current: null },
    pendingNewSessionPlugin: { current: null },
    openSidePanePluginRef: { current: null },
    ensurePanelSession: { current: null },
    chatInputRef: { current: { addPluginToken: (plugin, fromPanel) => added.push([plugin.id, fromPanel]) } },
    selectedSessionRef: { current: null },
    activeNewSessionDraftKeyRef: { current: null },
    sessionKeyRef: { current: 3 },
    RIGHT_PANEL_PLUGIN_TAB_PREFIX: "plugin:",
    connectPanel: (server, ensureSession) => connected.push([server, ensureSession]),
    setOpeningPanel() {},
    setPluginTabs: (value) => { state.pluginTabs = typeof value === "function" ? value(state.pluginTabs) : value; },
    setActiveFileTabId: (value) => { state.activeFileTabId = value; },
    setRightPanelOpen: (value) => { state.rightPanelOpen = value; },
  });
  vm.runInContext(stripTypeScriptTypes(`${callbacks}
    globalThis.api = { handleComposerReady, handleOpenSidePanePlugin };
  `), context);
  context.openSidePanePluginRef.current = context.api.handleOpenSidePanePlugin;
  return { context, added, connected, state };
}

test("opening a material does not start a task or stage a composer insertion", () => {
  const page = source.slice(source.indexOf("<MaterialsPanel"), source.indexOf(") : pluginMarketViewOpen ? ("));
  assert.match(page, /onSource=\{openSessionInPage\}/);
  assert.doesNotMatch(page, /onUse=|openDefaultDirectoryForNewSession|startNewSessionIn/);
  assert.doesNotMatch(callbackBody("handleComposerReady", "selectComposerApp"), /pendingMaterials/);
});

test("a plugin opened from the market waits for the new task's composer, never the old chat's", () => {
  const { context, added, state } = mountComposer();
  const plugin = {
    id: "writer", name: "writer", displayName: "Writer", description: "",
    hasUi: true, skills: [], commands: [], mcpServers: [],
  };
  // The market click: the sidebar has not reported its new task yet.
  context.pendingNewSessionPlugin.current = { plugin, draftId: null };
  context.selectedSessionRef.current = { id: "old-session" };
  context.activeNewSessionDraftKeyRef.current = "new:old:/work";
  context.api.handleComposerReady(context.chatInputRef.current, async () => "old-session");
  assert.deepEqual(added, []);
  assert.equal(state.pluginTabs.length, 0);

  // The sidebar's new session reaches the shell and the fresh composer mounts.
  context.pendingNewSessionPlugin.current.draftId = "draft-1";
  context.selectedSessionRef.current = null;
  context.activeNewSessionDraftKeyRef.current = "new:draft-1:/work";
  context.api.handleComposerReady(context.chatInputRef.current, async () => "draft-1");
  assert.deepEqual(added, [["writer", true]]);
  assert.equal(state.activeFileTabId, "plugin:writer");
  assert.equal(state.rightPanelOpen, true);
  assert.equal(state.pluginTabs.length, 1);
  assert.equal(state.pluginTabs[0].id, "writer");
  assert.equal(context.pendingNewSessionPlugin.current, null);
});

test("computer control attaches once to the requested draft without opening a side panel", () => {
  const { context, added, connected, state } = mountComposer();
  const plugin = { id: "computer-use", hasUi: false, mcpServers: [] };
  context.pendingNewSessionPlugin.current = { plugin, draftId: "target" };
  const ready = () => context.api.handleComposerReady(context.chatInputRef.current, async () => null);
  context.activeNewSessionDraftKeyRef.current = "new:old:/work";
  ready();
  assert.deepEqual(added, []);
  context.activeNewSessionDraftKeyRef.current = "new:target:/work";
  ready();
  ready();
  assert.deepEqual(added, [["computer-use", undefined]]);
  assert.deepEqual(connected, []);
  assert.equal(state.rightPanelOpen, false);
  assert.equal(context.pendingNewSessionPlugin.current, null);
});

test("a single-server plugin opened from the market connects in the new task's command handler", () => {
  const { context, added, connected, state } = mountComposer();
  const plugin = {
    id: "pdf", name: "pdf", displayName: "PDF", description: "",
    hasUi: true, skills: [], commands: [], mcpServers: ["pdf"],
  };
  const ensureSession = async () => "draft-2";
  context.pendingNewSessionPlugin.current = { plugin, draftId: "draft-2" };
  context.selectedSessionRef.current = null;
  context.activeNewSessionDraftKeyRef.current = "new:draft-2:/work";
  context.api.handleComposerReady(context.chatInputRef.current, ensureSession);
  assert.deepEqual(added, [["pdf", true]]);
  assert.deepEqual(connected, [["pdf", ensureSession]]);
  assert.equal(state.pluginTabs.length, 0);
});

test("connecting a plugin opens its placeholder synchronously, before the session or plugin is ready", () => {
  const connectBody = callbackBody("connectPanel", "handleComposerReady");
  const opening = [];
  const ensured = Promise.withResolvers();
  const context = vm.createContext({
    useCallback: (callback) => callback,
    pendingPanelConnect: { current: null },
    pendingFileOpen: { current: null },
    sessionKeyRef: { current: 3 },
    beginPanelOpening: (panel) => opening.push(panel),
    mcpAppTabs: [],
    rightPanelOwner: "new:draft-1",
    selectedSessionRef: { current: { id: "draft-1", cwd: "/work" } },
    reportPanelError() {},
    makeMcpAppTabId: (sessionId, server, resourceUri) => `mcp-app:${sessionId}:${server}:${resourceUri}`,
    setMcpAppTabs() {},
    setActiveFileTabId() {},
    setRightPanelOpen() {},
    setOpeningPanel() {},
    AbortController,
    fetch: () => new Promise(() => {}),
  });
  vm.runInContext(stripTypeScriptTypes(`${connectBody}
    globalThis.connectPanel = connectPanel;
  `), context);
  context.connectPanel("pdf", () => ensured.promise, { displayName: "PDF", icon: "data:icon" });
  assert.equal(opening.length, 1);
  assert.equal(opening[0].label, "PDF");
  assert.equal(opening[0].icon, "data:icon");
});
