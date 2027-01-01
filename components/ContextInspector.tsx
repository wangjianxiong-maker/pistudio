"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyText } from "@/lib/clipboard";
import type {
  ContextInspection,
  ContextItem,
  ContextItemKind,
  ContextItemState,
} from "@/lib/context-inspector-types";
import styles from "./ContextInspector.module.css";

const KINDS: Array<{ kind: ContextItemKind; label: string }> = [
  { kind: "instruction", label: "指令文件" },
  { kind: "skill", label: "技能" },
  { kind: "prompt", label: "提示模板" },
  { kind: "plugin", label: "插件" },
  { kind: "mcp", label: "MCP 服务" },
  { kind: "tool", label: "工具" },
  { kind: "model", label: "模型与思考" },
];

const STATE_LABEL: Record<ContextItemState, string> = {
  active: "生效",
  disabled: "停用",
  overridden: "被覆盖",
  inherited: "继承",
  error: "异常",
  unknown: "待确认",
};

const SCOPE_LABEL = {
  global: "全局",
  project: "项目",
  session: "会话",
  builtin: "内置",
} as const;

export function formatContextReport(inspection: ContextInspection): string {
  const lines = [
    `PiStudio 生效配置检查`,
    `时间：${new Date(inspection.generatedAt).toISOString()}`,
    `目录：${inspection.cwd}`,
    `项目已信任：${inspection.projectTrusted ? "是" : "否"}`,
  ];
  for (const notice of inspection.notices) lines.push(`提示：${notice}`);
  for (const diagnostic of inspection.diagnostics) {
    lines.push(
      `诊断[${diagnostic.kind}]：${diagnostic.message}${diagnostic.path ? ` (${diagnostic.path})` : ""}`,
    );
  }
  for (const section of KINDS) {
    const items = inspection.items.filter((item) => item.kind === section.kind);
    if (!items.length) continue;
    lines.push("", `## ${section.label} (${items.length})`);
    for (const item of items) {
      lines.push(
        `- [${STATE_LABEL[item.state]}] ${item.name} · ${SCOPE_LABEL[item.scope]}${item.detail ? ` · ${item.detail}` : ""}${item.reason ? ` · ${item.reason}` : ""}${item.source ? ` · ${item.source}` : ""}`,
      );
    }
  }
  return lines.join("\n");
}

export function ContextInspector({
  cwd,
  sessionId,
  onClose,
}: {
  cwd: string | null;
  sessionId?: string | null;
  onClose?: () => void;
}) {
  const [data, setData] = useState<ContextInspection | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [copied, setCopied] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setLoading(true);
    setError("");
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (cwd) query.set("cwd", cwd);
    if (sessionId) query.set("sessionId", sessionId);
    fetch(`/api/context-inspect?${query}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const body = (await response.json()) as ContextInspection & {
          error?: string;
        };
        if (!response.ok)
          throw new Error(body.error || `HTTP ${response.status}`);
        if (!controller.signal.aborted && mounted.current) setData(body);
      })
      .catch((err) => {
        if (!controller.signal.aborted && mounted.current)
          setError(err instanceof Error ? err.message : "加载失败");
      })
      .finally(() => {
        if (!controller.signal.aborted && mounted.current) setLoading(false);
      });
    return () => controller.abort();
  }, [cwd, sessionId, reload]);

  const grouped = useMemo(() => {
    const map = new Map<ContextItemKind, ContextItem[]>();
    for (const item of data?.items ?? []) {
      const list = map.get(item.kind) ?? [];
      list.push(item);
      map.set(item.kind, list);
    }
    return map;
  }, [data]);

  const copy = useCallback(() => {
    if (!data) return;
    void copyText(formatContextReport(data)).then(
      () => {
        setCopied(true);
        setTimeout(() => {
          if (mounted.current) setCopied(false);
        }, 1500);
      },
      () => {},
    );
  }, [data]);

  if (!cwd)
    return (
      <div className={styles.panel}>
        <div className={styles.empty}>未选择项目目录</div>
      </div>
    );

  return (
    <section
      className={styles.panel}
      aria-label="生效配置"
      data-context-inspector
    >
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2>生效配置</h2>
          <span className={styles.sub}>
            只读检查当前全局与项目配置 · 不启动会话
          </span>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.button}
            onClick={() => setReload((n) => n + 1)}
            disabled={loading}
          >
            刷新
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={copy}
            disabled={!data}
          >
            {copied ? "已复制" : "复制报告"}
          </button>
          {onClose && (
            <button
              type="button"
              className={styles.button}
              aria-label="关闭生效配置"
              onClick={onClose}
            >
              关闭
            </button>
          )}
        </div>
      </header>
      {loading && !data && <div className={styles.empty}>正在读取配置…</div>}
      {error && (
        <div className={styles.error} role="alert">
          {error}{" "}
          <button
            type="button"
            className={styles.button}
            onClick={() => setReload((n) => n + 1)}
          >
            重试
          </button>
        </div>
      )}
      {data && (
        <div className={styles.body}>
          <div className={styles.meta}>
            <span>{data.cwd}</span>
            <span>
              {data.projectTrusted
                ? "项目已信任"
                : "项目未信任，项目资源未加载"}
            </span>
          </div>
          {data.notices.map((notice, index) => (
            <div key={index} className={styles.notice}>
              {notice}
            </div>
          ))}
          {data.diagnostics.length > 0 && (
            <div className={styles.diagnostics}>
              <div className={styles.diagnosticTitle}>
                诊断 {data.diagnostics.length}
              </div>
              {data.diagnostics.map((diagnostic, index) => (
                <div key={index} className={styles.diagnostic}>
                  <span className={styles.kind}>
                    {KINDS.find((k) => k.kind === diagnostic.kind)?.label ??
                      diagnostic.kind}
                  </span>
                  <span>
                    {diagnostic.message}
                    {diagnostic.path ? ` · ${diagnostic.path}` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className={styles.sections}>
            {KINDS.map(({ kind, label }) => {
              const items = grouped.get(kind) ?? [];
              const issue = items.filter(
                (item) =>
                  item.state === "error" ||
                  item.state === "disabled" ||
                  item.state === "overridden",
              ).length;
              return (
                <details
                  key={kind}
                  className={styles.section}
                  open={items.length > 0}
                >
                  <summary className={styles.summary}>
                    <span>{label}</span>
                    <span className={styles.count}>
                      {items.length}
                      {issue > 0 ? ` · ${issue} 项需注意` : ""}
                    </span>
                  </summary>
                  {items.length === 0 ? (
                    <div className={styles.emptySmall}>无</div>
                  ) : (
                    <ul className={styles.list}>
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className={styles.item}
                          data-state={item.state}
                        >
                          <div className={styles.itemTop}>
                            <span
                              className={styles.state}
                              data-state={item.state}
                            >
                              {STATE_LABEL[item.state]}
                            </span>
                            <span className={styles.name}>{item.name}</span>
                            <span className={styles.scope}>
                              {SCOPE_LABEL[item.scope]}
                            </span>
                          </div>
                          {(item.detail || item.reason) && (
                            <div className={styles.detail}>
                              {item.detail && <span>{item.detail}</span>}
                              {item.reason && (
                                <span className={styles.reason}>
                                  {item.reason}
                                </span>
                              )}
                            </div>
                          )}
                          {item.source && (
                            <div className={styles.source}>{item.source}</div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              );
            })}
          </div>
          <div className={styles.footer}>
            只读检查不会执行插件、连接 MCP
            或发送模型请求；工具和模型在发送后以实际会话为准。
          </div>
        </div>
      )}
    </section>
  );
}
