"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  BotChannelAdapterView,
  BotChannelsConfigView,
  BotChannelType,
} from "@/lib/bot-channels";
import { ConfigButton, ConfigSwitch } from "./SettingsUi";

const CHANNEL_META: Record<BotChannelType, { label: string; desc: string; defaultId: string }> = {
  feishu: {
    label: "飞书 / Lark",
    desc: "基于官方 SDK WebSocket 长连接，支持 Markdown 富文本、图片与双向对话桥接",
    defaultId: "feishu",
  },
  wecom: {
    label: "企业微信",
    desc: "基于企微智能机器人 WebSocket 长连接，支持主动 Markdown 推送与对话桥接",
    defaultId: "wecom",
  },
  dingtalk: {
    label: "钉钉",
    desc: "基于官方 Stream 模式长连接，支持群聊/私聊消息回复与主动推送",
    defaultId: "dingtalk",
  },
  webhook: {
    label: "自定义 Webhook",
    desc: "通用 HTTP 回调通知，适合对接自建服务或第三方自动化平台",
    defaultId: "webhook",
  },
};

interface AdapterDraft {
  id: string;
  type: BotChannelType;
  enabled: boolean;
  appId: string;
  appSecret: string;
  botId: string;
  secret: string;
  clientId: string;
  clientSecret: string;
  url: string;
  method: string;
  eventMode: string;
  respondToMentionsOnly: boolean;
  hasSecret: boolean;
  secretPreview?: string;
}

function emptyDraft(type: BotChannelType): AdapterDraft {
  return {
    id: CHANNEL_META[type].defaultId,
    type,
    enabled: true,
    appId: "",
    appSecret: "",
    botId: "",
    secret: "",
    clientId: "",
    clientSecret: "",
    url: "",
    method: "POST",
    eventMode: type === "dingtalk" ? "stream" : "websocket",
    respondToMentionsOnly: true,
    hasSecret: false,
  };
}

function draftFromView(adapter: BotChannelAdapterView): AdapterDraft {
  return {
    id: adapter.id,
    type: adapter.type,
    enabled: adapter.enabled,
    appId: adapter.appId ?? "",
    appSecret: "",
    botId: adapter.botId ?? "",
    secret: "",
    clientId: adapter.clientId ?? "",
    clientSecret: "",
    url: adapter.url ?? "",
    method: adapter.method ?? "POST",
    eventMode: adapter.eventMode ?? (adapter.type === "dingtalk" ? "stream" : "websocket"),
    respondToMentionsOnly: adapter.respondToMentionsOnly ?? true,
    hasSecret: adapter.hasSecret,
    secretPreview: adapter.secretPreview,
  };
}

export function BotChannelsConfig() {
  const [config, setConfig] = useState<BotChannelsConfigView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<AdapterDraft | null>(null);
  const [routeAlias, setRouteAlias] = useState("");
  const [routeAdapter, setRouteAdapter] = useState("");
  const [routeRecipient, setRouteRecipient] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/bot-channels", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "加载消息通道失败");
      setConfig(data as BotChannelsConfigView);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载消息通道失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const mutate = useCallback(async (payload: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/bot-channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "保存失败");
      setConfig(data as BotChannelsConfigView);
      if (okMsg) setNotice(okMsg);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const handleDelete = useCallback(async (kind: "adapter" | "route", id: string) => {
    if (!window.confirm(`确定删除${kind === "adapter" ? "通道" : "路由"}「${id}」吗？`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/bot-channels?kind=${kind}&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "删除失败");
      setConfig(data as BotChannelsConfigView);
      setNotice("已删除");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }, []);

  const handleSaveAdapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const ok = await mutate(
      {
        action: "save-adapter",
        adapter: {
          id: editing.id,
          type: editing.type,
          enabled: editing.enabled,
          appId: editing.appId,
          appSecret: editing.appSecret || undefined,
          botId: editing.botId,
          secret: editing.secret || undefined,
          clientId: editing.clientId,
          clientSecret: editing.clientSecret || undefined,
          url: editing.url,
          method: editing.method,
          eventMode: editing.eventMode,
          respondToMentionsOnly: editing.respondToMentionsOnly,
        },
      },
      `已保存「${CHANNEL_META[editing.type].label}」配置，新建会话后生效`,
    );
    if (ok) setEditing(null);
  };

  const handleAddRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    const adapterId = routeAdapter || config?.adapters[0]?.id || "";
    const ok = await mutate(
      {
        action: "save-route",
        route: { alias: routeAlias, adapter: adapterId, recipient: routeRecipient },
      },
      "已保存通知路由",
    );
    if (ok) {
      setRouteAlias("");
      setRouteRecipient("");
    }
  };

  if (loading && !config) {
    return (
      <div className="settings-general">
        <p className="settings-general-description">正在加载消息通道配置…</p>
      </div>
    );
  }

  return (
    <div className="settings-general">
      {error && <p role="alert" className="settings-general-error">{error}</p>}
      {notice && (
        <div className="plugin-market-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="automations-link-btn" onClick={() => setNotice(null)}>
            关闭
          </button>
        </div>
      )}

      {/* 扩展状态与双向桥接开关 */}
      <section className="settings-general-section">
        <h3 className="settings-general-heading">Bot Channel 扩展（@amaster.ai/pi-channels）</h3>
        <div className="settings-chat-options">
          <div className="settings-chat-option settings-chat-switch-option">
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 500 }}>启用消息通道扩展</div>
              <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
                {config?.packageInstalled
                  ? `已内置 @amaster.ai/pi-channels v${config.packageVersion}，提供飞书 / 企微 / 钉钉 / Webhook 能力`
                  : "未检测到 @amaster.ai/pi-channels 依赖包"}
              </div>
            </div>
            <ConfigSwitch
              label="启用消息通道扩展"
              checked={Boolean(config?.extensionEnabled)}
              disabled={busy || !config?.packageInstalled}
              onChange={(checked) => void mutate({ action: "set-extension", enabled: checked })}
            />
          </div>
          <div className="settings-chat-option settings-chat-switch-option">
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 500 }}>启用双向对话桥接</div>
              <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
                开启后，飞书 / 企微 / 钉钉收到的机器人消息会自动转发给 Pi 执行并回复
              </div>
            </div>
            <ConfigSwitch
              label="启用双向对话桥接"
              checked={Boolean(config?.bridgeEnabled)}
              disabled={busy}
              onChange={(checked) => void mutate({ action: "set-bridge", enabled: checked })}
            />
          </div>
        </div>
      </section>

      {/* 通道配置列表 */}
      <section className="settings-general-section">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 }}>
          <h3 className="settings-general-heading" style={{ marginBottom: 0 }}>机器人通道</h3>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {(["feishu", "wecom", "dingtalk", "webhook"] as const).map((type) => (
              <ConfigButton
                key={type}
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  const existing = config?.adapters.find((a) => a.type === type);
                  setEditing(existing ? draftFromView(existing) : emptyDraft(type));
                }}
              >
                + {CHANNEL_META[type].label}
              </ConfigButton>
            ))}
          </div>
        </div>

        {!config || config.adapters.length === 0 ? (
          <p className="settings-general-description">
            尚未配置任何机器人通道。点击右上角按钮添加飞书、企业微信、钉钉或 Webhook。
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {config.adapters.map((adapter) => (
              <div
                key={adapter.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text)" }}>
                      {CHANNEL_META[adapter.type].label}
                    </span>
                    <code className="automation-cron-raw">{adapter.id}</code>
                    {adapter.eventMode && (
                      <span className="automations-cron-chip">{adapter.eventMode}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 2 }}>
                    {adapter.appId ? `App ID: ${adapter.appId}` : null}
                    {adapter.botId ? `Bot ID: ${adapter.botId}` : null}
                    {adapter.clientId ? `Client ID: ${adapter.clientId}` : null}
                    {adapter.url ? adapter.url : null}
                    {adapter.hasSecret ? ` · 密钥已配置 (${adapter.secretPreview})` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <ConfigButton variant="secondary" disabled={busy} onClick={() => setEditing(draftFromView(adapter))}>
                    编辑
                  </ConfigButton>
                  <ConfigButton variant="danger" disabled={busy} onClick={() => void handleDelete("adapter", adapter.id)}>
                    删除
                  </ConfigButton>
                </div>
              </div>
            ))}
          </div>
        )}

        {editing && (
          <form
            onSubmit={(e) => void handleSaveAdapter(e)}
            style={{
              marginTop: 14,
              padding: 14,
              borderRadius: 12,
              border: "1px solid var(--border)",
              background: "var(--bg)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              配置 {CHANNEL_META[editing.type].label}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
              {CHANNEL_META[editing.type].desc}
            </div>

            <div className="automations-field">
              <label className="automations-label">通道标识</label>
              <input
                type="text"
                className="automations-input automations-mono"
                value={editing.id}
                onChange={(e) => setEditing((d) => (d ? { ...d, id: e.target.value } : d))}
              />
            </div>

            {editing.type === "feishu" && (
              <>
                <div className="automations-field">
                  <label className="automations-label">App ID</label>
                  <input
                    type="text"
                    className="automations-input automations-mono"
                    placeholder="cli_xxx 或 ${FEISHU_APP_ID}"
                    value={editing.appId}
                    onChange={(e) => setEditing((d) => (d ? { ...d, appId: e.target.value } : d))}
                  />
                </div>
                <div className="automations-field">
                  <label className="automations-label">
                    App Secret{editing.hasSecret ? `（已保存 ${editing.secretPreview}，留空保持不变）` : ""}
                  </label>
                  <input
                    type="password"
                    className="automations-input automations-mono"
                    placeholder={editing.hasSecret ? "留空保持原密钥" : "输入 App Secret 或 ${FEISHU_APP_SECRET}"}
                    value={editing.appSecret}
                    onChange={(e) => setEditing((d) => (d ? { ...d, appSecret: e.target.value } : d))}
                  />
                </div>
              </>
            )}

            {editing.type === "wecom" && (
              <>
                <div className="automations-field">
                  <label className="automations-label">Bot ID</label>
                  <input
                    type="text"
                    className="automations-input automations-mono"
                    placeholder="输入企微 Bot ID 或 ${WECOM_BOT_ID}"
                    value={editing.botId}
                    onChange={(e) => setEditing((d) => (d ? { ...d, botId: e.target.value } : d))}
                  />
                </div>
                <div className="automations-field">
                  <label className="automations-label">
                    Secret{editing.hasSecret ? `（已保存 ${editing.secretPreview}，留空保持不变）` : ""}
                  </label>
                  <input
                    type="password"
                    className="automations-input automations-mono"
                    placeholder={editing.hasSecret ? "留空保持原密钥" : "输入企微 Secret 或 ${WECOM_BOT_SECRET}"}
                    value={editing.secret}
                    onChange={(e) => setEditing((d) => (d ? { ...d, secret: e.target.value } : d))}
                  />
                </div>
              </>
            )}

            {editing.type === "dingtalk" && (
              <>
                <div className="automations-field">
                  <label className="automations-label">Client ID (AppKey)</label>
                  <input
                    type="text"
                    className="automations-input automations-mono"
                    placeholder="输入钉钉 Client ID 或 ${DINGTALK_CLIENT_ID}"
                    value={editing.clientId}
                    onChange={(e) => setEditing((d) => (d ? { ...d, clientId: e.target.value } : d))}
                  />
                </div>
                <div className="automations-field">
                  <label className="automations-label">
                    Client Secret{editing.hasSecret ? `（已保存 ${editing.secretPreview}，留空保持不变）` : ""}
                  </label>
                  <input
                    type="password"
                    className="automations-input automations-mono"
                    placeholder={editing.hasSecret ? "留空保持原密钥" : "输入钉钉 Client Secret 或 ${DINGTALK_CLIENT_SECRET}"}
                    value={editing.clientSecret}
                    onChange={(e) => setEditing((d) => (d ? { ...d, clientSecret: e.target.value } : d))}
                  />
                </div>
              </>
            )}

            {editing.type === "webhook" && (
              <div className="automations-field">
                <label className="automations-label">Webhook URL</label>
                <input
                  type="url"
                  className="automations-input automations-mono"
                  placeholder="https://example.com/webhook"
                  value={editing.url}
                  onChange={(e) => setEditing((d) => (d ? { ...d, url: e.target.value } : d))}
                />
              </div>
            )}

            {editing.type !== "webhook" && (
              <label className="automations-checkbox-row">
                <input
                  type="checkbox"
                  checked={editing.respondToMentionsOnly}
                  onChange={(e) => setEditing((d) => (d ? { ...d, respondToMentionsOnly: e.target.checked } : d))}
                />
                <span>群聊中仅在 @机器人 时回复</span>
              </label>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <ConfigButton variant="secondary" disabled={busy} onClick={() => setEditing(null)}>
                取消
              </ConfigButton>
              <ConfigButton type="submit" variant="primary" disabled={busy}>
                保存通道
              </ConfigButton>
            </div>
          </form>
        )}
      </section>

      {/* 通知路由 */}
      <section className="settings-general-section">
        <h3 className="settings-general-heading">通知路由（Routes）</h3>
        <p className="settings-general-description" style={{ marginBottom: 10 }}>
          为常用群聊或用户配置别名（如 <code>ops</code>），Agent 可直接通过 <code>notify</code> 工具按别名推送消息。
        </p>

        {config && config.routes.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
            {config.routes.map((r) => (
              <div
                key={r.alias}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <strong>{r.alias}</strong>
                  <span style={{ color: "var(--text-dim)", marginLeft: 8 }}>
                    → {r.adapter} / <code className="automation-cron-raw">{r.recipient}</code>
                  </span>
                </div>
                <ConfigButton variant="danger" disabled={busy} onClick={() => void handleDelete("route", r.alias)}>
                  删除
                </ConfigButton>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={(e) => void handleAddRoute(e)} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            className="automations-input"
            style={{ flex: "1 1 110px" }}
            placeholder="别名，如 ops"
            value={routeAlias}
            onChange={(e) => setRouteAlias(e.target.value)}
          />
          <select
            className="automations-select"
            style={{ flex: "1 1 120px" }}
            value={routeAdapter || config?.adapters[0]?.id || ""}
            onChange={(e) => setRouteAdapter(e.target.value)}
          >
            {(config?.adapters ?? []).length === 0 ? (
              <option value="">请先添加通道</option>
            ) : (
              config!.adapters.map((a) => (
                <option key={a.id} value={a.id}>{a.id} ({CHANNEL_META[a.type].label})</option>
              ))
            )}
          </select>
          <input
            type="text"
            className="automations-input automations-mono"
            style={{ flex: "2 1 180px" }}
            placeholder="群聊 / 用户 ID（如 oc_xxx）"
            value={routeRecipient}
            onChange={(e) => setRouteRecipient(e.target.value)}
          />
          <ConfigButton type="submit" variant="secondary" disabled={busy || !config?.adapters.length}>
            添加路由
          </ConfigButton>
        </form>
      </section>
    </div>
  );
}
