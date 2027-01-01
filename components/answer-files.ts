import { createContext, useCallback, useEffect, useState } from "react";
import { encodeFilePathForApi } from "@/lib/file-paths";
import { isPathInside } from "@/lib/file-links";

export const AnswerFiles = createContext<{ cwd?: string; outputs?: ReadonlySet<string> } | null>(null);
export type AnswerFileMeta = { size: number; mtime: string };

export { matchesTurn } from "@/lib/session-artifacts";

// Inline references and output cards share a lookup, never a permanent positive
// cache. A later turn may create, replace or remove the same path.
const pending = new Map<string, Promise<AnswerFileMeta | null>>();
const listeners = new Map<string, Set<(value: AnswerFileMeta | null) => void>>();

export function checkAnswerFile(path: string, cwd?: string): Promise<AnswerFileMeta | null> {
  if (!cwd || !isPathInside(path, cwd)) return Promise.resolve(null);
  const url = `/api/files/${encodeFilePathForApi(path)}?type=meta&workspace=${encodeURIComponent(cwd)}`;
  const existing = pending.get(url);
  if (existing) return existing;
  const request = fetch(url, { cache: "no-store" }).then(async response => {
    if (!response.ok) return null;
    const data = await response.json();
    return Number.isFinite(data.size) && Number.isFinite(Date.parse(data.mtime))
      ? { size: data.size as number, mtime: data.mtime as string } : null;
  }).catch(() => null).then(meta => {
    pending.delete(url);
    for (const notify of listeners.get(JSON.stringify([cwd, path])) ?? []) notify(meta);
    return meta;
  });
  pending.set(url, request);
  return request;
}

export function useAnswerFile(path: string | null, cwd?: string) {
  const key = JSON.stringify([cwd, path]);
  const [state, setState] = useState<{ key: string; meta: AnswerFileMeta | null }>();
  const refresh = useCallback(() => path ? checkAnswerFile(path, cwd) : Promise.resolve(null), [path, cwd]);
  useEffect(() => {
    if (!path || !cwd || !isPathInside(path, cwd)) return;
    const subscribers = listeners.get(key) ?? new Set();
    const notify = (meta: AnswerFileMeta | null) => setState({ key, meta });
    subscribers.add(notify);
    listeners.set(key, subscribers);
    void refresh();
    return () => {
      subscribers.delete(notify);
      if (!subscribers.size) listeners.delete(key);
    };
  }, [key, path, cwd, refresh]);
  return { meta: state?.key === key ? state.meta : undefined, refresh };
}
