"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface ActiveTooltip {
  lines: string[];
  anchorLeft: number;
  anchorRight: number;
  anchorTop: number;
  anchorBottom: number;
}

function findInteractiveHost(start: EventTarget | null): HTMLElement | null {
  if (!(start instanceof Element)) return null;
  let el: Element | null = start;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement) {
      const text = el.getAttribute("data-ztooltip") || el.getAttribute("title");
      if (text && text.trim()) {
        return el;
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
  const [overlay, setOverlay] = useState<ActiveTooltip | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: -9999,
    top: -9999,
    ready: false,
  });
  const [mounted, setMounted] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const activeHostRef = useRef<HTMLElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const lastClosedAtRef = useRef<number>(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const clearOpenTimer = () => {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
    };

    const hideNow = () => {
      clearOpenTimer();
      restoreNativeTitle(activeHostRef.current);
      if (activeHostRef.current) {
        activeHostRef.current = null;
        lastClosedAtRef.current = Date.now();
      }
      setOverlay(null);
    };

    const showForHost = (host: HTMLElement) => {
      if (!document.contains(host)) return;
      const rect = host.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const raw = host.getAttribute("data-ztooltip") || host.getAttribute("title") || "";
      const text = raw.trim();
      if (!text) return;
      const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) return;
      setPos({ left: -9999, top: -9999, ready: false });
      setOverlay({
        lines,
        anchorLeft: rect.left,
        anchorRight: rect.right,
        anchorTop: rect.top,
        anchorBottom: rect.bottom,
      });
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const host = findInteractiveHost(event.target);
      if (host === activeHostRef.current) return;
      hideNow();
      if (!host) return;
      activeHostRef.current = host;
      const nativeTitle = host.getAttribute("title");
      if (nativeTitle) {
        host.setAttribute("data-ztooltip", nativeTitle);
        host.removeAttribute("title");
      }
      const warm = Date.now() - lastClosedAtRef.current < 350;
      const delay = warm ? 40 : 200;
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (activeHostRef.current === host) {
          showForHost(host);
        }
      }, delay);
    };

    const onPointerOut = (event: PointerEvent) => {
      const current = activeHostRef.current;
      if (!current) return;
      const related = event.relatedTarget;
      if (related instanceof Node && current.contains(related)) return;
      hideNow();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", hideNow, true);
    document.addEventListener("scroll", hideNow, true);
    document.addEventListener("keydown", hideNow, true);
    window.addEventListener("blur", hideNow);

    return () => {
      hideNow();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", hideNow, true);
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
    setPos({ left, top, ready: true });
  }, [overlay]);

  if (!mounted || !overlay) return null;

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
