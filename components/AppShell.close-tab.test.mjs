import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { panelTabAfterClosing } from "../lib/panel-tab-order.ts";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const start = source.indexOf("  const handleCloseFileTab = useCallback");
const end = source.indexOf("  // An extension's ctx.shutdown()", start);
assert.ok(start >= 0 && end > start);
const handler = stripTypeScriptTypes(source.slice(start, end));
const word = "mcp-app:session:documents:ui://word";
const files = "__uwork_files__";
const launcher = "__uwork_new_tab__";

function close(ids, active, closing) {
  const state = { active, open: true };
  const context = {
    RIGHT_PANEL_NEW_TAB_ID: launcher, RIGHT_PANEL_FILES_TAB_ID: files,
    RIGHT_PANEL_MCP_APP_TAB_PREFIX: "mcp-app:", RIGHT_PANEL_PLUGIN_TAB_PREFIX: "plugin:",
    OPENING_PANEL_TAB_ID: "__uwork_opening__", pendingPanelConnect: { current: null }, pendingFileOpen: { current: null }, setOpeningPanel() {},
    panelTabs: ids.map(id => ({ id })), panelStripIds: ids, panelTabAfterClosing,
    activeFileTabId: active, activeCwd: "/work", terminalTabs: [], fileTabs: [], longLivedUiFeed: null,
    dismissedApps: { current: new Set() }, activeDiagrams: { current: new Map() },
    useCallback: fn => fn, translate() {}, recordClosedTab() {},
    setMcpAppTabs() {}, setPluginTabs() {}, setRightFilesTabOpen() {},
    setActiveFileTabId: update => { state.active = typeof update === "function" ? update(state.active) : update; },
    hidePanel: () => { state.open = false; },
  };
  vm.runInNewContext(`${handler}\nhandleCloseFileTab`, context)(closing);
  return state;
}

test("closing the last app, plugin or explorer hides the panel without opening the launcher", () => {
  for (const id of [word, "plugin:word", files]) {
    assert.deepEqual(close([id], id, id), { active: null, open: false });
  }
});

test("closing one tab keeps the remaining tab or an explicitly selected launcher", () => {
  assert.deepEqual(close([files, word], word, word), { active: files, open: true });
  assert.deepEqual(close([files, word], word, files), { active: word, open: true });
  assert.deepEqual(close([word], launcher, word), { active: launcher, open: true });
  assert.deepEqual(close([word], launcher, launcher), { active: word, open: true });
  assert.equal(close([], launcher, launcher).open, false);
});
