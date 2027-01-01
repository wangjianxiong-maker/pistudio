"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Globe2,
  Hand,
  MousePointer2,
  Play,
  Plus,
  RotateCw,
  X,
} from "lucide-react";
import {
  browserRequest,
  type BrowserPanelState,
} from "@/lib/browser-panel-client";
import styles from "./BrowserPanel.module.css";

type View = {
  tabs: { id: number; active: boolean; title: string }[];
  width: number;
  height: number;
  tab: number;
  epoch: number;
  revision: number;
  url: string;
  manual: boolean;
  manualOnly?: boolean;
  image?: string;
  cursor?: { x: number; y: number };
};

export function BrowserPanel({ panel, active = true }: { panel: BrowserPanelState; active?: boolean }) {
  const [view, setView] = useState<View>();
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const current = useRef<View | undefined>(undefined);
  const send = useRef<(action: string, data?: object) => void>(() => {});
  const manual = view?.manual === true;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let chain = Promise.resolve();
    let failures = 0;
    const run = async (action: string, data: object) => {
      if (signal.aborted) return;
      const prev = current.current;
      try {
        const next: View = await browserRequest(
          { ...panel, action, since: prev?.revision, ...data },
          signal,
        );
        if (signal.aborted) return;
        if (next.image === undefined) next.image = prev?.image;
        if (action === "give")
          setAddress(next.url === "about:blank" ? "" : next.url);
        if (next.url !== prev?.url)
          setAddress(next.url === "about:blank" ? "" : next.url);
        current.current = next;
        setView(next);
        failures = 0;
        if (action !== "view" || !prev) setError("");
      } catch (e) {
        if (signal.aborted) return;
        if (action !== "view" || ++failures >= 4)
          setError((e as Error).message);
      } finally {
        if (!signal.aborted && (action === "take" || action === "give"))
          setBusy(false);
      }
    };
    send.current = (action, data = {}) => {
      const prev = current.current;
      if (action === "take" || action === "give") setBusy(true);
      chain = chain.then(() =>
        run(action, { tab: prev?.tab, epoch: prev?.epoch, ...data }),
      );
    };
    const poll = async () => {
      if (!document.hidden) {
        chain = chain.then(() => run("view", {}));
        await chain;
      }
      if (!signal.aborted && failures < 4)
        timer = setTimeout(poll, document.hidden ? 500 : 85);
    };
    let resizeTimer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      clearTimeout(resizeTimer);
      if (width && height)
        resizeTimer = setTimeout(
          () => send.current("resize", { width, height }),
          160,
        );
    });
    if (stage.current) observer.observe(stage.current);
    void poll();
    return () => {
      clearTimeout(resizeTimer);
      observer.disconnect();
      controller.abort();
      clearTimeout(timer);
    };
  }, [panel, retry, active]);
  return (
    <section className={styles.panel} aria-label="内置浏览器">
      <div className={styles.tabs}>
        <div className={styles.strip}>
          {view?.tabs.map((tab) => (
            <div key={tab.id} data-active={tab.active} className={styles.tab}>
              <button
                disabled={!manual}
                onClick={() => send.current("switch", { target: tab.id })}
              >
                <Globe2 />
                <span>{tab.title || "新标签页"}</span>
              </button>
              {tab.active && manual && (
                <button
                  aria-label="关闭网页"
                  onClick={() => send.current("close")}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          aria-label="新建网页"
          disabled={!manual}
          onClick={() => send.current("open")}
        >
          <Plus />
        </button>
        {!view?.manualOnly && (
          <button
            className={styles.take}
            disabled={!view || busy}
            onClick={() => send.current(manual ? "give" : "take")}
          >
            {manual ? <Play /> : <Hand />}
            {manual ? "交还 AI" : "接管"}
          </button>
        )}
      </div>
      <form
        className={styles.bar}
        onSubmit={(event) => {
          event.preventDefault();
          const url = address.trim();
          if (manual && url)
            send.current("goto", {
              url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
            });
        }}
      >
        <button
          type="button"
          disabled={!manual}
          aria-label="后退"
          onClick={() => send.current("back")}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          disabled={!manual}
          aria-label="前进"
          onClick={() => send.current("forward")}
        >
          <ArrowRight />
        </button>
        <button
          type="button"
          disabled={!manual}
          aria-label="刷新网页"
          onClick={() => send.current("reload")}
        >
          <RotateCw />
        </button>
        <input
          aria-label="网址"
          placeholder="输入网址"
          value={address}
          readOnly={!manual}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setAddress(event.target.value)}
        />
      </form>
      {error && (
        <div className={styles.error} role="alert">
          {error}
          <button
            onClick={() => {
              setError("");
              setRetry((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      )}
      <div className={styles.stage} ref={stage}>
        {!view?.image ? (
          <span>{!error && "正在连接浏览器…"}</span>
        ) : (
          <div
            className={styles.screen}
            style={{
              width: `min(100cqw, ${(100 * view.width) / view.height}cqh)`,
              aspectRatio: `${view.width}/${view.height}`,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt="实时网页"
              draggable={false}
              src={`data:image/jpeg;base64,${view.image}`}
            />
            {!manual && view.cursor && (
              <MousePointer2
                className={styles.cursor}
                style={{
                  left: `${(100 * view.cursor.x) / view.width}%`,
                  top: `${(100 * view.cursor.y) / view.height}%`,
                }}
              />
            )}
            {manual && (
              <textarea
                ref={editor}
                className={styles.input}
                aria-label="操作网页"
                autoComplete="off"
                spellCheck={false}
                onPointerDown={(event) => {
                  event.preventDefault();
                  editor.current?.focus({ preventScroll: true });
                  const rect = event.currentTarget.getBoundingClientRect();
                  send.current("pointer", {
                    x: ((event.clientX - rect.left) * view.width) / rect.width,
                    y: ((event.clientY - rect.top) * view.height) / rect.height,
                  });
                }}
                onWheel={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  send.current("wheel", {
                    x: ((event.clientX - rect.left) * view.width) / rect.width,
                    y: ((event.clientY - rect.top) * view.height) / rect.height,
                    delta: event.deltaY,
                  });
                }}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.nativeEvent.isComposing) return;
                  const key =
                    (event.metaKey || event.ctrlKey) && event.key === "a"
                      ? "ControlOrMeta+a"
                      : event.key;
                  if (
                    /^(Backspace|Enter|Delete|Tab|Escape|Arrow(Up|Down|Left|Right)|Home|End|ControlOrMeta\+a)$/.test(
                      key,
                    )
                  ) {
                    event.preventDefault();
                    send.current("key", { key });
                  }
                }}
                onCompositionEnd={(event) => {
                  if (event.currentTarget.value)
                    send.current("insert", { text: event.currentTarget.value });
                  event.currentTarget.value = "";
                }}
                onInput={(event) => {
                  if ((event.nativeEvent as InputEvent).isComposing) return;
                  const text = event.currentTarget.value;
                  if (text) send.current("insert", { text });
                  event.currentTarget.value = "";
                }}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
