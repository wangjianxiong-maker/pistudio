"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AutomationTaskView } from "@/lib/automations";
import {
  AUTOMATION_TEMPLATES,
  CRON_PRESETS,
  describeCron,
  formatScheduleTime,
  type AutomationTemplate,
  type AutomationTemplateIcon,
} from "@/lib/cron-format";
import { CalendarClockIcon, FolderIcon } from "./SidebarIcons";
import { ProviderIcon } from "./ProviderIcon";

export interface AutomationProjectOption {
  cwd: string;
  label: string;
}

interface AutomationsPanelProps {
  projects: AutomationProjectOption[];
  onOpenSession: (sessionId: string) => void;
  onSessionsMutated?: () => void;
}

type MainTab = "automations" | "workflows";
type EditorTab = "settings" | "history";
type ScheduleKind = "daily" | "weekdays" | "weekly" | "hourly" | "interval" | "custom";

interface ScheduleDraft {
  kind: ScheduleKind;
  time: string;
  weekdays: number[];
  hourlyMinute: number;
  intervalMinutes: number;
  customCron: string;
}

interface FormState {
  id: string | null;
  name: string;
  prompt: string;
  hasSchedule: boolean;
  schedule: ScheduleDraft;
  cwd: string;
  enabled: boolean;
}

const WEEKDAY_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: "一" },
  { value: 2, label: "二" },
  { value: 3, label: "三" },
  { value: 4, label: "四" },
  { value: 5, label: "五" },
  { value: 6, label: "六" },
  { value: 0, label: "日" },
];

const INTERVAL_OPTIONS = [5, 10, 15, 30] as const;
const HOURLY_MINUTE_OPTIONS = [0, 15, 30, 45] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseCronToSchedule(cron: string): ScheduleDraft {
  const trimmed = cron.trim().replace(/\s+/g, " ");
  const base: ScheduleDraft = {
    kind: "weekdays",
    time: "09:00",
    weekdays: [1],
    hourlyMinute: 0,
    intervalMinutes: 15,
    customCron: trimmed || "0 9 * * 1-5",
  };
  const parts = trimmed.split(" ");
  if (parts.length !== 5) return { ...base, kind: "custom" };
  const [min, hour, dom, mon, dow] = parts;

  if (min.startsWith("*/") && hour === "*" && dom === "*" && mon === "*" && dow === "*") {
    const step = Number(min.slice(2));
    if (INTERVAL_OPTIONS.includes(step as (typeof INTERVAL_OPTIONS)[number])) {
      return { ...base, kind: "interval", intervalMinutes: step };
    }
  }

  if (/^\d+$/.test(min) && hour === "*" && dom === "*" && mon === "*" && dow === "*") {
    const m = Number(min);
    if (HOURLY_MINUTE_OPTIONS.includes(m as (typeof HOURLY_MINUTE_OPTIONS)[number])) {
      return { ...base, kind: "hourly", hourlyMinute: m };
    }
  }

  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === "*" && mon === "*") {
    const m = Number(min);
    const h = Number(hour);
    if (m >= 0 && m <= 59 && h >= 0 && h <= 23) {
      const time = `${pad2(h)}:${pad2(m)}`;
      if (dow === "*") return { ...base, kind: "daily", time };
      if (dow === "1-5") return { ...base, kind: "weekdays", time };
      if (/^[0-7](,[0-7])*$/.test(dow)) {
        const days = Array.from(
          new Set(dow.split(",").map((v) => (Number(v) === 7 ? 0 : Number(v)))),
        );
        if (days.length > 0) {
          return { ...base, kind: "weekly", time, weekdays: days };
        }
      }
    }
  }

  return { ...base, kind: "custom", customCron: trimmed };
}

function scheduleToCron(schedule: ScheduleDraft): string {
  if (schedule.kind === "custom") return schedule.customCron.trim();
  if (schedule.kind === "interval") return `*/${schedule.intervalMinutes} * * * *`;
  if (schedule.kind === "hourly") return `${schedule.hourlyMinute} * * * *`;

  const [rawH, rawM] = schedule.time.split(":");
  const h = Math.min(23, Math.max(0, Number(rawH) || 0));
  const m = Math.min(59, Math.max(0, Number(rawM) || 0));
  if (schedule.kind === "daily") return `${m} ${h} * * *`;
  if (schedule.kind === "weekdays") return `${m} ${h} * * 1-5`;

  const days = schedule.weekdays.length > 0 ? schedule.weekdays : [1];
  return `${m} ${h} * * ${days.join(",")}`;
}

function makeEmptyForm(defaultCwd = ""): FormState {
  return {
    id: null,
    name: "",
    prompt: "",
    hasSchedule: false,
    schedule: parseCronToSchedule("0 9 * * 1-5"),
    cwd: defaultCwd,
    enabled: true,
  };
}

function shortPathLabel(cwd: string | null, projects: AutomationProjectOption[]): string {
  if (!cwd) return "独立工作空间";
  const matched = projects.find((p) => p.cwd === cwd);
  if (matched) return matched.label;
  const parts = cwd.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || cwd;
}

function statusLabel(task: AutomationTaskView): { text: string; tone: "running" | "success" | "error" | "paused" | "idle" } {
  if (task.lastRunStatus === "running") return { text: "运行中", tone: "running" };
  if (task.lastRunStatus === "error") return { text: "上次失败", tone: "error" };
  if (!task.enabled) return { text: "已暂停", tone: "paused" };
  if (task.lastRunStatus === "success") return { text: "上次成功", tone: "success" };
  return { text: "等待触发", tone: "idle" };
}

function TemplateIcon({ kind }: { kind: AutomationTemplateIcon }) {
  if (kind === "target") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (kind === "pulse") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="22 12 18 12 15 20 9 4 6 12 2 12" />
      </svg>
    );
  }
  if (kind === "doc") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <path d="M14 2v4a2 2 0 0 0 2 2h4" />
        <path d="M10 13H8" />
        <path d="M16 17H8" />
        <path d="M16 13h-2" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="8" x2="21" y1="6" y2="6" />
      <line x1="8" x2="21" y1="12" y2="12" />
      <line x1="8" x2="21" y1="18" y2="18" />
      <line x1="3" x2="3.01" y1="6" y2="6" />
      <line x1="3" x2="3.01" y1="12" y2="12" />
      <line x1="3" x2="3.01" y1="18" y2="18" />
    </svg>
  );
}

function formatThinkingLevelZh(level: string | null | undefined): string {
  switch ((level ?? "").toLowerCase()) {
    case "off": return "关闭";
    case "minimal": return "极低";
    case "low": return "低";
    case "medium": return "中等";
    case "high": return "高";
    case "xhigh":
    case "max": return "最高";
    default: return "默认";
  }
}

export function AutomationsPanel({
  projects,
  onOpenSession,
  onSessionsMutated,
}: AutomationsPanelProps) {
  const [mainTab, setMainTab] = useState<MainTab>("automations");
  const [tasks, setTasks] = useState<AutomationTaskView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<EditorTab>("settings");
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [cwdMenuOpen, setCwdMenuOpen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [form, setForm] = useState<FormState>(() => makeEmptyForm(projects[0]?.cwd ?? ""));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [runningIds, setRunningIds] = useState<Set<string>>(() => new Set());
  const [busyToggleIds, setBusyToggleIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [defaultModelRef, setDefaultModelRef] = useState<{ provider: string; modelId: string } | null>(null);
  const [defaultModelLabel, setDefaultModelLabel] = useState<string>("默认模型");
  const [defaultThinkingLabel, setDefaultThinkingLabel] = useState<string>("最高");

  const createMenuRef = useRef<HTMLDivElement>(null);
  const cwdMenuRef = useRef<HTMLDivElement>(null);
  const modeMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/models", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        defaultModel?: { provider?: string; modelId?: string } | null;
        defaultThinkingLevel?: string | null;
      } | null) => {
        if (cancelled || !data) return;
        const dm = data.defaultModel;
        if (dm?.provider && dm?.modelId) {
          setDefaultModelRef({ provider: dm.provider, modelId: dm.modelId });
          setDefaultModelLabel(`${dm.provider}/${dm.modelId}`);
        }
        if (data.defaultThinkingLevel) {
          setDefaultThinkingLabel(formatThinkingLevelZh(data.defaultThinkingLevel));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!createMenuOpen && !cwdMenuOpen && !modeMenuOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (createMenuOpen && !createMenuRef.current?.contains(target)) setCreateMenuOpen(false);
      if (cwdMenuOpen && !cwdMenuRef.current?.contains(target)) setCwdMenuOpen(false);
      if (modeMenuOpen && !modeMenuRef.current?.contains(target)) setModeMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [createMenuOpen, cwdMenuOpen, modeMenuOpen]);

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/automations", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "加载定时任务失败");
      }
      setTasks(Array.isArray(data.tasks) ? data.tasks : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载定时任务失败");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (!editorOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        if (cwdMenuOpen || modeMenuOpen) {
          setCwdMenuOpen(false);
          setModeMenuOpen(false);
          return;
        }
        setEditorOpen(false);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editorOpen, saving, cwdMenuOpen, modeMenuOpen]);

  const hasRunningTask = useMemo(
    () => tasks.some((t) => t.lastRunStatus === "running"),
    [tasks],
  );
  useEffect(() => {
    if (!hasRunningTask) return;
    const timer = window.setInterval(() => {
      void loadTasks(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasRunningTask, loadTasks]);

  const openCreateView = useCallback((template?: AutomationTemplate) => {
    setCreateMenuOpen(false);
    setFormError(null);
    setConfirmDeleteId(null);
    setEditorTab("settings");
    setCwdMenuOpen(false);
    setModeMenuOpen(false);
    if (template) {
      setForm({
        id: null,
        name: template.name,
        prompt: template.prompt,
        hasSchedule: true,
        schedule: parseCronToSchedule(template.cron),
        cwd: projects[0]?.cwd ?? "",
        enabled: true,
      });
      setSchedulePickerOpen(false);
    } else {
      setForm(makeEmptyForm(projects[0]?.cwd ?? ""));
      setSchedulePickerOpen(false);
    }
    setEditorOpen(true);
  }, [projects]);

  const openEditView = useCallback((task: AutomationTaskView, initialTab: EditorTab = "settings") => {
    setFormError(null);
    setConfirmDeleteId(null);
    setEditorTab(initialTab);
    setCwdMenuOpen(false);
    setModeMenuOpen(false);
    setSchedulePickerOpen(false);
    setForm({
      id: task.id,
      name: task.name,
      prompt: task.prompt,
      hasSchedule: Boolean(task.cron),
      schedule: parseCronToSchedule(task.cron),
      cwd: task.cwd ?? "",
      enabled: task.enabled,
    });
    setEditorOpen(true);
  }, []);

  const resolvedCron = useMemo(() => scheduleToCron(form.schedule), [form.schedule]);
  const editingTask = useMemo(
    () => (form.id ? tasks.find((t) => t.id === form.id) ?? null : null),
    [form.id, tasks],
  );
  const canSubmit = Boolean(form.prompt.trim() && form.hasSchedule && resolvedCron.trim());

  const handleSave = useCallback(async (e?: React.FormEvent) => {
    e?.preventDefault();
    setFormError(null);
    const name = form.name.trim() || "未命名定时任务";
    const prompt = form.prompt.trim();
    const cron = resolvedCron.trim();
    if (!form.hasSchedule || !cron) {
      setFormError("请先添加执行计划");
      setSchedulePickerOpen(true);
      return;
    }
    if (!prompt) {
      setFormError("请输入执行指令");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name,
        prompt,
        cron,
        cwd: form.cwd || null,
        enabled: form.enabled,
      };
      const url = form.id ? `/api/automations/${encodeURIComponent(form.id)}` : "/api/automations";
      const method = form.id ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "保存失败");
      }
      setEditorOpen(false);
      await loadTasks(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }, [form, resolvedCron, loadTasks]);

  const handleToggleEnabled = useCallback(async (task: AutomationTaskView) => {
    setBusyToggleIds((prev) => new Set(prev).add(task.id));
    try {
      const res = await fetch(`/api/automations/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !task.enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "切换状态失败");
      }
      if (data.task) {
        setTasks((prev) => prev.map((item) => (item.id === task.id ? data.task : item)));
      } else {
        await loadTasks(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换状态失败");
    } finally {
      setBusyToggleIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }
  }, [loadTasks]);

  const handleRunNow = useCallback(async (task: AutomationTaskView) => {
    setRunningIds((prev) => new Set(prev).add(task.id));
    setError(null);
    try {
      const res = await fetch(`/api/automations/${encodeURIComponent(task.id)}/run`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "立即运行失败");
      }
      if (data.task) {
        setTasks((prev) => prev.map((item) => (item.id === task.id ? data.task : item)));
      }
      onSessionsMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "立即运行失败");
    } finally {
      setRunningIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }
  }, [onSessionsMutated]);

  const handleDeleteConfirmed = useCallback(async (taskId: string) => {
    setDeletingId(taskId);
    try {
      const res = await fetch(`/api/automations/${encodeURIComponent(taskId)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "删除失败");
      }
      setTasks((prev) => prev.filter((item) => item.id !== taskId));
      setConfirmDeleteId(null);
      if (form.id === taskId) {
        setEditorOpen(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setDeletingId(null);
    }
  }, [form.id]);

  const updateSchedule = useCallback((patch: Partial<ScheduleDraft>) => {
    setForm((prev) => ({
      ...prev,
      hasSchedule: true,
      schedule: { ...prev.schedule, ...patch },
    }));
  }, []);

  const toggleWeekday = useCallback((day: number) => {
    setForm((prev) => {
      const exists = prev.schedule.weekdays.includes(day);
      const next = exists
        ? prev.schedule.weekdays.filter((d) => d !== day)
        : [...prev.schedule.weekdays, day];
      if (next.length === 0) return prev;
      const order = [1, 2, 3, 4, 5, 6, 0];
      next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      return {
        ...prev,
        hasSchedule: true,
        schedule: { ...prev.schedule, weekdays: next },
      };
    });
  }, []);

  // ── Page 2: ZCode-style inline Create / Edit view (matches screenshot 2) ──
  if (editorOpen) {
    const runs = editingTask?.runs ?? [];
    return (
      <div className="automations-page scrollbar-subtle">
        <div className="automations-container iwork-store-container zauto-editor-container">
          <div className="zauto-breadcrumb">
            <button
              type="button"
              className="zauto-breadcrumb-link"
              disabled={saving}
              onClick={() => {
                setEditorOpen(false);
                setConfirmDeleteId(null);
              }}
            >
              自动化
            </button>
            <span className="zauto-breadcrumb-sep" aria-hidden="true">›</span>
            <span className="zauto-breadcrumb-current">
              {form.id ? (form.name.trim() || "编辑任务") : "新建任务"}
            </span>
          </div>

          <div className="zauto-editor-shell">
          <div className="zauto-editor-head">
            <h1 className="zauto-editor-title">{form.id ? "编辑定时任务" : "新建定时任务"}</h1>
            <p className="zauto-editor-subtitle">配置任务的执行时间、指令和运行方式。</p>
          </div>

          <div className="zauto-editor-bar">
            <div className="zauto-pill-tabs" role="tablist" aria-label="任务视图">
              <button
                type="button"
                role="tab"
                aria-selected={editorTab === "settings"}
                className={`zauto-pill-tab${editorTab === "settings" ? " is-active" : ""}`}
                onClick={() => setEditorTab("settings")}
              >
                设置
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={editorTab === "history"}
                className={`zauto-pill-tab${editorTab === "history" ? " is-active" : ""}`}
                onClick={() => setEditorTab("history")}
              >
                历史
              </button>
            </div>

            <div className="zauto-editor-bar-right">
              {form.id && (
                confirmDeleteId === form.id ? (
                  <>
                    <button
                      type="button"
                      className="automations-ghost-btn is-danger"
                      disabled={deletingId === form.id}
                      onClick={() => void handleDeleteConfirmed(form.id!)}
                    >
                      {deletingId === form.id ? "删除中…" : "确认删除"}
                    </button>
                    <button
                      type="button"
                      className="automations-ghost-btn"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="automations-ghost-btn is-danger"
                    onClick={() => setConfirmDeleteId(form.id)}
                  >
                    删除
                  </button>
                )
              )}
              <button
                type="button"
                className={`zauto-submit-btn${canSubmit ? " is-ready" : ""}`}
                disabled={saving}
                onClick={() => void handleSave()}
              >
                {saving ? "保存中…" : form.id ? "保存更改" : "创建定时任务"}
              </button>
            </div>
          </div>

          {editorTab === "history" ? (
            <div className="zauto-history-box">
              {runs.length === 0 ? (
                <div className="zauto-history-empty">暂无运行历史</div>
              ) : (
                <div className="zauto-history-list">
                  {runs.map((run) => (
                    <div key={run.id} className="zauto-history-row">
                      <div className="zauto-history-row-left">
                        <span className={`automation-status-dot is-${run.status}`} aria-hidden="true" />
                        <span className="zauto-history-time">{formatScheduleTime(run.startedAt)}</span>
                        <span className="zauto-history-tag">{run.trigger === "manual" ? "手动运行" : "定时触发"}</span>
                        <span className={`zauto-history-status is-${run.status}`}>
                          {run.status === "running" ? "运行中" : run.status === "success" ? "成功" : "失败"}
                        </span>
                        {run.error && <span className="zauto-history-err" title={run.error}>{run.error}</span>}
                      </div>
                      {run.sessionId && (
                        <button
                          type="button"
                          className="automations-ghost-btn"
                          onClick={() => onOpenSession(run.sessionId!)}
                        >
                          查看对话
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => void handleSave(e)} className="zauto-form">
              <div className="zauto-field">
                <label className="zauto-label" htmlFor="auto-name">任务标题</label>
                <input
                  id="auto-name"
                  type="text"
                  className="zauto-input"
                  placeholder="未命名定时任务"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  autoFocus
                />
              </div>

              <div className="zauto-field">
                <span className="zauto-label">调度</span>
                {!form.hasSchedule ? (
                  <button
                    type="button"
                    className="zauto-schedule-trigger"
                    onClick={() => {
                      setForm((f) => ({ ...f, hasSchedule: true }));
                      setSchedulePickerOpen(true);
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                    <span>添加计划</span>
                  </button>
                ) : (
                  <div className="zauto-schedule-card">
                    <div className="zauto-schedule-row">
                      <button
                        type="button"
                        className="zauto-schedule-row-main"
                        onClick={() => setSchedulePickerOpen((v) => !v)}
                      >
                        <CalendarClockIcon size={15} />
                        <span className="zauto-schedule-desc">{describeCron(resolvedCron)}</span>
                        <code className="automation-cron-raw">{resolvedCron}</code>
                      </button>
                      <div className="zauto-schedule-row-actions">
                        <button
                          type="button"
                          className="zauto-inline-action"
                          onClick={() => setSchedulePickerOpen((v) => !v)}
                        >
                          {schedulePickerOpen ? "收起" : "修改"}
                        </button>
                        <button
                          type="button"
                          className="zauto-inline-action"
                          onClick={() => {
                            setForm((f) => ({ ...f, hasSchedule: false }));
                            setSchedulePickerOpen(false);
                          }}
                        >
                          移除
                        </button>
                      </div>
                    </div>

                    {schedulePickerOpen && (
                      <div className="zauto-schedule-panel">
                        <div className="automations-seg-group" role="tablist" aria-label="频率类型">
                          {([
                            { id: "daily", label: "每天" },
                            { id: "weekdays", label: "工作日" },
                            { id: "weekly", label: "每周" },
                            { id: "hourly", label: "每小时" },
                            { id: "interval", label: "间隔分钟" },
                            { id: "custom", label: "自定义" },
                          ] as const).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              role="tab"
                              aria-selected={form.schedule.kind === item.id}
                              className={`automations-seg-btn${form.schedule.kind === item.id ? " is-active" : ""}`}
                              onClick={() => updateSchedule({ kind: item.id, customCron: resolvedCron })}
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>

                        {(form.schedule.kind === "daily" || form.schedule.kind === "weekdays" || form.schedule.kind === "weekly") && (
                          <div className="automations-schedule-controls">
                            {form.schedule.kind === "weekly" && (
                              <div className="automations-weekday-row" role="group" aria-label="选择星期">
                                {WEEKDAY_OPTIONS.map((day) => {
                                  const active = form.schedule.weekdays.includes(day.value);
                                  return (
                                    <button
                                      key={day.value}
                                      type="button"
                                      className={`automations-weekday-btn${active ? " is-active" : ""}`}
                                      aria-pressed={active}
                                      onClick={() => toggleWeekday(day.value)}
                                    >
                                      周{day.label}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            <div className="automations-time-row">
                              <label className="automations-inline-label" htmlFor="auto-time">执行时间</label>
                              <input
                                id="auto-time"
                                type="time"
                                className="automations-input automations-time-input"
                                value={form.schedule.time}
                                onChange={(e) => updateSchedule({ time: e.target.value || "09:00" })}
                              />
                            </div>
                          </div>
                        )}

                        {form.schedule.kind === "hourly" && (
                          <div className="automations-preset-row">
                            {HOURLY_MINUTE_OPTIONS.map((minute) => (
                              <button
                                key={minute}
                                type="button"
                                className={`automations-preset-chip${form.schedule.hourlyMinute === minute ? " is-selected" : ""}`}
                                onClick={() => updateSchedule({ hourlyMinute: minute })}
                              >
                                {minute === 0 ? "每小时整点 (:00)" : `每小时 :${pad2(minute)}`}
                              </button>
                            ))}
                          </div>
                        )}

                        {form.schedule.kind === "interval" && (
                          <div className="automations-preset-row">
                            {INTERVAL_OPTIONS.map((step) => (
                              <button
                                key={step}
                                type="button"
                                className={`automations-preset-chip${form.schedule.intervalMinutes === step ? " is-selected" : ""}`}
                                onClick={() => updateSchedule({ intervalMinutes: step })}
                              >
                                每 {step} 分钟
                              </button>
                            ))}
                          </div>
                        )}

                        {form.schedule.kind === "custom" && (
                          <div className="automations-field">
                            <div className="automations-preset-row">
                              {CRON_PRESETS.map((preset) => (
                                <button
                                  key={preset.id}
                                  type="button"
                                  className={`automations-preset-chip${form.schedule.customCron.trim() === preset.cron ? " is-selected" : ""}`}
                                  onClick={() => updateSchedule({ customCron: preset.cron })}
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                            <input
                              id="auto-cron"
                              type="text"
                              className="automations-input automations-mono"
                              placeholder="0 9 * * 1-5"
                              value={form.schedule.customCron}
                              onChange={(e) => updateSchedule({ customCron: e.target.value })}
                            />
                            <span className="automations-hint">标准 5 段 Cron：分 时 日 月 周</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="zauto-field">
                <label className="zauto-label" htmlFor="auto-prompt">指令</label>
                <div className="zauto-instruction-box">
                  <textarea
                    id="auto-prompt"
                    className="zauto-instruction-textarea"
                    rows={5}
                    placeholder="例如：Review 最近 24 小时的提交，总结可能引入的 bug 和修复建议"
                    value={form.prompt}
                    onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
                  />
                  <div className="zauto-instruction-footer">
                    <div className="zauto-instruction-footer-left">
                      <div ref={cwdMenuRef} className="zauto-footer-dropdown-wrap">
                        <button
                          type="button"
                          className="zauto-footer-btn"
                          onClick={() => {
                            setCwdMenuOpen((v) => !v);
                            setModeMenuOpen(false);
                          }}
                        >
                          <FolderIcon size={14} />
                          <span>{shortPathLabel(form.cwd || null, projects)}</span>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>
                        {cwdMenuOpen && (
                          <div className="zauto-dropdown-menu motion-open-down" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              className={`zauto-dropdown-item${form.cwd === "" ? " is-active" : ""}`}
                              onClick={() => {
                                setForm((f) => ({ ...f, cwd: "" }));
                                setCwdMenuOpen(false);
                              }}
                            >
                              <span>独立工作空间</span>
                              {form.cwd === "" && <span className="zauto-dropdown-check">✓</span>}
                            </button>
                            {projects.map((p) => (
                              <button
                                key={p.cwd}
                                type="button"
                                role="menuitem"
                                className={`zauto-dropdown-item${form.cwd === p.cwd ? " is-active" : ""}`}
                                title={p.cwd}
                                onClick={() => {
                                  setForm((f) => ({ ...f, cwd: p.cwd }));
                                  setCwdMenuOpen(false);
                                }}
                              >
                                <span>{p.label}</span>
                                {form.cwd === p.cwd && <span className="zauto-dropdown-check">✓</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div ref={modeMenuRef} className="zauto-footer-dropdown-wrap">
                        <button
                          type="button"
                          className="zauto-footer-btn"
                          onClick={() => {
                            setModeMenuOpen((v) => !v);
                            setCwdMenuOpen(false);
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2" />
                            <path d="M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2" />
                            <path d="M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8" />
                            <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
                          </svg>
                          <span>{form.enabled ? "自动执行" : "创建后暂停"}</span>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>
                        {modeMenuOpen && (
                          <div className="zauto-dropdown-menu motion-open-down" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              className={`zauto-dropdown-item${form.enabled ? " is-active" : ""}`}
                              onClick={() => {
                                setForm((f) => ({ ...f, enabled: true }));
                                setModeMenuOpen(false);
                              }}
                            >
                              <span>自动执行（保存后启用）</span>
                              {form.enabled && <span className="zauto-dropdown-check">✓</span>}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className={`zauto-dropdown-item${!form.enabled ? " is-active" : ""}`}
                              onClick={() => {
                                setForm((f) => ({ ...f, enabled: false }));
                                setModeMenuOpen(false);
                              }}
                            >
                              <span>创建后暂停调度</span>
                              {!form.enabled && <span className="zauto-dropdown-check">✓</span>}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="zauto-instruction-footer-right">
                      <span className="zauto-footer-meta" title="使用当前默认模型执行">
                        {defaultModelRef && (
                          <ProviderIcon id={defaultModelRef.provider} modelId={defaultModelRef.modelId} size={14} />
                        )}
                        <span>{defaultModelLabel}</span>
                      </span>
                      <span className="zauto-footer-meta" title="使用当前默认思考深度">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
                          <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
                          <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4" />
                        </svg>
                        <span>{defaultThinkingLabel}</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {formError && <div className="automations-form-error" role="alert">{formError}</div>}
            </form>
          )}
          </div>
        </div>
      </div>
    );
  }

  // ── Page 1: ZCode-style Automation Home (matches screenshot 1) ──
  return (
    <div className="automations-page scrollbar-subtle">
      <div className="automations-container iwork-store-container zauto-home-container">
        <div className="zauto-home-header">
          <div className="zauto-home-title-row">
            <div className="zauto-home-tabs" role="tablist" aria-label="自动化栏目">
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === "automations"}
                className={`zauto-home-tab${mainTab === "automations" ? " is-active" : ""}`}
                onClick={() => setMainTab("automations")}
              >
                自动化
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === "workflows"}
                className={`zauto-home-tab${mainTab === "workflows" ? " is-active" : ""}`}
                onClick={() => setMainTab("workflows")}
              >
                工作流
              </button>
            </div>
            {mainTab === "automations" && tasks.length > 0 && (
              <button
                type="button"
                className="zauto-black-btn"
                onClick={() => openCreateView()}
              >
                <span>创建定时任务</span>
              </button>
            )}
          </div>
          <p className="zauto-home-subtitle">
            {mainTab === "automations"
              ? "创建定时任务，或排队在闲时算力空闲时后台执行。"
              : "编排多步骤自动化工作流，按条件自动串联任务。"}
          </p>
        </div>

        {error && (
          <div className="automations-error-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="automations-link-btn" onClick={() => setError(null)}>
              关闭
            </button>
          </div>
        )}

        {mainTab === "workflows" ? (
          <div className="zauto-main-box is-empty">
            <div className="zauto-empty-label">还没有工作流</div>
            <button
              type="button"
              className="zauto-black-btn"
              onClick={() => {
                setMainTab("automations");
                openCreateView();
              }}
            >
              <span>创建定时任务</span>
            </button>
          </div>
        ) : loading ? (
          <div className="zauto-main-box is-empty">
            <div className="zauto-empty-label">正在加载定时任务…</div>
          </div>
        ) : tasks.length === 0 ? (
          <div className="zauto-main-box is-empty">
            <div className="zauto-empty-label">还没有定时任务</div>
            <div ref={createMenuRef} className="zauto-create-split-wrap">
              <div className="zauto-create-split">
                <button
                  type="button"
                  className="zauto-create-split-main"
                  onClick={() => openCreateView()}
                >
                  <span>创建定时任务</span>
                </button>
                <button
                  type="button"
                  className="zauto-create-split-caret"
                  aria-label="更多创建方式"
                  aria-expanded={createMenuOpen}
                  onClick={() => setCreateMenuOpen((v) => !v)}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
              </div>
              {createMenuOpen && (
                <div className="zauto-dropdown-menu is-centered motion-open-down" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="zauto-dropdown-item"
                    onClick={() => openCreateView()}
                  >
                    <span>空白定时任务</span>
                  </button>
                  {AUTOMATION_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      role="menuitem"
                      className="zauto-dropdown-item"
                      onClick={() => openCreateView(tpl)}
                    >
                      <span>从「{tpl.name}」创建</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="zauto-main-box">
            {tasks.map((task) => {
              const status = statusLabel(task);
              const isRunningNow = runningIds.has(task.id) || task.lastRunStatus === "running";
              const isToggling = busyToggleIds.has(task.id);
              const isConfirmingDelete = confirmDeleteId === task.id;
              return (
                <div key={task.id} className={`zauto-task-row${task.enabled ? "" : " is-paused"}`}>
                  <div className="zauto-task-row-head">
                    <button
                      type="button"
                      className="zauto-task-row-title-btn"
                      onClick={() => openEditView(task)}
                    >
                      <span className={`automation-status-dot is-${status.tone}`} aria-hidden="true" />
                      <span className="zauto-task-row-name">{task.name}</span>
                      <span className="zauto-task-row-schedule">{describeCron(task.cron)}</span>
                    </button>

                    <div className="zauto-task-row-right">
                      <button
                        type="button"
                        className="automations-ghost-btn"
                        disabled={isRunningNow}
                        onClick={() => void handleRunNow(task)}
                      >
                        {isRunningNow ? "运行中…" : "立即运行"}
                      </button>
                      <button
                        type="button"
                        className="automations-ghost-btn"
                        onClick={() => openEditView(task, "history")}
                      >
                        历史
                      </button>
                      <button
                        type="button"
                        className="automations-ghost-btn"
                        onClick={() => openEditView(task, "settings")}
                      >
                        编辑
                      </button>
                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            className="automations-ghost-btn is-danger"
                            disabled={deletingId === task.id}
                            onClick={() => void handleDeleteConfirmed(task.id)}
                          >
                            {deletingId === task.id ? "删除中…" : "确认删除"}
                          </button>
                          <button
                            type="button"
                            className="automations-ghost-btn"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="automations-ghost-btn is-danger"
                          disabled={deletingId === task.id}
                          onClick={() => setConfirmDeleteId(task.id)}
                        >
                          删除
                        </button>
                      )}
                      <label className="zauto-switch" aria-label={task.enabled ? "暂停任务" : "启用任务"}>
                        <input
                          type="checkbox"
                          checked={task.enabled}
                          disabled={isToggling}
                          onChange={() => void handleToggleEnabled(task)}
                        />
                        <span className="zauto-switch-track" />
                      </label>
                    </div>
                  </div>

                  <p className="zauto-task-row-prompt">{task.prompt}</p>

                  <div className="zauto-task-row-meta">
                    <span className="automation-meta-item" title={task.cwd ?? "~/.pi/workspace"}>
                      <FolderIcon size={13} />
                      <span>{shortPathLabel(task.cwd, projects)}</span>
                    </span>
                    <span className="automation-meta-sep">·</span>
                    <span className="automation-meta-item">
                      下次执行：{task.enabled ? formatScheduleTime(task.nextRunAt) : "已暂停"}
                    </span>
                    {task.lastRunAt && (
                      <>
                        <span className="automation-meta-sep">·</span>
                        <span className={`automation-meta-item is-${status.tone}`}>
                          {status.text}（{formatScheduleTime(task.lastRunAt)}）
                        </span>
                      </>
                    )}
                    {task.lastSessionId && (
                      <>
                        <span className="automation-meta-sep">·</span>
                        <button
                          type="button"
                          className="zauto-inline-link"
                          onClick={() => onOpenSession(task.lastSessionId!)}
                        >
                          查看最近对话
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <section className="zauto-templates-section">
          <h2 className="zauto-templates-heading">定时任务模板</h2>
          <div className="zauto-templates-grid">
            {AUTOMATION_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="zauto-template-card"
                onClick={() => openCreateView(tpl)}
              >
                <div className="zauto-template-title-row">
                  <span className="zauto-template-icon">
                    <TemplateIcon kind={tpl.icon} />
                  </span>
                  <span className="zauto-template-name">{tpl.name}</span>
                </div>
                <p className="zauto-template-desc">{tpl.description}</p>
                <div className="zauto-template-schedule">{tpl.scheduleLabel}</div>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
