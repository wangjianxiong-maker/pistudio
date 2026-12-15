"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { SessionUsageSummary } from "@/lib/session-stats";
import { ConfigButton } from "./SettingsUi";
import styles from "./SettingsPanel.module.css";

interface SessionSummaryRow {
  id: string;
  modified?: string;
  created?: string;
  cwd?: string;
}

type UsageRange = "7d" | "30d" | "all";

interface EnrichedSessionStat {
  id: string;
  timestampMs: number;
  summary: SessionUsageSummary;
}

const STATS_BATCH_SIZE = 200;

function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString();
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 分钟";
  const totalMinutes = Math.round(ms / 60_000);
  if (totalMinutes < 1) return "< 1 分钟";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes} 分钟`;
  if (hours >= 10) return `${(totalMinutes / 60).toFixed(1)} 小时`;
  if (minutes === 0) return `${hours} 小时`;
  return `${hours}h ${minutes}m`;
}

function formatCost(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return "$0.00";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

function toDayKey(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatShortDay(dayKey: string): string {
  const parts = dayKey.split("-");
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : dayKey;
}

export function UsageStatsPanel() {
  const [range, setRange] = useState<UsageRange>("30d");
  const [rows, setRows] = useState<EnrichedSessionStat[]>([]);
  const [snapshotNowMs, setSnapshotNowMs] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStats = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const sessionsRes = await fetch("/api/sessions?summary=1");
      if (!sessionsRes.ok) throw new Error(`HTTP ${sessionsRes.status}`);
      const sessionsPayload = await sessionsRes.json() as { sessions?: SessionSummaryRow[] };
      const sessions = Array.isArray(sessionsPayload.sessions) ? sessionsPayload.sessions : [];
      const ids = sessions.map((s) => s.id).filter(Boolean);
      const statsMap: Record<string, SessionUsageSummary> = {};

      for (let i = 0; i < ids.length; i += STATS_BATCH_SIZE) {
        const batch = ids.slice(i, i + STATS_BATCH_SIZE);
        const res = await fetch("/api/sessions/stats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: batch }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = await res.json() as { stats?: Record<string, SessionUsageSummary> };
        Object.assign(statsMap, payload.stats ?? {});
      }

      const enriched: EnrichedSessionStat[] = [];
      for (const session of sessions) {
        const summary = statsMap[session.id];
        if (!summary) continue;
        const parsedMs = Date.parse(session.modified || session.created || "");
        enriched.push({
          id: session.id,
          timestampMs: Number.isFinite(parsedMs) ? parsedMs : 0,
          summary,
        });
      }
      setRows(enriched);
      setSnapshotNowMs(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载使用统计失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadStats(false);
  }, [loadStats]);

  const lifetimeTotals = useMemo(() => {
    let totalTokens = 0;
    let totalCost = 0;
    let totalToolCalls = 0;
    let totalActiveMs = 0;
    for (const row of rows) {
      totalTokens += row.summary.tokens?.total ?? 0;
      totalCost += row.summary.cost ?? 0;
      totalToolCalls += row.summary.toolCalls ?? 0;
      totalActiveMs += row.summary.totalActiveMs ?? 0;
    }
    return {
      sessionCount: rows.length,
      totalTokens,
      totalCost,
      totalToolCalls,
      totalActiveMs,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (range === "all" || snapshotNowMs === 0) return rows;
    const days = range === "7d" ? 7 : 30;
    const cutoff = snapshotNowMs - days * 24 * 60 * 60 * 1000;
    return rows.filter((row) => row.timestampMs >= cutoff);
  }, [rows, range, snapshotNowMs]);

  const dailyBuckets = useMemo(() => {
    const dayCount = range === "7d" ? 7 : 14;
    const buckets: Array<{ key: string; label: string; tokens: number; sessions: number }> = [];
    const byKey = new Map<string, { tokens: number; sessions: number }>();

    if (range === "all" || snapshotNowMs === 0) {
      for (const row of filteredRows) {
        if (!row.timestampMs) continue;
        const key = toDayKey(row.timestampMs);
        const cur = byKey.get(key) ?? { tokens: 0, sessions: 0 };
        cur.tokens += row.summary.tokens?.total ?? 0;
        cur.sessions += 1;
        byKey.set(key, cur);
      }
      const sortedKeys = Array.from(byKey.keys()).sort().slice(-14);
      for (const key of sortedKeys) {
        const item = byKey.get(key)!;
        buckets.push({ key, label: formatShortDay(key), tokens: item.tokens, sessions: item.sessions });
      }
      return buckets;
    }

    const now = new Date(snapshotNowMs);
    now.setHours(0, 0, 0, 0);
    for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
      const d = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
      const key = toDayKey(d.getTime());
      byKey.set(key, { tokens: 0, sessions: 0 });
      buckets.push({ key, label: formatShortDay(key), tokens: 0, sessions: 0 });
    }
    for (const row of filteredRows) {
      if (!row.timestampMs) continue;
      const key = toDayKey(row.timestampMs);
      const bucket = byKey.get(key);
      if (!bucket) continue;
      bucket.tokens += row.summary.tokens?.total ?? 0;
      bucket.sessions += 1;
    }
    return buckets.map((b) => {
      const data = byKey.get(b.key);
      return { ...b, tokens: data?.tokens ?? 0, sessions: data?.sessions ?? 0 };
    });
  }, [filteredRows, range, snapshotNowMs]);

  const maxBucketTokens = useMemo(
    () => dailyBuckets.reduce((max, item) => Math.max(max, item.tokens), 0),
    [dailyBuckets],
  );

  const modelBreakdown = useMemo(() => {
    const map = new Map<string, {
      model: string;
      tokens: number;
      input: number;
      output: number;
      cacheRead: number;
      cost: number;
      sessions: number;
    }>();
    let totalRangeTokens = 0;
    for (const row of filteredRows) {
      const tokens = row.summary.tokens?.total ?? 0;
      totalRangeTokens += tokens;
      const modelId = row.summary.model
        ? `${row.summary.model.provider}/${row.summary.model.modelId}`
        : "未记录模型";
      const cur = map.get(modelId) ?? {
        model: modelId,
        tokens: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        cost: 0,
        sessions: 0,
      };
      cur.tokens += tokens;
      cur.input += row.summary.tokens?.input ?? 0;
      cur.output += row.summary.tokens?.output ?? 0;
      cur.cacheRead += row.summary.tokens?.cacheRead ?? 0;
      cur.cost += row.summary.cost ?? 0;
      cur.sessions += 1;
      map.set(modelId, cur);
    }
    const items = Array.from(map.values()).sort((a, b) => b.tokens - a.tokens);
    return { items, totalRangeTokens };
  }, [filteredRows]);

  const summaryItems = [
    { label: "累计 Token", value: loading ? "--" : formatCompactTokens(lifetimeTotals.totalTokens) },
    { label: "会话总数", value: loading ? "--" : lifetimeTotals.sessionCount.toLocaleString() },
    { label: "工具调用", value: loading ? "--" : lifetimeTotals.totalToolCalls.toLocaleString() },
    { label: "活跃时长", value: loading ? "--" : formatDuration(lifetimeTotals.totalActiveMs) },
    { label: "预估费用", value: loading ? "--" : formatCost(lifetimeTotals.totalCost) },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.usageSummaryStrip} aria-label="总体用量概览">
        {summaryItems.map((item, index) => (
          <Fragment key={item.label}>
            {index > 0 && <div className={styles.usageSummaryDivider} aria-hidden="true" />}
            <div className={styles.usageSummaryCell}>
              <div className={styles.usageSummaryValue}>{item.value}</div>
              <div className={styles.usageSummaryLabel}>{item.label}</div>
            </div>
          </Fragment>
        ))}
      </section>

      <div className={styles.usageRangeHeader}>
        <h3 className={styles.sectionHeading}>趋势与模型分布</h3>
        <div className={styles.usageRangeTabs} role="tablist" aria-label="统计时间范围">
          {([
            ["7d", "近 7 天"],
            ["30d", "近 30 天"],
            ["all", "全部"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={range === value}
              className={`${styles.usageRangeTab}${range === value ? ` ${styles.usageRangeTabActive}` : ""}`}
              onClick={() => setRange(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && <p role="alert" className={styles.errorText}>{error}</p>}

      {loading ? (
        <div className={styles.emptyCard}>正在汇总本地会话统计…</div>
      ) : filteredRows.length === 0 ? (
        <div className={styles.emptyCard}>所选时间范围内暂无会话统计数据。</div>
      ) : (
        <>
          <section className={styles.usageChartCard}>
            <div className={styles.usageChartTitleRow}>
              <span className={styles.usageChartTitle}>每日 Token 消耗</span>
              <span className={styles.usageChartSub}>
                共 {filteredRows.length} 个会话 · {formatCompactTokens(modelBreakdown.totalRangeTokens)} Tokens
              </span>
            </div>
            <div className={styles.usageBars}>
              {dailyBuckets.map((bucket) => {
                const ratio = maxBucketTokens > 0 ? bucket.tokens / maxBucketTokens : 0;
                const heightPct = bucket.tokens > 0 ? Math.max(8, Math.round(ratio * 100)) : 2;
                return (
                  <div
                    key={bucket.key}
                    className={styles.usageBarCol}
                    title={`${bucket.key}：${formatCompactTokens(bucket.tokens)} Tokens（${bucket.sessions} 个会话）`}
                  >
                    <div className={styles.usageBarTrack}>
                      <div
                        className={`${styles.usageBarFill}${bucket.tokens === 0 ? ` ${styles.usageBarFillEmpty}` : ""}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className={styles.usageBarLabel}>{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className={styles.sectionBlock}>
            <h3 className={styles.sectionHeading}>按模型分布</h3>
            <div className={styles.card}>
              {modelBreakdown.items.slice(0, 10).map((item) => {
                const pct = modelBreakdown.totalRangeTokens > 0
                  ? Math.max(1, Math.round((item.tokens / modelBreakdown.totalRangeTokens) * 100))
                  : 0;
                return (
                  <div key={item.model} className={styles.usageModelRow}>
                    <div className={styles.usageModelTop}>
                      <span className={styles.usageModelName} title={item.model}>{item.model}</span>
                      <span className={styles.usageModelNumbers}>
                        {formatCompactTokens(item.tokens)} · {pct}%
                      </span>
                    </div>
                    <div className={styles.usageModelTrack}>
                      <div className={styles.usageModelBar} style={{ width: `${pct}%` }} />
                    </div>
                    <div className={styles.usageModelMeta}>
                      <span>{item.sessions} 个会话</span>
                      <span>输入 {formatCompactTokens(item.input)}</span>
                      <span>输出 {formatCompactTokens(item.output)}</span>
                      {item.cacheRead > 0 && <span>缓存读取 {formatCompactTokens(item.cacheRead)}</span>}
                      {item.cost > 0 && <span>{formatCost(item.cost)}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}

      <div className={styles.usageFooter}>
        <ConfigButton
          variant="secondary"
          size="small"
          disabled={loading || refreshing}
          onClick={() => void loadStats(true)}
        >
          {refreshing ? "刷新中…" : "刷新统计"}
        </ConfigButton>
      </div>
    </div>
  );
}
