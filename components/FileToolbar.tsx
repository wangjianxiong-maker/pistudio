"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { getFileDirectory, getFileName, getRelativeFilePath } from "@/lib/file-paths";
import { getFileApiUrl } from "@/hooks/useFileWatch";
import { copyText } from "@/lib/clipboard";
import { pluginOpenersFor } from "@/lib/plugin-file-openers";
import { usePluginVisuals } from "./MentionChip";
import { ZCodeFileBadgeIcon } from "./ZCodeFileIcon";
import type { FileViewerDisplayMode } from "@/lib/file-viewer-state";
import styles from "./FileToolbar.module.css";

interface LocalApp {
  id: string;
  name: string;
  bundle: string;
  icon: string;
  preferred: boolean;
}

async function fileApps(path: string, id?: string, signal?: AbortSignal): Promise<LocalApp[]> {
  const response = await fetch("/api/file-apps", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ path, action: id ? "open" : "list", id }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data.apps ?? [];
}

function AppIcon({ app }: { app: LocalApp }) {
  // eslint-disable-next-line @next/next/no-img-element
  return app.icon ? <img src={app.icon} alt="" width={16} height={16} /> : <ZCodeFileBadgeIcon fileName="app" size={16} />;
}

let finderSupport: Promise<{ supported: boolean; platform: string }> | null = null;
function loadFinderSupport() {
  if (!finderSupport) {
    finderSupport = fetch("/api/open-in-explorer", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { supported: false, platform: "" }))
      .catch(() => ({ supported: false, platform: "" }));
  }
  return finderSupport;
}

const MODE_LABELS: Record<FileViewerDisplayMode, string> = {
  preview: "预览",
  source: "源码",
  diff: "对比",
};

interface Props {
  filePath: string;
  cwd?: string;
  sourceSessionId?: string | null;
  /** Viewer-specific metadata for the file details card. */
  extra?: ReactNode;
  modes?: FileViewerDisplayMode[];
  activeMode?: FileViewerDisplayMode;
  onMode?: (mode: FileViewerDisplayMode) => void;
  modeSectionLabel?: string;
  wrapLines?: boolean;
  onToggleWrap?: () => void;
  canEdit?: boolean;
  onEdit?: () => void;
  editing?: boolean;
  editingControls?: ReactNode;
  onMention?: () => void;
  activeServer?: string;
  onOpenInPlugin?: (filePath: string, server: string) => void;
}

function Check() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function FileToolbar({
  filePath, cwd, sourceSessionId, extra,
  modes, activeMode, onMode, modeSectionLabel,
  wrapLines, onToggleWrap, canEdit, onEdit, editing, editingControls, onMention, onOpenInPlugin, activeServer,
}: Props) {
  const detailsId = useId();
  const [detailsDismissed, setDetailsDismissed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [finder, setFinder] = useState<{ supported: boolean; platform: string } | null>(null);
  const [handlers, setHandlers] = useState<{ path: string; apps: LocalApp[] }>();
  const apps = handlers?.path === filePath ? handlers.apps : [];
  const checkingApps = !finder || (finder.supported && finder.platform === "darwin" && handlers?.path !== filePath);
  const preferred = apps.find(app => app.preferred);
  const wrapRef = useRef<HTMLDivElement>(null);
  const openers = pluginOpenersFor(filePath);
  const visuals = usePluginVisuals(Boolean(openers.length && onOpenInPlugin), cwd);
  const plugins = openers.flatMap(({ server }) => {
    const visual = visuals.find(p => p.enabled !== false && p.mcpServers.includes(server));
    return visual && onOpenInPlugin ? [{ ...visual, server }] : [];
  });
  const primaryPlugin = activeServer ? undefined : plugins[0];

  useEffect(() => {
    let alive = true;
    void loadFinderSupport().then((s) => { if (alive) setFinder(s); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!finder?.supported || finder.platform !== "darwin") return;
    const controller = new AbortController();
    void fileApps(filePath, undefined, controller.signal).then(apps => {
      if (!controller.signal.aborted) setHandlers({ path: filePath, apps });
    }).catch(() => {
      if (!controller.signal.aborted) setHandlers({ path: filePath, apps: [] });
    });
    return () => controller.abort();
  }, [filePath, finder]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const fileName = getFileName(filePath);
  const dir = getFileDirectory(filePath);
  const relDir = getRelativeFilePath(dir, cwd);
  const dirLabel = !cwd || relDir === dir ? getFileName(dir) : [getFileName(cwd), ...relDir.split("/")].join("  ›  ");
  const relative = getRelativeFilePath(filePath, cwd);
  const pluginIcon = (plugin?: typeof plugins[number]) => plugin?.icon ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={plugin.icon} alt="" width={15} height={15} style={{ borderRadius: 3, objectFit: "cover" }} />
  ) : (
    <ZCodeFileBadgeIcon fileName={fileName} size={15} />
  );
  const finderLabel = finder?.platform === "win32" ? "在资源管理器中显示" : finder?.platform === "darwin" ? "在 Finder 中显示" : "在文件管理器中显示";

  const run = (fn: () => void | Promise<void>) => {
    setMenuOpen(false);
    void Promise.resolve(fn()).catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e)));
  };

  const openApp = async (app: LocalApp) => { await fileApps(filePath, app.id); };
  const primary = () => {
    if (preferred) { run(() => openApp(preferred)); return; }
    if (primaryPlugin && onOpenInPlugin) { onOpenInPlugin(filePath, primaryPlugin.server); return; }
    if (modes?.includes("preview") && activeMode !== "preview" && onMode) { onMode("preview"); return; }
    setMenuOpen((v) => !v);
  };

  const item = (icon: ReactNode, label: string, onClick: () => void, checked?: boolean, key?: string) => (
    <button key={key} type="button" className={styles.item} aria-pressed={checked} onClick={() => run(onClick)}>
      <span className={styles.itemIcon}>{icon}</span>
      <span className={styles.itemLabel}>{label}</span>
      {checked !== undefined && <span className={styles.itemCheck}>{checked ? <Check /> : null}</span>}
    </button>
  );

  const appItem = (app: LocalApp) => {
    const duplicate = apps.some(other => other.id !== app.id && other.name === app.name);
    const label = duplicate ? `${app.name} (${app.bundle})` : app.name;
    return item(<AppIcon app={app} />, app.preferred ? `在 ${app.name} 中打开` : label, () => openApp(app), undefined, app.id);
  };

  return (
    <div className={styles.bar}>
      <div className={styles.path} onMouseEnter={() => setDetailsDismissed(false)}>
        <button
          type="button"
          className={styles.crumbs}
          aria-describedby={detailsId}
          onFocus={() => setDetailsDismissed(false)}
          onClick={(event) => {
            event.currentTarget.focus();
            setDetailsDismissed(false);
            setMenuOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setDetailsDismissed(true);
          }}
        >
          {dirLabel && (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
              </svg>
              <span className={styles.crumbDir}>{dirLabel}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </>
          )}
          <ZCodeFileBadgeIcon fileName={fileName} size={15} />
          <span className={styles.crumbFile}>{fileName}</span>
        </button>
        <div id={detailsId} role="tooltip" className={styles.details} hidden={detailsDismissed || menuOpen}>
          <ZCodeFileBadgeIcon fileName={fileName} size={16} />
          <span className={styles.name}>{fileName}</span>
          <span className={styles.fullPath}>{filePath}</span>
          {extra && <>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5" /><path d="M12 11v5M12 7.5v.1" />
            </svg>
            <div className={styles.extra}>{extra}</div>
          </>}
        </div>
      </div>

      <div className={styles.right}>
        {editing ? (
          <div className={styles.editing}>{editingControls}</div>
        ) : (
          <div className={styles.split} ref={wrapRef}>
            <button type="button" className={styles.open} disabled={checkingApps} onClick={primary} title={preferred ? `在 ${preferred.name} 中打开` : primaryPlugin ? `在 ${primaryPlugin.displayName} 中打开` : "打开"}>
              {preferred ? <AppIcon app={preferred} /> : pluginIcon(primaryPlugin)}
              <span>打开</span>
            </button>
            <button
              type="button"
              className={styles.chevron}
              aria-label="更多打开方式"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {menuOpen && (
              <div className={styles.menu} role="menu">
                {plugins.map(plugin => item(
                  pluginIcon(plugin), `在 ${plugin.displayName} 中打开`,
                  () => onOpenInPlugin?.(filePath, plugin.server),
                  activeServer ? plugin.server === activeServer : undefined, plugin.server,
                ))}
                {plugins.length > 0 && <div className={styles.sep} />}
                {apps.slice(0, 3).map(appItem)}
                {apps.length > 3 && (
                  <div className={styles.more}>
                    <button type="button" className={styles.item} aria-haspopup="menu">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                        <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 6.5h1M10 6.5h1" />
                      </svg>
                      <span className={styles.itemLabel}>更多打开方式</span>
                      <span aria-hidden="true">‹</span>
                    </button>
                    <div className={styles.submenu} role="menu">{apps.slice(3).map(appItem)}</div>
                  </div>
                )}
                {apps.length > 0 && <div className={styles.sep} />}
                {canEdit && onEdit && item(
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>,
                  "文本编辑", onEdit,
                )}
                {onMention && item(
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></svg>,
                  "引用到对话", onMention,
                )}
                {(canEdit || onMention) && <div className={styles.sep} />}
                {finder?.supported && item(
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg>,
                  finderLabel,
                  async () => {
                    const r = await fetch("/api/open-in-explorer", {
                      method: "POST", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ reveal: filePath }),
                    });
                    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
                  },
                )}
                <a
                  className={styles.item}
                  href={getFileApiUrl(filePath, "download", sourceSessionId)}
                  download={fileName}
                  onClick={() => setMenuOpen(false)}
                >
                  <span className={styles.itemIcon}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                  </span>
                  <span className={styles.itemLabel}>另存为…</span>
                </a>
                {item(
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>,
                  "复制绝对路径", () => copyText(filePath),
                )}
                {item(
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>,
                  "复制相对路径", () => copyText(relative),
                )}
                {modes && modes.length > 0 && onMode && (
                  <>
                    <div className={styles.sep} />
                    <div className={styles.section}>{modeSectionLabel ?? "视图"}</div>
                    {modes.map((m) => item(
                      m === "preview"
                        ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></svg>
                        : m === "source"
                          ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" /></svg>
                          : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v18" /><rect x="3" y="6" width="6" height="12" rx="1" /><rect x="15" y="6" width="6" height="12" rx="1" /></svg>,
                      MODE_LABELS[m], () => onMode(m), activeMode === m, m,
                    ))}
                  </>
                )}
                {onToggleWrap && (
                  <>
                    <div className={styles.sep} />
                    {item(
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="6" x2="21" y2="6" /><path d="M3 12h15a3 3 0 1 1 0 6h-4" /><polyline points="16 16 14 18 16 20" /><line x1="3" y1="18" x2="10" y2="18" /></svg>,
                      "自动换行", onToggleWrap, Boolean(wrapLines),
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
