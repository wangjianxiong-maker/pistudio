import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { switchFileWorkspace } from './file-tab-state.ts';
import { restoreTerminalTabs } from './terminal-tab-state.ts';

// Exercise the actual layout effect after the navigation callbacks have committed.
const source = readFileSync(new URL('./AppShell.tsx', import.meta.url), 'utf8');
const start = source.indexOf('  // Chat selection, initial restoration');
const end = source.indexOf('  // Start each visible split', start);
if (start < 0 || end <= start) throw new Error('Panel switch effect not found');
const effect = stripTypeScriptTypes(source.slice(start, end));
export function mountPanelSwitch(context) {
  const owner = () => context.selectedSession?.id ?? `new:${context.newSessionDraftId}`;
  const defaults = {
    useLayoutEffect: callback => callback(), switchFileWorkspace, restoreTerminalTabs,
    lastRightContext: { current: { owner: owner(), sessionKey: context.sessionKey } },
    restoreLeft() {}, restoreRight() {},
    pendingProjectFiles: null, pendingFileOpen: {}, pendingPanelConnect: {}, pendingPanelPlugin: {},
    OPENING_PANEL_TAB_ID: "__uwork_opening__", openingPanelRef: { current: null }, pendingNewSessionPlugin: { current: null },
    deletedPanel: {}, parkedPanels: { current: new Map() }, fileWorkspaceStatesRef: { current: new Map() },
    fileWorkspaceGenerationRef: { current: 0 }, agentTabs: [], terminalTabs: [], pluginTabs: [],
    rightPanelExpanded: false, rightFilesTabOpen: false, panelTabOrder: [], recentClosedTabs: [],
    sideTabsReadyRef: {}, sideTabOwnerRef: {}, rememberSideTabs() {}, isMobile: false, activeCwd: '/project',
    mcpAppTabs: [], RIGHT_PANEL_FILES_TAB_ID: '__uwork_files__',
    sidebarOpen: false, sidebarPreferred: false, effectiveRightPanelOpen: false, rightPanelFullWidth: false,
    sidebarAlongside: false, sidebarResizer: { width: 0, preferredRef: { current: 0 }, restoreWidth() {} },
    rightPanelResizer: { width: 0, preferredRef: { current: 0 }, restoreWidth() {} },
  };
  for (const [key,value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  for (const [setter] of effect.matchAll(/\bset[A-Z]\w*(?=\()/g)) {
    const name = setter[3].toLowerCase() + setter.slice(4);
    context[setter] = value => { context[name] = typeof value === 'function' ? value(context[name]) : value; };
  }
  return () => {
    context.rightPanelOwner = owner();
    vm.runInContext(effect, context);
  };
}
