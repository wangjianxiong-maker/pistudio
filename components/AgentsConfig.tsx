"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { ProjectTrustStatus, SubagentProfilesResponse, SubagentSettingsResponse } from "@/lib/api-types";
import { sendAgentCommand } from "@/lib/agent-client";
import { displayPathWithin, shortenPath } from "@/lib/display-path";
import type { ModelsData } from "@/lib/models-cache";
import { THINKING_LEVELS } from "@/lib/thinking-levels";
import { editableProfile, profileKey, profileModelBase, withSortedTools, type EditableProfile } from "./agents-config-helpers";
import { isSubagentProfileOverridden } from "@/lib/subagent-profile-precedence";
import type { SubagentProfile, SubagentScope, SubagentWritableScope } from "@/lib/subagents";
import {
  getLastSettingsSelection,
  setLastSettingsSelection,
} from "@/lib/settings-navigation";
import {
  ConfigButton,
  ConfigDetailActions,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigField,
  ConfigPanelShell,
  ConfigSaveTarget,
  ConfigScopeTag,
  ConfigSwitch,
} from "./SettingsUi";
import { ModelSelector } from "./ModelSelector";
import { projectTrustReloadKey } from "./settings-ui-helpers";
import { sameSettingsDraft } from "@/lib/settings-draft";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";
import {
  PluginScopeMenu,
  buildScopeProjectOptions,
  type PluginScopeProjectOption,
} from "./PluginScopeMenu";
import { listStyles } from "./settings-resource-classes";

const TOOL_OPTIONS = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const THINKING_OPTIONS = ["", ...THINKING_LEVELS] as const;

type EditorMode = "view" | "edit" | "create";

const EMPTY_PROFILE: EditableProfile = {
  name: "custom-agent",
  displayName: "Custom agent",
  description: "",
  systemPrompt: "",
  tools: ["read", "bash", "edit", "write", "grep", "find", "ls"],
  loadSkills: false,
  loadExtensions: false,
  codemode: "off",
  mcp: "off",
  promptMode: "append",
  inheritContext: false,
  runInBackground: false,
  enabled: true,
};

const inputStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  height: 34,
  padding: "0 9px",
  border: "1px solid var(--border)",
  borderRadius: 5,
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: 12,
  outline: "none",
};

const disabledInputStyle: CSSProperties = {
  background: "var(--bg-panel)",
  color: "var(--text-dim)",
  cursor: "default",
};

function duplicateProfileName(name: string, profiles: readonly SubagentProfile[]): string {
  const existing = new Set(profiles.map((profile) => profile.name.toLowerCase()));
  const base = `${name}-copy`;
  let candidate = base;
  let suffix = 2;
  while (existing.has(candidate.toLowerCase())) candidate = `${base}-${suffix++}`;
  return candidate;
}

function isWritableScope(scope: SubagentScope): scope is SubagentWritableScope {
  return scope === "global" || scope === "project";
}

/**
 * A built-in has no file to edit, so its fields stay read-only, but its switch is
 * live: the server records the name in `agents/settings.json` instead of writing a
 * copy of the profile to disk.
 */
function isTogglableScope(scope: SubagentScope): boolean {
  return isWritableScope(scope) || scope === "builtin";
}

function displayProfilePath(profile: SubagentProfile, cwd: string): string | null {
  if (!profile.filePath) return null;
  return profile.scope === "project" || profile.scope === "workspace"
    ? displayPathWithin(profile.filePath, cwd)
    : shortenPath(profile.filePath);
}

function Toggle({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 7, color: disabled ? "var(--text-dim)" : "var(--text-muted)", fontSize: 12, cursor: disabled ? "default" : "pointer" }}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

export function AgentsConfig({
  cwd,
  projects = [],
  sessionId = null,
  onClose,
  onReloaded,
  embedded = false,
  trust,
  onDirtyChange,
}: {
  cwd: string;
  projects?: readonly PluginScopeProjectOption[];
  sessionId?: string | null;
  onClose: () => void;
  onReloaded?: () => void;
  embedded?: boolean;
  /** The page's trust status for `cwd`; a new decision loads the model list again. */
  trust?: ProjectTrustStatus | null;
  /** Reports whether closing Settings, or opening another profile, would discard the draft. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const { t } = useI18n();
  const projectOptions = useMemo(
    () => buildScopeProjectOptions(cwd, projects),
    [cwd, projects],
  );
  const [selectedScopeKey, setSelectedScopeKey] = useState<string>("user");
  useEffect(() => {
    if (selectedScopeKey !== "user" && !projectOptions.some((p) => p.cwd === selectedScopeKey)) {
      setSelectedScopeKey("user");
    }
  }, [selectedScopeKey, projectOptions]);
  const isUserView = selectedScopeKey === "user";
  const effectiveCwd = isUserView ? cwd : selectedScopeKey;

  const [viewMode, setViewMode] = useState<"list" | "detail">("list");
  const [searchQuery, setSearchQuery] = useState("");
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<SubagentProfile[]>([]);
  const [modelOptions, setModelOptions] = useState<ModelsData["modelList"]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(() => getLastSettingsSelection("agents", cwd));
  const [draft, setDraft] = useState<EditableProfile>(EMPTY_PROFILE);
  /** The create form's first draft: an untouched New profile closes without a prompt. */
  const [createdDraft, setCreatedDraft] = useState<EditableProfile>(EMPTY_PROFILE);
  const [mode, setMode] = useState<EditorMode>("view");
  const [targetScope, setTargetScope] = useState<SubagentWritableScope>("global");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [builtInEnabled, setBuiltInEnabled] = useState(false);
  const [maxConcurrent, setMaxConcurrent] = useState(10);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [reloadNeeded, setReloadNeeded] = useState(false);
  const [reloading, setReloading] = useState(false);

  const selected = useMemo(
    () => profiles.find((profile) => profileKey(profile) === selectedKey) ?? null,
    [profiles, selectedKey],
  );
  const modelSelectorOptions = useMemo(() => modelOptions.map((model) => ({
    provider: model.provider,
    providerName: model.providerName,
    modelId: model.id,
    name: model.name,
    supportsVision: model.input?.includes("image") ?? false,
  })), [modelOptions]);

  /**
   * The draft as the file holds it: the list's profile, or the create form's
   * first value. A read-only built-in is never a change. Changing every field
   * back to its loaded value makes the panel clean again; the tools are an
   * allow-list, so a tool switched off and on again (now last) is no change.
   */
  const savedDraft = mode === "create" ? createdDraft : selected ? editableProfile(selected) : null;
  const dirty = viewMode === "detail" && !loading && mode !== "view" && savedDraft !== null
    && !sameSettingsDraft(withSortedTools(draft), withSortedTools(savedDraft));
  const confirmDiscardDraft = () => !dirty || window.confirm(t("settings.discardChanges"));

  const loadProfiles = useCallback(async (preferredKey?: string) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/subagents/profiles?cwd=${encodeURIComponent(effectiveCwd)}`, { cache: "no-store" });
      const data = await readJsonOrThrow<Partial<SubagentProfilesResponse>>(response);
      const next = data.profiles ?? [];
      setProfiles(next);
      const rememberedKey = preferredKey ?? getLastSettingsSelection("agents", effectiveCwd);
      const chosen = next.find((profile) => profileKey(profile) === rememberedKey)
        ?? next.find((profile) => profile.scope === "project")
        ?? next.find((profile) => profile.scope === "global")
        ?? next[0]
        ?? null;
      setSelectedKey(chosen ? profileKey(chosen) : null);
      if (chosen) {
        setDraft(editableProfile(chosen));
        setMode(isWritableScope(chosen.scope) ? "edit" : "view");
        if (isWritableScope(chosen.scope)) setTargetScope(chosen.scope);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [effectiveCwd]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    const controller = new AbortController();
    setSettingsLoading(true);
    setSettingsError(null);
    void (async () => {
      try {
        const response = await fetch("/api/subagents/settings", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await readJsonOrThrow<Partial<SubagentSettingsResponse>>(response);
        if (typeof data.enabled !== "boolean") throw new Error(`HTTP ${response.status}`);
        setBuiltInEnabled(data.enabled);
        if (typeof data.maxConcurrent === "number") setMaxConcurrent(data.maxConcurrent);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setSettingsError(errorMessage(cause));
      } finally {
        if (!controller.signal.aborted) setSettingsLoading(false);
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (selectedKey) setLastSettingsSelection("agents", selectedKey, effectiveCwd);
  }, [effectiveCwd, selectedKey]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const trustKey = projectTrustReloadKey(trust);
  useEffect(() => {
    const controller = new AbortController();
    setModelsLoading(true);
    setModelsError(null);
    void (async () => {
      try {
        const response = await fetch(`/api/models?cwd=${encodeURIComponent(effectiveCwd)}`, { signal: controller.signal });
        const data = await readJsonOrThrow<Partial<ModelsData>>(response);
        setModelOptions(data.modelList ?? []);
        setModelsError(data.modelError ?? null);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setModelsError(errorMessage(cause));
      } finally {
        if (!controller.signal.aborted) setModelsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [effectiveCwd, trustKey]);

  const selectProfile = (profile: SubagentProfile) => {
    if (!confirmDiscardDraft()) return;
    setSelectedKey(profileKey(profile));
    setDraft(editableProfile(profile));
    setMode(isWritableScope(profile.scope) ? "edit" : "view");
    if (isWritableScope(profile.scope)) setTargetScope(profile.scope);
    setError(null);
    setViewMode("detail");
  };

  const beginCreate = () => {
    if (!confirmDiscardDraft()) return;
    let name = "custom-agent";
    let suffix = 2;
    while (profiles.some((profile) => profile.name === name)) name = `custom-agent-${suffix++}`;
    const created = { ...EMPTY_PROFILE, name, displayName: name };
    setSelectedKey(null);
    setDraft(created);
    setCreatedDraft(created);
    setMode("create");
    setTargetScope(isUserView ? "global" : "project");
    setError(null);
    setViewMode("detail");
  };

  const beginDuplicate = () => {
    if (!selected || !confirmDiscardDraft()) return;
    const name = duplicateProfileName(selected.name, profiles);
    const duplicated = {
      ...editableProfile(selected),
      name,
      displayName: t("agents.copyName", { name: selected.displayName }),
    };
    setSelectedKey(null);
    setDraft(duplicated);
    setCreatedDraft(duplicated);
    setMode("create");
    setTargetScope(isWritableScope(selected.scope) ? selected.scope : "global");
    setError(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setSavedOk(false);
    try {
      const response = await fetch("/api/subagents/profiles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: effectiveCwd, scope: targetScope, profile: draft }),
      });
      const data = await readJsonOrThrow<{ profile?: SubagentProfile }>(response);
      if (!data.profile) throw new Error(`HTTP ${response.status}`);
      await loadProfiles(profileKey(data.profile));
      setSavedOk(true);
      setTimeout(() => setSavedOk(false), 2000);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!selected || !isWritableScope(selected.scope)) return;
    if (!window.confirm(t("agents.deleteConfirm", { name: selected.displayName }))) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/subagents/profiles", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: effectiveCwd, scope: selected.scope, name: selected.name }),
      });
      await readJsonOrThrow(response);
      await loadProfiles();
      setViewMode("list");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const editing = mode !== "view";
  const creating = mode === "create";
  const disabled = !editing || saving || toggling;
  const displayedScope = creating ? targetScope : selected?.scope;
  const displayedPath = creating
    ? targetScope === "global"
      ? `~/.pi/agent/agents/${draft.name || "..."}.md`
      : `./.pi/agents/${draft.name || "..."}.md`
    : selected
      ? displayProfilePath(selected, effectiveCwd) ?? t("agents.builtinPath")
      : "";
  const fullPath = creating ? displayedPath : selected?.filePath ?? displayedPath;
  const isListedModel = (reference: string) => modelOptions.some((model) => `${model.provider}/${model.id}` === reference);
  const draftModelBase = draft.model && profileModelBase(draft.model, isListedModel);
  const selectedModelAvailable = !draftModelBase || isListedModel(draftModelBase);
  const selectedModel = (() => {
    if (!draftModelBase) return null;
    const separator = draftModelBase.indexOf("/");
    return separator < 0
      ? { provider: "", modelId: draftModelBase }
      : { provider: draftModelBase.slice(0, separator), modelId: draftModelBase.slice(separator + 1) };
  })();
  const controlStyle = disabled ? { ...inputStyle, ...disabledInputStyle } : inputStyle;
  const switchDisabled = creating
    ? disabled
    : !selected || !isTogglableScope(selected.scope) || saving || toggling;
  const update = <K extends keyof EditableProfile>(key: K, value: EditableProfile[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  // As `buildSubagentPromptPlan()` decides: no tools, skills or extensions.
  const chatOnlyDraft = draft.tools.length === 0 && !draft.loadSkills && !draft.loadExtensions;

  const toggleProfileEnabled = async (profile: SubagentProfile, enabled: boolean) => {
    if (!isTogglableScope(profile.scope)) return;
    const key = profileKey(profile);
    setToggling(true);
    setTogglingKey(key);
    setError(null);
    try {
      const response = await fetch("/api/subagents/profiles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: effectiveCwd, scope: profile.scope, name: profile.name, enabled }),
      });
      const data = await readJsonOrThrow<{ profile?: SubagentProfile }>(response);
      if (!data.profile) throw new Error(`HTTP ${response.status}`);
      const saved = data.profile;
      setProfiles((current) => current.map((item) => profileKey(item) === profileKey(saved) ? saved : item));
      if (selectedKey === profileKey(saved)) {
        setDraft((current) => ({ ...current, enabled: saved.enabled }));
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setToggling(false);
      setTogglingKey(null);
    }
  };

  const toggleEnabled = async (enabled: boolean) => {
    if (creating) {
      update("enabled", enabled);
      return;
    }
    if (!selected) return;
    await toggleProfileEnabled(selected, enabled);
  };

  const toggleBuiltInSubagents = async (enabled: boolean) => {
    setSettingsSaving(true);
    setSettingsError(null);
    try {
      const response = await fetch("/api/subagents/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await readJsonOrThrow<Partial<SubagentSettingsResponse>>(response);
      if (typeof data.enabled !== "boolean") throw new Error(`HTTP ${response.status}`);
      setBuiltInEnabled(data.enabled);
      setReloadNeeded(Boolean(sessionId));
    } catch (cause) {
      setSettingsError(errorMessage(cause));
    } finally {
      setSettingsSaving(false);
    }
  };

  const updateMaxConcurrent = async (value: number) => {
    setMaxConcurrent(value);
    setSettingsError(null);
    try {
      const response = await fetch("/api/subagents/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxConcurrent: value }),
      });
      const data = await readJsonOrThrow<Partial<SubagentSettingsResponse>>(response);
      if (typeof data.maxConcurrent !== "number") throw new Error(`HTTP ${response.status}`);
      setMaxConcurrent(data.maxConcurrent);
    } catch (cause) {
      setSettingsError(errorMessage(cause));
    }
  };

  const reloadSession = async () => {
    if (!sessionId) return;
    setReloading(true);
    setSettingsError(null);
    try {
      await sendAgentCommand(sessionId, { type: "reload" });
      setReloadNeeded(false);
      onReloaded?.();
    } catch (cause) {
      setSettingsError(errorMessage(cause));
    } finally {
      setReloading(false);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleScopes = isUserView
    ? (["global", "builtin"] as const)
    : (["project", "workspace", "global", "builtin"] as const);
  const groupedProfiles = visibleScopes
    .map((scope) => ({
      scope,
      items: profiles.filter((profile) => {
        if (profile.scope !== scope) return false;
        if (!normalizedQuery) return true;
        return `${profile.displayName} ${profile.name} ${profile.description ?? ""}`.toLowerCase().includes(normalizedQuery);
      }),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.agents")} subtitle={shortenPath(effectiveCwd)} closeLabel={t("agents.close")} onClose={onClose}>
      <div className={`${listStyles.root} scrollbar-subtle`}>
        <div className={listStyles.inner}>
          {viewMode === "detail" && (selected || creating) ? (
            <>
              <div className={listStyles.detailHeader}>
                <button
                  type="button"
                  className={listStyles.detailBackBtn}
                  onClick={() => {
                    if (!confirmDiscardDraft()) return;
                    setViewMode("list");
                    setError(null);
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>返回子智能体列表</span>
                </button>
                <span className={listStyles.detailTitle}>
                  {creating ? t("agents.new") : selected?.displayName}
                </span>
              </div>

              {(settingsError || error) && <div role="alert" className={listStyles.errorBox}>{settingsError || error}</div>}

              <div className={listStyles.detailCard}>
                <ConfigDetailStack>
                  <ConfigDetailHeader>
                    <ConfigDetailHeaderInfo>
                      {creating ? (
                        <ConfigSaveTarget
                          value={targetScope}
                          label={t("config.saveTo")}
                          options={(["global", "project"] as const).map((scope) => ({
                            value: scope,
                            label: t(`agents.scope.${scope}`),
                            disabled: saving,
                          }))}
                          path={displayedPath}
                          onChange={setTargetScope}
                        />
                      ) : (
                        <>
                          {displayedScope && (
                            <ConfigScopeTag scope={displayedScope}>{t(`agents.scope.${displayedScope}`)}</ConfigScopeTag>
                          )}
                          <span title={fullPath} className="config-detail-path">
                            {displayedPath}
                          </span>
                        </>
                      )}
                    </ConfigDetailHeaderInfo>
                    <ConfigDetailActions>
                      {selected && (mode === "view" || mode === "edit") && <ConfigButton size="small" onClick={beginDuplicate} disabled={saving || toggling}>{t("agents.duplicate")}</ConfigButton>}
                      {selected && isWritableScope(selected.scope) && mode === "edit" && <ConfigButton variant="danger" size="small" onClick={() => void remove()} disabled={saving || toggling}>{t("agents.delete")}</ConfigButton>}
                      <ConfigSwitch checked={draft.enabled} disabled={switchDisabled} label={draft.enabled ? t("agents.disable") : t("agents.enable")} onChange={(checked) => void toggleEnabled(checked)} />
                    </ConfigDetailActions>
                  </ConfigDetailHeader>

                  <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1fr) minmax(0, 1fr)", gap: 12 }}>
                    <ConfigField label={t("agents.name")}>
                      {creating ? (
                        <input aria-label={t("agents.name")} value={draft.name} disabled={disabled} onChange={(event) => update("name", event.target.value)} style={inputStyle} />
                      ) : (
                        <code style={{ minHeight: 34, display: "flex", alignItems: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text)", fontSize: 12 }}>
                          {draft.name}
                        </code>
                      )}
                    </ConfigField>
                    <ConfigField label={t("agents.displayName")}>
                      <input aria-label={t("agents.displayName")} value={draft.displayName} disabled={disabled} onChange={(event) => update("displayName", event.target.value)} style={controlStyle} />
                    </ConfigField>
                  </div>
                  <ConfigField label={t("agents.description")}>
                    <input aria-label={t("agents.description")} value={draft.description} disabled={disabled} onChange={(event) => update("description", event.target.value)} style={controlStyle} />
                  </ConfigField>
                  <ConfigField label={t("agents.prompt")}>
                    <textarea className="agents-system-prompt" aria-label={t("agents.prompt")} value={draft.systemPrompt} disabled={disabled} onChange={(event) => update("systemPrompt", event.target.value)} style={{ ...controlStyle, height: 195, minHeight: 195, maxHeight: "60vh", padding: 9, overflow: "auto", resize: disabled ? "none" : "vertical", lineHeight: 1.5 }} />
                  </ConfigField>

                  <ConfigField label={t("agents.tools")}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px" }}>
                      {/* `powershell` gets a switch only when the profile names it, so it can be turned off. */}
                      {[...TOOL_OPTIONS, ...draft.tools.filter((tool) => tool === "powershell")].map((tool) => (
                        <Toggle key={tool} label={tool} disabled={disabled} checked={draft.tools.includes(tool)} onChange={(checked) => update("tools", checked ? [...draft.tools, tool] : draft.tools.filter((item) => item !== tool))} />
                      ))}
                    </div>
                  </ConfigField>

                  <ConfigField label={t("agents.resources")}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 20px" }}>
                      <Toggle label={t("agents.loadSkills")} disabled={disabled} checked={draft.loadSkills} onChange={(checked) => update("loadSkills", checked)} />
                      <Toggle label={t("agents.loadExtensions")} disabled={disabled} checked={draft.loadExtensions} onChange={(checked) => update("loadExtensions", checked)} />
                      {/* A chat-only child cannot start with MCP on; the switch still turns it off. */}
                      <Toggle label={t("agents.mcp")} disabled={disabled || (chatOnlyDraft && draft.mcp !== "on")} checked={draft.mcp === "on"} onChange={(checked) => update("mcp", checked ? "on" : "off")} />
                    </div>
                    {/* `skills:` and `extensions:` lists are edited in the profile file; show what they load. */}
                    {draft.loadSkills && draft.skills !== undefined && (
                      <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4, overflowWrap: "anywhere" }}>
                        {draft.skills.length > 0
                          ? t("agents.skillsOnly", { skills: draft.skills.join(", ") })
                          : t("agents.skillsNone")}
                      </span>
                    )}
                    {draft.loadExtensions && draft.extensions !== undefined && (
                      <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4, overflowWrap: "anywhere" }}>
                        {draft.extensions.length > 0
                          ? t("agents.extensionsOnly", { extensions: draft.extensions.join(", ") })
                          : t("agents.extensionsNone")}
                      </span>
                    )}
                    {!disabled && chatOnlyDraft ? (
                      <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4 }}>
                        {t("agents.mcpChatOnly")}
                      </span>
                    ) : draft.mcp === "on" && (
                      <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4 }}>
                        {t("agents.mcpHint")}
                      </span>
                    )}
                  </ConfigField>

                  <ConfigField label={t("agents.codemode")}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <select
                        aria-label={t("agents.codemode")}
                        value={draft.codemode ?? "off"}
                        disabled={disabled}
                        onChange={(event) => update("codemode", event.target.value as EditableProfile["codemode"])}
                        style={{ ...controlStyle, width: "auto", minWidth: 180, alignSelf: "flex-start" }}
                      >
                        <option value="inherit">{t("agents.codemode.inherit")}</option>
                        <option value="on">{t("agents.codemode.on")}</option>
                        <option value="off">{t("agents.codemode.off")}</option>
                      </select>
                      <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4 }}>
                        {t("agents.codemodeHint")}
                      </span>
                    </div>
                  </ConfigField>

                  <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1.5fr) minmax(120px, 0.75fr) minmax(100px, 0.5fr)", gap: 12 }}>
                    <ConfigField label={t("agents.model")}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <ModelSelector
                          options={modelSelectorOptions}
                          value={selectedModel}
                          onChange={(provider, modelId) => update("model", `${provider}/${modelId}`)}
                          onClear={() => update("model", undefined)}
                          emptyLabel={modelsLoading ? t("agents.modelsLoading") : t("agents.inherit")}
                          selectedLabel={draft.model && !selectedModelAvailable
                            ? t("agents.modelUnavailable", { model: draft.model })
                            : draft.model !== draftModelBase ? draft.model : undefined}
                          disabled={disabled || modelsLoading || (modelOptions.length === 0 && !draft.model)}
                          ariaLabel={t("agents.model")}
                          variant="field"
                          placement="auto"
                        />
                        {modelsError && <span style={{ color: "var(--danger)", fontSize: 10 }}>{modelsError}</span>}
                      </div>
                    </ConfigField>
                    <ConfigField label={t("agents.thinking")}>
                      <select aria-label={t("agents.thinking")} value={draft.thinking ?? ""} disabled={disabled} onChange={(event) => update("thinking", (event.target.value || undefined) as EditableProfile["thinking"])} style={controlStyle}>
                        {THINKING_OPTIONS.map((value) => <option key={value || "default"} value={value}>{value || t("agents.inherit")}</option>)}
                      </select>
                    </ConfigField>
                    <ConfigField label={t("agents.maxTurns")}>
                      <input aria-label={t("agents.maxTurns")} type="number" min={1} value={draft.maxTurns ?? ""} disabled={disabled} onChange={(event) => update("maxTurns", event.target.value ? Number(event.target.value) : undefined)} style={controlStyle} />
                    </ConfigField>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "10px 20px" }}>
                    <Toggle label={t("agents.inheritContext")} disabled={disabled} checked={draft.inheritContext} onChange={(checked) => update("inheritContext", checked)} />
                    <Toggle label={t("agents.background")} disabled={disabled} checked={draft.runInBackground} onChange={(checked) => update("runInBackground", checked)} />
                  </div>
                </ConfigDetailStack>

                {editing && (
                  <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                    <ConfigButton
                      variant="primary"
                      onClick={() => void save()}
                      disabled={saving || savedOk || toggling || !draft.name.trim()}
                      className={savedOk ? "is-success" : undefined}
                    >
                      {savedOk && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="config-button-success-icon">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                      <span>{savedOk ? t("i18n.saved") : saving ? t("agents.saving") : t("agents.save")}</span>
                    </ConfigButton>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className={listStyles.toolbar}>
                <div className={listStyles.toolbarLeft}>
                  <PluginScopeMenu
                    selectedScopeKey={selectedScopeKey}
                    projects={projectOptions}
                    onChange={(nextKey) => {
                      setSelectedScopeKey(nextKey);
                      setViewMode("list");
                    }}
                    disabled={saving || toggling}
                  />
                </div>
                <div className={listStyles.toolbarRight}>
                  <div className={listStyles.searchWrap}>
                    <span className={listStyles.searchIcon} aria-hidden="true">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="11" cy="11" r="8" />
                        <path d="m21 21-4.3-4.3" />
                      </svg>
                    </span>
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜索子智能体"
                      aria-label="搜索子智能体"
                      className={listStyles.searchInput}
                    />
                  </div>
                  <button
                    type="button"
                    className={listStyles.iconBtn}
                    title="刷新"
                    aria-label="刷新"
                    disabled={loading}
                    onClick={() => void loadProfiles()}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                      <path d="M3 3v5h5" />
                      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                      <path d="M16 16h5v5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={listStyles.addBtn}
                    onClick={beginCreate}
                  >
                    <span>+ {t("agents.new")}</span>
                  </button>
                </div>
              </div>

              <div className={listStyles.featureCard}>
                <div className={listStyles.featureMeta}>
                  <span className={listStyles.featureTitle}>{t("agents.builtInTitle")}</span>
                  <span className={listStyles.featureDesc}>{t("agents.builtInDescription")}</span>
                  {reloadNeeded && <span role="status" className="agents-feature-reload-notice">{t("agents.reloadRequired")}</span>}
                </div>
                <div className={listStyles.featureActions}>
                  {reloadNeeded && sessionId && (
                    <ConfigButton size="small" onClick={() => void reloadSession()} disabled={reloading || settingsSaving}>
                      {reloading ? t("agents.reloading") : t("agents.reloadSession")}
                    </ConfigButton>
                  )}
                  <label className="agents-concurrency-control" title={t("agents.maxConcurrentDescription")}>
                    <span>{t("agents.maxConcurrent")}</span>
                    <input
                      aria-label={t("agents.maxConcurrent")}
                      type="number"
                      min={1}
                      max={32}
                      value={maxConcurrent}
                      disabled={settingsLoading || settingsSaving}
                      onChange={(event) => setMaxConcurrent(Number(event.target.value))}
                      onBlur={() => void updateMaxConcurrent(maxConcurrent)}
                    />
                  </label>
                  <ConfigSwitch
                    checked={builtInEnabled}
                    disabled={settingsLoading || reloading}
                    loading={settingsSaving}
                    label={t("agents.builtInTitle")}
                    onChange={(enabled) => void toggleBuiltInSubagents(enabled)}
                  />
                </div>
              </div>

              {(settingsError || error) && <div role="alert" className={listStyles.errorBox}>{settingsError || error}</div>}

              {loading ? (
                <div className={listStyles.empty}>{t("agents.loading")}</div>
              ) : groupedProfiles.length === 0 ? (
                <div className={listStyles.empty}>
                  {normalizedQuery ? "没有匹配的子智能体" : t("agents.empty")}
                </div>
              ) : (
                groupedProfiles.map((group) => (
                  <section key={group.scope} className={listStyles.group}>
                    <div className={listStyles.groupHeader}>
                      <h3 className={listStyles.groupTitle}>
                        <span>{t(`agents.scope.${group.scope}`)}</span>
                        <span className={listStyles.groupCount}>{group.items.length}</span>
                      </h3>
                    </div>
                    <div className={listStyles.list}>
                      {group.items.map((profile) => {
                        const key = profileKey(profile);
                        const overridden = isSubagentProfileOverridden(profile, profiles);
                        const canToggle = isTogglableScope(profile.scope);
                        const desc = profile.description?.trim()
                          || (profile.model ? `模型：${profile.model}` : displayProfilePath(profile, effectiveCwd) ?? t("agents.builtinPath"));
                        return (
                          <div
                            key={key}
                            role="button"
                            tabIndex={0}
                            className={`${listStyles.row}${profile.enabled ? "" : ` ${listStyles.rowMuted}`}`}
                            onClick={() => selectProfile(profile)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                selectProfile(profile);
                              }
                            }}
                          >
                            <div className={listStyles.rowIconBox} aria-hidden="true">
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="5" y="7" width="14" height="11" rx="2" />
                                <path d="M9 11h.01M15 11h.01M9 15h6M12 7V4M10 4h4" />
                              </svg>
                            </div>
                            <div className={listStyles.rowBody}>
                              <div className={listStyles.rowTitleLine}>
                                <span className={listStyles.rowTitle}>{profile.displayName}</span>
                                {profile.model && <span className={listStyles.rowBadge}>{profile.model}</span>}
                                {overridden && <span className={listStyles.rowBadge}>{t("agents.overridden")}</span>}
                              </div>
                              <div className={listStyles.rowDesc}>{desc}</div>
                            </div>
                            <div
                              className={listStyles.rowActions}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              {canToggle && (
                                <ConfigSwitch
                                  checked={profile.enabled}
                                  loading={togglingKey === key}
                                  disabled={toggling && togglingKey !== key}
                                  label={profile.enabled ? t("agents.disable") : t("agents.enable")}
                                  onChange={(enabled) => void toggleProfileEnabled(profile, enabled)}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </ConfigPanelShell>
  );
}
