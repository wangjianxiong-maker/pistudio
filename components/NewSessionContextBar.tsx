"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import type { NewSessionContext, NewSessionTarget, ProjectChoice } from "@/lib/new-session-context";
import { focusIfLost } from "@/lib/stacked-dialog";
import { ProjectWorktreePicker, type ProjectWorktreeControl, type ProjectWorktreePickerHandle } from "./ProjectWorktreePicker";
import { refreshPluginVisuals, subscribePluginVisualsRefresh } from "./MentionChip";
import { ZCodeMcpAppIcon } from "./ZCodeFileIcon";
import quickPluginStyles from "./NewSessionQuickPlugins.module.css";

/** The bar's two controls. A move names the one it came from, which takes focus in the bar that replaces this one. */
export type NewSessionContextControl = ProjectWorktreeControl;

export interface QuickPluginItem {
  id: string;
  name: string;
  displayName: string;
  description: string;
  icon?: string;
  onDemand?: boolean;
  mcpServers?: string[];
  skills: string[];
  commands: string[];
}

interface Props {
  context: NewSessionContext;
  /** A phone: the menus open as bottom sheets. */
  mobile: boolean;
  /** The control the move that mounted this bar came from: it takes focus once, if focus fell to the page. */
  initialFocus: NewSessionContextControl | null;
  onInitialFocusDone: () => void;
  /** Start the fresh composer over in `target`; the shell ignores a move to where it already is. */
  onPick: (target: NewSessionTarget, from: NewSessionContextControl) => void;
  /** "Use default directory": today's folder, which goes to `onPick`. */
  onUseDefaultDirectory: () => void;
  /** "Open another project…": the folder picker, which hands its folder to `onPick`. */
  onOpenFolder: (opener: HTMLElement | null) => void;
  onRefreshWorktrees: () => void;
  onCreateWorktree: (project: ProjectChoice, branch: string) => Promise<{ path: string } | { error: string }>;
  /** Inserts the selected plugin into the fresh composer as an inline mention chip. */
  onPickPlugin?: (plugin: QuickPluginItem) => void;
  /** Opens the Plugin Marketplace panel. */
  onBrowsePluginMarket?: () => void;
}

// The home folder the paths (the menus', a detached checkout's in the
// worktree button) show as ~, asked for once per page: the bar mounts again
// with every move of the fresh composer.
let homeDirCheck: Promise<string> | null = null;
let homeDirFound = "";
function loadHomeDir(): Promise<string> {
  homeDirCheck ??= fetch("/api/home")
    .then((response) => response.json())
    .then((data: { home?: string }) => {
      homeDirFound = data.home ?? "";
      return homeDirFound;
    })
    .catch(() => {
      homeDirCheck = null;
      return "";
    });
  return homeDirCheck;
}

const quickPluginsCache = new Map<string, QuickPluginItem[]>();
const quickPluginsInFlight = new Map<string, Promise<QuickPluginItem[]>>();
let quickPluginsEpoch = 0;

function invalidateQuickPluginsCache() {
  quickPluginsEpoch += 1;
  quickPluginsCache.clear();
  quickPluginsInFlight.clear();
}

function loadQuickPlugins(cwd: string | null | undefined, force = false): Promise<QuickPluginItem[]> {
  const key = typeof cwd === "string" ? cwd.trim() : "";
  if (!force && quickPluginsCache.has(key)) return Promise.resolve(quickPluginsCache.get(key)!);
  if (force) quickPluginsInFlight.delete(key);
  let pending = quickPluginsInFlight.get(key);
  if (!pending) {
    const epoch = quickPluginsEpoch;
    const url = key ? `/api/claude-plugins?cwd=${encodeURIComponent(key)}` : "/api/claude-plugins";
    pending = fetch(url, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        installed?: Array<{
          id: string;
          name: string;
          displayName: string;
          description: string;
          icon?: string;
          enabled: boolean;
          resources?: { skills?: string[]; commands?: string[] };
        }>;
        marketplace?: Array<{
          onDemand?: boolean;
          id: string;
          displayName?: string;
          description?: string;
          icon?: string;
        }>;
      } | null) => {
        if (!data) return [];
        const marketById = new Map((data.marketplace ?? []).map((m) => [m.id, m]));
        const enabled: QuickPluginItem[] = (data.installed ?? [])
          .filter((p) => p.enabled)
          .map((p) => {
            const m = marketById.get(p.id);
            return {
              id: p.id,
              name: p.name,
              displayName: m?.displayName || p.displayName || p.name,
              description: m?.description || p.description || "",
              icon: m?.icon || p.icon,
              skills: p.resources?.skills ?? [],
              commands: p.resources?.commands ?? [],
            };
          });
        for (const entry of marketById.values()) {
          if (entry.onDemand) enabled.push({ ...entry, name: entry.id, displayName: entry.displayName || entry.id,
            description: entry.description || "", skills: [], commands: [] });
        }
        if (epoch === quickPluginsEpoch) quickPluginsCache.set(key, enabled);
        return enabled;
      })
      .catch(() => {
        if (epoch === quickPluginsEpoch) quickPluginsInFlight.delete(key);
        return quickPluginsCache.get(key) ?? [];
      });
    quickPluginsInFlight.set(key, pending);
  }
  return pending;
}

function QuickPluginIcon({ plugin, size = 18 }: { plugin: QuickPluginItem; size?: number }) {
  if (plugin.icon) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={plugin.icon}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        style={{ width: size, height: size, borderRadius: 4, objectFit: "cover", display: "block", flexShrink: 0 }}
      />
    );
  }
  return <ZCodeMcpAppIcon serverName={plugin.name || plugin.id} size={size} />;
}

/**
 * The project and worktree a fresh composer starts its session in, paired with
 * ZCode's quick plugin picker pill right beside it.
 */
export function NewSessionContextBar({
  context,
  mobile,
  initialFocus,
  onInitialFocusDone,
  onPick,
  onUseDefaultDirectory,
  onOpenFolder,
  onRefreshWorktrees,
  onCreateWorktree,
  onPickPlugin,
  onBrowsePluginMarket,
}: Props) {
  const { t } = useI18n();
  const [homeDir, setHomeDir] = useState(() => homeDirFound);
  const pickerRef = useRef<ProjectWorktreePickerHandle>(null);
  const initialFocusRef = useRef(initialFocus);
  const onInitialFocusDoneRef = useRef(onInitialFocusDone);
  onInitialFocusDoneRef.current = onInitialFocusDone;

  const currentCwd = context.cwd ?? null;
  const [plugins, setPlugins] = useState<QuickPluginItem[]>(() => quickPluginsCache.get(currentCwd?.trim() ?? "") ?? []);
  const [pluginMenuOpen, setPluginMenuOpen] = useState(false);
  const [pluginQuery, setPluginQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const pluginWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (homeDirFound) return;
    let cancelled = false;
    void loadHomeDir().then((home) => {
      if (!cancelled && home) setHomeDir(home);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = quickPluginsCache.get(currentCwd?.trim() ?? "");
    setPlugins(cached ?? []);
    const fetchNow = (force = false) => {
      void loadQuickPlugins(currentCwd, force).then((list) => {
        if (!cancelled) setPlugins(list);
      });
    };
    fetchNow(false);
    const unsub = subscribePluginVisualsRefresh(() => {
      invalidateQuickPluginsCache();
      fetchNow(true);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [currentCwd]);

  useEffect(() => {
    if (!pluginMenuOpen) return;
    let cancelled = false;
    void loadQuickPlugins(currentCwd, true).then((list) => {
      if (!cancelled) setPlugins(list);
    });
    requestAnimationFrame(() => searchInputRef.current?.focus());

    const onPointerDown = (event: MouseEvent) => {
      if (!pluginWrapRef.current?.contains(event.target as Node)) {
        setPluginMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPluginMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelled = true;
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pluginMenuOpen, currentCwd]);

  // The control that moved the composer went away with it: its counterpart
  // here takes focus, so a keyboard user goes on from where they were.
  useEffect(() => {
    const from = initialFocusRef.current;
    if (!from) return;
    initialFocusRef.current = null;
    onInitialFocusDoneRef.current();
    const picker = pickerRef.current;
    focusIfLost(document, (from === "worktree" ? picker?.button("worktree") : null) ?? picker?.button("project") ?? null);
  }, []);

  const filteredPlugins = useMemo(() => {
    const q = pluginQuery.trim().toLowerCase();
    if (!q) return plugins;
    return plugins.filter((p) =>
      `${p.displayName} ${p.name} ${p.description}`.toLowerCase().includes(q),
    );
  }, [plugins, pluginQuery]);

  const previewPlugins = useMemo(() => plugins.slice(0, 3), [plugins]);

  const handleSelectPlugin = async (plugin: QuickPluginItem) => {
    if (plugin.onDemand) {
      try {
        const response = await fetch("/api/claude-plugins", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "install", source: { type: "bundled", id: plugin.id }, cwd: currentCwd }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "启用失败");
        refreshPluginVisuals();
        const active = result.overview.installed.find((item: { id: string }) => item.id === plugin.id);
        if (!active?.enabled) throw new Error("该插件在当前项目中已停用");
        plugin = { ...plugin, ...active.resources, onDemand: false };
      } catch (error) {
        window.alert(error instanceof Error ? error.message : "启用失败");
        return;
      }
    }
    setPluginMenuOpen(false);
    setPluginQuery("");
    onPickPlugin?.(plugin);
  };

  return (
    <div className="new-session-context">
      <ProjectWorktreePicker
        handleRef={pickerRef}
        layout="inline"
        context={context}
        mobile={mobile}
        label={t("workspace.newSessionContext")}
        homeDir={homeDir}
        newWorktreeTitle={t("sidebar.newWorktreeForSession")}
        onPick={onPick}
        onUseDefaultDirectory={onUseDefaultDirectory}
        onOpenFolder={onOpenFolder}
        onRefreshWorktrees={onRefreshWorktrees}
        onCreateWorktree={onCreateWorktree}
      />

      {(onPickPlugin || onBrowsePluginMarket) && (
        <div ref={pluginWrapRef} className={quickPluginStyles.wrap}>
          <button
            type="button"
            className={`${quickPluginStyles.trigger}${pluginMenuOpen ? ` ${quickPluginStyles.triggerOpen}` : ""}`}
            aria-haspopup="menu"
            aria-expanded={pluginMenuOpen}
            onClick={() => {
              setPluginMenuOpen((open) => {
                if (!open) {
                  setPluginQuery("");
                  setActiveIndex(0);
                }
                return !open;
              });
            }}
          >
            <span className={quickPluginStyles.icons} aria-hidden="true">
              {previewPlugins.length > 0 ? (
                previewPlugins.map((plugin) => (
                  <QuickPluginIcon key={plugin.id} plugin={plugin} size={16} />
                ))
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect width="7" height="7" x="14" y="3" rx="1" />
                  <path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3" />
                </svg>
              )}
            </span>
            <span className={quickPluginStyles.label}>插件</span>
          </button>

          {pluginMenuOpen && (
            <div className={`${quickPluginStyles.popover} motion-open-down`} role="dialog" aria-label="选择插件">
              <div className={quickPluginStyles.search}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <input
                  ref={searchInputRef}
                  type="text"
                  className={quickPluginStyles.searchInput}
                  placeholder="搜索插件..."
                  value={pluginQuery}
                  onChange={(e) => {
                    setPluginQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (filteredPlugins.length === 0) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setActiveIndex((idx) => (idx + 1) % filteredPlugins.length);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setActiveIndex((idx) => (idx - 1 + filteredPlugins.length) % filteredPlugins.length);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const chosen = filteredPlugins[activeIndex] ?? filteredPlugins[0];
                      if (chosen) handleSelectPlugin(chosen);
                    }
                  }}
                />
              </div>

              <div className={`${quickPluginStyles.list} scrollbar-subtle`} role="menu">
                {filteredPlugins.length === 0 ? (
                  <div className={quickPluginStyles.empty}>
                    {plugins.length === 0 ? "暂无已启用插件" : "未找到匹配的插件"}
                  </div>
                ) : (
                  filteredPlugins.map((plugin, idx) => (
                    <button
                      key={plugin.id}
                      type="button"
                      role="menuitem"
                      className={`${quickPluginStyles.item}${idx === activeIndex ? ` ${quickPluginStyles.itemActive}` : ""}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelectPlugin(plugin)}
                    >
                      <QuickPluginIcon plugin={plugin} size={20} />
                      <span className={quickPluginStyles.itemName}>{plugin.displayName}</span>
                    </button>
                  ))
                )}
              </div>

              {onBrowsePluginMarket && (
                <button
                  type="button"
                  className={quickPluginStyles.footer}
                  onClick={() => {
                    setPluginMenuOpen(false);
                    onBrowsePluginMarket();
                  }}
                >
                  <span>浏览插件市场</span>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M7 17 17 7" />
                    <path d="M7 7h10v10" />
                  </svg>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
