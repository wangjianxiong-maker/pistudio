"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useTheme } from "@/hooks/useTheme";
import { THEME_OPTIONS } from "@/lib/theme";
import {
  CHAT_CONTENT_WIDTH_DEFAULT,
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  CHAT_CONTENT_FONT_SIZE_DEFAULT,
  CHAT_CONTENT_FONT_SIZE_MAX,
  CHAT_CONTENT_FONT_SIZE_MIN,
  useChatAppearance,
} from "@/hooks/useChatAppearance";
import { useEnterSendMode, setEnterSendMode } from "@/hooks/useEnterSendMode";
import { useFilesPlacement, setFilesPlacement } from "@/hooks/useFilesPlacement";
import { sendAgentCommand } from "@/lib/agent-client";
import { clearStoredDrafts } from "@/lib/draft-store";
import type { ProjectTrustStatus, ToolSettingsResponse } from "@/lib/api-types";
import { SETTINGS_BUILTIN_TOOLS } from "@/lib/tool-presets";
import { NOTICE_SETTING_KEYS, type NoticeSettingKey, type NoticeSettings } from "@/lib/transcript-notices";
import {
  SETTINGS_SECTION_GROUPS,
  setLastSettingsSection,
  settingsSectionRequiresProject,
  type SettingsSection,
  type SettingsSectionGroupId,
} from "@/lib/settings-navigation";
import { focusModalPanel, listenForPanelEscape } from "@/lib/stacked-dialog";
import {
  isThinkingExpandedByDefault,
  setThinkingExpandedByDefault,
} from "@/lib/thinking-expansion-preference";
import { ModelsConfig } from "./ModelsConfig";
import { setupPushSubscription } from "@/lib/push-client";
import { SkillsConfig } from "./SkillsConfig";
import { AgentsConfig } from "./AgentsConfig";
import { PluginsConfig } from "./PluginsConfig";
import { McpConfig } from "./McpConfig";
import { BotChannelsConfig } from "./BotChannelsConfig";
import { ConfigButton, ConfigDetailNavigationContext, ConfigSwitch, type ConfigDetailNavigation } from "./SettingsUi";
import { FontSettings } from "./FontSettings";
import { HttpProxyForm } from "./HttpProxyForm";
import { UsageStatsPanel } from "./UsageStatsPanel";
import type { PluginScopeProjectOption } from "./PluginScopeMenu";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";
import styles from "./SettingsPanel.module.css";

interface Props {
  cwd: string | null;
  projects?: readonly PluginScopeProjectOption[];
  sessionId: string | null;
  initialSection: SettingsSection;
  /** A phone opens on the list of sections instead of `initialSection` (the plain Settings button). */
  openAtHome?: boolean;
  onClose: () => void;
  onOpenSession?: (sessionId: string) => void;
  onSessionsChanged?: () => void;
  onSessionReloaded: () => void;
  quoteSelectionEnabled: boolean;
  onQuoteSelectionChange: (enabled: boolean) => void;
  /** The page's trust status for `cwd`; Settings › MCP reloads when it changes, as after trusting. */
  projectTrust?: ProjectTrustStatus | null;
  /** Opens the page's trust dialog for `cwd`, above Settings; Settings › MCP's trust notice offers it. */
  onOpenTrustDialog?: () => void;
  /** Settings › MCP added a project server, which changed `cwd`'s trust (and may have trusted a fresh folder). */
  onProjectTrustChanged?: (cwd: string, status: ProjectTrustStatus) => void;
}

const GROUP_LABELS: Record<SettingsSectionGroupId, string> = {
  basics: "基础设置",
  agentCapabilities: "Agent 能力",
  dataAndStats: "数据与统计",
};

export function SettingsSectionIcon({ section, size = 16, strokeWidth = 1.8 }: { section: SettingsSection; size?: number; strokeWidth?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "settings-section-icon",
  };
  if (section === "general") {
    return <svg {...common}><path d="M20 7h-9M14 17H5" /><circle cx="7" cy="7" r="3" /><circle cx="17" cy="17" r="3" /></svg>;
  }
  if (section === "appearance") {
    return (
      <svg {...common}>
        <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
        <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
        <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
        <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
        <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.43-.18-.84-.44-1.12-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2Z" />
      </svg>
    );
  }
  if (section === "models") {
    return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="2" /><rect x="9" y="9" width="6" height="6" /><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 15h3M1 9h3M1 15h3" /></svg>;
  }
  if (section === "channels") {
    return (
      <svg {...common}>
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        <path d="M8 10h8" />
        <path d="M8 14h5" />
      </svg>
    );
  }
  if (section === "agentBehavior") {
    return (
      <svg {...common}>
        <line x1="21" x2="14" y1="4" y2="4" />
        <line x1="10" x2="3" y1="4" y2="4" />
        <line x1="21" x2="12" y1="12" y2="12" />
        <line x1="8" x2="3" y1="12" y2="12" />
        <line x1="21" x2="16" y1="20" y2="20" />
        <line x1="12" x2="3" y1="20" y2="20" />
        <line x1="14" x2="14" y1="2" y2="6" />
        <line x1="8" x2="8" y1="10" y2="14" />
        <line x1="16" x2="16" y1="18" y2="22" />
      </svg>
    );
  }
  if (section === "skills") {
    return <svg {...common}><path d="m12 2-10 5 10 5 10-5-10-5Z" /><path d="m2 12 10 5 10-5M2 17l10 5 10-5" /></svg>;
  }
  if (section === "agents") {
    return <svg {...common} className="settings-section-icon is-agent"><rect x="5" y="7" width="14" height="11" rx="2" /><path d="M9 11h.01M15 11h.01M9 15h6M12 7V4M10 4h4" /></svg>;
  }
  if (section === "mcp") {
    return <svg {...common}><rect x="3" y="3" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></svg>;
  }
  if (section === "usage") {
    return (
      <svg {...common}>
        <path d="M3 3v18h18" />
        <path d="M18 17V9" />
        <path d="M13 17V5" />
        <path d="M8 17v-3" />
      </svg>
    );
  }
  if (section === "archives") {
    return (
      <svg {...common}>
        <rect width="20" height="5" x="2" y="3" rx="1" />
        <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
        <path d="M10 12h4" />
      </svg>
    );
  }
  return <svg {...common}><path d="M9 7V2M15 7V2M6 13V8a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v5a6 6 0 0 1-12 0ZM12 19v3" /></svg>;
}

type QueueMode = "one-at-a-time" | "all";
type QueueModes = { steeringMode: QueueMode; followUpMode: QueueMode };
const QUEUE_MODE_SETTINGS = [
  ["steeringMode", "settings.steeringMode"],
  ["followUpMode", "settings.followUpMode"],
] as const;
const QUEUE_MODES = [
  ["one-at-a-time", "settings.queueModeOneAtATime"],
  ["all", "settings.queueModeAll"],
] as const;

function AppearanceSettings() {
  const { t } = useI18n();
  const { preference, setThemePreference } = useTheme();
  const { width: chatContentWidth, setWidth: setChatContentWidth, fontSize, setFontSize } = useChatAppearance();

  return (
    <div className={styles.page}>
      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>{t("settings.appearance")}</h3>
        <div className={styles.card}>
          <div className={styles.rowStack}>
            <div role="radiogroup" aria-label={t("settings.appearance")} className="settings-theme-options">
              {THEME_OPTIONS.map((option) => {
                const selected = preference === option.id;
                return (
                  <label
                    key={option.id}
                    className="settings-theme-option"
                    data-system={option.id === "auto" || undefined}
                    data-wide={option.id === "contrast-light" || option.id === "contrast-dark" || option.id === "zenburn" || undefined}
                  >
                    <input
                      type="radio"
                      name="theme"
                      value={option.id}
                      checked={selected}
                      onChange={() => setThemePreference(option.id)}
                      className="sr-only"
                    />
                    {option.id === "auto" ? (
                      <span className="settings-theme-swatch settings-theme-system" aria-hidden="true">
                        <span data-theme="light" className="settings-theme-chip" />
                        <span data-theme="dark" className="settings-theme-chip" />
                        <span className="settings-theme-system-name">{t(option.label)}</span>
                      </span>
                    ) : (
                      <span className="settings-theme-swatch" aria-hidden="true">
                        <span data-theme={option.id} className="settings-theme-fill">
                          <span className="settings-theme-name">{t(option.label)}</span>
                        </span>
                      </span>
                    )}
                    <span className="sr-only">{t(option.label)}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>{t("settings.typography")}</h3>
        <div className={styles.card}>
          <div className={styles.rowStack}>
            <p id="settings-typography-description" className={styles.rowDesc}>{t("settings.fontDescription")}</p>
            <FontSettings />
          </div>
          <div className={styles.rowStack}>
            <div className="settings-chat-range-header">
              <label htmlFor="settings-chat-content-font-size" className={styles.rowLabel}>{t("settings.chatContentFontSize")}</label>
              <output htmlFor="settings-chat-content-font-size">{fontSize}px</output>
              <ConfigButton
                variant="ghost"
                size="small"
                className="settings-chat-reset"
                title={t("settings.resetChatContentFontSize")}
                aria-label={t("settings.resetChatContentFontSize")}
                disabled={fontSize === CHAT_CONTENT_FONT_SIZE_DEFAULT}
                onClick={() => setFontSize(CHAT_CONTENT_FONT_SIZE_DEFAULT)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
                </svg>
              </ConfigButton>
            </div>
            <input
              id="settings-chat-content-font-size"
              type="range"
              min={CHAT_CONTENT_FONT_SIZE_MIN}
              max={CHAT_CONTENT_FONT_SIZE_MAX}
              step={1}
              value={fontSize}
              onChange={(event) => setFontSize(Number(event.target.value))}
            />
          </div>
          <div className={styles.rowStack}>
            <div className="settings-chat-range-header">
              <label htmlFor="settings-chat-content-width" className={styles.rowLabel}>{t("settings.chatContentWidth")}</label>
              <output htmlFor="settings-chat-content-width">{chatContentWidth}px</output>
              <ConfigButton
                variant="ghost"
                size="small"
                className="settings-chat-reset"
                title={t("settings.resetChatContentWidth")}
                aria-label={t("settings.resetChatContentWidth")}
                disabled={chatContentWidth === CHAT_CONTENT_WIDTH_DEFAULT}
                onClick={() => setChatContentWidth(CHAT_CONTENT_WIDTH_DEFAULT)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
                </svg>
              </ConfigButton>
            </div>
            <input
              id="settings-chat-content-width"
              type="range"
              min={CHAT_CONTENT_WIDTH_MIN}
              max={CHAT_CONTENT_WIDTH_MAX}
              step={10}
              value={chatContentWidth}
              onChange={(event) => setChatContentWidth(Number(event.target.value))}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function AgentBehaviorSettings({
  sessionId,
  onSessionReloaded,
}: Pick<Props, "sessionId" | "onSessionReloaded">) {
  const { t } = useI18n();
  const [shellSettings, setShellSettings] = useState<ToolSettingsResponse | null>(null);
  const [shellSaving, setShellSaving] = useState(false);
  const [shellError, setShellError] = useState<string | null>(null);
  const [builtinToolsSaving, setBuiltinToolsSaving] = useState(false);
  const [builtinToolsError, setBuiltinToolsError] = useState<string | null>(null);
  const [queueModes, setQueueModes] = useState<QueueModes | null>(null);
  const [queueModesSaving, setQueueModesSaving] = useState(false);
  const [queueModesError, setQueueModesError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/tools/settings")
      .then(async (response) => {
        const data = await readJsonOrThrow<ToolSettingsResponse>(response);
        if (!cancelled) setShellSettings(data);
      })
      .catch((cause) => {
        if (!cancelled) setShellError(errorMessage(cause));
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/queue-modes")
      .then(async (response) => {
        const data = await readJsonOrThrow<QueueModes>(response);
        if (!cancelled) setQueueModes(data);
      })
      .catch((cause) => {
        if (!cancelled) setQueueModesError(errorMessage(cause));
      });
    return () => { cancelled = true; };
  }, []);

  const chooseQueueMode = async (key: keyof QueueModes, mode: QueueMode) => {
    setQueueModesSaving(true);
    setQueueModesError(null);
    try {
      const response = await fetch("/api/queue-modes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: mode }),
      });
      setQueueModes(await readJsonOrThrow<QueueModes>(response));
    } catch (cause) {
      setQueueModesError(errorMessage(cause));
    } finally {
      setQueueModesSaving(false);
    }
  };

  const togglePowerShell = async (enabled: boolean) => {
    setShellSaving(true);
    setShellError(null);
    try {
      const response = await fetch("/api/tools/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await readJsonOrThrow<ToolSettingsResponse>(response);
      setShellSettings(data);
      if (sessionId) {
        await sendAgentCommand(sessionId, { type: "reload" });
        onSessionReloaded();
      }
    } catch (cause) {
      setShellError(errorMessage(cause));
    } finally {
      setShellSaving(false);
    }
  };

  const toggleBuiltinTool = async (name: string, enabled: boolean) => {
    if (!shellSettings) return;
    setBuiltinToolsSaving(true);
    setBuiltinToolsError(null);
    try {
      const builtinTools = enabled
        ? [...shellSettings.builtinTools, name]
        : shellSettings.builtinTools.filter((tool) => tool !== name);
      const response = await fetch("/api/tools/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ builtinTools }),
      });
      const data = await readJsonOrThrow<ToolSettingsResponse>(response);
      setShellSettings(data);
    } catch (cause) {
      setBuiltinToolsError(errorMessage(cause));
    } finally {
      setBuiltinToolsSaving(false);
    }
  };

  return (
    <div className={styles.page}>
      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>{t("settings.builtinTools")}</h3>
        <div className={styles.card}>
          <div className={styles.rowStack}>
            <p id="settings-builtin-tools-description" className={styles.rowDesc}>{t("settings.builtinToolsDescription")}</p>
            {shellSettings ? (
              <div
                className="settings-send-mode-options settings-builtin-tools"
                role="group"
                aria-label={t("settings.builtinTools")}
                aria-describedby="settings-builtin-tools-description"
              >
                {SETTINGS_BUILTIN_TOOLS.map((name) => (
                  <label key={name} className="settings-send-mode-option">
                    <input
                      type="checkbox"
                      checked={shellSettings.builtinTools.includes(name)}
                      disabled={builtinToolsSaving}
                      onChange={(event) => void toggleBuiltinTool(name, event.target.checked)}
                      className="sr-only"
                    />
                    <span className="settings-send-mode-label">
                      {name === "bash" && shellSettings.powerShellEnabled ? "powershell" : name}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <span className={styles.rowDesc}>{t("i18n.loading")}</span>
            )}
          </div>
          {shellSettings?.isWindows && (
            <div className={styles.row}>
              <div className={styles.rowMeta}>
                <span className={styles.rowLabel}>{t("settings.usePowerShell")}</span>
                <span className={styles.rowDesc}>{t("settings.shellToolDescription")}</span>
              </div>
              <div className={styles.rowControl}>
                <ConfigSwitch
                  checked={shellSettings.powerShellEnabled}
                  loading={shellSaving}
                  label={t("settings.usePowerShell")}
                  onChange={(enabled) => void togglePowerShell(enabled)}
                />
              </div>
            </div>
          )}
        </div>
        {builtinToolsError && <p role="alert" className={styles.errorText}>{builtinToolsError}</p>}
        {shellError && <p role="alert" className={styles.errorText}>{shellError}</p>}
      </section>

      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>消息排队与插话行为</h3>
        <div className={styles.card}>
          {QUEUE_MODE_SETTINGS.map(([key, heading]) => (
            <div key={key} className={styles.row} role="radiogroup" aria-label={t(heading)}>
              <div className={styles.rowMeta}>
                <span className={styles.rowLabel}>{t(heading)}</span>
              </div>
              <div className={styles.rowControl}>
                <div className="settings-send-mode-options">
                  {QUEUE_MODES.map(([mode, label]) => (
                    <label key={mode} className="settings-send-mode-option">
                      <input
                        type="radio"
                        name={key}
                        value={mode}
                        checked={queueModes?.[key] === mode}
                        disabled={queueModes === null || queueModesSaving}
                        onChange={() => void chooseQueueMode(key, mode)}
                        className="sr-only"
                      />
                      <span className="settings-send-mode-label">{t(label)}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
        {queueModesError && <p role="alert" className={styles.errorText}>{queueModesError}</p>}
      </section>
    </div>
  );
}

function ArchivedSessionsSection({
  onOpenSession,
  onSessionsChanged,
}: {
  onOpenSession?: (sessionId: string) => void;
  onSessionsChanged?: () => void;
}) {
  const [items, setItems] = useState<Array<{ id: string; title: string; cwd: string; archivedAt: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadArchived = useCallback(async () => {
    setLoading(true);
    try {
      const [sessionsRes, uiRes] = await Promise.all([
        fetch("/api/sessions", { cache: "no-store" }),
        fetch("/api/sessions/ui-state", { cache: "no-store" }),
      ]);
      const sessionsData = await sessionsRes.json().catch(() => ({}));
      const uiData = await uiRes.json().catch(() => ({}));
      const sessionsList: Array<{ id: string; name?: string; firstMessage?: string; cwd?: string }> =
        Array.isArray(sessionsData.sessions) ? sessionsData.sessions : [];
      const flags: Record<string, { archivedAt?: number }> = uiData?.state?.sessions ?? {};
      const archived = sessionsList
        .filter((s) => typeof flags[s.id]?.archivedAt === "number")
        .map((s) => ({
          id: s.id,
          title: (s.name || s.firstMessage || "未命名会话").trim(),
          cwd: s.cwd || "",
          archivedAt: flags[s.id].archivedAt!,
        }))
        .sort((a, b) => b.archivedAt - a.archivedAt);
      setItems(archived);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载已归档会话失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadArchived();
  }, [loadArchived]);

  const handleRestore = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch("/api/sessions/ui-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", ids: [id], archived: false }),
      });
      if (!res.ok) throw new Error("恢复失败");
      setItems((prev) => prev.filter((item) => item.id !== id));
      onSessionsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "恢复失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string, title: string) => {
    if (!window.confirm(`确定永久删除已归档会话「${title}」吗？`)) return;
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch("/api/sessions/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      });
      if (!res.ok) throw new Error("删除失败");
      setItems((prev) => prev.filter((item) => item.id !== id));
      onSessionsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={styles.page}>
      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>
          已归档会话{items.length > 0 ? ` (${items.length})` : ""}
        </h3>
        {error && <p role="alert" className={styles.errorText}>{error}</p>}
        {loading ? (
          <div className={styles.emptyCard}>正在加载…</div>
        ) : items.length === 0 ? (
          <div className={styles.emptyCard}>暂无已归档会话。</div>
        ) : (
          <div className={styles.card}>
            {items.map((item) => {
              const folder = item.cwd.replace(/\\/g, "/").split("/").filter(Boolean).pop() || item.cwd;
              const busy = busyId === item.id;
              return (
                <div key={item.id} className={styles.archiveItem}>
                  <div className={styles.archiveInfo}>
                    <div className={styles.archiveTitle}>{item.title}</div>
                    <div className={styles.archiveMeta}>{folder}</div>
                  </div>
                  <div className={styles.archiveActions}>
                    {onOpenSession && (
                      <ConfigButton variant="secondary" size="small" disabled={busy} onClick={() => onOpenSession(item.id)}>
                        查看
                      </ConfigButton>
                    )}
                    <ConfigButton variant="secondary" size="small" disabled={busy} onClick={() => void handleRestore(item.id)}>
                      恢复
                    </ConfigButton>
                    <ConfigButton variant="danger" size="small" disabled={busy} onClick={() => void handleDelete(item.id, item.title)}>
                      删除
                    </ConfigButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function GeneralSettings({
  onSessionReloaded,
  quoteSelectionEnabled,
  onQuoteSelectionChange,
}: Pick<Props, "onSessionReloaded" | "quoteSelectionEnabled" | "onQuoteSelectionChange">) {
  const { locale, setLocale, supportedLocales, t } = useI18n();
  const enterSendMode = useEnterSendMode();
  const filesPlacement = useFilesPlacement();
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [notices, setNotices] = useState<NoticeSettings | null>(null);
  const [noticeSaving, setNoticeSaving] = useState<NoticeSettingKey | null>(null);
  const [noticesError, setNoticesError] = useState<string | null>(null);
  const [pushRegistering, setPushRegistering] = useState(false);
  const [pushStatus, setPushStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(null);
  const [webAuthEnabled, setWebAuthEnabled] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    setThinkingExpanded(isThinkingExpandedByDefault());
    void fetch("/api/web-auth")
      .then((response) => response.ok ? response.json() : null)
      .then((data: { enabled?: boolean } | null) => setWebAuthEnabled(data?.enabled === true))
      .catch(() => {});
  }, []);

  const logOut = async () => {
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/web-auth", { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      clearStoredDrafts();
      window.location.replace("/login");
    } catch {
      setLogoutError(t("auth.logoutFailed"));
    } finally {
      setLoggingOut(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/notices")
      .then(async (response) => {
        const data = await readJsonOrThrow<{ notices: NoticeSettings }>(response);
        if (!cancelled) setNotices(data.notices);
      })
      .catch((cause) => {
        if (!cancelled) setNoticesError(errorMessage(cause));
      });
    return () => { cancelled = true; };
  }, []);

  const toggleNotice = async (key: NoticeSettingKey, shown: boolean) => {
    setNoticeSaving(key);
    setNoticesError(null);
    try {
      const response = await fetch("/api/notices", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, shown }),
      });
      const data = await readJsonOrThrow<{ notices: NoticeSettings }>(response);
      setNotices(data.notices);
      onSessionReloaded();
    } catch (cause) {
      setNoticesError(errorMessage(cause));
    } finally {
      setNoticeSaving(null);
    }
  };

  const registerPush = async () => {
    if (pushRegistering) return;
    setPushRegistering(true);
    setPushStatus(null);
    try {
      if (typeof window === "undefined" || !("Notification" in window)) {
        throw new Error("unsupported or not permitted");
      }
      const permission = Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
      if (permission !== "granted") throw new Error("unsupported or not permitted");
      const ok = await setupPushSubscription(locale);
      if (!ok) throw new Error("unsupported or not permitted");
      setPushStatus({ kind: "ok", message: t("settings.pushRegistered") });
    } catch (cause) {
      setPushStatus({ kind: "error", message: `${t("settings.pushRegisterFailed")} ${errorMessage(cause)}` });
    } finally {
      setPushRegistering(false);
    }
  };

  return (
    <div className={styles.page}>
      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>{t("settings.chat")}</h3>
        <div className={styles.card}>
          <div className={styles.row}>
            <div className={styles.rowMeta}>
              <span className={styles.rowLabel}>{t("settings.thinkingExpandedDefault")}</span>
            </div>
            <div className={styles.rowControl}>
              <ConfigSwitch
                checked={thinkingExpanded}
                label={t("settings.thinkingExpandedDefault")}
                onChange={(enabled) => {
                  setThinkingExpandedByDefault(enabled);
                  setThinkingExpanded(enabled);
                }}
              />
            </div>
          </div>

          <div className={styles.row}>
            <div className={styles.rowMeta}>
              <span className={styles.rowLabel}>{t("settings.quoteSelection")}</span>
            </div>
            <div className={styles.rowControl}>
              <ConfigSwitch
                checked={quoteSelectionEnabled}
                label={t("settings.quoteSelection")}
                onChange={onQuoteSelectionChange}
              />
            </div>
          </div>

          <div className={styles.row} role="radiogroup" aria-label={t("settings.enterSendMode")}>
            <div className={styles.rowMeta}>
              <span className={styles.rowLabel}>{t("settings.enterSendMode")}</span>
            </div>
            <div className={styles.rowControl}>
              <div className="settings-send-mode-options">
                <label className="settings-send-mode-option">
                  <input
                    type="radio"
                    name="enter-send-mode"
                    value="enter"
                    checked={enterSendMode === "enter"}
                    onChange={() => setEnterSendMode("enter")}
                    className="sr-only"
                  />
                  <span className="settings-send-mode-label">{t("settings.enterSendModeEnter")}</span>
                </label>
                <label className="settings-send-mode-option">
                  <input
                    type="radio"
                    name="enter-send-mode"
                    value="ctrlEnter"
                    checked={enterSendMode === "ctrlEnter"}
                    onChange={() => setEnterSendMode("ctrlEnter")}
                    className="sr-only"
                  />
                  <span className="settings-send-mode-label">{t("settings.enterSendModeCtrlEnter")}</span>
                </label>
              </div>
            </div>
          </div>

          <div
            className={styles.row}
            role="radiogroup"
            aria-label={t("settings.filesPlacement")}
            aria-describedby="settings-files-placement-description"
          >
            <div className={styles.rowMeta}>
              <span className={styles.rowLabel}>{t("settings.filesPlacement")}</span>
              <span id="settings-files-placement-description" className={styles.rowDesc}>{t("settings.filesPlacementDescription")}</span>
            </div>
            <div className={styles.rowControl}>
              <div className="settings-send-mode-options">
                <label className="settings-send-mode-option">
                  <input
                    type="radio"
                    name="files-placement"
                    value="below"
                    checked={filesPlacement === "below"}
                    onChange={() => setFilesPlacement("below")}
                    className="sr-only"
                  />
                  <span className="settings-send-mode-label">{t("settings.filesPlacementBelow")}</span>
                </label>
                <label className="settings-send-mode-option">
                  <input
                    type="radio"
                    name="files-placement"
                    value="tab"
                    checked={filesPlacement === "tab"}
                    onChange={() => setFilesPlacement("tab")}
                    className="sr-only"
                  />
                  <span className="settings-send-mode-label">{t("settings.filesPlacementTab")}</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>{t("settings.notices")}</h3>
        <div className={styles.card}>
          {NOTICE_SETTING_KEYS.map((key) => (
            <div key={key} className={styles.row}>
              <div className={styles.rowMeta}>
                <span className={styles.rowLabel}>{t(`settings.notice.${key}`)}</span>
              </div>
              <div className={styles.rowControl}>
                <ConfigSwitch
                  checked={notices?.[key] === true}
                  loading={(notices === null && !noticesError) || noticeSaving === key}
                  disabled={noticeSaving !== null}
                  label={t(`settings.notice.${key}`)}
                  describedBy="settings-notices-description"
                  onChange={(shown) => void toggleNotice(key, shown)}
                />
              </div>
            </div>
          ))}
        </div>
        <p id="settings-notices-description" className={styles.rowDesc}>{t("settings.noticesDescription")}</p>
        {noticesError && <p role="alert" className={styles.errorText}>{noticesError}</p>}
      </section>

      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>{t("common.language")}</h3>
        <div className={styles.card}>
          <div className={styles.rowStack}>
            <div role="radiogroup" aria-label={t("common.language")} className="settings-language-options">
              {supportedLocales.map((plugin) => {
                const selected = locale === plugin.id;
                return (
                  <button
                    key={plugin.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setLocale(plugin.id as typeof locale)}
                    className="settings-language-option"
                  >
                    <span className="settings-language-radio">
                      {selected && <span className="settings-language-radio-dot" />}
                    </span>
                    <span className="settings-language-label">{plugin.label}</span>
                    <span className="settings-language-code">{plugin.id}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section className={styles.sectionBlock}>
        <h3 className={styles.sectionHeading}>网络与通知</h3>
        <div className={styles.card}>
          <div className={styles.rowStack}>
            <HttpProxyForm label={t("settings.httpProxy")} />
          </div>
          <div className={styles.row}>
            <div className={styles.rowMeta}>
              <span className={styles.rowLabel}>{t("settings.pushPermission")}</span>
              <span className={styles.rowDesc}>{t("settings.pushPermissionDescription")}</span>
            </div>
            <div className={styles.rowControl}>
              <ConfigButton
                variant="secondary"
                size="small"
                disabled={pushRegistering}
                onClick={() => void registerPush()}
              >
                {pushRegistering ? t("settings.pushRegisterLoading") : t("settings.pushRegister")}
              </ConfigButton>
            </div>
          </div>
        </div>
        {pushStatus && (
          <p role="status" className={pushStatus.kind === "ok" ? styles.statusOk : styles.errorText}>
            {pushStatus.message}
          </p>
        )}
      </section>

      {webAuthEnabled && (
        <section className={styles.sectionBlock}>
          <div className={styles.card}>
            <div className={styles.row}>
              <div className={styles.rowMeta}>
                <span className={styles.rowLabel}>{t("auth.logOut")}</span>
              </div>
              <div className={styles.rowControl}>
                <ConfigButton variant="secondary" size="small" disabled={loggingOut} onClick={() => void logOut()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                  </svg>
                  {loggingOut ? t("auth.loggingOut") : t("auth.logOut")}
                </ConfigButton>
              </div>
            </div>
          </div>
          {logoutError && <p role="alert" className={styles.errorText}>{logoutError}</p>}
        </section>
      )}
    </div>
  );
}

// A phone shows Settings one level at a time: the sections, a section (its list), a row's detail.
type PhoneLevel = "home" | "section" | "detail";

const PHONE_PARENT_LEVEL: Record<PhoneLevel, PhoneLevel> = { home: "home", section: "home", detail: "section" };
const PHONE_LEVEL_DEPTH: Record<PhoneLevel, number> = { home: 0, section: 1, detail: 2 };
const PHONE_LEVEL_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

function animatePhoneLevelChange(main: HTMLElement | null, header: HTMLElement | null, from: PhoneLevel, to: PhoneLevel) {
  if (!main || typeof main.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const forward = PHONE_LEVEL_DEPTH[to] > PHONE_LEVEL_DEPTH[from];
  main.animate(forward
    ? [
      { transform: "translateX(100%)", boxShadow: "-12px 0 24px rgba(0, 0, 0, 0.12)" },
      { transform: "translateX(0)", boxShadow: "-12px 0 24px rgba(0, 0, 0, 0)" },
    ]
    : [{ transform: "translateX(-30%)", opacity: 0.4 }, { transform: "translateX(0)", opacity: 1 }], {
    duration: 280,
    easing: PHONE_LEVEL_EASING,
  });
  header?.querySelectorAll<HTMLElement>(".settings-phone-back, .settings-dialog-title").forEach((element) => {
    element.animate([
      { opacity: 0, transform: `translateX(${forward ? 16 : -16}px)` },
      { opacity: 1, transform: "translateX(0)" },
    ], { duration: 220, easing: PHONE_LEVEL_EASING });
  });
}

function usePhoneSettingsLevel(isPhone: boolean, openAtHome: boolean) {
  const [level, setLevel] = useState<PhoneLevel>(openAtHome ? "home" : "section");
  if (!isPhone && level !== "section") setLevel("section");
  const levelRef = useRef(level);
  levelRef.current = level;
  const pushedRef = useRef(0);

  useEffect(() => {
    if (!isPhone) return;
    const onPopState = () => {
      if (pushedRef.current === 0) return;
      pushedRef.current -= 1;
      setLevel((current) => PHONE_PARENT_LEVEL[current]);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isPhone]);

  const enter = useCallback((next: PhoneLevel) => {
    if (!isPhone) return;
    window.history.pushState(window.history.state, "");
    pushedRef.current += 1;
    setLevel(next);
  }, [isPhone]);

  const goUp = useCallback(() => {
    if (pushedRef.current > 0) window.history.back();
    else setLevel((current) => PHONE_PARENT_LEVEL[current]);
  }, []);

  const dropHistory = useCallback(() => {
    const pushed = pushedRef.current;
    pushedRef.current = 0;
    if (pushed > 0) window.history.go(-pushed);
  }, []);

  return { level, levelRef, enter, goUp, dropHistory };
}

export function SettingsPanel({
  cwd,
  projects = [],
  sessionId,
  initialSection,
  openAtHome = false,
  onClose: closeSettings,
  onOpenSession,
  onSessionsChanged,
  onSessionReloaded,
  quoteSelectionEnabled,
  onQuoteSelectionChange,
  projectTrust,
  onOpenTrustDialog,
  onProjectTrustChanged,
}: Props) {
  const { t } = useI18n();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [mountedSections, setMountedSections] = useState<ReadonlySet<SettingsSection>>(
    () => new Set([section]),
  );

  const sectionLabels: Record<SettingsSection, string> = useMemo(() => ({
    general: t("settings.general"),
    appearance: t("settings.appearance"),
    models: "模型设置",
    channels: "消息通道",
    agentBehavior: "行为与工具",
    agents: "子智能体",
    plugins: t("common.plugins"),
    mcp: "MCP 服务器",
    skills: t("common.skills"),
    usage: "使用统计",
    archives: "归档管理",
  }), [t]);

  const sectionGroups = useMemo(() => SETTINGS_SECTION_GROUPS.map((group) => ({
    id: group.id,
    label: GROUP_LABELS[group.id],
    items: group.sections.map((id) => ({
      id,
      label: sectionLabels[id],
      requiresProject: settingsSectionRequiresProject(id),
    })),
  })), [sectionLabels]);

  const sectionRequiresProject = settingsSectionRequiresProject(section);
  const isPhone = useIsMobile();
  const phone = usePhoneSettingsLevel(isPhone, openAtHome);
  const { dropHistory, enter: enterPhoneLevel, goUp: goUpPhoneLevel, levelRef: phoneLevelRef } = phone;
  const headerRef = useRef<HTMLDivElement>(null);
  const backdropPressRef = useRef(false);
  const mainRef = useRef<HTMLElement>(null);
  const dirtySectionsRef = useRef(new Set<SettingsSection>());
  const reportDirty = useCallback((s: SettingsSection, dirty: boolean) => {
    if (dirty) dirtySectionsRef.current.add(s);
    else dirtySectionsRef.current.delete(s);
  }, []);
  const reportModelsDirty = useCallback((dirty: boolean) => reportDirty("models", dirty), [reportDirty]);
  const reportAgentsDirty = useCallback((dirty: boolean) => reportDirty("agents", dirty), [reportDirty]);
  const shownPhoneLevelRef = useRef(phone.level);

  useLayoutEffect(() => {
    const from = shownPhoneLevelRef.current;
    shownPhoneLevelRef.current = phone.level;
    if (isPhone && from !== phone.level) animatePhoneLevelChange(mainRef.current, headerRef.current, from, phone.level);
  }, [isPhone, phone.level]);

  const onClose = useCallback(() => {
    if (dirtySectionsRef.current.size > 0 && !window.confirm(t("settings.discardChanges"))) return;
    dropHistory();
    closeSettings();
  }, [closeSettings, dropHistory, t]);

  const sectionLabel = sectionLabels[section] ?? t("settings.title");
  const [detailTitle, setDetailTitle] = useState<string | null>(null);
  const detailNavigation = useMemo<ConfigDetailNavigation>(() => ({
    detailOpen: phone.level === "detail",
    openDetail: () => {
      if (phoneLevelRef.current !== "section") return;
      setDetailTitle(null);
      enterPhoneLevel("detail");
    },
    closeDetail: () => {
      if (phoneLevelRef.current === "detail") goUpPhoneLevel();
    },
    reportDetailTitle: setDetailTitle,
  }), [enterPhoneLevel, goUpPhoneLevel, phone.level, phoneLevelRef]);

  useEffect(() => setLastSettingsSection(initialSection), [initialSection]);
  useEffect(() => listenForPanelEscape(document, onClose), [onClose]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => focusModalPanel(document, dialogRef.current, {
    restoreTextEntry: !window.matchMedia?.("(pointer: coarse)").matches,
  }), []);

  useEffect(() => {
    if (cwd || !sectionRequiresProject) return;
    setSection("general");
    setMountedSections((current) => new Set(current).add("general"));
    setLastSettingsSection("general");
  }, [cwd, sectionRequiresProject]);

  const activateSection = (nextSection: SettingsSection) => {
    setMountedSections((current) => new Set(current).add(nextSection));
    setSection(nextSection);
    setLastSettingsSection(nextSection);
  };

  const openSectionFromHome = (nextSection: SettingsSection) => {
    activateSection(nextSection);
    enterPhoneLevel("section");
  };

  const sectionHost = (id: SettingsSection, content: ReactNode) => mountedSections.has(id) ? (
    <div
      key={id}
      hidden={section !== id || phone.level === "home"}
      data-phone-level={isPhone ? phone.level : undefined}
      className="settings-section-host"
    >
      {content}
    </div>
  ) : null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("settings.title")}
      tabIndex={-1}
      onPointerDown={(event) => {
        backdropPressRef.current = event.target === event.currentTarget;
      }}
      onPointerCancel={() => { backdropPressRef.current = false; }}
      onClick={(event) => {
        const pressedBackdrop = backdropPressRef.current;
        backdropPressRef.current = false;
        if (pressedBackdrop && event.target === event.currentTarget) onClose();
      }}
      className="settings-dialog-backdrop motion-open-backdrop"
    >
      <div className={`settings-dialog-surface${isPhone ? " motion-open-dialog" : " is-iwork-page"}`}>
        {!isPhone && (
          <aside className={styles.sidebar} aria-label={t("settings.title")}>
            <div className={styles.sidebarHead}>
              <button
                type="button"
                className={styles.backBtn}
                onClick={onClose}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
                <span>返回应用</span>
              </button>
            </div>

            <nav className={`${styles.navScroll} scrollbar-subtle`} aria-label={t("settings.title")}>
              {sectionGroups.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-labelledby={`settings-sidebar-group-${group.id}`}
                  className={styles.navGroup}
                >
                  <div id={`settings-sidebar-group-${group.id}`} className={styles.navGroupLabel}>
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    const selected = section === item.id;
                    const disabled = item.requiresProject && !cwd;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-settings-section-nav={item.id}
                        className={`${styles.navItem}${selected ? ` ${styles.navItemActive}` : ""}`}
                        disabled={disabled}
                        title={disabled ? t("settings.projectRequired") : item.label}
                        aria-current={selected ? "page" : undefined}
                        onClick={() => activateSection(item.id)}
                      >
                        <SettingsSectionIcon section={item.id} size={16} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </aside>
        )}

        <div className={isPhone ? "settings-iwork-content-card" : styles.contentCard}>
          <div ref={headerRef} className={isPhone ? "settings-dialog-header" : styles.contentHeader}>
            {isPhone && phone.level !== "home" && (() => {
              const backName = phone.level === "detail" ? sectionLabel : t("settings.title");
              return (
                <button
                  type="button"
                  className="settings-phone-back"
                  onClick={goUpPhoneLevel}
                  aria-label={t("settings.backTo", { name: backName })}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>{backName}</span>
                </button>
              );
            })()}
            <strong className={isPhone ? "settings-dialog-title" : styles.contentTitle}>
              {!isPhone
                ? sectionLabel
                : phone.level === "home"
                  ? t("settings.title")
                  : phone.level === "section" ? sectionLabel : detailTitle}
            </strong>
            {isPhone && (
              <button type="button" onClick={onClose} title={t("i18n.close")} aria-label={t("i18n.close")} className="config-close-button settings-dialog-close">×</button>
            )}
          </div>

          <main ref={mainRef} className="settings-dialog-main">
            {isPhone && phone.level === "home" && (
              <nav aria-label={t("settings.title")} className="settings-phone-home">
                {sectionGroups.map((group) => (
                  <div key={group.id} className={styles.phoneHomeGroup}>
                    <div className={styles.phoneHomeGroupLabel}>{group.label}</div>
                    {group.items.map((item) => {
                      const disabled = item.requiresProject && !cwd;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="settings-phone-home-item"
                          disabled={disabled}
                          aria-describedby={disabled ? `settings-phone-home-${item.id}-note` : undefined}
                          onClick={() => openSectionFromHome(item.id)}
                        >
                          <SettingsSectionIcon section={item.id} size={20} />
                          <span className="settings-phone-home-label">
                            <span>{item.label}</span>
                            {disabled && (
                              <span id={`settings-phone-home-${item.id}-note`} className="settings-phone-home-note">
                                {t("settings.projectRequired")}
                              </span>
                            )}
                          </span>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="settings-phone-home-chevron">
                            <path d="m9 18 6-6-6-6" />
                          </svg>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
            )}
            <ConfigDetailNavigationContext.Provider value={detailNavigation}>
              {sectionHost("general", (
                <GeneralSettings
                  onSessionReloaded={onSessionReloaded}
                  quoteSelectionEnabled={quoteSelectionEnabled}
                  onQuoteSelectionChange={onQuoteSelectionChange}
                />
              ))}
              {sectionHost("appearance", <AppearanceSettings />)}
              {sectionHost("models", <ModelsConfig embedded cwd={cwd} onClose={onClose} onDirtyChange={reportModelsDirty} />)}
              {sectionHost("channels", <BotChannelsConfig />)}
              {sectionHost("agentBehavior", (
                <AgentBehaviorSettings
                  sessionId={sessionId}
                  onSessionReloaded={onSessionReloaded}
                />
              ))}
              {cwd && sectionHost("agents", <AgentsConfig embedded key={cwd} cwd={cwd} projects={projects} sessionId={sessionId} trust={projectTrust} onClose={onClose} onReloaded={onSessionReloaded} onDirtyChange={reportAgentsDirty} />)}
              {cwd && sectionHost("plugins", <PluginsConfig embedded key={cwd} cwd={cwd} projects={projects} sessionId={sessionId} trust={projectTrust} onClose={onClose} onReloaded={onSessionReloaded} />)}
              {sectionHost("mcp", (
                <McpConfig
                  embedded
                  cwd={cwd}
                  projects={projects}
                  trust={projectTrust}
                  onTrustProject={onOpenTrustDialog}
                  onProjectTrustChanged={onProjectTrustChanged}
                  onClose={onClose}
                />
              ))}
              {sectionHost("skills", (
                <SkillsConfig
                  embedded
                  cwd={cwd}
                  projects={projects}
                  trust={projectTrust}
                  onTrustProject={onOpenTrustDialog}
                  onProjectTrustChanged={onProjectTrustChanged}
                  onClose={onClose}
                />
              ))}
              {sectionHost("usage", <UsageStatsPanel />)}
              {sectionHost("archives", (
                <ArchivedSessionsSection
                  onOpenSession={onOpenSession}
                  onSessionsChanged={onSessionsChanged}
                />
              ))}
            </ConfigDetailNavigationContext.Provider>
          </main>
        </div>
      </div>
    </div>
  );
}
