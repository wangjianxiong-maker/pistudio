import { Cron } from "croner";
import { randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";
import { defaultCwdPath } from "@/lib/default-cwd";
import { allowFileRoot } from "@/lib/file-access";
import { startRpcSession } from "@/lib/rpc-manager";
import { invalidateSessionListCache } from "@/lib/session-reader";
import { errorMessage, refusal } from "@/lib/errors";

export type AutomationRunStatus = "running" | "success" | "error";

export interface AutomationRunRecord {
  id: string;
  startedAt: string;
  finishedAt?: string;
  status: AutomationRunStatus;
  sessionId?: string;
  cwd: string;
  trigger: "schedule" | "manual";
  error?: string;
}

export interface AutomationTask {
  id: string;
  name: string;
  prompt: string;
  cron: string;
  /** null means each run creates a fresh isolated ~/.pi/workspace/<ts>-<hex> folder. */
  cwd: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  lastRunStatus: AutomationRunStatus | null;
  lastRunError: string | null;
  lastSessionId: string | null;
  runs: AutomationRunRecord[];
}

export interface AutomationTaskView extends AutomationTask {
  nextRunAt: string | null;
}

export interface CreateAutomationInput {
  name: string;
  prompt: string;
  cron: string;
  cwd?: string | null;
  enabled?: boolean;
}

export interface UpdateAutomationInput {
  name?: string;
  prompt?: string;
  cron?: string;
  cwd?: string | null;
  enabled?: boolean;
}

const MAX_RUN_HISTORY = 12;

interface SchedulerState {
  started: boolean;
  jobs: Map<string, Cron>;
  tasks: AutomationTask[];
  storePath: string;
}

declare global {
  var __piStudioAutomationScheduler: SchedulerState | undefined;
}

export function defaultAutomationsStorePath(home = homedir()): string {
  return path.join(home, ".pi", "agent", "automations.json");
}

function getState(): SchedulerState {
  if (!globalThis.__piStudioAutomationScheduler) {
    globalThis.__piStudioAutomationScheduler = {
      started: false,
      jobs: new Map(),
      tasks: [],
      storePath: defaultAutomationsStorePath(),
    };
  }
  return globalThis.__piStudioAutomationScheduler;
}

/** Validate a cron expression using croner and return its next scheduled run ISO string. */
export function validateCronExpression(expression: string): { nextRunAt: string | null } {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw refusal("Cron 表达式不能为空", 400);
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) {
    throw refusal("Cron 表达式应为 5 位（分 时 日 月 周）或 6 位", 400);
  }
  try {
    const job = new Cron(trimmed, { paused: true });
    const next = job.nextRun();
    job.stop();
    return { nextRunAt: next ? next.toISOString() : null };
  } catch (err) {
    throw refusal(`无效的 Cron 表达式：${errorMessage(err)}`, 400);
  }
}

export function computeNextRunAt(cron: string, enabled: boolean): string | null {
  if (!enabled) return null;
  try {
    const job = new Cron(cron.trim(), { paused: true });
    const next = job.nextRun();
    job.stop();
    return next ? next.toISOString() : null;
  } catch {
    return null;
  }
}

function normalizeStoredTask(raw: unknown): AutomationTask | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.name !== "string" || typeof r.prompt !== "string" || typeof r.cron !== "string") {
    return null;
  }
  const runs: AutomationRunRecord[] = Array.isArray(r.runs)
    ? r.runs
        .filter((item): item is AutomationRunRecord => {
          if (!item || typeof item !== "object") return false;
          const x = item as Record<string, unknown>;
          return typeof x.id === "string" && typeof x.startedAt === "string" && typeof x.status === "string" && typeof x.cwd === "string";
        })
        .slice(0, MAX_RUN_HISTORY)
    : [];
  const lastRunStatus =
    r.lastRunStatus === "running" || r.lastRunStatus === "success" || r.lastRunStatus === "error"
      ? r.lastRunStatus
      : null;
  return {
    id: r.id,
    name: r.name,
    prompt: r.prompt,
    cron: r.cron,
    cwd: typeof r.cwd === "string" && r.cwd.trim() ? r.cwd.trim() : null,
    enabled: Boolean(r.enabled),
    createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
    lastRunAt: typeof r.lastRunAt === "string" ? r.lastRunAt : null,
    lastRunStatus,
    lastRunError: typeof r.lastRunError === "string" ? r.lastRunError : null,
    lastSessionId: typeof r.lastSessionId === "string" ? r.lastSessionId : null,
    runs,
  };
}

function loadTasksFromDisk(storePath: string): AutomationTask[] {
  try {
    if (!existsSync(storePath)) return [];
    const content = readFileSync(storePath, "utf8");
    const parsed = JSON.parse(content) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { tasks?: unknown }).tasks)
        ? (parsed as { tasks: unknown[] }).tasks
        : [];
    return list.map(normalizeStoredTask).filter((t): t is AutomationTask => t !== null);
  } catch {
    return [];
  }
}

function saveTasksToDisk(storePath: string, tasks: AutomationTask[]): void {
  const dir = path.dirname(storePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify({ version: 1, tasks }, null, 2) + "\n", "utf8");
  renameSync(tmpPath, storePath);
}

function stopJob(state: SchedulerState, taskId: string): void {
  const existing = state.jobs.get(taskId);
  if (existing) {
    existing.stop();
    state.jobs.delete(taskId);
  }
}

function scheduleJob(state: SchedulerState, task: AutomationTask): void {
  stopJob(state, task.id);
  if (!task.enabled) return;
  try {
    const job = new Cron(
      task.cron.trim(),
      { protect: true },
      () => {
        void executeAutomation(task.id, "schedule").catch((err) => {
          console.error(`[automations] scheduled run failed for ${task.id}:`, err);
        });
      },
    );
    state.jobs.set(task.id, job);
  } catch (err) {
    console.error(`[automations] failed to schedule task ${task.id} (${task.cron}):`, err);
  }
}

function toView(state: SchedulerState, task: AutomationTask): AutomationTaskView {
  const job = state.jobs.get(task.id);
  const next = job?.nextRun() ?? null;
  return {
    ...task,
    nextRunAt: task.enabled ? (next ? next.toISOString() : computeNextRunAt(task.cron, true)) : null,
  };
}

/** Idempotently load persisted tasks and start croner timers for enabled tasks. */
export function ensureAutomationSchedulerStarted(customStorePath?: string): void {
  const state = getState();
  if (customStorePath && customStorePath !== state.storePath) {
    for (const job of state.jobs.values()) job.stop();
    state.jobs.clear();
    state.storePath = customStorePath;
    state.started = false;
  }
  if (state.started) return;
  state.tasks = loadTasksFromDisk(state.storePath);
  for (const task of state.tasks) {
    if (task.enabled) scheduleJob(state, task);
  }
  state.started = true;
}

export function listAutomations(): AutomationTaskView[] {
  ensureAutomationSchedulerStarted();
  const state = getState();
  return state.tasks.map((task) => toView(state, task));
}

export function createAutomation(input: CreateAutomationInput): AutomationTaskView {
  ensureAutomationSchedulerStarted();
  const state = getState();
  const name = (input.name ?? "").trim();
  const prompt = (input.prompt ?? "").trim();
  const cron = (input.cron ?? "").trim();
  if (!name) throw refusal("请输入定时任务名称", 400);
  if (!prompt) throw refusal("请输入任务执行提示词", 400);
  validateCronExpression(cron);

  const cwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : null;
  if (cwd && !existsSync(cwd)) {
    throw refusal(`目录不存在：${cwd}`, 400);
  }

  const now = new Date().toISOString();
  const task: AutomationTask = {
    id: randomUUID(),
    name,
    prompt,
    cron,
    cwd,
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
    lastSessionId: null,
    runs: [],
  };

  state.tasks = [task, ...state.tasks];
  saveTasksToDisk(state.storePath, state.tasks);
  if (task.enabled) scheduleJob(state, task);
  return toView(state, task);
}

export function updateAutomation(id: string, input: UpdateAutomationInput): AutomationTaskView {
  ensureAutomationSchedulerStarted();
  const state = getState();
  const index = state.tasks.findIndex((t) => t.id === id);
  if (index === -1) throw refusal("未找到该定时任务", 404);

  const current = state.tasks[index];
  const nextName = input.name !== undefined ? input.name.trim() : current.name;
  const nextPrompt = input.prompt !== undefined ? input.prompt.trim() : current.prompt;
  const nextCron = input.cron !== undefined ? input.cron.trim() : current.cron;
  const nextCwd =
    input.cwd === undefined
      ? current.cwd
      : typeof input.cwd === "string" && input.cwd.trim()
        ? input.cwd.trim()
        : null;
  const nextEnabled = input.enabled !== undefined ? Boolean(input.enabled) : current.enabled;

  if (!nextName) throw refusal("请输入定时任务名称", 400);
  if (!nextPrompt) throw refusal("请输入任务执行提示词", 400);
  validateCronExpression(nextCron);
  if (nextCwd && !existsSync(nextCwd)) {
    throw refusal(`目录不存在：${nextCwd}`, 400);
  }

  const updated: AutomationTask = {
    ...current,
    name: nextName,
    prompt: nextPrompt,
    cron: nextCron,
    cwd: nextCwd,
    enabled: nextEnabled,
    updatedAt: new Date().toISOString(),
  };

  state.tasks[index] = updated;
  saveTasksToDisk(state.storePath, state.tasks);
  scheduleJob(state, updated);
  return toView(state, updated);
}

export function deleteAutomation(id: string): { deleted: true } {
  ensureAutomationSchedulerStarted();
  const state = getState();
  const index = state.tasks.findIndex((t) => t.id === id);
  if (index === -1) throw refusal("未找到该定时任务", 404);
  stopJob(state, id);
  state.tasks.splice(index, 1);
  saveTasksToDisk(state.storePath, state.tasks);
  return { deleted: true };
}

function recordRunUpdate(
  state: SchedulerState,
  taskId: string,
  runId: string,
  patch: Partial<AutomationRunRecord>,
): AutomationTask | null {
  const index = state.tasks.findIndex((t) => t.id === taskId);
  if (index === -1) return null;
  const task = state.tasks[index];
  const runs = task.runs.map((r) => (r.id === runId ? { ...r, ...patch } : r));
  const target = runs.find((r) => r.id === runId);
  const updated: AutomationTask = {
    ...task,
    runs,
    lastRunStatus: target ? target.status : task.lastRunStatus,
    lastRunError: target ? (target.error ?? null) : task.lastRunError,
    lastSessionId: target?.sessionId ?? task.lastSessionId,
  };
  state.tasks[index] = updated;
  saveTasksToDisk(state.storePath, state.tasks);
  return updated;
}

/** Run an automation task immediately by spawning a real pi AgentSession. */
export async function executeAutomation(
  id: string,
  trigger: "schedule" | "manual" = "manual",
): Promise<{ task: AutomationTaskView; sessionId: string }> {
  ensureAutomationSchedulerStarted();
  const state = getState();
  const index = state.tasks.findIndex((t) => t.id === id);
  if (index === -1) throw refusal("未找到该定时任务", 404);
  const task = state.tasks[index];

  let runCwd: string;
  if (task.cwd) {
    if (!existsSync(task.cwd)) {
      const errMsg = `目标目录不存在：${task.cwd}`;
      const now = new Date().toISOString();
      const failedRun: AutomationRunRecord = {
        id: randomUUID(),
        startedAt: now,
        finishedAt: now,
        status: "error",
        cwd: task.cwd,
        trigger,
        error: errMsg,
      };
      state.tasks[index] = {
        ...task,
        lastRunAt: now,
        lastRunStatus: "error",
        lastRunError: errMsg,
        runs: [failedRun, ...task.runs].slice(0, MAX_RUN_HISTORY),
      };
      saveTasksToDisk(state.storePath, state.tasks);
      throw refusal(errMsg, 400);
    }
    runCwd = task.cwd;
  } else {
    runCwd = defaultCwdPath();
    mkdirSync(runCwd, { recursive: true });
  }

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const tempKey = `__automation__${randomUUID()}`;

  try {
    const { session, realSessionId } = await startRpcSession(tempKey, "", runCwd);
    allowFileRoot(runCwd);
    invalidateSessionListCache();

    const runRecord: AutomationRunRecord = {
      id: runId,
      startedAt,
      status: "running",
      sessionId: realSessionId,
      cwd: runCwd,
      trigger,
    };

    const currentIdx = state.tasks.findIndex((t) => t.id === id);
    if (currentIdx !== -1) {
      const currentTask = state.tasks[currentIdx];
      state.tasks[currentIdx] = {
        ...currentTask,
        lastRunAt: startedAt,
        lastRunStatus: "running",
        lastRunError: null,
        lastSessionId: realSessionId,
        runs: [runRecord, ...currentTask.runs].slice(0, MAX_RUN_HISTORY),
      };
      saveTasksToDisk(state.storePath, state.tasks);
    }

    // Track completion asynchronously so the API response returns immediately with sessionId.
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    unsubscribe = session.onEvent((event) => {
      if (settled) return;
      const type = (event as { type?: string }).type;
      if (type === "agent_settled" || type === "agent_end") {
        settled = true;
        unsubscribe?.();
        recordRunUpdate(state, id, runId, {
          status: "success",
          finishedAt: new Date().toISOString(),
        });
      } else if (type === "session_ended") {
        settled = true;
        unsubscribe?.();
        recordRunUpdate(state, id, runId, {
          status: "success",
          finishedAt: new Date().toISOString(),
        });
      } else if (type === "error") {
        settled = true;
        unsubscribe?.();
        const msg =
          typeof (event as { error?: unknown }).error === "string"
            ? (event as { error: string }).error
            : "执行出错";
        recordRunUpdate(state, id, runId, {
          status: "error",
          finishedAt: new Date().toISOString(),
          error: msg,
        });
      }
    });

    await session.send({ type: "get_state" });
    await session.send({ type: "prompt", message: task.prompt });

    const latest = state.tasks.find((t) => t.id === id) ?? task;
    return { task: toView(state, latest), sessionId: realSessionId };
  } catch (err) {
    const errMsg = errorMessage(err);
    const failedAt = new Date().toISOString();
    const currentIdx = state.tasks.findIndex((t) => t.id === id);
    if (currentIdx !== -1) {
      const currentTask = state.tasks[currentIdx];
      const existingRun = currentTask.runs.find((r) => r.id === runId);
      if (existingRun) {
        recordRunUpdate(state, id, runId, {
          status: "error",
          finishedAt: failedAt,
          error: errMsg,
        });
      } else {
        const failedRun: AutomationRunRecord = {
          id: runId,
          startedAt,
          finishedAt: failedAt,
          status: "error",
          cwd: runCwd,
          trigger,
          error: errMsg,
        };
        state.tasks[currentIdx] = {
          ...currentTask,
          lastRunAt: startedAt,
          lastRunStatus: "error",
          lastRunError: errMsg,
          runs: [failedRun, ...currentTask.runs].slice(0, MAX_RUN_HISTORY),
        };
        saveTasksToDisk(state.storePath, state.tasks);
      }
    }
    throw err;
  }
}

/** Stop all active timers (used in tests). */
export function stopAllAutomationJobs(): void {
  const state = getState();
  for (const job of state.jobs.values()) job.stop();
  state.jobs.clear();
  state.started = false;
}
