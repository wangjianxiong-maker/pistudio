"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileCheck2, Plug, Sparkles } from "lucide-react";
import { getFileName } from "@/lib/file-paths";
import { planSteps } from "@/lib/goal-progress";
import { ZCodeFileBadgeIcon } from "./ZCodeFileIcon";
import { checkAnswerFile } from "./answer-files";
import { usePlanText } from "./PlanPreview";
import { readSessionOutput, type SessionOutputData } from "./session-output";
import styles from "./SessionOutput.module.css";

type Props = {
  open: boolean;
  id: string;
  cwd: string;
  leaf: string | null;
  running: boolean;
  onPlan: (path: string) => void;
  onFile: (path: string) => void;
  onOutput?: (id: string, data: SessionOutputData) => void;
};

export function SessionOutputButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={styles.toggle} aria-label="摘要" title="摘要" aria-expanded={open} aria-controls="session-output" onClick={onToggle}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m2.5 5.4 1.7 1.7 3-3.7M9 5.8h6.6M9 12.4h6.6" />
        <circle cx="4.6" cy="12.4" r="2.1" />
      </svg>
    </button>
  );
}

export function SessionOutput({ open, id, cwd, leaf, running, onPlan, onFile, onOutput }: Props) {
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof readSessionOutput>>>();
  const [failed, setFailed] = useState(false);
  const [planTick, setPlanTick] = useState(0);
  const onOutputRef = useRef(onOutput);
  onOutputRef.current = onOutput;
  useEffect(() => {
    // Read the summary even while the panel is folded, and keep reading while
    // the agent runs so a plan or answer file opens the panel mid-turn.
    const controller = new AbortController();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      setFailed(false);
      readSessionOutput(id, cwd, leaf, controller.signal).then(output => {
        if (stopped) return;
        setData(output);
        onOutputRef.current?.(id, output);
        if (running) timer = setTimeout(load, 2000);
      }).catch(() => {
        if (stopped) return;
        setFailed(true);
        if (running) timer = setTimeout(load, 4000);
      });
    };
    load();
    return () => {
      stopped = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [id, cwd, leaf, running, retry]);

  // The current plan's checklist lives in the summary panel and follows the
  // plan document while the agent works through it: file watch plus a short
  // poll so checked-off steps show at once even if a watch event is missed.
  const primaryPlanPath = data?.plans[0]?.path ?? "";
  useEffect(() => {
    if (!running || !primaryPlanPath) return;
    const timer = setInterval(() => setPlanTick(n => n + 1), 1500);
    return () => clearInterval(timer);
  }, [running, primaryPlanPath]);
  const planText = usePlanText(primaryPlanPath, id, planTick, running);

  const primaryPlan = data?.plans[0];
  const steps = planSteps(planText ?? "");
  const currentStep = steps.findIndex(step => !step.done);

  return (
    <aside id="session-output" className={styles.panel} aria-label="摘要"
      inert={!open} data-open={open && (!!data || failed)}>
      {failed ? <button className={styles.item} onClick={() => setRetry(n => n + 1)}>加载失败，点击重试</button>
        : data && <>
          {(data.topic || data.plans.length > 0) && <details open>
            <summary>计划<ChevronDown size={15} /></summary>
            {primaryPlan ? <>
              {steps.length > 0 ? <ol className={styles.steps}>
                {steps.map((step, index) => {
                  const isCurrent = index === currentStep;
                  return <li key={index} data-done={step.done || undefined} aria-current={isCurrent ? "step" : undefined}>
                    <span aria-label={step.done ? "已完成" : isCurrent ? "处理中" : "待处理"}>{step.done ? "✓" : isCurrent ? "→" : "○"}</span>
                    {step.done ? <del>{step.text}</del> : <span>{step.text}</span>}
                  </li>;
                })}
              </ol> : <p>{primaryPlan.label || primaryPlan.name}</p>}
              <button className={styles.item} onClick={() => onPlan(primaryPlan.path)}>
                <FileCheck2 size={16} /><span>查看完整计划 →</span>
              </button>
            </> : data.topic && <p>{data.topic}</p>}
          </details>}
          {data.files.length > 0 && <details open>
            <summary>工作文件<ChevronDown size={15} /></summary>
            {data.files.map(path => (
              <button className={styles.item} key={path} onClick={async () => {
                if (await checkAnswerFile(path, cwd)) onFile(path);
                else setData(current => current === data ? { ...data, files: data.files.filter(file => file !== path) } : current);
              }}>
                <ZCodeFileBadgeIcon fileName={getFileName(path)} size={17} colored /><span>{getFileName(path)}</span>
              </button>
            ))}
          </details>}
          {(data.skills.length > 0 || data.connections.length > 0) && <details open>
            <summary>使用的技能与连接<ChevronDown size={15} /></summary>
            <div className={styles.tags}>
              {data.skills.map(name => <span key={`skill:${name}`}><Sparkles size={13} />{name}</span>)}
              {data.connections.map(name => <span key={`connection:${name}`}><Plug size={13} />{name}</span>)}
            </div>
          </details>}
        </>}
    </aside>
  );
}
