import { useSyncExternalStore } from "react";

export type BrowserGrant = { session: string; ticket: string; key: string };
export type BrowserPanelState = { session: string; key: string };
const panels = new Map<string, BrowserPanelState>();
const listeners = new Set<() => void>();
let snapshot: BrowserPanelState[] = [];
function updated() {
  snapshot = [...panels.values()];
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useBrowserPanel(id?: string) {
  return useSyncExternalStore(
    subscribe,
    () => (id ? panels.get(id) : undefined),
    () => undefined,
  );
}
export function useBrowserPanels() {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
export async function openBrowserManually(session: string) {
  const data = await browserRequest({ action: "manual", session });
  if (typeof data.key !== "string") throw new Error(data.error || "无法打开内置浏览器");
  showBrowser({ session, key: data.key, ticket: "" });
  return data;
}
export function showBrowser({ session, key }: BrowserGrant) {
  panels.set(session, { session, key });
  updated();
}
export async function browserRequest(
  body: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const res = await fetch("/api/browser-use", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "浏览器连接失败");
  return data;
}
export function closeBrowser(session: string) {
  const panel = panels.get(session);
  if (!panel) return;
  panels.delete(session);
  updated();
  void browserRequest({ ...panel, action: "dispose" }).catch(() => {});
}
