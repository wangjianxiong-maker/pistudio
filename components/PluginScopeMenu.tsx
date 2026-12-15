"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { scopeStyles } from "./settings-resource-classes";

export interface PluginScopeProjectOption {
  cwd: string;
  label: string;
}

const PROJECT_SEARCH_THRESHOLD = 6;

export function pathLeaf(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || p;
}

function pathParentLeaf(p: string): string | null {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : null;
}

/** Excludes per-task temporary/scratch workspaces (e.g. ~/.pi/workspace/*, ~/pi-cwd/*) from project scope list. */
export function isTemporaryWorkspacePath(cwd: string): boolean {
  const normalized = cwd.replace(/\\/g, "/");
  return /(?:^|\/)\.pi\/workspace(?:\/|$)/.test(normalized)
    || /(?:^|\/)pi-cwd(?:\/|$)/.test(normalized);
}

/** Merges current cwd + known projects while filtering out temporary scratch workspaces. */
export function buildScopeProjectOptions(
  cwd: string | null | undefined,
  projects: readonly PluginScopeProjectOption[] = [],
): PluginScopeProjectOption[] {
  const seen = new Set<string>();
  const list: PluginScopeProjectOption[] = [];
  const trimmedCwd = cwd?.trim() || "";
  if (trimmedCwd && !isTemporaryWorkspacePath(trimmedCwd)) {
    const existing = projects.find((p) => p.cwd === trimmedCwd);
    list.push(existing ?? { cwd: trimmedCwd, label: pathLeaf(trimmedCwd) });
    seen.add(trimmedCwd);
  }
  for (const p of projects) {
    if (!p.cwd || seen.has(p.cwd) || isTemporaryWorkspacePath(p.cwd)) continue;
    seen.add(p.cwd);
    list.push(p);
  }
  return list;
}

function MonitorIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8" />
      <path d="M12 17v4" />
    </svg>
  );
}

function UserCircleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="9.5" r="3" />
      <path d="M6.8 18.8a6 6 0 0 1 10.4 0" />
    </svg>
  );
}

function FolderSmallIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={scopeStyles.triggerChevron}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckSmallIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={scopeStyles.itemCheck}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/** ZCode-style PluginScopeMenu: single-row rounded dropdown ("本机 · 用户" / "本机 · 项目名"). */
export function PluginScopeMenu({
  selectedScopeKey,
  projects,
  onChange,
  disabled = false,
}: {
  selectedScopeKey: string;
  projects: readonly PluginScopeProjectOption[];
  onChange: (nextKey: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const isUser = selectedScopeKey === "user";
  const selectedProject = isUser ? null : projects.find((p) => p.cwd === selectedScopeKey) ?? null;
  const triggerName = isUser ? "用户" : (selectedProject?.label ?? pathLeaf(selectedScopeKey));

  const labelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of projects) counts.set(p.label, (counts.get(p.label) ?? 0) + 1);
    return counts;
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => `${p.label} ${p.cwd}`.toLowerCase().includes(q));
  }, [projects, filter]);

  return (
    <div ref={wrapRef} className={scopeStyles.wrap}>
      <button
        type="button"
        disabled={disabled}
        className={scopeStyles.trigger}
        data-plugin-scope-trigger="true"
        data-plugin-scope-key={selectedScopeKey}
        aria-haspopup="menu"
        aria-expanded={open}
        title={isUser ? "本机 · 用户" : `本机 · ${triggerName}（${selectedScopeKey}）`}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
          setFilter("");
        }}
      >
        {isUser ? <MonitorIcon /> : <FolderSmallIcon />}
        <span className={scopeStyles.triggerLabel}>
          <span className={scopeStyles.triggerDevice}>本机</span>
          <span className={scopeStyles.triggerSep} aria-hidden="true">·</span>
          <span className={scopeStyles.triggerName}>{triggerName}</span>
        </span>
        <ChevronDownIcon />
      </button>

      {open && (
        <div className={`${scopeStyles.dropdown} motion-open-down`} role="menu">
          <div className={scopeStyles.heading}>本机</div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={isUser}
            className={`${scopeStyles.item}${isUser ? ` ${scopeStyles.itemSelected}` : ""}`}
            onClick={() => {
              onChange("user");
              setOpen(false);
            }}
          >
            <UserCircleIcon />
            <span className={scopeStyles.itemText}>
              <span className={scopeStyles.itemName}>用户</span>
            </span>
            {isUser && <CheckSmallIcon />}
          </button>

          {projects.length > 0 && (
            <>
              <div className={scopeStyles.sep} />
              <div className={scopeStyles.heading}>项目</div>
              {projects.length > PROJECT_SEARCH_THRESHOLD && (
                <div className={scopeStyles.search}>
                  <input
                    type="text"
                    className={scopeStyles.searchInput}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="搜索项目"
                    autoFocus
                  />
                </div>
              )}
              <div className={`${scopeStyles.list} scrollbar-subtle`}>
                {filteredProjects.length === 0 ? (
                  <div className={scopeStyles.empty}>没有匹配的项目</div>
                ) : (
                  filteredProjects.map((proj) => {
                    const selected = !isUser && selectedScopeKey === proj.cwd;
                    const parent = (labelCounts.get(proj.label) ?? 0) > 1 ? pathParentLeaf(proj.cwd) : null;
                    return (
                      <button
                        key={proj.cwd}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        title={proj.cwd}
                        className={`${scopeStyles.item}${selected ? ` ${scopeStyles.itemSelected}` : ""}`}
                        onClick={() => {
                          onChange(proj.cwd);
                          setOpen(false);
                        }}
                      >
                        <FolderSmallIcon />
                        <span className={scopeStyles.itemText}>
                          <span className={scopeStyles.itemName}>{proj.label}</span>
                          {parent && <span className={scopeStyles.itemParent}>{parent}</span>}
                        </span>
                        {selected && <CheckSmallIcon />}
                      </button>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
