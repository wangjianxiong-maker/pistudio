import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

/** Temporary desktop preview. Never write the sidebar preference or split widths. */
export function useSidebarPeek(enabled: boolean) {
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  const dismiss = useCallback(() => {
    cancel();
    setShown(false);
  }, [cancel]);
  const visible = enabled && shown;
  const enter = (event: PointerEvent) => {
    if (!enabled || event.pointerType !== "mouse" || event.buttons) return;
    cancel();
    if (!visible) timer.current = setTimeout(() => setShown(true), 140);
  };
  const leave = useCallback(() => {
    cancel();
    if (!visible) return;
    timer.current = setTimeout(() => {
      const node = panel.current;
      if (node?.matches(":hover") || node?.querySelector("input:focus, textarea:focus, [contenteditable]:focus, :focus-visible")
        || document.querySelector(".sidebar-menu")) return;
      setShown(false);
    }, 240);
  }, [cancel, visible]);

  useEffect(() => {
    if (!enabled) dismiss();
    return cancel;
  }, [enabled, dismiss, cancel]);
  useEffect(() => {
    if (!visible) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && !panel.current?.contains(target) && !target.closest(".sidebar-menu")) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector(".sidebar-menu")) dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("blur", dismiss);
    };
  }, [visible, dismiss]);
  return { panel, visible, enter, leave, cancel };
}
