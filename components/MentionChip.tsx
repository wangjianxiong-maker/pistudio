"use client";

import { useEffect, useState } from "react";
import type { UserMentionKind } from "@/lib/user-message-mentions";
import styles from "./MessageMentions.module.css";
import { getFileIcon } from "./FileIcons";

export interface CachedPluginVisual {
  id: string;
  name: string;
  displayName: string;
  icon?: string;
  skills: string[];
  commands: string[];
  installPath?: string;
  enabled?: boolean;
  mcpServers: string[];
  patterns: Array<{ command: string; before: string; after: string }>;
}

// Module-level cache keyed by normalized cwd so sent user messages and toolbars
// only display plugins available in that project without cross-project bleed.
interface CwdPluginCacheEntry {
  revision: number;
  plugins: CachedPluginVisual[] | null;
  promise: Promise<CachedPluginVisual[]> | null;
  listeners: Set<(plugins: CachedPluginVisual[]) => void>;
}

let pluginCacheRevision = 0;
const pluginCacheByCwd = new Map<string, CwdPluginCacheEntry>();
const globalRefreshListeners = new Set<() => void>();

function normalizeCwdKey(cwd?: string | null): string {
  return typeof cwd === "string" ? cwd.trim() : "";
}

function getCacheEntry(cwdKey: string): CwdPluginCacheEntry {
  let entry = pluginCacheByCwd.get(cwdKey);
  if (!entry) {
    entry = { revision: pluginCacheRevision, plugins: null, promise: null, listeners: new Set() };
    pluginCacheByCwd.set(cwdKey, entry);
  }
  return entry;
}

function loadPluginVisuals(cwdKey: string): Promise<CachedPluginVisual[]> {
  const entry = getCacheEntry(cwdKey);
  if (entry.plugins && entry.revision === pluginCacheRevision) {
    return Promise.resolve(entry.plugins);
  }
  if (!entry.promise || entry.revision !== pluginCacheRevision) {
    const requestRevision = pluginCacheRevision;
    entry.revision = requestRevision;
    const url = cwdKey
      ? `/api/claude-plugins?chat=1&cwd=${encodeURIComponent(cwdKey)}`
      : "/api/claude-plugins?chat=1";
    entry.promise = fetch(url, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        installed?: Array<{
          id: string;
          name: string;
          displayName: string;
          icon?: string;
          enabled?: boolean;
          installPath?: string;
          resources?: { skills?: string[]; commands?: string[]; mcpServers?: string[] };
          patterns?: CachedPluginVisual["patterns"];
        }>;
        marketplace?: Array<{
          id: string;
          displayName?: string;
          icon?: string;
        }>;
      } | null) => {
        if (requestRevision !== pluginCacheRevision) return entry.plugins ?? [];
        const marketById = new Map((data?.marketplace ?? []).map((m) => [m.id, m]));
        const list: CachedPluginVisual[] = (data?.installed ?? []).map((p) => {
          const m = marketById.get(p.id);
          return {
            id: p.id,
            name: p.name,
            displayName: m?.displayName || p.displayName || p.name,
            icon: m?.icon || p.icon,
            installPath: p.installPath,
            enabled: p.enabled,
            mcpServers: p.resources?.mcpServers ?? [],
            patterns: p.patterns ?? [],
            skills: p.resources?.skills ?? [],
            commands: p.resources?.commands ?? [],
          };
        });
        entry.plugins = list;
        for (const listener of entry.listeners) listener(list);
        return list;
      })
      .catch(() => {
        if (entry.revision === requestRevision) entry.promise = null;
        return [];
      });
  }
  return entry.promise;
}

export function subscribePluginVisualsRefresh(listener: () => void): () => void {
  globalRefreshListeners.add(listener);
  return () => {
    globalRefreshListeners.delete(listener);
  };
}

export function refreshPluginVisuals() {
  pluginCacheRevision += 1;
  for (const [cwdKey, entry] of pluginCacheByCwd.entries()) {
    entry.plugins = null;
    entry.promise = null;
    if (entry.listeners.size > 0) {
      void loadPluginVisuals(cwdKey);
    } else {
      pluginCacheByCwd.delete(cwdKey);
    }
  }
  for (const listener of globalRefreshListeners) listener();
}

export function usePluginVisuals(enabled: boolean, cwd?: string | null): CachedPluginVisual[] {
  const cwdKey = normalizeCwdKey(cwd);
  const [plugins, setPlugins] = useState<CachedPluginVisual[]>(() => {
    const cached = pluginCacheByCwd.get(cwdKey);
    return cached && cached.revision === pluginCacheRevision && cached.plugins ? cached.plugins : [];
  });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const entry = getCacheEntry(cwdKey);
    if (entry.plugins && entry.revision === pluginCacheRevision) {
      setPlugins(entry.plugins);
    } else {
      setPlugins([]);
    }
    const listener = (next: CachedPluginVisual[]) => {
      if (active) setPlugins(next);
    };
    entry.listeners.add(listener);
    void loadPluginVisuals(cwdKey);
    return () => {
      active = false;
      entry.listeners.delete(listener);
    };
  }, [enabled, cwdKey]);
  return plugins;
}

export function findPluginVisualByName(
  plugins: CachedPluginVisual[],
  name: string,
): CachedPluginVisual | undefined {
  const needle = name.trim().toLowerCase();
  if (!needle) return undefined;
  return plugins.find((p) =>
    p.name.toLowerCase() === needle
    || p.displayName.toLowerCase() === needle
    || p.id.toLowerCase() === needle,
  );
}

/**
 * Renders the exact icon used in ChatInput's inline mention chips so sent
 * user messages and the composer share one visual language.
 */
export function MentionChipIcon({
  kind,
  label,
  icon,
}: {
  kind: UserMentionKind | "session";
  label: string;
  icon?: string;
}) {
  if (kind === "session") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z" />
        <path d="M18 9h2a2 2 0 0 1 2 2v10l-4-4h-6a2 2 0 0 1-2-2v-1" />
      </svg>
    );
  }
  if (kind === "file") {
    return getFileIcon(label, 15);
  }
  if (kind === "plugin" && icon) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={icon}
        alt=""
        width={16}
        height={16}
        referrerPolicy="no-referrer"
        style={{ borderRadius: 4, objectFit: "cover", display: "block" }}
      />
    );
  }
  if (kind === "skill") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.21 1.21 0 0 0 1.72 0L21.64 5.36a1.21 1.21 0 0 0 0-1.72" />
        <path d="m14 7 3 3" /><path d="M5 6v4" /><path d="M19 14v4" /><path d="M10 2v2" /><path d="M7 8H3" /><path d="M21 16h-4" /><path d="M11 3H9" />
      </svg>
    );
  }
  if (kind === "command") {
    if (label.toLowerCase() === "compact") {
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 12h-5" /><path d="M15 8h-5" /><path d="M19 17V5a2 2 0 0 0-2-2H4" />
          <path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" />
        </svg>
      );
    }
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 5v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
        <path d="m9 15 6-6" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22v-5" /><path d="M9 8V2" /><path d="M15 8V2" /><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </svg>
  );
}

/**
 * Sent-message mention chip visually identical to the composer's inline chips.
 * Supports optional click action (e.g. toggling expanded skill content or opening a file).
 */
export function MessageMentionChip({
  kind,
  label,
  title,
  icon,
  expanded,
  onClick,
}: {
  kind: UserMentionKind;
  label: string;
  title?: string;
  icon?: string;
  expanded?: boolean;
  onClick?: () => void;
}) {
  const className = `uwork-composer-plugin-chip is-${kind} is-in-message${kind === "plugin" ? ` ${styles.pluginChip}` : ""}${onClick ? " is-clickable" : ""}${expanded ? " is-expanded" : ""}`;
  if (onClick) {
    return (
      <button
        type="button"
        className={className}
        title={title ?? label}
        aria-expanded={expanded}
        onClick={onClick}
      >
        <span className="uwork-composer-plugin-chip-icon" aria-hidden="true">
          <MentionChipIcon kind={kind} label={label} icon={icon} />
        </span>
        <span className="uwork-composer-plugin-chip-name">{label}</span>
      </button>
    );
  }
  return (
    <span className={className} title={title ?? label}>
      <span className="uwork-composer-plugin-chip-icon" aria-hidden="true">
        <MentionChipIcon kind={kind} label={label} icon={icon} />
      </span>
      <span className="uwork-composer-plugin-chip-name">{label}</span>
    </span>
  );
}
