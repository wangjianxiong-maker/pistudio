"use client";

import { useState, useEffect, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useI18n } from "@/hooks/useI18n";
import type {
  SkillContentResponse,
  SkillInfo as Skill,
  SkillInstallScope,
  SkillSearchResult,
  SkillsResponse,
  SkillToggleResult,
  SkillUpdateResult,
  ProjectTrustStatus,
} from "@/lib/api-types";
import { displayPathWithin, shortenPath } from "@/lib/display-path";
import { parseFrontmatter } from "@/lib/frontmatter";
import {
  getLastSettingsSelection,
  setLastSettingsSelection,
} from "@/lib/settings-navigation";
import {
  ConfigAddSourceHeading,
  ConfigButton,
  ConfigDetailActions,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigField,
  ConfigPanelShell,
  ConfigSaveTarget,
  ConfigScopeTag,
  ConfigSidebarGroupStatus,
  ConfigSwitch,
  ConfigTrustNotice,
} from "./SettingsUi";
import { itemsToSwitch, projectTrustReloadKey } from "./settings-ui-helpers";
import { MarkdownBody } from "./MarkdownBody";
import type { Translate } from "@/lib/i18n/types";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";
import {
  PluginScopeMenu,
  buildScopeProjectOptions,
  type PluginScopeProjectOption,
} from "./PluginScopeMenu";
import { listStyles } from "./settings-resource-classes";

type SkillScope = "global" | "project" | "path";
function sourceLabel(skill: Skill): SkillScope {
  const src = skill.sourceInfo?.source;
  const scope = skill.sourceInfo?.scope;
  if (scope === "user" || src === "user") return "global";
  if (scope === "project" || src === "project") return "project";
  return "path";
}

function scopeLabel(scope: SkillScope, t: Translate): string {
  if (scope === "project") return t("skills.scope.project");
  if (scope === "global") return t("skills.scope.global");
  return t("skills.scope.path");
}

export function orderSkillsByDormancy<
  T extends Pick<Skill, "disableModelInvocation">,
>(skills: T[]): T[] {
  return [
    ...skills.filter((skill) => !skill.disableModelInvocation),
    ...skills.filter((skill) => skill.disableModelInvocation),
  ];
}

/**
 * The skills a group switch would change: those of the group not already in
 * the requested state.
 */
export function skillsToSwitch<
  T extends Pick<Skill, "disableModelInvocation">,
>(skills: T[], enabled: boolean): T[] {
  return itemsToSwitch(skills, enabled, (skill) => !skill.disableModelInvocation);
}

/** Applies a bulk toggle's results; a skill whose file reported an error keeps its state. */
export function applySkillToggleResults<
  T extends Pick<Skill, "filePath" | "disableModelInvocation">,
>(skills: T[], results: SkillToggleResult[], disableModelInvocation: boolean): T[] {
  const changed = new Set(results.filter((result) => !result.error).map((result) => result.filePath));
  return skills.map((skill) =>
    changed.has(skill.filePath) ? { ...skill, disableModelInvocation } : skill,
  );
}

/** What a refused toggle shows: a read-only file in the page's language, any other refusal as the route words it. */
export function skillToggleError(result: Pick<SkillToggleResult, "error" | "code">, t: Translate): string | undefined {
  if (result.code === "plugin_managed") return t("skills.pluginManaged");
  return result.code === "read_only" ? t("skills.readOnly") : result.error;
}

function updateKey(skill: Skill): string | null {
  return skill.install
    ? `${skill.install.scope}\0${skill.install.package}`
    : null;
}

function shortVersion(version: string | undefined, unknown: string): string {
  return version ? version.slice(0, 8) : unknown;
}

/**
 * The Markdown under a skill's frontmatter. Given the skill's name, a first
 * heading that only repeats it is dropped: the pane already shows the name.
 */
export function skillInstructionsBody(content: string, name?: string): string {
  const body = parseFrontmatter(content).rest.trim();
  if (!name) return body;
  const firstLine = body.match(/^#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*(?:\r?\n|$)/);
  if (!firstLine || firstLine[1].trim().toLowerCase() !== name.trim().toLowerCase()) return body;
  return body.slice(firstLine[0].length).trim();
}

/**
 * A link in a skill document: a path in the skill folder, from the linking
 * document's folder as pi resolves a skill's relative paths, and a heading.
 * An absolute path or a `..` past the folder stays, for the route to refuse.
 */
export function resolveSkillLink(href: string, fromDocument: string): { document: string; anchor: string } {
  const hash = href.indexOf("#");
  const [linkPath, anchor] = [hash < 0 ? href : href.slice(0, hash), hash < 0 ? "" : href.slice(hash + 1)]
    .map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  if (!linkPath) return { document: fromDocument, anchor };
  if (linkPath.startsWith("/")) return { document: linkPath, anchor };
  const parts = fromDocument.split("/").slice(0, -1);
  for (const part of linkPath.split("/")) {
    if (part === ".." && parts.length && parts[parts.length - 1] !== "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return { document: parts.join("/"), anchor };
}

function SkillDetail({
  skill,
  cwd,
  onToggle,
  toggling,
  saveError,
  updateStatus,
  checkingUpdate,
  updating,
  updateError,
  onCheckUpdate,
  onUpdate,
}: {
  skill: Skill;
  cwd: string | null;
  onToggle: (skill: Skill) => void;
  toggling: boolean;
  saveError: string | null;
  updateStatus?: SkillUpdateResult;
  checkingUpdate: boolean;
  updating: boolean;
  updateError: string | null;
  onCheckUpdate: () => void;
  onUpdate: () => void;
}) {
  const { t } = useI18n();
  const label = sourceLabel(skill);
  const enabled = !skill.disableModelInvocation;
  const pluginManaged = Boolean(skill.plugin);
  const [instructions, setInstructions] = useState<string | null>(null);
  const [instructionsError, setInstructionsError] = useState<string | null>(null);
  // Documents opened from the instructions' links; the last one shows.
  const rootDocument = skill.filePath.split(/[\\/]/).pop()!;
  const [documents, setDocuments] = useState<string[]>([]);
  const documentPath = documents.at(-1) ?? rootDocument;
  const instructionsRef = useRef<HTMLDivElement>(null);
  // The heading to bring into view once its document shows; "" is the top.
  const pendingAnchor = useRef<string | null>(null);
  const [anchorRequest, setAnchorRequest] = useState(0);

  const openLink = useCallback((href: string) => {
    const link = resolveSkillLink(href, documentPath);
    pendingAnchor.current = link.anchor;
    if (link.document === documentPath) setAnchorRequest((request) => request + 1);
    else setDocuments((open) => [...open, link.document]);
  }, [documentPath]);

  useLayoutEffect(() => {
    const anchor = pendingAnchor.current;
    const root = instructionsRef.current;
    if (anchor === null || (instructions === null && !instructionsError) || !root) return;
    pendingAnchor.current = null;
    const heading = anchor ? root.querySelector(`[data-heading-anchor="${CSS.escape(anchor)}"]`) : null;
    (heading ?? root).scrollIntoView({ block: "start" });
  }, [instructions, instructionsError, anchorRequest]);

  useEffect(() => {
    const controller = new AbortController();
    setInstructions(null);
    setInstructionsError(null);

    const load = async () => {
      try {
        const params = new URLSearchParams({ filePath: skill.filePath });
        if (cwd) params.set("cwd", cwd);
        else params.set("scope", "user");
        if (documentPath !== rootDocument) params.set("document", documentPath);
        const response = await fetch(`/api/skills/content?${params}`, { signal: controller.signal });
        const data = await readJsonOrThrow<Partial<SkillContentResponse>>(response);
        if (typeof data.content !== "string") throw new Error(`HTTP ${response.status}`);
        setInstructions(skillInstructionsBody(data.content, documentPath === rootDocument ? skill.name : undefined));
      } catch (error) {
        if (controller.signal.aborted) return;
        setInstructionsError(errorMessage(error));
      }
    };

    void load();
    return () => controller.abort();
  }, [cwd, skill.filePath, skill.name, documentPath, rootDocument]);

  return (
    <ConfigDetailStack>
      {/* Path + tag + toggle, with a stable status row below. */}
      <div className="skill-detail-heading">
        <ConfigDetailHeader>
          <ConfigDetailHeaderInfo>
            {pluginManaged && skill.plugin?.icon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={skill.plugin.icon}
                alt=""
                width={18}
                height={18}
                referrerPolicy="no-referrer"
                style={{ borderRadius: 5, objectFit: "cover", display: "block", flexShrink: 0 }}
              />
            )}
            <ConfigScopeTag scope={label}>{pluginManaged ? (skill.plugin?.name ?? "") : scopeLabel(label, t)}</ConfigScopeTag>
            <span className="config-detail-path">
              {label === "project" && cwd ? displayPathWithin(skill.filePath, cwd) : shortenPath(skill.filePath)}
            </span>
          </ConfigDetailHeaderInfo>
          <ConfigDetailActions>
            <ConfigSwitch
              checked={enabled}
              loading={toggling}
              disabled={pluginManaged}
              label={enabled ? t("i18n.visibleInPrompt") : t("i18n.hiddenFromPrompt")}
              onChange={() => onToggle(skill)}
            />
          </ConfigDetailActions>
        </ConfigDetailHeader>
        <div className="skill-detail-status-row">
          {pluginManaged && (
            <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
              {t("skills.pluginManaged")}
            </span>
          )}
          {!enabled && !pluginManaged && (
            <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
              {t("i18n.hiddenButInvocable")}
            </span>
          )}
          {saveError && (
            <span style={{ fontSize: 12, color: "var(--danger)", overflowWrap: "anywhere" }}>
              {saveError}
            </span>
          )}
        </div>
      </div>

      {skill.install?.skillsShUrl && (
        <ConfigField label={t("config.source")}>
          <a
            href={skill.install.skillsShUrl}
            target="_blank"
            rel="noreferrer"
            title={skill.install.skillsShUrl}
            className="skill-source-link"
          >
            <span className="skill-source-link-text">
              {skill.install.skillsShUrl.replace(/^https?:\/\//, "")} ↗
            </span>
          </a>
        </ConfigField>
      )}

      {skill.install && (
        <ConfigField label={t("i18n.version")}>
          <div className="skill-version-row">
            <span className="skill-version-value">
              {shortVersion(updateStatus?.currentVersion ?? skill.install.versionHash, t("i18n.unknown"))}
            </span>
            {skill.install.canCheckForUpdates && (
              <ConfigButton
                size="small"
                onClick={onCheckUpdate}
                disabled={checkingUpdate || updating}
              >
                 {t("i18n.check")}
              </ConfigButton>
            )}
            {updateStatus?.state === "update-available" && (
              <span className="skill-version-value is-update">
                {shortVersion(updateStatus.latestVersion, t("i18n.unknown"))}
              </span>
            )}
            {(checkingUpdate ||
              (updateStatus && updateStatus.state !== "update-available")) && (
              <span
                className={`skill-update-status ${checkingUpdate
                  ? "is-checking"
                  : updateStatus?.state === "up-to-date"
                    ? "is-success"
                    : updateStatus?.state === "error"
                      ? "is-error"
                      : "is-muted"}`}
              >
                {checkingUpdate
                   ? t("i18n.checking")
                  : updateStatus?.state === "up-to-date"
                     ? t("i18n.upToDate")
                    : updateStatus?.state === "unsupported"
                         ? t("i18n.automaticChecksUnavailable")
                         : updateStatus?.message || t("i18n.checkFailed")}
              </span>
            )}
            {updateStatus?.state === "update-available" && (
              <ConfigButton
                variant="primary"
                size="small"
                onClick={onUpdate}
                disabled={updating || checkingUpdate}
              >
                 {updating ? t("i18n.updating") : t("i18n.update")}
              </ConfigButton>
            )}
          </div>
          {updateError && (
            <span style={{ fontSize: 12, color: "var(--danger)" }}>{updateError}</span>
          )}
        </ConfigField>
      )}

      <ConfigField label={t("config.name")}>
        <span className="skill-name-value">
          {skill.name}
        </span>
      </ConfigField>

      <ConfigField label={t("i18n.description")}>
        <span className="skill-description">
          {skill.description}
        </span>
      </ConfigField>

      <ConfigField label={t("skills.instructions")} ref={instructionsRef}>
        {documents.length > 0 && (
          <ConfigDetailHeader>
            <ConfigDetailHeaderInfo>
              <ConfigButton size="small" onClick={() => { pendingAnchor.current = ""; setDocuments((open) => open.slice(0, -1)); }}>
                {t("skills.documentBack")}
              </ConfigButton>
              <span className="config-detail-path" title={documentPath}>{documentPath}</span>
            </ConfigDetailHeaderInfo>
          </ConfigDetailHeader>
        )}
        {instructionsError ? (
          <span role="alert" className="skill-instructions-status is-error">{instructionsError}</span>
        ) : instructions === null ? (
          <span role="status" className="skill-instructions-status">{t("i18n.loading")}</span>
        ) : instructions ? (
          <MarkdownBody className="skill-instructions" cwd={[skill.baseDir, ...documentPath.split("/").slice(0, -1)].join("/")} onNavigateLink={openLink}>
            {instructions}
          </MarkdownBody>
        ) : (
          <span className="skill-instructions-status">{t("skills.noInstructions")}</span>
        )}
      </ConfigField>
    </ConfigDetailStack>
  );
}

function AddSkillPanel({
  cwd,
  installedPackages,
  projectResourcesLoaded,
  onInstalled,
}: {
  cwd: string | null;
  installedPackages: Record<SkillInstallScope, ReadonlySet<string>>;
  projectResourcesLoaded: boolean;
  onInstalled: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SkillSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [newlyInstalledPkgs, setNewlyInstalledPkgs] = useState<Set<string>>(
    new Set(),
  );
  const canInstallProject = Boolean(cwd) && projectResourcesLoaded;
  const [scope, setScope] = useState<"global" | "project">(canInstallProject ? "project" : "global");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setScope(canInstallProject ? "project" : "global");
  }, [canInstallProject, cwd]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) return;
    setSearching(true);
    setSearchError(null);
    setResults([]);
    try {
      const res = await fetch("/api/skills/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q.trim() }),
      });
      const d = (await res.json()) as {
        results?: SkillSearchResult[];
        error?: string;
      };
      if (d.error) {
        setSearchError(d.error);
        return;
      }
      setResults(d.results ?? []);
      if ((d.results ?? []).length === 0) setSearchError(t("i18n.noSkills"));
    } catch (e) {
      setSearchError(String(e));
    } finally {
      setSearching(false);
    }
  }, [t]);

  const install = useCallback(
    async (pkg: string) => {
      setInstalling(pkg);
      setInstallError(null);
      try {
        const res = await fetch("/api/skills/install", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ package: pkg, scope, ...(scope === "project" && cwd ? { cwd } : {}) }),
        });
        const d = (await res.json()) as { success?: boolean; error?: string };
        if (!res.ok || d.error) {
          setInstallError(d.error ?? `HTTP ${res.status}`);
          return;
        }
        setNewlyInstalledPkgs((prev) =>
          new Set(prev).add(`${scope}:${pkg}`),
        );
        onInstalled();
      } catch (e) {
        setInstallError(String(e));
      } finally {
        setInstalling(null);
      }
    },
    [onInstalled, scope, cwd],
  );

  const installPath =
    scope === "global" || !cwd
      ? "~/.pi/agent/skills/"
      : `${shortenPath(cwd)}/.pi/skills/`;

  return (
    <ConfigDetailStack className="is-full-height">
      {/* ── Header area ── */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <ConfigAddSourceHeading
          title={t("i18n.addSkill")}
          catalogs={[{ href: "https://skills.sh", label: "skills.sh" }]}
          target={
            <ConfigSaveTarget
              value={scope}
              label={t("config.saveTo")}
              options={[
                { value: "global", label: scopeLabel("global", t) },
                { value: "project", label: scopeLabel("project", t), disabled: !canInstallProject },
              ]}
              path={installPath}
              disabledReason={cwd ? t("trust.projectScopeUnavailable") : "请先在上方切换至具体项目"}
              onChange={setScope}
            />
          }
        />

        {/* Search row */}
        <div style={{ display: "flex", gap: 8 }}>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !searching) void search(query);
            }}
             placeholder={t("i18n.skillSearchPlaceholder")}
            style={{
              flex: 1,
              padding: "7px 10px",
              fontSize: 12,
              background: "var(--bg-panel)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              color: "var(--text)",
              outline: "none",
            }}
          />
          <ConfigButton
            variant="primary"
            onClick={() => search(query)}
            disabled={searching || !query.trim()}
          >
             {searching ? t("i18n.searching") : t("i18n.search")}
          </ConfigButton>
        </div>

        {/* Errors */}
        {searchError && (
          <div style={{ fontSize: 12, color: "var(--danger)" }}>{searchError}</div>
        )}
        {installError && (
          <div
            style={{ fontSize: 12, color: "var(--danger)", wordBreak: "break-word" }}
          >
            {installError}
          </div>
        )}
      </div>

      {/* ── Results list ── */}
      {results.length > 0 && (
        <div style={{ flex: 1, overflowY: "auto" }}>
          {results.map((r) => {
            const isInstalled =
              installedPackages[scope].has(r.package) ||
              newlyInstalledPkgs.has(`${scope}:${r.package}`);
            const isInstalling = installing === r.package;
            // split "owner/repo@skill" for cleaner display
            const atIdx = r.package.indexOf("@");
            const repopart = atIdx > -1 ? r.package.slice(0, atIdx) : r.package;
            const skillpart = atIdx > -1 ? r.package.slice(atIdx + 1) : null;
            return (
              <div
                key={r.package}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  padding: "12px 0",
                  borderBottom: "1px solid var(--border)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* skill name prominent */}
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text)",
                      marginBottom: 3,
                    }}
                  >
                    {skillpart ?? repopart}
                  </div>
                  {/* repo + installs + link row */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 11,
                        color: "var(--text-dim)",
                      }}
                    >
                      {repopart}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        fontWeight: 500,
                      }}
                    >
                      {r.installs}
                    </span>
                    {r.url && (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          fontSize: 12,
                          color: "var(--accent)",
                          textDecoration: "none",
                        }}
                      >
                        skills.sh ↗
                      </a>
                    )}
                  </div>
                </div>
                <ConfigButton
                  size="small"
                  onClick={() =>
                    !isInstalled && !isInstalling && install(r.package)
                  }
                  disabled={isInstalled || isInstalling || installing !== null}
                  style={{
                    flexShrink: 0,
                    background: isInstalled ? "rgba(34,197,94,0.1)" : "none",
                    color: isInstalled
                      ? "var(--success)"
                      : isInstalling
                        ? "var(--accent)"
                        : "var(--text-muted)",
                  }}
                >
                  {isInstalled
                     ? `✓ ${t("i18n.installed")}`
                    : isInstalling
                       ? t("i18n.installing")
                       : t("i18n.install")}
                </ConfigButton>
              </div>
            );
          })}
        </div>
      )}
    </ConfigDetailStack>
  );
}

export function SkillsConfig({
  cwd,
  projects = [],
  onClose,
  embedded = false,
  trust,
  onTrustProject,
  onProjectTrustChanged,
}: {
  cwd: string | null;
  projects?: readonly PluginScopeProjectOption[];
  onClose: () => void;
  embedded?: boolean;
  /** The page's trust status for `cwd`; a new decision loads the list again. */
  trust?: ProjectTrustStatus | null;
  onTrustProject?: () => void;
  onProjectTrustChanged?: (cwd: string, status: ProjectTrustStatus) => void;
}) {
  const { t } = useI18n();
  const projectOptions = useMemo(
    () => buildScopeProjectOptions(cwd, projects),
    [cwd, projects],
  );
  // ZCode parity: default to "user" (global) and allow switching to any real project.
  const [selectedScopeKey, setSelectedScopeKey] = useState<string>("user");
  useEffect(() => {
    if (selectedScopeKey !== "user" && !projectOptions.some((p) => p.cwd === selectedScopeKey)) {
      setSelectedScopeKey("user");
    }
  }, [selectedScopeKey, projectOptions]);
  const activeCwd = selectedScopeKey === "user" ? null : selectedScopeKey;

  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => getLastSettingsSelection("skills", activeCwd));
  const [toggling, setToggling] = useState<Set<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [groupStatus, setGroupStatus] = useState<{ group: string; error: string } | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "detail" | "add">("list");
  const [searchQuery, setSearchQuery] = useState("");
  const [updateStatuses, setUpdateStatuses] = useState<Record<string, SkillUpdateResult>>({});
  const [checkingUpdates, setCheckingUpdates] = useState<Set<string>>(new Set());
  const [checkingAll, setCheckingAll] = useState(false);
  const [updatingSkill, setUpdatingSkill] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [projectResourcesLoaded, setProjectResourcesLoaded] = useState(true);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = activeCwd
        ? `/api/skills?cwd=${encodeURIComponent(activeCwd)}`
        : "/api/skills?scope=user";
      const res = await fetch(url);
      const d = await readJsonOrThrow<Partial<SkillsResponse>>(res);
      const list = d.skills ?? [];
      setSkills(list);
      setProjectResourcesLoaded(activeCwd ? (d.projectResourcesLoaded ?? true) : true);
      setSelected((current) => {
        if (current && list.some((skill) => skill.filePath === current)) return current;
        const initialSkill = list.find((skill) => !skill.disableModelInvocation) ?? list[0];
        return initialSkill?.filePath ?? null;
      });
      return list;
    } catch (e) {
      setError(String(e));
      return [];
    } finally {
      setLoading(false);
    }
  }, [activeCwd]);

  useEffect(() => {
    setUpdateStatuses({});
    setUpdateError(null);
    setSaveError(null);
    setGroupStatus(null);
    void loadSkills();
  }, [activeCwd]); // eslint-disable-line react-hooks/exhaustive-deps

  // Whether the project's skills load follows its trust, which can change while
  // this section stays mounted (hidden) in Settings: trusting from Settings ›
  // MCP. A new decision loads the list again in place, keeping the selection and
  // any update checks; the first load is the effect above.
  const trustKey = projectTrustReloadKey(trust);
  const loadedTrustKeyRef = useRef(trustKey);
  useEffect(() => {
    if (loadedTrustKeyRef.current === trustKey) return;
    loadedTrustKeyRef.current = trustKey;
    void loadSkills();
  }, [trustKey, loadSkills]);

  useEffect(() => {
    if (selected) setLastSettingsSelection("skills", selected, activeCwd);
  }, [activeCwd, selected]);

  const handleTrustActiveProject = useCallback(async () => {
    if (!activeCwd) return;
    if (activeCwd === cwd && onTrustProject) {
      onTrustProject();
      return;
    }
    try {
      const res = await fetch("/api/project-trust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: activeCwd }),
      });
      if (res.ok) {
        const nextStatus = await res.json() as ProjectTrustStatus;
        onProjectTrustChanged?.(activeCwd, nextStatus);
        void loadSkills();
      }
    } catch {
      void loadSkills();
    }
  }, [activeCwd, cwd, loadSkills, onProjectTrustChanged, onTrustProject]);

  const checkForUpdates = useCallback(async (skill?: Skill) => {
    const targets = skill
      ? [skill]
      : skills.filter((item) => Boolean(item.install));
    const keys = targets
      .map(updateKey)
      .filter((key): key is string => Boolean(key));
    if (keys.length === 0) return;

    setUpdateError(null);
    setCheckingUpdates((current) => new Set([...current, ...keys]));
    if (!skill) setCheckingAll(true);
    try {
      const res = await fetch("/api/skills/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(activeCwd ? { cwd: activeCwd } : { userOnly: true }),
          package: skill?.install?.package,
          scope: skill?.install?.scope,
        }),
      });
      const data = await readJsonOrThrow<{ updates?: SkillUpdateResult[] }>(res);
      setUpdateStatuses((current) => {
        const next = { ...current };
        for (const update of data.updates ?? []) {
          next[`${update.scope}\0${update.package}`] = update;
        }
        return next;
      });
    } catch (e) {
      setUpdateError(errorMessage(e));
    } finally {
      setCheckingUpdates((current) => {
        const next = new Set(current);
        for (const key of keys) next.delete(key);
        return next;
      });
      if (!skill) setCheckingAll(false);
    }
  }, [activeCwd, skills]);

  const updateInstalledSkill = useCallback(async (skill: Skill) => {
    if (!skill.install) return;
    const key = updateKey(skill)!;
    setUpdatingSkill(key);
    setUpdateError(null);
    try {
      const res = await fetch("/api/skills/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(activeCwd ? { cwd: activeCwd } : {}),
          package: skill.install.package,
          scope: skill.install.scope,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        skill?: Skill;
        error?: string;
      };
      if (!res.ok || data.error || !data.success) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      await loadSkills();
      const versionHash = data.skill?.install?.versionHash;
      setUpdateStatuses((current) => ({
        ...current,
        [key]: {
          package: skill.install!.package,
          scope: skill.install!.scope,
          state: "up-to-date",
          currentVersion: versionHash,
          latestVersion: versionHash,
        },
      }));
    } catch (e) {
      setUpdateError(errorMessage(e));
    } finally {
      setUpdatingSkill(null);
    }
  }, [activeCwd, loadSkills]);

  const toggle = useCallback(async (skill: Skill) => {
    const next = !skill.disableModelInvocation;
    setToggling((s) => new Set(s).add(skill.filePath));
    setSaveError(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/skills", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(activeCwd ? { cwd: activeCwd } : { scope: "user" }),
          filePath: skill.filePath,
          disableModelInvocation: next,
        }),
      });
      const d = (await res.json()) as { success?: boolean } & Pick<SkillToggleResult, "error" | "code">;
      if (!res.ok || d.error) {
        setSaveError(skillToggleError(d, t) ?? `HTTP ${res.status}`);
        return;
      }
      setSkills((prev) =>
        prev.map((s) =>
          s.filePath === skill.filePath
            ? { ...s, disableModelInvocation: next }
            : s,
        ),
      );
    } catch (e) {
      setSaveError(String(e));
    } finally {
      setToggling((s) => {
        const n = new Set(s);
        n.delete(skill.filePath);
        return n;
      });
    }
  }, [activeCwd, t]);

  // One PATCH for the whole group: each file is edited on its own and
  // reported separately, so the skills the route refuses keep their state and
  // are named under the group heading while the rest switch.
  const setGroupSkills = useCallback(async (group: string, groupSkills: Skill[], enabled: boolean) => {
    const targets = skillsToSwitch(groupSkills, enabled);
    if (targets.length === 0) return;
    const filePaths = targets.map((skill) => skill.filePath);
    const disableModelInvocation = !enabled;
    setToggling((current) => new Set([...current, ...filePaths]));
    setSaveError(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/skills", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(activeCwd ? { cwd: activeCwd } : { scope: "user" }),
          filePaths,
          disableModelInvocation,
        }),
      });
      const d = await readJsonOrThrow<{ results?: SkillToggleResult[] }>(res);
      if (!d.results) throw new Error(`HTTP ${res.status}`);
      const results = d.results;
      setSkills((prev) => applySkillToggleResults(prev, results, disableModelInvocation));
      const failures = results.filter((result) => result.error);
      if (failures.length > 0) {
        const names = new Map(targets.map((skill) => [skill.filePath, skill.name]));
        setGroupStatus({
          group,
          error: [
            t("skills.bulkFailed", { count: failures.length, total: results.length }),
            ...failures.map((failure) => `${names.get(failure.filePath) ?? failure.filePath}: ${skillToggleError(failure, t)}`),
          ].join("\n"),
        });
      }
    } catch (e) {
      setGroupStatus({ group, error: errorMessage(e) });
    } finally {
      setToggling((current) => {
        const next = new Set(current);
        for (const filePath of filePaths) next.delete(filePath);
        return next;
      });
    }
  }, [activeCwd, t]);

  const selectedSkill = skills.find((s) => s.filePath === selected) ?? null;
  const bulkBusy = loading || toggling.size > 0 || updatingSkill !== null;
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleSkills = useMemo(() => {
    if (!normalizedQuery) return skills;
    return skills.filter((skill) =>
      `${skill.name} ${skill.description ?? ""} ${skill.filePath}`.toLowerCase().includes(normalizedQuery),
    );
  }, [skills, normalizedQuery]);

  const skillGroups = useMemo(() => {
    const groups: { key: string; label: string; plugin?: Skill["plugin"]; skills: Skill[]; readOnly?: boolean }[] = [];
    const ownSkills = visibleSkills.filter((skill) => !skill.plugin);
    const pluginSkills = visibleSkills.filter((skill) => Boolean(skill.plugin));
    if (ownSkills.length > 0) {
      groups.push({ key: "installed", label: t("i18n.installed"), skills: ownSkills });
    }
    const byPlugin = new Map<string, { plugin: NonNullable<Skill["plugin"]>; skills: Skill[] }>();
    for (const skill of pluginSkills) {
      const plugin = skill.plugin!;
      let group = byPlugin.get(plugin.id);
      if (!group) {
        group = { plugin, skills: [] };
        byPlugin.set(plugin.id, group);
      }
      group.skills.push(skill);
    }
    for (const { plugin, skills: pluginGroupSkills } of byPlugin.values()) {
      groups.push({
        key: `plugin:${plugin.id}`,
        label: plugin.name,
        plugin,
        skills: pluginGroupSkills,
        readOnly: true,
      });
    }
    return groups;
  }, [visibleSkills, t]);

  const availableUpdatesCount = Object.values(updateStatuses).filter(
    (status) => status.state === "update-available",
  ).length;

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.skills")} subtitle={activeCwd ? shortenPath(activeCwd) : undefined} closeLabel={t("i18n.close")} onClose={onClose}>
      <div className={`${listStyles.root} scrollbar-subtle`}>
        <div className={listStyles.inner}>
          {viewMode === "add" ? (
            <>
              <div className={listStyles.detailHeader}>
                <button type="button" className={listStyles.detailBackBtn} onClick={() => setViewMode("list")}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>返回技能列表</span>
                </button>
                <span className={listStyles.detailTitle}>{t("i18n.addSkill")}</span>
              </div>
              <div className={listStyles.detailCard}>
                <AddSkillPanel
                  cwd={activeCwd}
                  projectResourcesLoaded={projectResourcesLoaded}
                  installedPackages={{
                    global: new Set(
                      skills
                        .filter((skill) => skill.install?.scope === "global")
                        .map((skill) => skill.install!.package),
                    ),
                    project: new Set(
                      skills
                        .filter((skill) => skill.install?.scope === "project")
                        .map((skill) => skill.install!.package),
                    ),
                  }}
                  onInstalled={() => {
                    void loadSkills();
                  }}
                />
              </div>
            </>
          ) : viewMode === "detail" && selectedSkill ? (
            <>
              <div className={listStyles.detailHeader}>
                <button type="button" className={listStyles.detailBackBtn} onClick={() => setViewMode("list")}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>返回技能列表</span>
                </button>
                <span className={listStyles.detailTitle}>{selectedSkill.name}</span>
              </div>
              <div className={listStyles.detailCard}>
                <SkillDetail
                  key={selectedSkill.filePath}
                  skill={selectedSkill}
                  cwd={activeCwd}
                  onToggle={toggle}
                  toggling={toggling.has(selectedSkill.filePath)}
                  saveError={saveError}
                  updateStatus={
                    updateKey(selectedSkill)
                      ? updateStatuses[updateKey(selectedSkill)!]
                      : undefined
                  }
                  checkingUpdate={
                    updateKey(selectedSkill)
                      ? checkingUpdates.has(updateKey(selectedSkill)!)
                      : false
                  }
                  updating={updatingSkill === updateKey(selectedSkill)}
                  updateError={updateError}
                  onCheckUpdate={() => void checkForUpdates(selectedSkill)}
                  onUpdate={() => void updateInstalledSkill(selectedSkill)}
                />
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
                      setSelected(getLastSettingsSelection("skills", nextKey === "user" ? null : nextKey));
                      setViewMode("list");
                    }}
                    disabled={bulkBusy}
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
                      placeholder="搜索技能"
                      aria-label="搜索技能"
                      className={listStyles.searchInput}
                    />
                  </div>
                  <button
                    type="button"
                    className={listStyles.iconBtn}
                    title="刷新"
                    aria-label="刷新"
                    disabled={loading}
                    onClick={() => void loadSkills()}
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
                    onClick={() => setViewMode("add")}
                  >
                    <span>+ {t("i18n.addSkill")}</span>
                  </button>
                </div>
              </div>

              {activeCwd && !projectResourcesLoaded && (
                <ConfigTrustNotice
                  message={t("trust.skillsNotLoaded")}
                  trustLabel={t("mcp.trust.trustButton")}
                  onTrust={() => void handleTrustActiveProject()}
                />
              )}

              {saveError && <div role="alert" className={listStyles.errorBox}>{saveError}</div>}

              {loading ? (
                <div className={listStyles.empty}>{t("i18n.loading")}</div>
              ) : error ? (
                <div role="alert" className={listStyles.errorBox}>{error}</div>
              ) : skillGroups.length === 0 ? (
                <div className={listStyles.empty}>
                  {normalizedQuery ? "没有匹配的技能" : t("i18n.noSkills")}
                </div>
              ) : (
                skillGroups.map(({ key: groupKey, label: grpLabel, plugin: grpPlugin, skills: grpSkills }) => {
                  if (grpPlugin) {
                    return (
                      <section key={groupKey} className={listStyles.group}>
                        <div className={listStyles.groupHeader}>
                          <h3 className={listStyles.groupTitle}>
                            <span>{grpLabel}</span>
                            <span className={listStyles.groupCount}>{grpSkills.length}</span>
                          </h3>
                        </div>
                        <div className="plugin-capability-card">
                          {grpSkills.map((skill) => (
                            <div
                              key={skill.filePath}
                              role="button"
                              tabIndex={0}
                              className="plugin-capability-row"
                              onClick={() => {
                                setSelected(skill.filePath);
                                setViewMode("detail");
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelected(skill.filePath);
                                  setViewMode("detail");
                                }
                              }}
                            >
                              <div className="plugin-capability-icon" aria-hidden="true">
                                {grpPlugin.icon ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={grpPlugin.icon} alt="" referrerPolicy="no-referrer" />
                                ) : (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="m12 2-10 5 10 5 10-5-10-5Z" />
                                    <path d="m2 12 10 5 10-5M2 17l10 5 10-5" />
                                  </svg>
                                )}
                              </div>
                              <div className="plugin-capability-info">
                                <div className="plugin-capability-title">{skill.name}</div>
                                <div className="plugin-capability-desc">{skill.description || shortenPath(skill.filePath)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    );
                  }
                  return (
                    <section key={groupKey} className={listStyles.group}>
                      <div className={listStyles.groupHeader}>
                        <h3 className={listStyles.groupTitle}>
                          <span>{grpLabel}</span>
                          <span className={listStyles.groupCount}>{grpSkills.length}</span>
                        </h3>
                      </div>
                      {groupStatus?.group === grpLabel && <ConfigSidebarGroupStatus error={groupStatus.error} />}
                      <div className={listStyles.list}>
                        {orderSkillsByDormancy(grpSkills).map((skill) => {
                          const enabled = !skill.disableModelInvocation;
                          const key = updateKey(skill);
                          const status = key ? updateStatuses[key] : undefined;
                          const hasUpdate = status?.state === "update-available";
                          return (
                            <div
                              key={skill.filePath}
                              role="button"
                              tabIndex={0}
                              className={`${listStyles.row}${enabled ? "" : ` ${listStyles.rowMuted}`}`}
                              onClick={() => {
                                setSelected(skill.filePath);
                                setViewMode("detail");
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelected(skill.filePath);
                                  setViewMode("detail");
                                }
                              }}
                            >
                              <div className={listStyles.rowIconBox} aria-hidden="true">
                                {skill.plugin?.icon ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={skill.plugin.icon}
                                    alt=""
                                    width={18}
                                    height={18}
                                    referrerPolicy="no-referrer"
                                    style={{ borderRadius: 5, objectFit: "cover", display: "block" }}
                                  />
                                ) : (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="m12 2-10 5 10 5 10-5-10-5Z" />
                                    <path d="m2 12 10 5 10-5M2 17l10 5 10-5" />
                                  </svg>
                                )}
                              </div>
                              <div className={listStyles.rowBody}>
                                <div className={listStyles.rowTitleLine}>
                                  <span className={listStyles.rowTitle}>{skill.name}</span>
                                  {hasUpdate && (
                                    <span className={`${listStyles.rowBadge} ${listStyles.rowBadgeAccent}`}>
                                      {t("i18n.updateAvailable")}
                                    </span>
                                  )}
                                </div>
                                <div className={listStyles.rowDesc}>
                                  {skill.description || shortenPath(skill.filePath)}
                                </div>
                              </div>
                              {!skill.plugin && (
                                <div
                                  className={listStyles.rowActions}
                                  onClick={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => e.stopPropagation()}
                                >
                                  <ConfigSwitch
                                    checked={enabled}
                                    loading={toggling.has(skill.filePath)}
                                    label={enabled ? t("i18n.visibleInPrompt") : t("i18n.hiddenFromPrompt")}
                                    onChange={() => void toggle(skill)}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}

              {skills.some((skill) => Boolean(skill.install)) && (
                <div className={listStyles.footerBar}>
                  <span>
                    {availableUpdatesCount > 0 ? `${availableUpdatesCount} 个可更新` : `共 ${skills.length} 个技能`}
                  </span>
                  <ConfigButton
                    variant="secondary"
                    size="small"
                    onClick={() => void checkForUpdates()}
                    disabled={checkingAll || updatingSkill !== null}
                  >
                    {checkingAll ? t("i18n.checking") : t("i18n.checkUpdates")}
                  </ConfigButton>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </ConfigPanelShell>
  );
}
