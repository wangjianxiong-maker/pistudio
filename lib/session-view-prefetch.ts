// A session picked in the sidebar opens from the view cache (lib/session-view-cache.ts):
// its first history window is read before the chat switches to it, so the chat
// mounts with its messages instead of a "Loading session..." frame. The old
// session stays on screen while the read runs, at most SELECT_WAIT_MS.

import { peekSessionViewSnapshot, setSessionViewSnapshot, type SessionViewSnapshot } from "./session-view-cache";
import type { AgentMessage } from "./types";

/** Longest a pick keeps the old session on screen while its view is read. */
export const SELECT_WAIT_MS = 200;
/** A row hovered this long is read ahead; moving across rows reads none. */
export const HOVER_PREFETCH_MS = 100;

/** The fields of a `GET /api/sessions/[id]` reply a view snapshot keeps. */
export interface SessionViewRead {
  snapshotRevision?: string | null;
  treeFormat?: "summary";
  tree: unknown;
  leafId: string | null;
  context: {
    messages: AgentMessage[];
    entryIds?: string[];
    oldestEntryId: string | null;
    hasMore: boolean;
    turnsBefore?: number;
    thinkingLevel: string;
    model: { provider: string; modelId: string } | null;
  };
  stats?: unknown;
  totalActiveMs?: number;
}

/** The read the chat makes when it opens a session; `force` also checks the file for appends. */
export function sessionViewReadUrl(sessionId: string, force = false): string {
  const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1", tree: "summary", tail: "20" });
  if (force) params.set("force", "1");
  return `/api/sessions/${encodeURIComponent(sessionId)}?${params}`;
}

/** The snapshot a read gives, or null for a read the cache cannot validate later. */
export function snapshotOfSessionRead(sessionId: string, read: SessionViewRead): Omit<SessionViewSnapshot, "savedAt"> | null {
  if (read.treeFormat !== "summary" || !read.snapshotRevision) return null;
  const entryIds = read.context.entryIds ?? [];
  return {
    sessionId,
    revision: read.snapshotRevision,
    messages: read.context.messages,
    entryIds,
    leafId: read.leafId,
    oldestEntryId: read.context.oldestEntryId,
    hasMore: read.context.hasMore,
    turnsBefore: read.context.turnsBefore ?? 0,
    summaryTree: read.tree,
    thinkingLevel: read.context.thinkingLevel,
    model: read.context.model,
    stats: read.stats,
    totalActiveMs: read.totalActiveMs,
    loadedEntryIds: entryIds,
  };
}

interface ViewFlight {
  controller: AbortController;
  done: Promise<void>;
  read?: SessionViewRead;
}
const flights = new Map<string, ViewFlight>();
let selection: { id: string; flight: ViewFlight } | undefined;

// Only an explicit pick probes for external writes. Hover must never evict a live wrapper.
function startRead(sessionId: string, selected: boolean): ViewFlight {
  const controller = new AbortController();
  const flight: ViewFlight = { controller, done: Promise.resolve() };
  flights.set(sessionId, flight);
  flight.done = (async () => {
    try {
      const res = await fetch(sessionViewReadUrl(sessionId, selected), { signal: controller.signal });
      if (!res.ok || controller.signal.aborted) return;
      const read = await res.json() as SessionViewRead;
      if (controller.signal.aborted) return;
      if (selected) flight.read = read;
      const snapshot = snapshotOfSessionRead(sessionId, read);
      if (snapshot && !peekSessionViewSnapshot(sessionId)) setSessionViewSnapshot(snapshot);
    } catch {
      // Failed prefetches fall back to the normal read on mount.
    } finally {
      if (flights.get(sessionId) === flight) flights.delete(sessionId);
    }
  })();
  return flight;
}

export function prefetchSessionView(sessionId: string): Promise<void> {
  if (peekSessionViewSnapshot(sessionId)) return Promise.resolve();
  return (flights.get(sessionId) ?? startRead(sessionId, false)).done;
}

/** Transfer a pick's forced read to the new chat exactly once, even after the wait elapsed. */
export async function takeSelectedRead(sessionId: string): Promise<SessionViewRead | undefined> {
  if (selection?.id !== sessionId) return;
  const { flight } = selection;
  selection = undefined;
  await flight.done;
  return flight.read;
}

let hoverTimer: ReturnType<typeof setTimeout> | undefined;

/** A row the pointer rests on is read ahead after HOVER_PREFETCH_MS. */
export function prefetchSessionViewOnHover(sessionId: string): void {
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => { void prefetchSessionView(sessionId); }, HOVER_PREFETCH_MS);
}

export function cancelHoverPrefetch(): void {
  clearTimeout(hoverTimer);
}

let navigationEpoch = 0;

/** Any other session pick or new session: a pick still waiting for its view is dropped. */
export function noteSessionNavigation(nextId?: string): void {
  navigationEpoch++;
  clearTimeout(hoverTimer);
  if (selection?.id !== nextId) selection = undefined;
  for (const [id, flight] of flights) {
    if (id === nextId) continue;
    flights.delete(id);
    flight.controller.abort();
  }
}

/**
 * Runs `select` once the session's view is cached, or after `maxWaitMs`, unless
 * another pick or navigation came first.
 */
export function selectWhenSessionViewReady(sessionId: string, select: () => void, maxWaitMs = SELECT_WAIT_MS): void {
  noteSessionNavigation(sessionId);
  const epoch = navigationEpoch;
  if (peekSessionViewSnapshot(sessionId)) {
    select();
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
  const existing = flights.get(sessionId);
  const flight = existing ?? startRead(sessionId, true);
  if (!existing) selection = { id: sessionId, flight };
  void Promise.race([flight.done, timeout]).then(() => {
    clearTimeout(timer);
    if (epoch === navigationEpoch) select();
  });
}

/** Test seam: drop all module state. */
export function resetSessionViewPrefetchForTests(): void {
  noteSessionNavigation();
  flights.clear();
  clearTimeout(hoverTimer);
  navigationEpoch = 0;
}
