import { stripAnsi } from "./ansi";
import type { AgentMessage, ExtensionWidgetItem, ExtensionStatusItem } from "./types";

export function planRequest(message: AgentMessage) {
  if (message.role !== "custom" || message.customType !== "plan-context" || message.display) return;
  const text = typeof message.content === "string" ? message.content : message.content.map(b => b.type === "text" ? b.text : "").join("\n");
  const match = /^\[PLAN MODE\] Entered plan mode\.\n\nRequirement: ([\s\S]*?)\nPlan manifest file: ([^\n]+)\/\.tmp\/plans\/([^/\n]+)\/plan\.md(?:\n|$)/.exec(text.replace(/\r\n/g, "\n"));
  if (!match || match[3] === ".." || match[3] === ".") return;
  return { topic: match[1] === "(from conversation context)" ? "" : match[1], folder: `${match[2]}/.tmp/plans/${match[3]}` };
}

// /plan records an invisible custom message rather than a user turn. Only
// project the actual request into the transcript, never its template or rules.
export function displayPlanMessage(message: AgentMessage): AgentMessage {
  const request = planRequest(message);
  return request ? { role: "user", content: request.topic ? `/plan ${request.topic}` : "/plan", timestamp: message.timestamp } : message;
}

export function planSteps(markdown: string) {
  const steps: { text: string; done: boolean }[] = [];
  const implementation: typeof steps = [];
  let inSteps = false;
  let fence = "";
  for (const line of markdown.split(/\r?\n/)) {
    const delimiter = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter.startsWith(fence)) fence = "";
      continue;
    }
    if (!fence && /^##\s/.test(line)) inSteps = /^##\s+(实现步骤|实施步骤|执行步骤|Implementation|Steps)/i.test(line);
    const m = !fence && /^\s*(?:[-+*]|\d+[.)])\s+\[([ xX])\]\s+(.+)/.exec(line);
    if (m) {
      const step = { text: m[2].replace(/\*\*|`/g, "").trim(), done: m[1] !== " " };
      steps.push(step);
      if (inSteps) implementation.push(step);
    }
  }
  return implementation.length ? implementation : steps;
}

// A submitted document belongs to the answer that presented it, even if the
// user answered clarification questions after starting /plan.
export function planHistory(messages: readonly AgentMessage[]) {
  const cards = new Map<number, string[]>();
  const submissions = new Set<number>();
  // pi-plan can start pi-goal internally. Keep that bridge separate from an
  // explicit Goal, including the terminal status that outlives the plan turn.
  let linkedGoal = false;
  const records = new Map<number, number[]>();
  const executionStarts = new Set<number>();
  const documents = new Set<string>();
  let pendingRecords: number[] = [];
  let current: { folder: string; topic: string; files: string[]; state: string; revision: number; index: number } | undefined;
  let previous: typeof current | undefined;
  for (const [index, m] of messages.entries()) {
    const request = planRequest(m);
    if (request) {
      previous = undefined;
      pendingRecords = [];
      current = { ...request, files: [], state: "planning", revision: 0, index: -1 };
    }
    if (m.role === "custom" && !m.display && m.customType === "plan-update") {
      const file = (m.details as { file?: string })?.file;
      if (typeof file === "string" && /\/\.tmp\/plans\/[^/]+\/[^/]+\.md$/i.test(file)) {
        documents.add(file);
        if (!current?.files.includes(file)) {
          current = { folder: file.slice(0, file.lastIndexOf("/")), files: [file], topic: "", revision: 0, index: -1, state: "updating" };
        }
        current.state = "updating";
        current.revision++;
      }
    }
    if (m.role === "user") {
      pendingRecords = [];
      const text = typeof m.content === "string" ? m.content : m.content.find(b => b.type === "text")?.text;
      if (text?.startsWith("【目标】 ")) linkedGoal = false;
      if (!current && text?.startsWith("【计划】")) current = previous;
      if (current && ["executing", "complete", "updating"].includes(current.state)) {
        if (text?.startsWith("【计划】")) {
          current.state = "updating";
          current.revision++;
        } else {
          previous = current;
          current = undefined;
        }
      }
    }
    if (m.role === "toolResult" && m.toolName === "goal_control" && !m.isError) {
      const action = (m.details as { action?: string })?.action;
      if (action === "create") linkedGoal = false;
      if (linkedGoal && current?.state === "executing" && action === "complete") {
        current.state = "complete";
        records.get(current.index)?.push(index);
      }
    }
    if (m.role !== "toolResult" || m.toolName !== "plan" || m.isError) continue;
    const d = m.details as { action?: string; fileName?: string; goalOutcome?: { started?: boolean } } | undefined;
    // The loaded history page may start after the hidden plan request.
    if (d?.action === "complete") {
      executionStarts.add(index);
      linkedGoal = d.goalOutcome?.started === true;
    }
    if (!current) continue;
    if (d?.action === "abort") current = undefined;
    else if (d?.action === "complete") {
      current.state = "executing";
      records.get(current.index)?.push(index);
    } else if (d?.action === "submit-review") {
      current.state = "review";
      submissions.add(index);
      cards.delete(current.index);
      records.delete(current.index);
      current.index = index;
      if (current.files.length) {
        cards.set(index, [...current.files]);
        records.set(index, [...pendingRecords, index]);
      }
      pendingRecords = [];
    } else if (d?.action === "register-doc" && typeof d.fileName === "string" && /^[^/\\\r\n]+\.md$/i.test(d.fileName)) {
      const path = `${current.folder}/${d.fileName}`;
      documents.add(path);
      if (!current.files.includes(path)) current.files.push(path);
      current.state = "planning";
      pendingRecords.push(index);
      current.revision++;
    }
  }
  return { cards, current, previous, submissions, linkedGoal, records, executionStarts, documents };
}

export function redundantModeNotice(message: string) {
  return /^(?:Plan mode entered: .+\/\.tmp\/plans\/[^/]+\/plan\.md|Plan mode aborted\.|Goal paused\. Use \/goal resume to continue\.|Goal cleared\.|Objective completed ✓ \(\d+ turns\)|Goal waiting for \d+ background task\(s\) to complete\.)$/.test(message);
}

export function workProgress(messages: readonly AgentMessage[], widgets: ExtensionWidgetItem[], statuses: ExtensionStatusItem[], history = planHistory(messages), busy = false, selected = false) {
  const planning = [...widgets, ...statuses].some(item => item.key === "plan-mode");
  const plan = history.current ?? (selected ? history.previous : undefined);
  if (selected && plan?.files.length && !planning && (!history.current || (!busy && plan.state === "executing"))) {
    return { key: plan.folder, mode: "plan" as const, topic: plan.topic, files: plan.files, state: "idle" };
  }
  if (plan?.state === "updating") {
    return { key: plan.folder, mode: "plan" as const, topic: plan.topic, files: plan.files,
      state: busy ? "executing" : "idle" };
  }
  if (planning || (plan?.files.length && (plan.state === "complete" || (plan.state === "executing" && busy)))) {
    return { key: plan?.folder ?? "plan", mode: "plan" as const, topic: plan?.topic ?? "",
      files: plan?.files ?? [], state: plan?.state ?? "planning" };
  }
  if (history.linkedGoal) return null;
  const line = stripAnsi(statuses.find(s => s.key === "goal")?.text ?? "");
  let status = "";
  let topic = "";
  let started: number | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "toolResult" && m.toolName === "goal_control" && !m.isError && !status) {
      status = String((m.details as { status?: string })?.status ?? "");
    }
    if (m.role !== "user") continue;
    const text = typeof m.content === "string" ? m.content : m.content.map(b => b.type === "text" ? b.text : "").join("\n");
    if (text.startsWith("【目标】 ")) { topic = text.slice(5); started = m.timestamp; break; }
    if (!status && (!line || line.includes("Completed"))) return null;
  }
  if (!topic && !line.startsWith("◆ ")) return null;
  if (line.startsWith("◆ ")) {
    status = line.includes("Paused") ? "paused" : line.includes("Blocked") ? "blocked" : line.includes("Completed") ? "complete"
      : line.includes("budget exhausted") ? "budget_limited" : "active";
  }
  if (!topic && status === "complete") topic = "目标";
  const clock = /\| (\d+)m(?:(\d+)s)?(?: |$)/.exec(line);
  const elapsed = clock ? Number(clock[1]) * 60 + Number(clock[2] ?? 0) : undefined;
  return { started, elapsed, key: topic || "goal", mode: "goal" as const, files: [], topic: topic || line.split(" Turn ")[0].replace(/^◆ /, ""), state: status || "active" };
}
