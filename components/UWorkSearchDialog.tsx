"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SessionInfo } from "@/lib/types";
import { sessionRowTitle } from "./SessionTree";
import { BlocksIcon, FolderPlusIcon, MessageCirclePlusIcon, MessageIcon, SearchIcon } from "./SidebarIcons";
import { formatShortRelativeTime } from "@/lib/i18n/format";
import { useI18n } from "@/hooks/useI18n";

interface Props {
  open: boolean;
  sessions: SessionInfo[];
  archivedSessionIds: ReadonlySet<string>;
  projectNames?: Readonly<Record<string, string>>;
  onClose: () => void;
  onSelectSession: (session: SessionInfo) => void;
  onNewTask: () => void;
  onAddProject: () => void;
  onOpenPlugins?: () => void;
}

type ResultItem =
  | { id: string; kind: "action"; label: string; hint?: string; icon: "new" | "project" | "plugins"; run: () => void }
  | { id: string; kind: "session"; session: SessionInfo; title: string; project: string; time: string };

export function UWorkSearchDialog({
  open,
  sessions,
  archivedSessionIds,
  projectNames,
  onClose,
  onSelectSession,
  onNewTask,
  onAddProject,
  onOpenPlugins,
}: Props) {
  const { locale } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const items = useMemo<ResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const allActions: Extract<ResultItem, { kind: "action" }>[] = [
      { id: "action:new", kind: "action", label: "新建任务", hint: "⌘N", icon: "new", run: () => { onClose(); onNewTask(); } },
      { id: "action:project", kind: "action", label: "新建项目", icon: "project", run: () => { onClose(); onAddProject(); } },
      ...(onOpenPlugins ? [{ id: "action:plugins", kind: "action" as const, label: "插件市场", icon: "plugins" as const, run: () => { onClose(); onOpenPlugins(); } }] : []),
    ];
    const actions: ResultItem[] = allActions.filter((a) => !q || a.label.toLowerCase().includes(q));

    const now = new Date();
    const matchedSessions: ResultItem[] = sessions
      .filter((s) => !s.parentSessionId && !archivedSessionIds.has(s.id))
      .map((s) => {
        const title = sessionRowTitle(s);
        const project = projectNames?.[s.cwd] || s.cwd.split(/[\\/]/).filter(Boolean).pop() || "";
        return {
          id: `session:${s.id}`,
          kind: "session" as const,
          session: s,
          title,
          project,
          time: formatShortRelativeTime(s.modified, locale, now),
        };
      })
      .filter((item) => {
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.project.toLowerCase().includes(q) ||
          (item.session.firstMessage ?? "").toLowerCase().includes(q)
        );
      })
      .slice(0, 30);

    return [...actions, ...matchedSessions];
  }, [query, sessions, archivedSessionIds, projectNames, locale, onClose, onNewTask, onAddProject, onOpenPlugins]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open || typeof document === "undefined") return null;

  const actions = items.filter((item): item is Extract<ResultItem, { kind: "action" }> => item.kind === "action");
  const sessionItems = items.filter((item): item is Extract<ResultItem, { kind: "session" }> => item.kind === "session");

  const runItem = (item: ResultItem | undefined) => {
    if (!item) return;
    if (item.kind === "action") item.run();
    else {
      onClose();
      onSelectSession(item.session);
    }
  };

  return createPortal(
    <div
      className="uwork-dialog-backdrop motion-open-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="搜索任务与命令"
        className="uwork-command-dialog motion-open-dialog"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setActiveIndex((idx) => (items.length ? (idx + 1) % items.length : 0));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((idx) => (items.length ? (idx - 1 + items.length) % items.length : 0));
          } else if (event.key === "Enter") {
            event.preventDefault();
            runItem(items[activeIndex]);
          }
        }}
      >
        <div className="uwork-command-input-row">
          <SearchIcon size={16} className="uwork-command-search-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索任务、项目或命令..."
            className="uwork-command-input"
          />
          <kbd className="uwork-command-kbd">ESC</kbd>
        </div>

        <div className="uwork-command-list scrollbar-subtle">
          {items.length === 0 ? (
            <div className="uwork-command-empty">未找到匹配的任务或命令</div>
          ) : (
            <>
              {actions.length > 0 && (
                <div className="uwork-command-group">
                  <div className="uwork-command-group-label">快捷操作</div>
                  {actions.map((item) => {
                    const idx = items.indexOf(item);
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`uwork-command-item${isActive ? " is-active" : ""}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => runItem(item)}
                      >
                        <span className="uwork-command-item-icon">
                          {item.icon === "new" ? <MessageCirclePlusIcon size={15} /> : item.icon === "project" ? <FolderPlusIcon size={15} /> : <BlocksIcon size={15} />}
                        </span>
                        <span className="uwork-command-item-title">{item.label}</span>
                        {item.hint && <span className="uwork-command-item-meta">{item.hint}</span>}
                      </button>
                    );
                  })}
                </div>
              )}

              {sessionItems.length > 0 && (
                <div className="uwork-command-group">
                  <div className="uwork-command-group-label">任务列表</div>
                  {sessionItems.map((item) => {
                    const idx = items.indexOf(item);
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`uwork-command-item${isActive ? " is-active" : ""}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => runItem(item)}
                      >
                        <span className="uwork-command-item-icon">
                          <MessageIcon size={15} />
                        </span>
                        <span className="uwork-command-item-title">{item.title}</span>
                        {item.project && <span className="uwork-command-item-project">{item.project}</span>}
                        <span className="uwork-command-item-meta">{item.time}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
