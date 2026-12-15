import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { getFileApiUrl, useFileWatch } from "@/hooks/useFileWatch";
import type { FileLinkTarget } from "@/lib/file-links";
import { trackViewer } from "@/lib/panel-snapshot";
import { copyText } from "@/lib/clipboard";
import { MarkdownBody } from "./MarkdownBody";
import { GoalIcon } from "./GoalMarker";
import styles from "./GoalMarker.module.css";

export function usePlanText(file: string, sessionId?: string, revision = 0, watch = false) {
  const { bust } = useFileWatch({ filePath: file, sourceSessionId: sessionId, enabled: !!file && watch });
  const [result, setResult] = useState<{ file: string; text: string }>();
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    fetch(getFileApiUrl(file, "read", sessionId), { signal: controller.signal })
      .then(r => r.json()).then(data => {
        if (!controller.signal.aborted) setResult({ file, text: typeof data.content === "string" ? data.content : "" });
      }).catch(() => { if (!controller.signal.aborted) setResult({ file, text: "" }); });
    return () => controller.abort();
  }, [file, sessionId, revision, bust, watch]);
  return result?.file === file ? result.text : undefined;
}

function planBody(source?: string) {
  return source?.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, "");
}

type PlanProps = {
  file: string;
  sessionId?: string;
  onOpenFile?: (file: string, target?: FileLinkTarget) => void;
};

export function PlanDetail({ file, sessionId, active, onOpenFile, initialTop, onScrollTop }: PlanProps & {
  active: boolean; initialTop?: number; onScrollTop: (top: number) => void;
}) {
  const [revision, setRevision] = useState(0);
  const text = planBody(usePlanText(file, sessionId, revision, active));
  const viewport = useRef<HTMLDivElement>(null);
  const position = useRef({ displayMode: "preview" as const, scrollTop: initialTop ?? 0, scrollLeft: 0 });
  const save = useRef(onScrollTop);
  save.current = onScrollTop;
  useLayoutEffect(() => {
    if (!active || !text || !viewport.current) return;
    viewport.current.scrollTop = position.current.scrollTop;
  }, [active, text]);
  useEffect(() => {
    const state = position.current;
    const release = trackViewer(`plan-detail:${file}`, state);
    return () => {
      release();
      save.current(state.scrollTop);
    };
  }, [file]);
  return <div className={styles.detail} role="region" aria-label="计划详情" ref={viewport}
    onScroll={event => { if (active && text) position.current.scrollTop = event.currentTarget.scrollTop; }}>
    {text ? <MarkdownBody className={styles.document} cwd={file.slice(0, file.lastIndexOf("/"))} onOpenFile={onOpenFile}>{text}</MarkdownBody>
      : text === undefined ? "正在读取计划…" : <p role="alert">无法读取计划。 <button type="button" onClick={() => setRevision(n => n + 1)}>重试</button></p>}
  </div>;
}

export function PlanPreview({ file, sessionId, live, content, records, onOpenPlanDetail, onOpenFile }: PlanProps & {
  live: boolean; content?: string; records?: ReactNode[]; onOpenPlanDetail?: (file: string) => void;
}) {
  const stored = usePlanText(live ? "" : file, sessionId);
  const source = live ? content : stored;
  const text = planBody(source);
  const [showRecords, setShowRecords] = useState(false);
  const [copy, setCopy] = useState("");
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!copy) return;
    const timer = setTimeout(() => setCopy(""), 1800);
    return () => clearTimeout(timer);
  }, [copy]);
  const open = () => onOpenPlanDetail ? onOpenPlanDetail(file) : setExpanded(!expanded);
  return <><article className={styles.card} aria-label="计划正文" aria-busy={text === undefined} data-expanded={expanded}
    onClick={event => {
      if ((event.target as Element).closest("a,button,input,select,textarea,[role=button]") || window.getSelection()?.toString()) return;
      open();
    }}>
    <header><GoalIcon mode="plan"/>计划{!file.endsWith("/plan.md") && <code title={file}>{file.split("/").at(-1)}</code>}
      {!!records?.length && <button className={styles.toggleRecords} type="button" aria-expanded={showRecords} onClick={() => setShowRecords(!showRecords)}>
        操作记录<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m6 4 4 4-4 4"/></svg>
      </button>}
      {text && <button type="button" aria-label="复制计划" onClick={async () => {
        try { await copyText(source ?? text); setCopy("已复制"); } catch { setCopy("复制失败"); }
      }}>{copy || <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2"/></svg>}</button>}
    </header>
    {text ? <MarkdownBody className={styles.body} cwd={file.slice(0,file.lastIndexOf("/"))} onOpenFile={onOpenFile}>{expanded ? text : text.slice(0, 2400)}</MarkdownBody>
      : <span>{text === undefined ? "正在读取计划…" : file.split("/").at(-1)}</span>}
    {(onOpenPlanDetail || text) && <footer><button type="button" onClick={open}>{expanded ? "收起计划" : "查看完整计划 →"}</button></footer>}
  </article>
    {showRecords && !!records?.length && <div className={styles.records}>{records}</div>}
  </>;
}
