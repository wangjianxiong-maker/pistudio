"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClaudePluginSourceSpec,
  InstalledClaudePlugin,
  MarketplacePluginEntry,
} from "@/lib/claude-plugins";
import { refreshPluginVisuals, subscribePluginVisualsRefresh } from "./MentionChip";
import { PluginUiIframePane } from "./PluginUiIframePane";

export interface SidePaneOpenedPlugin {
  id: string;
  name: string;
  displayName: string;
  description: string;
  icon?: string;
  version?: string;
  author?: string;
  homepage?: string;
  hasUi: boolean;
  skills: string[];
  commands: string[];
  mcpServers: string[];
}

interface LauncherPluginEntry {
  id: string;
  name: string;
  displayName: string;
  description: string;
  icon?: string;
  version?: string;
  author?: string;
  homepage?: string;
  category?: string;
  marketplace?: string;
  source?: ClaudePluginSourceSpec;
  onDemand?: boolean;
  installed?: InstalledClaudePlugin;
}

function toOpenedPlugin(entry: LauncherPluginEntry, installed?: InstalledClaudePlugin): SidePaneOpenedPlugin {
  const inst = installed ?? entry.installed;
  return {
    id: inst?.id ?? entry.id,
    name: inst?.name ?? entry.name,
    displayName: inst?.displayName ?? entry.displayName,
    description: inst?.description ?? entry.description,
    icon: inst?.icon ?? entry.icon,
    version: inst?.version ?? entry.version,
    author: inst?.author ?? entry.author,
    homepage: inst?.homepage ?? entry.homepage,
    hasUi: true,
    skills: inst?.resources.skills ?? [],
    commands: inst?.resources.commands ?? [],
    mcpServers: inst?.resources.mcpServers ?? [],
  };
}

export function SidePanePluginLauncher({
  cwd,
  onOpenPlugin,
  onViewAllPlugins,
}: {
  cwd?: string | null;
  onOpenPlugin: (plugin: SidePaneOpenedPlugin) => void;
  onViewAllPlugins: () => void;
}) {
  const [installed, setInstalled] = useState<InstalledClaudePlugin[]>([]);
  const [marketplace, setMarketplace] = useState<MarketplacePluginEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  const activeRead = useRef<AbortController | null>(null);

  const load = useCallback(async (refresh = false) => {
    const seq = ++loadSeqRef.current;
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    try {
      const url = cwd
        ? `/api/claude-plugins?cwd=${encodeURIComponent(cwd)}&configScope=workspace`
        : "/api/claude-plugins?configScope=user";
      const res = await fetch(refresh ? `${url}&refresh=1` : url, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error("无法获取插件列表");
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;
      setError(data.marketWarning ?? null);
      setInstalled(Array.isArray(data.installed) ? data.installed : []);
      setMarketplace(Array.isArray(data.marketplace) ? data.marketplace : []);
    } catch {
      if (seq === loadSeqRef.current) setError("无法获取插件列表");
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    setInstalled([]);
    setMarketplace([]);
    setLoading(true);
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    const unsubscribe = subscribePluginVisualsRefresh(() => void load());
    return () => {
      active = false;
      loadSeqRef.current++;
      activeRead.current?.abort();
      unsubscribe();
    };
  }, [load]);

  const entries = useMemo<LauncherPluginEntry[]>(() => {
    const installedById = new Map<string, InstalledClaudePlugin>();
    for (const p of installed) installedById.set(p.id, p);

    const uiMarketItems = marketplace.filter((m) =>
      Array.isArray(m.componentTypes) && m.componentTypes.includes("ui"),
    );

    const list: LauncherPluginEntry[] = uiMarketItems.map((m) => {
      const inst = installedById.get(m.id);
      return {
        id: m.id,
        name: m.name,
        displayName: inst?.displayName || m.displayName,
        description: inst?.description || m.description,
        icon: m.icon || inst?.icon,
        version: inst?.version || m.version,
        author: inst?.author || m.author,
        homepage: inst?.homepage || m.homepage,
        category: m.category,
        marketplace: m.marketplace,
        source: m.source,
        onDemand: m.onDemand,
        installed: inst,
      };
    });

    // Installed applications remain usable even on the first offline launch.
    const listed = new Set(list.map(item => item.id));
    for (const plugin of installed) {
      if (!listed.has(plugin.id) && plugin.resources.hasUi) {
        list.push({ ...plugin, installed: plugin });
      }
    }
    return list.sort((a, b) => {
      const rank = (e: LauncherPluginEntry) => (e.installed ? (e.installed.enabled ? 0 : 1) : 2);
      return rank(a) - rank(b);
    });
  }, [installed, marketplace]);

  const setBusy = (id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleClickEntry = async (entry: LauncherPluginEntry) => {
    if (busyIds.has(entry.id)) return;
    setError(null);

    // 1. Installed & enabled in this project -> open tab directly
    if (entry.installed && entry.installed.enabled) {
      onOpenPlugin(toOpenedPlugin(entry, entry.installed));
      return;
    }

    const requestCwd = cwd?.trim() || null;
    setBusy(entry.id, true);
    try {
      // 2. Installed but disabled in this project -> enable for this workspace (ZCode parity)
      if (entry.installed && !entry.installed.enabled) {
        const res = await fetch("/api/claude-plugins", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "toggle",
            id: entry.installed.id,
            enabled: true,
            configScope: requestCwd ? "workspace" : "user",
            ...(requestCwd ? { cwd: requestCwd } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "启用插件失败");
        refreshPluginVisuals();
        if (data.overview?.installed) setInstalled(data.overview.installed);
        return;
      }

      // 3. Not installed -> user-level install (ZCode parity)
      if (!entry.source) return;
      const res = await fetch("/api/claude-plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "install",
          configScope: requestCwd ? "workspace" : "user",
          ...(requestCwd ? { cwd: requestCwd } : {}),
          source: entry.source,
          id: entry.id,
          name: entry.name,
          displayName: entry.displayName,
          description: entry.description,
          version: entry.version,
          author: entry.author,
          category: entry.category,
          marketplace: entry.marketplace,
          icon: entry.icon,
          homepage: entry.homepage,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "安装插件失败");
      refreshPluginVisuals();
      if (data.overview?.installed) setInstalled(data.overview.installed);
      if (entry.onDemand) {
        const active = data.overview?.installed?.find((item: InstalledClaudePlugin) => item.id === entry.id && item.enabled);
        if (active) onOpenPlugin(toOpenedPlugin(entry, active));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(entry.id, false);
    }
  };

  return (
    <>
      <div className="uwork-side-launcher-divider" aria-hidden="true" />
      <section aria-busy={loading} className="uwork-side-launcher-section" aria-label="应用插件">
        <div className="uwork-side-launcher-section-head">
          <h3 className="uwork-side-launcher-section-title">应用插件</h3>
          <button
            type="button"
            className="uwork-side-launcher-view-all"
            onClick={onViewAllPlugins}
          >
            <span>查看全部插件</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        </div>

        {error && (
          <div role="alert" style={{ fontSize: 12, color: "var(--danger)", padding: "0 8px 6px" }}>
            {error} <button type="button" onClick={() => void load(true)}>刷新列表</button>
          </div>
        )}

        {loading ? null : entries.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--text-dim)", padding: "6px 10px" }}>
            暂无可用应用插件，点击右上角前往插件市场浏览安装。
          </div>
        ) : (
          <div className="uwork-side-launcher-grid">
            {entries.map((entry) => {
              const isBusy = busyIds.has(entry.id);
              const actionLabel = isBusy
                ? "处理中…"
                : !entry.installed
                  ? entry.onDemand ? "打开" : "安装"
                  : !entry.installed.enabled
                    ? "启用"
                    : "打开";
              const isOpenAction = Boolean(entry.installed?.enabled || entry.onDemand) && !isBusy;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className="uwork-side-launcher-row"
                  disabled={isBusy}
                  onClick={() => void handleClickEntry(entry)}
                >
                  <span className="uwork-side-launcher-icon uwork-side-launcher-app-icon">
                    {entry.icon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        loading="lazy"
                        src={entry.icon}
                        alt=""
                        width={28}
                        height={28}
                        referrerPolicy="no-referrer"
                        style={{ borderRadius: 7, objectFit: "cover", display: "block" }}
                      />
                    ) : (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3v-7h3a2 2 0 1 0 0-4H3V3h7z" />
                      </svg>
                    )}
                  </span>
                  <span className="uwork-side-launcher-text">
                    <span className="uwork-side-launcher-label">{entry.displayName}</span>
                    <span className="uwork-side-launcher-desc">
                      {entry.description || "带交互界面的应用插件"}
                    </span>
                  </span>
                  <span className={`uwork-side-launcher-action-pill${isOpenAction ? " is-open" : ""}`}>
                    {actionLabel}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}

export function SidePanePluginTabView({
  plugin,
  cwd,
  onRunPrompt,
}: {
  plugin: SidePaneOpenedPlugin;
  cwd: string;
  onRunPrompt: (prompt: string) => void;
  onOpenMarket: () => void;
}) {
  return (
    <PluginUiIframePane
      pluginId={plugin.id}
      pluginName={plugin.displayName}
      cwd={cwd}
      onSendToChat={onRunPrompt}
    />
  );
}
