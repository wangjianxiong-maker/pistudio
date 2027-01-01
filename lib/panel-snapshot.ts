import type { Tab } from '../components/TabBar';
import type { McpAppTabData } from '../components/McpAppTab';
import type { FileViewerState } from './file-viewer-state';

// Browser-tab scoped. Never persist tool input/results, editor tokens or document contents.
export const panelKey = (id: string) => `pi:panel:v1:${id}`;
const viewers = new Map<string, FileViewerState>();
export function trackViewer(path: string, state: FileViewerState) {
  viewers.set(path, state);
  return () => { if (viewers.get(path) === state) viewers.delete(path); };
}
export interface PanelSnapshot {
  files: boolean;
  tabs: Tab[];
  apps: McpAppTabData[];
  active: string | null;
  order: string[];
  open: boolean;
  expanded: boolean;
  sidebar: boolean;
  sidebarAlongside: boolean;
  leftWidth: number;
  rightWidth: number;
  agents: { sessionId: string; label: string }[];
  recent: { id: string; label: string; kind: 'file' | 'terminal' | 'files'; filePath: string; closedAt: number }[];
}

export function encodePanel(panel: PanelSnapshot) {
  return JSON.stringify({ ...panel,
    tabs: panel.tabs.map(({ id, filePath, label, initialDisplayMode, page, lines, viewerState }) => ({
      id, filePath, label, initialDisplayMode, page, lines, viewerState: viewers.get(id.startsWith("plan-detail:") ? id : filePath) ?? viewerState,
    })),
    apps: panel.apps.map(({ server, resourceUri, title, filePath, toolName, unread }) =>
      ({ server, resourceUri, title, filePath, toolName, unread })),
  });
}

const str = (v: unknown): v is string => typeof v === 'string' && v.length <= 8192;
const list = (v: unknown) => Array.isArray(v) ? v.slice(0, 128) : [];
const modes = ['source', 'diff', 'preview'];
export function decodePanel(raw: string | null, sessionId: string, cwd: string): PanelSnapshot | null {
  if (!raw || raw.length > 512_000) return null;
  try {
    const p = JSON.parse(raw);
    if (!Array.isArray(p?.tabs) || !Array.isArray(p?.apps)) return null;
    const ids = new Set<string>();
    const tabs: Tab[] = [], apps: McpAppTabData[] = [];
    for (const t of list(p.tabs)) {
      if (!str(t?.filePath) || !str(t.label) || (t.id !== `file:${t.filePath}` && t.id !== `plan-detail:${t.filePath}`) || ids.has(t.id)) continue;
      ids.add(t.id);
      const v = t.viewerState;
      tabs.push({ id: t.id, label: t.label, filePath: t.filePath, sourceSessionId: sessionId,
        page: Number.isSafeInteger(t.page) ? t.page : undefined,
        initialDisplayMode: modes.includes(t.initialDisplayMode) ? t.initialDisplayMode : undefined,
        viewerState: modes.includes(v?.displayMode) ? { displayMode: v.displayMode,
          wrapLines: typeof v.wrapLines === 'boolean' ? v.wrapLines : undefined,
          scrollTop: Number.isFinite(v.scrollTop) ? v.scrollTop : 0, scrollLeft: Number.isFinite(v.scrollLeft) ? v.scrollLeft : 0 } : undefined });
    }
    for (const a of list(p.apps)) {
      if (!str(a?.server) || !/^[\w.-]{1,128}$/.test(a.server) || !str(a.resourceUri) || !a.resourceUri.startsWith('ui://') || !str(a.title)) continue;
      const id = `mcp-app:${sessionId}:${a.server}:${a.resourceUri}`;
      if (ids.has(id)) continue;
      ids.add(id);
      apps.push({ id, sessionId, cwd, server: a.server, title: a.title, resourceUri: a.resourceUri,
        filePath: str(a.filePath) ? a.filePath : undefined, toolName: str(a.toolName) ? a.toolName : '',
        unread: a.unread === true, restore: true, inputRevision: 0, resultRevision: 0 });
    }
    const agents = list(p.agents).filter(a => str(a?.sessionId) && str(a.label)).map(a => ({ sessionId: a.sessionId, label: a.label }));
    for (const a of agents) ids.add(`agent:${a.sessionId}`);
    if (p.files === true) ids.add('__uwork_files__');
    const order = list(p.order).filter(str);
    const ownedPanel = p.active === `browser:${sessionId}`;
    const active = ids.has(p.active) || ownedPanel || p.active === '__uwork_new_tab__' ? p.active : null;
    return { tabs, apps, agents, active, order, files: p.files === true, open: p.open === true, expanded: p.expanded === true,
      recent: list(p.recent).filter(t => str(t?.id) && str(t.label) && str(t.filePath) && ['files','file','terminal'].includes(t.kind) && Number.isFinite(t.closedAt)),
      sidebar: p.sidebar !== false, sidebarAlongside: p.sidebarAlongside === true, leftWidth: Number(p.leftWidth), rightWidth: Number(p.rightWidth) };
  } catch { return null; }
}
