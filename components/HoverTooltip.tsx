"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface ProjectHoverCardPayload {
  kind: "project";
  title: string;
  path: string;
}

interface TaskHoverCardPayload {
  kind: "task";
  title: string;
  workspaceName: string;
  path: string;
  lastActivity: string;
  branch?: string | null;
  isWorktree?: boolean;
  details?: string;
}

type HoverCardPayload = ProjectHoverCardPayload | TaskHoverCardPayload;

interface ActiveTooltip {
  mode: "tooltip";
  lines: string[];
  anchorLeft: number;
  anchorRight: number;
  anchorTop: number;
  anchorBottom: number;
}

interface ActiveHoverCard {
  mode: "card";
  payload: HoverCardPayload;
  anchorRight: number;
  anchorTop: number;
  anchorBottom: number;
}

type ActiveOverlay = ActiveTooltip | ActiveHoverCard;

function findInteractiveHost(start: EventTarget | null): { el: HTMLElement; mode: "card" | "tooltip" } | null {
  if (!(start instanceof Element)) return null;
  let el: Element | null = start;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement) {
      if (el.hasAttribute("data-hover-card")) {
        return { el, mode: "card" };
      }
      const text = el.getAttribute("data-ztooltip") || el.getAttribute("title");
      if (text && text.trim()) {
        return { el, mode: "tooltip" };
      }
    }
    el = el.parentElement;
  }
  return null;
}

function restoreNativeTitle(el: HTMLElement | null) {
  if (!el) return;
  const saved = el.getAttribute("data-ztooltip");
  if (saved !== null) {
    if (!el.getAttribute("title")) {
      el.setAttribute("title", saved);
    }
    el.removeAttribute("data-ztooltip");
  }
}

export function HoverTooltip() {
  const [overlay, setOverlay] = useState<ActiveOverlay | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: -9999,
    top: -9999,
    ready: false,
  });
  const [mounted, setMounted] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const activeHostRef = useRef<HTMLElement | null>(null);
  const activeModeRef = useRef<"card" | "tooltip" | null>(null);
  const overCardRef = useRef(false);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const lastClosedAtRef = useRef<number>(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const clearTimers = () => {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };

    const hideNow = () => {
      clearTimers();
      overCardRef.current = false;
      restoreNativeTitle(activeHostRef.current);
      if (activeHostRef.current) {
        activeHostRef.current = null;
        activeModeRef.current = null;
        lastClosedAtRef.current = Date.now();
      }
      setOverlay(null);
    };

    const showForHost = (host: HTMLElement, mode: "card" | "tooltip") => {
      if (!document.contains(host)) return;
      const rect = host.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      if (mode === "card") {
        const raw = host.getAttribute("data-hover-card");
        if (!raw) return;
        let payload: HoverCardPayload;
        try {
          payload = JSON.parse(raw) as HoverCardPayload;
        } catch {
          return;
        }
        const sidebarEl = host.closest(".uwork-sidebar");
        const sidebarRect = sidebarEl?.getBoundingClientRect();
        setPos({ left: -9999, top: -9999, ready: false });
        setOverlay({
          mode: "card",
          payload,
          anchorRight: sidebarRect ? sidebarRect.right : rect.right,
          anchorTop: rect.top,
          anchorBottom: rect.bottom,
        });
        return;
      }

      const raw = host.getAttribute("data-ztooltip") || host.getAttribute("title") || "";
      const text = raw.trim();
      if (!text) return;
      const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) return;
      setPos({ left: -9999, top: -9999, ready: false });
      setOverlay({
        mode: "tooltip",
        lines,
        anchorLeft: rect.left,
        anchorRight: rect.right,
        anchorTop: rect.top,
        anchorBottom: rect.bottom,
      });
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      if (overlayRef.current && event.target instanceof Node && overlayRef.current.contains(event.target)) {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        return;
      }
      const found = findInteractiveHost(event.target);
      if (found?.el === activeHostRef.current) {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        return;
      }
      clearTimers();
      restoreNativeTitle(activeHostRef.current);
      if (!found) {
        if (activeModeRef.current === "card") {
          closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            if (!overCardRef.current) hideNow();
          }, 120);
        } else {
          hideNow();
        }
        return;
      }

      activeHostRef.current = found.el;
      activeModeRef.current = found.mode;
      if (found.mode === "tooltip") {
        const nativeTitle = found.el.getAttribute("title");
        if (nativeTitle) {
          found.el.setAttribute("data-ztooltip", nativeTitle);
          found.el.removeAttribute("title");
        }
      }
      const warm = Date.now() - lastClosedAtRef.current < 350;
      const delay = found.mode === "card" ? (warm ? 80 : 280) : (warm ? 40 : 200);
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (activeHostRef.current === found.el) {
          showForHost(found.el, found.mode);
        }
      }, delay);
    };

    const onPointerOut = (event: PointerEvent) => {
      const current = activeHostRef.current;
      if (!current) return;
      const related = event.relatedTarget;
      if (related instanceof Node) {
        if (current.contains(related)) return;
        if (overlayRef.current?.contains(related)) return;
      }
      const next = findInteractiveHost(related);
      if (next?.el === current) return;
      if (!next) {
        if (activeModeRef.current === "card") {
          if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            if (!overCardRef.current) hideNow();
          }, 120);
        } else {
          hideNow();
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (overlayRef.current && event.target instanceof Node && overlayRef.current.contains(event.target)) {
        return;
      }
      hideNow();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", hideNow, true);
    document.addEventListener("keydown", hideNow, true);
    window.addEventListener("blur", hideNow);

    return () => {
      hideNow();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", hideNow, true);
      document.removeEventListener("keydown", hideNow, true);
      window.removeEventListener("blur", hideNow);
    };
  }, []);

  useLayoutEffect(() => {
    if (!overlay || !overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const pad = 8;
    let left: number;
    let top: number;

    if (overlay.mode === "card") {
      // ZCode HoverCard: side="right", align="start" (aligned to top of hovered row)
      left = Math.round(overlay.anchorRight + 6);
      if (left + rect.width > window.innerWidth - pad) {
        left = Math.max(pad, window.innerWidth - rect.width - pad);
      }
      top = Math.round(overlay.anchorTop);
      if (top + rect.height > window.innerHeight - pad) {
        top = Math.max(pad, window.innerHeight - rect.height - pad);
      }
      top = Math.max(pad, top);
    } else {
      const anchorCenterX = (overlay.anchorLeft + overlay.anchorRight) / 2;
      left = Math.round(anchorCenterX - rect.width / 2);
      left = Math.max(pad, Math.min(left, window.innerWidth - rect.width - pad));

      top = Math.round(overlay.anchorTop - rect.height - 6);
      if (top < pad) {
        top = Math.round(overlay.anchorBottom + 6);
      }
      if (top + rect.height > window.innerHeight - pad) {
        top = Math.max(pad, window.innerHeight - rect.height - pad);
      }
    }
    setPos({ left, top, ready: true });
  }, [overlay]);

  if (!mounted || !overlay) return null;

  if (overlay.mode === "card") {
    const p = overlay.payload;
    return createPortal(
      <div
        ref={overlayRef}
        role="tooltip"
        className="uwork-hover-card"
        style={{ left: pos.left, top: pos.top, opacity: pos.ready ? 1 : 0 }}
        onPointerEnter={() => {
          overCardRef.current = true;
          if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
          }
        }}
        onPointerLeave={() => {
          overCardRef.current = false;
          if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            if (!overCardRef.current) {
              activeHostRef.current = null;
              activeModeRef.current = null;
              setOverlay(null);
            }
          }, 100);
        }}
      >
        {p.kind === "project" ? (
          /* ZCode ProjectIdentityHoverCard */
          <div className="uwork-hover-card-body">
            <div className="uwork-hover-card-project-header">
              <strong className="uwork-hover-card-project-title">{p.title}</strong>
            </div>
            <dl className="uwork-hover-card-dl">
              <dt className="uwork-hover-card-dt">目录</dt>
              <dd className="uwork-hover-card-dd">{p.path || "—"}</dd>
            </dl>
          </div>
        ) : (
          /* ZCode TaskRowIdentityHoverCard */
          <div className="uwork-hover-card-body">
            <div className="uwork-hover-card-task-head">
              <span className="uwork-hover-card-task-icon" aria-hidden="true">
                {p.isWorktree ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5" />
                    <circle cx="13" cy="12" r="2" /><path d="M18 19c-2.8 0-5-2.2-5-5v8" /><circle cx="20" cy="19" r="2" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
                  </svg>
                )}
              </span>
              <div className="uwork-hover-card-task-ws">
                <div className="uwork-hover-card-task-ws-name">{p.workspaceName}</div>
                <div className="uwork-hover-card-task-path">{p.path}</div>
              </div>
            </div>
            <div className="uwork-hover-card-task-rows">
              <div className="uwork-hover-card-task-meta">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
                </svg>
                <span>最近活动：{p.lastActivity}{p.details ? ` · ${p.details}` : ""}</span>
              </div>
              {p.branch ? (
                <div className="uwork-hover-card-task-meta is-divided">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="6" x2="6" y1="3" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" />
                  </svg>
                  <span className="uwork-hover-card-branch">{p.branch}</span>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={overlayRef}
      role="tooltip"
      className="uwork-hover-tooltip"
      style={{
        left: pos.left,
        top: pos.top,
        opacity: pos.ready ? 1 : 0,
      }}
    >
      <div className="uwork-hover-tooltip-title">{overlay.lines[0]}</div>
      {overlay.lines.slice(1).map((line, idx) => (
        <div key={idx} className="uwork-hover-tooltip-desc">
          {line}
        </div>
      ))}
    </div>,
    document.body,
  );
}
