import { goalModes, type GoalMode } from "@/lib/goal-mode";
import { useEffect, useRef, useState } from "react";
import { planSteps, type workProgress } from "@/lib/goal-progress";
import mentionStyles from "./MessageMentions.module.css";
import styles from "./GoalMarker.module.css";

export function GoalIcon({ mode }: { mode: GoalMode }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {mode === "goal" ? <><path d="M7 4a10 10 0 1 0 14 7M8 9a5 5 0 1 0 9 4M12 12V2l8 5-8 5Z"/></>
      : <><rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1" fill="var(--bg)"/><path d="M9 11h6m-6 5h6"/></>}
  </svg>;
}

export function GoalMarker({ mode, selected, onRemove }: { mode: GoalMode; selected?: boolean; onRemove?: () => void }) {
  const { label } = goalModes[mode];
  return <span role="listitem" title={label}
    className={`uwork-composer-plugin-chip is-plugin ${selected ? "is-selected" : mentionStyles.pluginChip}${onRemove ? "" : " is-in-message"}`}>
    <span className="uwork-composer-plugin-chip-icon" aria-hidden="true"><GoalIcon mode={mode}/></span>
    <span className="uwork-composer-plugin-chip-name">{label}</span>
    {onRemove && <button type="button" className="uwork-composer-plugin-chip-remove" aria-label={`移除 ${label}`} title={`移除 ${label}`} onClick={onRemove}>×</button>}
  </span>;
}

export function WorkProgress({ progress, onAction, onOpenPlanDetail, content }: {
  progress: NonNullable<ReturnType<typeof workProgress>>;
  onAction?: () => void;
  onOpenPlanDetail?: (path: string) => void;
  content?: string;
}) {
  const { mode, state, files, topic } = progress;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLLIElement>(null);
  const reported = mode === "goal" ? progress.elapsed : undefined;
  const [seconds, setSeconds] = useState(() => reported ?? (mode === "goal" && progress.started
    ? Math.max(0, Math.floor((Date.now() - progress.started) / 1000)) : 0));
  const active = mode === "goal" && state === "active";
  useEffect(() => {
    const start = Date.now();
    if (reported !== undefined) setSeconds(reported);
    if (!active) return;
    const timer = setInterval(() => setSeconds(previous => reported === undefined ? previous + 1 : reported + Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active, reported]);
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (root.current?.contains(document.activeElement)) trigger.current?.focus();
      close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  const steps = mode === "plan" ? planSteps(content ?? "") : [];
  const done = steps.filter(s => s.done).length;
  const index = state === "executing" ? steps.findIndex(s => !s.done) : -1;
  useEffect(() => {
    const row = current.current;
    if (row && row.parentElement) row.parentElement.scrollTop = row.offsetTop - 12;
  }, [open, index]);
  const elapsed = seconds < 60 ? `${seconds}秒` : `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
  const status = mode === "plan" && steps.length > 0 && done === steps.length ? "已完成"
    : state === "idle" || (mode === "plan" && state === "complete") ? "待继续"
    : state === "complete" ? "已完成"
    : state === "paused" ? "已暂停" : state === "blocked" ? "遇到阻碍" : state === "budget_limited" ? "已达预算上限" : "处理中";
  if (mode === "plan" && (state === "planning" || state === "review")) {
    const main = files.find(path => path.endsWith("/plan.md")) ?? files[0];
    return <section className={styles.review} aria-label="计划进度">
      <GoalIcon mode="plan"/>
      {main && onOpenPlanDetail ? <button type="button" onClick={() => onOpenPlanDetail(main)}>查看计划</button> : <span>计划模式</span>}
      {onAction && <button className={styles.exit} type="button" onClick={onAction}>退出计划</button>}
    </section>;
  }
  if (mode === "plan" && !steps.length) return null;
  return <section className={styles.progress} aria-label={mode === "plan" ? "计划进度" : "目标进度"}>
    <div ref={root} className={styles.anchor}>
      <button type="button" ref={trigger} className={styles.pill} aria-expanded={open} onClick={() => setOpen(!open)}>
        {mode === "goal" ? <GoalIcon mode="goal"/> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m2 5 2 2 4-4m-6 9 2 2 4-4m-6 9 2 2 4-4M12 5h10M12 12h10M12 19h10"/></svg>}
        <span>{mode === "goal" ? topic || "目标" : `计划${status}`}</span>
        <small>{mode === "goal" ? active ? elapsed : status : steps.length ? `${done}/${steps.length}` : null}</small>
      </button>
      {open && <div className={styles.bridge}><div className={styles.popover}>
        {steps.length ? <ol>{steps.map((step,i) => <li key={i} ref={i === index ? current : undefined} aria-current={i === index ? "step" : undefined}>
          <span aria-label={step.done ? "已完成" : i === index ? "处理中" : "待处理"}>{step.done ? "✓" : i === index ? "→" : "○"}</span>{step.done ? <del>{step.text}</del> : step.text}
        </li>)}</ol> : <div className={styles.topic}>{topic || "计划"}</div>}
        {mode === "plan" && files.length > 0 && onOpenPlanDetail && <div className={styles.actions}>
          <button type="button" onClick={() => { close(); onOpenPlanDetail(files.find(path => path.endsWith("/plan.md")) ?? files[0]); }}>查看完整计划 →</button>
        </div>}
        {mode === "goal" && <div className={styles.actions}>
          <small>{active ? `已运行 ${elapsed}` : status}</small>
          {onAction && <button type="button" onClick={onAction}>{active ? <><svg width="13" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"><path d="M2 2h3v10H2zM9 2h3v10H9z"/></svg>暂停</> : "继续"}</button>}
        </div>}
      </div></div>}
    </div>
  </section>;
}
