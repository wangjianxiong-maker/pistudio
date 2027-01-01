import { sessionOutput } from "@/lib/session-artifacts";
import { checkAnswerFile, matchesTurn } from "./answer-files";
import type { AgentMessage, SessionContext } from "@/lib/types";

export { sessionOutput };

// A plan request and its registered documents can be on different history pages.
export async function readSessionOutput(id: string, cwd: string, leaf: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ tail: "200", deferThinking: "1", deferMedia: "1" });
  if (leaf) params.set("leafId", leaf);
  const pages: AgentMessage[][] = [];
  const seen = new Set<string>();
  while (true) {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}/context?${params}`, { signal, cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { context }: { context: SessionContext } = await response.json();
    // Discard image data and tool output before fetching the next page.
    pages.push(context.messages.map(m => {
      if (m.role === "toolResult") return { ...m, content: [] };
      if (m.role === "assistant") return { ...m, content: m.content.filter(b => b.type === "text" || b.type === "toolCall") };
      if (m.role === "user" && Array.isArray(m.content)) return { ...m, content: m.content.filter(b => b.type === "text") };
      return m;
    }));
    if (!context.hasMore) break;
    const cursor = context.oldestEntryId;
    if (!cursor || seen.has(cursor)) throw new Error("Invalid session cursor");
    seen.add(cursor);
    params.set("before", cursor);
  }
  const { candidates, ...output } = sessionOutput(pages.reverse().flat(), cwd);
  const files: string[] = [];
  for (let i = 0; i < output.files.length; i += 6) {
    signal.throwIfAborted();
    const batch = output.files.slice(i, i + 6);
    const metadata = await Promise.all(batch.map(path => checkAnswerFile(path, cwd)));
    batch.forEach((path, index) => {
      const meta = metadata[index];
      if (meta && candidates.get(path)?.some(file => matchesTurn(file, meta))) files.push(path);
    });
  }
  return { ...output, files };
}

export type SessionOutputData = {
  topic: string;
  plans: { path: string; label: string; name: string }[];
  files: string[];
  skills: string[];
  connections: string[];
};

/** Track documents only. Summary metadata never opens a panel. */
export interface OutputSeen {
  docs: string[];
}

export function outputSeenOf(data: SessionOutputData): OutputSeen {
  return {
    docs: [
      ...data.plans.map(plan => `plan:${plan.path}`),
      ...data.files.map(path => `file:${path}`),
    ],
  };
}

/**
 * Compare a summary refresh with what was seen before. The first answer is
 * the baseline (old history never pops a panel open); later ones say whether
 * something new turned up and which document to open beside the chat.
 */
export function outputAutoOpen(previous: OutputSeen | null, data: SessionOutputData): {
  seen: OutputSeen;
  plan: string | null;
  file: string | null;
} {
  const seen = outputSeenOf(data);
  if (!previous) {
    return { seen, plan: null, file: null };
  }
  const known = new Set(previous.docs);
  const newPlans = data.plans.filter(plan => !known.has(`plan:${plan.path}`));
  const newFiles = data.files.filter(path => !known.has(`file:${path}`));
  return {
    seen,
    plan: newPlans[0]?.path ?? null,
    file: newFiles[0] ?? null,
  };
}
