"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { sendAgentCommand } from "@/lib/agent-client";
import type {
  PluginPackageInfo,
  PluginStandaloneExtensionInfo,
  PluginUpdateResult,
  PluginsBulkResponse,
  PluginsResponse,
  ProjectTrustStatus,
} from "@/lib/api-types";
import { useI18n } from "@/hooks/useI18n";
import { shortenPath } from "@/lib/display-path";
import {
  getLastSettingsSelection,
  setLastSettingsSelection,
} from "@/lib/settings-navigation";
import {
  ConfigAddSourcePanel,
  ConfigButton,
  ConfigDetailActions,
  ConfigDetailGrid,
  ConfigDetailGridRow,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigDetailTitle,
  ConfigFooterStatus,
  ConfigPanelShell,
  ConfigSaveTarget,
  ConfigScopeTag,
  ConfigSidebarGroupStatus,
  ConfigSectionTitle,
  ConfigSwitch,
  ConfigTrustNotice,
} from "./SettingsUi";
import { itemsToSwitch, projectTrustReloadKey, scopeLabel } from "./settings-ui-helpers";
import {
  PluginScopeMenu,
  buildScopeProjectOptions,
  type PluginScopeProjectOption,
} from "./PluginScopeMenu";
import { listStyles } from "./settings-resource-classes";
import type { Translate } from "@/lib/i18n/types";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";

type PluginScope = PluginPackageInfo["scope"];
type PluginAction = "install" | "remove" | "update" | "disable" | "enable";
const PLUGIN_SOURCE_EXAMPLES = ["npm:@scope/pi-plugin", "git:https://github.com/user/repo", "/absolute/path/to/plugin"];

function normalizePluginSourceInput(value: string): string {
  const match = value.trim().match(/^\$?\s*pi\s+install\s+(\S+)\s*$/);
  return match?.[1] ?? value;
}

function packageKey(pkg: Pick<PluginPackageInfo, "source" | "scope">): string {
  return `${pkg.scope}\0${pkg.source}`;
}

/**
 * The packages a scope's group switch would change: those not already in the
 * requested state. Standalone extensions have no switch here, so they are
 * never included. Switching a group off also leaves out a filtered package:
 * disabling empties its resource lists and nothing keeps the filters, so that
 * stays a decision for its own switch.
 */
export function packagesToSwitch<T extends Pick<PluginPackageInfo, "disabled" | "filtered">>(
  packages: T[],
  enabled: boolean,
): T[] {
  return itemsToSwitch(packages, enabled, (pkg) => !pkg.disabled, (pkg) => pkg.filtered);
}

/** Enabled filtered packages, which switching their group off leaves on. */
export function filteredPackagesKeptOn<T extends Pick<PluginPackageInfo, "disabled" | "filtered">>(
  packages: T[],
): T[] {
  return packages.filter((pkg) => !pkg.disabled && pkg.filtered);
}

function extensionKey(extension: PluginStandaloneExtensionInfo): string {
  return `extension\0${extension.path}`;
}

/** A package status as shown; English keeps the lower-case API value. */
function statusLabel(status: PluginPackageInfo["status"], t: Translate): string {
  return t(`plugins.status.${status}`);
}

/** The footer's resource totals, in the order of a package's resource summary. */
function totalsSummary(totals: PluginsResponse["totals"], t: Translate): string {
  return [
    t("i18n.resourceCount", { count: totals.extensions, label: t("i18n.extensionShort") }),
    t("i18n.resourceCount", { count: totals.skills, label: t("i18n.skillShort") }),
    t("i18n.resourceCount", { count: totals.prompts, label: t("i18n.promptShort") }),
    t("i18n.resourceCount", { count: totals.themes, label: t("i18n.themeShort") }),
  ].join(" · ");
}

function diagnosticText(diagnostic: PluginsResponse["diagnostics"][number]): string {
  return `${diagnostic.type}: ${diagnostic.source ? `${diagnostic.source}: ` : ""}${diagnostic.message}`;
}

function resourceSummary(pkg: PluginPackageInfo, t: Translate): string {
  const parts = [
    pkg.counts.extensions ? t("i18n.resourceCount", { count: pkg.counts.extensions, label: t("i18n.extensionShort") }) : "",
    pkg.counts.skills ? t("i18n.resourceCount", { count: pkg.counts.skills, label: t("i18n.skillShort") }) : "",
    pkg.counts.prompts ? t("i18n.resourceCount", { count: pkg.counts.prompts, label: t("i18n.promptShort") }) : "",
    pkg.counts.themes ? t("i18n.resourceCount", { count: pkg.counts.themes, label: t("i18n.themeShort") }) : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : t("i18n.noResources");
}

function versionSummary(pkg: PluginPackageInfo, t: Translate): string {
  const parts = [];
  if (pkg.version) parts.push(t("i18n.installedVersion", { version: pkg.version }));
  if (pkg.configuredVersion) parts.push(t("i18n.configuredVersion", { version: pkg.configuredVersion }));
  return parts.length ? parts.join(" · ") : t("i18n.unknown");
}

/** Where pi installs a package of this scope (`DefaultPackageManager`'s npm and git roots). */
function installLocation(scope: PluginScope, cwd: string): string {
  return scope === "project"
    ? `${shortenPath(cwd)}/.pi/{npm,git}`
    : "~/.pi/agent/{npm,git}";
}

function findInstalledPackage(
  packages: PluginPackageInfo[],
  source: string,
  scope: PluginScope,
): PluginPackageInfo | undefined {
  const trimmed = source.trim();
  const withoutNpmPrefix = trimmed.startsWith("npm:") ? trimmed.slice(4) : trimmed;
  return packages.find((pkg) => pkg.scope === scope && pkg.source === trimmed)
    ?? packages.find((pkg) => pkg.scope === scope && pkg.source === `npm:${withoutNpmPrefix}`)
    ?? packages.find((pkg) => pkg.scope === scope && pkg.source.endsWith(trimmed));
}

function statusColor(status: PluginPackageInfo["status"]): string {
  if (status === "loaded") return "var(--accent)";
  if (status === "installed") return "var(--warning)";
  if (status === "disabled") return "var(--text-dim)";
  return "var(--danger)";
}

function ResourceList({ pkg }: { pkg: PluginPackageInfo }) {
  const { t } = useI18n();
  const groups = ([
    ["extension", t("i18n.extensions")],
    ["skill", t("i18n.skills")],
    ["prompt", t("i18n.prompts")],
    ["theme", t("i18n.themes")],
  ] as const)
    .map(([kind, label]) => ({
      kind,
      label,
      resources: pkg.resources.filter((resource) => resource.kind === kind),
    }))
    .filter((group) => group.resources.length > 0);

  if (groups.length === 0) {
    return (
      <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
        {t("i18n.noResolvedResources")}
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      {groups.map((group, groupIndex) => (
        <div
          key={group.kind}
          style={{
            borderTop: groupIndex === 0 ? "none" : "1px solid var(--border)",
            paddingTop: groupIndex === 0 ? 0 : 12,
          }}
        >
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              color: "var(--text-dim)",
              textTransform: "uppercase",
              marginBottom: 6,
            }}
          >
            {group.label}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {group.resources.map((resource) => (
              <div key={`${resource.kind}:${resource.path}`} style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text)",
                    fontFamily: "var(--font-mono)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={resource.path}
                >
                  {resource.name}
                </div>
                <div
                  style={{
                    fontSize: 10,
                    color: "var(--text-dim)",
                    fontFamily: "var(--font-mono)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    marginTop: 1,
                  }}
                  title={resource.path}
                >
                  {resource.relativePath}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function AddPluginPanel({
  cwd,
  source,
  scope,
  projectResourcesLoaded,
  busy,
  actionError,
  onSourceChange,
  onScopeChange,
  onInstall,
}: {
  cwd: string;
  source: string;
  scope: PluginScope;
  projectResourcesLoaded: boolean;
  busy: boolean;
  actionError: string | null;
  onSourceChange: (value: string) => void;
  onScopeChange: (scope: PluginScope) => void;
  onInstall: () => void;
}) {
  const { t } = useI18n();

  return (
    <ConfigAddSourcePanel
      title={t("i18n.addPlugin")}
      catalogs={[{
        href: "https://pi.dev/packages",
        label: "pi.dev/packages",
        icon: (
          <svg width="28" height="28" viewBox="0 0 800 800" aria-hidden="true" focusable="false">
            <path
              fill="#000"
              fillRule="evenodd"
              d="M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65Z"
            />
            <path fill="#000" d="M517.36 400H634.72V634.72H517.36Z" />
          </svg>
        ),
      }]}
      target={
        <ConfigSaveTarget
          value={scope}
          label={t("config.saveTo")}
          options={[
            { value: "global", label: scopeLabel("global", t) },
            { value: "project", label: scopeLabel("project", t), disabled: !projectResourcesLoaded },
          ]}
          path={installLocation(scope, cwd)}
          disabledReason={t("trust.projectScopeUnavailable")}
          onChange={onScopeChange}
        />
      }
      inputLabel={t("config.source")}
      inputId="plugin-source"
      placeholder="npm:@scope/package"
      value={source}
      canSubmit={!busy && Boolean(source.trim())}
      normalizeValue={normalizePluginSourceInput}
      onValueChange={onSourceChange}
      onSubmit={onInstall}
      examplesLabel={t("config.examples")}
      examples={PLUGIN_SOURCE_EXAMPLES}
      error={actionError}
    >
      <ConfigButton
        variant="primary"
        onClick={onInstall}
        disabled={busy || !source.trim()}
        className="is-pushed-right"
      >
        {busy ? t("i18n.installing") : t("i18n.install")}
      </ConfigButton>
    </ConfigAddSourcePanel>
  );
}

function PackageDetail({
  pkg,
  cwd,
  busyKey,
  actionError,
  actionMessage,
  sessionId,
  updateStatus,
  checkingUpdate,
  updateError,
  onAction,
  onCheckUpdate,
  onReloadSession,
  onOpenPlugin,
  onToggleManaged,
}: {
  pkg: PluginPackageInfo;
  cwd: string;
  busyKey: string | null;
  actionError: string | null;
  actionMessage: string | null;
  sessionId: string | null;
  updateStatus?: PluginUpdateResult;
  checkingUpdate: boolean;
  updateError: string | null;
  onAction: (action: PluginAction, pkg: PluginPackageInfo) => void;
  onCheckUpdate: () => void;
  onReloadSession: () => void;
  onOpenPlugin?: (pluginId: string) => void;
  onToggleManaged?: (pkg: PluginPackageInfo, enabled: boolean) => void;
}) {
  const { t } = useI18n();
  const key = packageKey(pkg);
  const busy = (busyKey?.endsWith(key) || busyKey?.startsWith("bulk:")) ?? false;
  const reloadBusy = busyKey === "reload";
  const pluginManaged = Boolean(pkg.plugin);
  const enabled = pluginManaged ? Boolean(pkg.plugin?.enabled) : !pkg.disabled;
  const canCheckForUpdates = !pluginManaged && pkg.canCheckForUpdates;
  const updateAvailable = updateStatus?.state === "update-available";
  const description = pkg.description?.trim();
  const reloadReasonId = useId();

  return (
    <ConfigDetailStack>
      <div className="config-detail-heading">
        <ConfigDetailHeader className="is-top-aligned">
          <ConfigDetailHeaderInfo>
            <ConfigScopeTag scope={pkg.scope}>{scopeLabel(pkg.scope, t)}</ConfigScopeTag>
            {pluginManaged && (
              <span
                style={{
                  fontSize: 10,
                  padding: "1px 5px",
                  borderRadius: 3,
                  background: "rgba(255,255,255,0.08)",
                  color: "var(--text-muted)",
                }}
                title={pkg.plugin?.name}
              >
                {t("plugins.pluginManagedBadge")}
              </span>
            )}
            {/* Disabled is said by the switch and the Status row; a filter is said only here. */}
            {!pkg.disabled && pkg.filtered && (
              <span
                style={{
                  fontSize: 10,
                  padding: "1px 5px",
                  borderRadius: 3,
                  background: "rgba(245,158,11,0.12)",
                  color: "var(--warning)",
                }}
              >
                {t("i18n.filtered")}
              </span>
            )}
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 12,
                color: "var(--text)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {pkg.source}
            </span>
          </ConfigDetailHeaderInfo>

          <ConfigDetailActions>
            {pluginManaged && (
              <>
                <ConfigButton
                  size="small"
                  variant="primary"
                  disabled={busy || reloadBusy}
                  onClick={() => {
                    if (enabled) onOpenPlugin?.(pkg.plugin!.id);
                    else onToggleManaged?.(pkg, true);
                  }}
                >
                  {enabled ? "打开" : "启用"}
                </ConfigButton>
                <ConfigSwitch
                  checked={enabled}
                  loading={busy || reloadBusy}
                  onChange={(nextEnabled) => onToggleManaged?.(pkg, nextEnabled)}
                  label={enabled ? t("i18n.disablePackage") : t("i18n.enablePackage")}
                />
              </>
            )}
            {!pluginManaged && (
              <>
                <ConfigButton
                  size="small"
                  variant={updateAvailable ? "primary" : undefined}
                  onClick={updateAvailable || !canCheckForUpdates
                    ? () => onAction("update", pkg)
                    : onCheckUpdate}
                  disabled={busy || reloadBusy || checkingUpdate}
                  title={updateAvailable ? t("i18n.updateAvailable") : undefined}
                >
                   {busyKey === `update:${key}`
                     ? t("i18n.updating")
                     : checkingUpdate
                       ? t("i18n.checking")
                       : updateAvailable || !canCheckForUpdates
                         ? t("i18n.update")
                         : t("i18n.check")}
                </ConfigButton>
              </>
            )}
            <ConfigButton
              size="small"
              onClick={onReloadSession}
              disabled={!sessionId || reloadBusy || busy}
              aria-describedby={sessionId ? undefined : reloadReasonId}
            >
               {reloadBusy ? t("i18n.reloading") : t("i18n.reloadSession")}
            </ConfigButton>
            {!pluginManaged && (
              <>
                <ConfigButton
                  variant="danger"
                  size="small"
                  onClick={() => onAction("remove", pkg)}
                  disabled={busy || reloadBusy}
                >
                   {busyKey === `remove:${key}` ? t("i18n.removing") : t("i18n.remove")}
                </ConfigButton>
                <ConfigSwitch
                  checked={enabled}
                  loading={busy || reloadBusy}
                  onChange={() => onAction(pkg.disabled ? "enable" : "disable", pkg)}
                  label={pkg.disabled ? t("i18n.enablePackage") : t("i18n.disablePackage")}
                />
              </>
            )}
          </ConfigDetailActions>
        </ConfigDetailHeader>
        {pluginManaged && (
          <div className="config-detail-heading-note">
            {t("plugins.pluginManagedNote", { plugin: pkg.plugin?.name ?? "" })}
          </div>
        )}
        {!sessionId && (
          <div id={reloadReasonId} className="config-detail-heading-note">
            {t("i18n.openSessionToReload")}
          </div>
        )}
      </div>

      <ConfigDetailGrid>
        {description && (
          <ConfigDetailGridRow label={t("i18n.description")}>
            {description}
          </ConfigDetailGridRow>
        )}
        <ConfigDetailGridRow
          label={t("i18n.status")}
          tone="plain"
          style={{ color: statusColor(pluginManaged ? (enabled ? "loaded" : "disabled") : pkg.status), textTransform: "capitalize" }}
        >
          {statusLabel(pluginManaged ? (enabled ? "loaded" : "disabled") : pkg.status, t)}
        </ConfigDetailGridRow>
        <ConfigDetailGridRow
          label={t("i18n.version")}
          tone="plain"
          style={{ display: "flex", flexDirection: "column", gap: 4 }}
        >
          <div className="skill-version-row">
            <span className="skill-version-value">{versionSummary(pkg, t)}</span>
            {updateAvailable && (
              <span className="skill-version-value is-update" title={updateStatus.displayName}>
                {t("i18n.updateAvailable")}
              </span>
            )}
            {canCheckForUpdates && (checkingUpdate || (updateStatus && !updateAvailable)) && (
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
          </div>
          {updateError && (
            <span style={{ fontSize: 12, color: "var(--danger)" }}>{updateError}</span>
          )}
        </ConfigDetailGridRow>
        {/* The title is the source; npm:<name> already names the package. */}
        {!(pkg.packageName && pkg.source.endsWith(pkg.packageName)) && (
          <ConfigDetailGridRow label={t("i18n.package")} mono>
            {pkg.packageName ?? t("i18n.unknown")}
          </ConfigDetailGridRow>
        )}
        {/* A disabled package loads nothing: the Status row says so, and no resource list follows. */}
        {!pkg.disabled && (
          <ConfigDetailGridRow label={t("i18n.resources")}>
            {resourceSummary(pkg, t)}
          </ConfigDetailGridRow>
        )}
        <ConfigDetailGridRow label={t("i18n.installedPath")} tone={pkg.installedPath ? "muted" : "error"} mono>
          {pkg.installedPath ? shortenPath(pkg.installedPath) : t("i18n.notFound")}
        </ConfigDetailGridRow>
        <ConfigDetailGridRow label={t("i18n.cwd")} tone="dim" mono>
          {shortenPath(cwd)}
        </ConfigDetailGridRow>
      </ConfigDetailGrid>

      {!pkg.disabled && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <ConfigSectionTitle>{t("i18n.resolvedResources")}</ConfigSectionTitle>
          <ResourceList pkg={pkg} />
        </div>
      )}

      {actionMessage && (
        <div style={{ fontSize: 12, color: "var(--success)" }}>
          {actionMessage}
        </div>
      )}
      {actionError && (
        <div style={{ fontSize: 12, color: "var(--danger)", whiteSpace: "pre-wrap" }}>
          {actionError}
        </div>
      )}
    </ConfigDetailStack>
  );
}

function StandaloneExtensionDetail({ extension }: { extension: PluginStandaloneExtensionInfo }) {
  const { t } = useI18n();
  const status = extension.enabled ? "loaded" : "disabled";

  return (
    <ConfigDetailStack>
      <ConfigDetailHeader>
        <ConfigDetailHeaderInfo>
          <ConfigScopeTag scope={extension.scope}>{scopeLabel(extension.scope, t)}</ConfigScopeTag>
          <ConfigDetailTitle>{extension.name}</ConfigDetailTitle>
        </ConfigDetailHeaderInfo>
      </ConfigDetailHeader>
      <ConfigDetailGrid>
        <ConfigDetailGridRow
          label={t("i18n.status")}
          tone="plain"
          style={{ color: extension.enabled ? "var(--accent)" : "var(--text-dim)" }}
        >
          {statusLabel(status, t)}
        </ConfigDetailGridRow>
        <ConfigDetailGridRow label={t("i18n.installedPath")} mono>
          {shortenPath(extension.path)}
        </ConfigDetailGridRow>
      </ConfigDetailGrid>
    </ConfigDetailStack>
  );
}

export function PluginsConfig({
  cwd,
  projects = [],
  sessionId,
  onClose,
  onReloaded,
  onOpenPlugin,
  embedded = false,
  trust,
}: {
  cwd: string;
  projects?: readonly PluginScopeProjectOption[];
  sessionId: string | null;
  onClose: () => void;
  onReloaded?: () => void;
  /** Opens an enabled Claude/iWork plugin from the plugin-owned row. */
  onOpenPlugin?: (pluginId: string) => void;
  embedded?: boolean;
  /** The page's trust status for `cwd`; a new decision loads the list again. */
  trust?: ProjectTrustStatus | null;
}) {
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

  const [data, setData] = useState<PluginsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => getLastSettingsSelection("plugins", effectiveCwd));
  const [viewMode, setViewMode] = useState<"list" | "detail" | "add">("list");
  const [searchQuery, setSearchQuery] = useState("");
  const [installSource, setInstallSource] = useState("");
  const [installScope, setInstallScope] = useState<PluginScope>("global");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  // What the last group switch left undone, shown under that scope's heading.
  const [groupStatus, setGroupStatus] = useState<{ scope: PluginScope; error?: string; note?: string } | null>(null);
  const [updateStatuses, setUpdateStatuses] = useState<Record<string, PluginUpdateResult>>({});
  const [checkingUpdates, setCheckingUpdates] = useState<Set<string>>(new Set());
  const [checkingAll, setCheckingAll] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);

  const packages = useMemo(() => {
    const all = data?.packages ?? [];
    return isUserView ? all.filter((pkg) => pkg.scope === "global") : all;
  }, [data?.packages, isUserView]);
  const standaloneExtensions = useMemo(() => {
    const all = data?.standaloneExtensions ?? [];
    return isUserView ? all.filter((ext) => ext.scope !== "project") : all;
  }, [data?.standaloneExtensions, isUserView]);
  const selectedPackage = packages.find((pkg) => packageKey(pkg) === selected) ?? null;
  const selectedExtension = standaloneExtensions.find((extension) => extensionKey(extension) === selected) ?? null;
  const projectResourcesLoaded = data?.projectResourcesLoaded ?? true;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleExtensions = useMemo(() => {
    if (!normalizedQuery) return standaloneExtensions;
    return standaloneExtensions.filter((ext) =>
      `${ext.name} ${ext.path}`.toLowerCase().includes(normalizedQuery),
    );
  }, [standaloneExtensions, normalizedQuery]);

  const groupedPackages = useMemo(() => {
    const filtered = normalizedQuery
      ? packages.filter((pkg) =>
          `${pkg.packageName ?? ""} ${pkg.source} ${pkg.description ?? ""}`.toLowerCase().includes(normalizedQuery),
        )
      : packages;
    return filtered.length > 0 ? [{ scope: "global" as PluginScope, packages: filtered }] : [];
  }, [packages, normalizedQuery]);

  const loadPlugins = useCallback(async () => {
    setLoading(true);
    setError(null);
    setGroupStatus(null);
    try {
      const res = await fetch(`/api/plugins?cwd=${encodeURIComponent(effectiveCwd)}`);
      const next = await readJsonOrThrow<PluginsResponse>(res);
      setData(next);
      setSelected((current) => {
        if (current && (
          next.packages.some((pkg) => packageKey(pkg) === current)
          || next.standaloneExtensions.some((extension) => extensionKey(extension) === current)
        )) return current;
        return next.packages[0]
          ? packageKey(next.packages[0])
          : next.standaloneExtensions[0]
            ? extensionKey(next.standaloneExtensions[0])
            : null;
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [effectiveCwd]);

  const toggleManagedPlugin = useCallback(async (pkg: PluginPackageInfo, enabled: boolean) => {
    if (!pkg.plugin) return;
    const key = packageKey(pkg);
    setBusyKey(`${enabled ? "enable" : "disable"}:${key}`);
    setActionError(null);
    setActionMessage(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/claude-plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: enabled ? "enable" : "disable",
          id: pkg.plugin.id,
          configScope: isUserView ? "user" : "workspace",
          ...(isUserView ? {} : { cwd: effectiveCwd }),
        }),
      });
      await readJsonOrThrow<unknown>(res);
      void import("./MentionChip").then((module) => module.refreshPluginVisuals()).catch(() => {});
      await loadPlugins();
      setActionMessage(t(enabled ? "i18n.packageEnabled" : "i18n.packageDisabled"));
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }, [effectiveCwd, isUserView, loadPlugins, t]);

  useEffect(() => {
    setUpdateStatuses({});
    setUpdateError(null);
    void loadPlugins();
  }, [effectiveCwd]); // eslint-disable-line react-hooks/exhaustive-deps

  const trustKey = projectTrustReloadKey(trust);
  const loadedTrustKeyRef = useRef(trustKey);
  useEffect(() => {
    if (loadedTrustKeyRef.current === trustKey) return;
    loadedTrustKeyRef.current = trustKey;
    void loadPlugins();
  }, [trustKey, loadPlugins]);

  useEffect(() => {
    if (selected) setLastSettingsSelection("plugins", selected, effectiveCwd);
  }, [effectiveCwd, selected]);

  const checkForUpdates = useCallback(async (pkg?: PluginPackageInfo) => {
    const targets = pkg ? [pkg] : packages.filter((item) => item.canCheckForUpdates);
    const keys = targets.map(packageKey);
    if (keys.length === 0) return;

    setUpdateError(null);
    setCheckingUpdates((current) => new Set([...current, ...keys]));
    if (!pkg) setCheckingAll(true);
    try {
      const res = await fetch("/api/plugins/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cwd: effectiveCwd,
          source: pkg?.source,
          scope: pkg?.scope,
        }),
      });
      const data = await readJsonOrThrow<{ updates?: PluginUpdateResult[] }>(res);
      setUpdateStatuses((current) => {
        const next = { ...current };
        for (const update of data.updates ?? []) {
          next[packageKey(update)] = update;
        }
        return next;
      });
    } catch (err) {
      setUpdateError(errorMessage(err));
    } finally {
      setCheckingUpdates((current) => {
        const next = new Set(current);
        for (const key of keys) next.delete(key);
        return next;
      });
      if (!pkg) setCheckingAll(false);
    }
  }, [effectiveCwd, packages]);

  const updateAllPluginsAction = useCallback(async () => {
    setUpdatingAll(true);
    setActionError(null);
    setActionMessage(null);
    setUpdateError(null);
    try {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", cwd: effectiveCwd }),
      });
      const next = await readJsonOrThrow<PluginsResponse>(res);
      setData(next);
      setUpdateStatuses({});
      setActionMessage(t("i18n.packagesUpdated"));
      if (sessionId) {
        setActionMessage(`${t("i18n.packagesUpdated")} ${t("agents.reloadRequired")}`);
      }
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setUpdatingAll(false);
    }
  }, [effectiveCwd, sessionId, t]);

  const runAction = useCallback(async (action: PluginAction, pkg: PluginPackageInfo) => {
    const key = packageKey(pkg);
    setBusyKey(`${action}:${key}`);
    setActionError(null);
    setActionMessage(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, source: pkg.source, scope: pkg.scope, cwd: effectiveCwd }),
      });
      const next = await readJsonOrThrow<PluginsResponse>(res);
      setData(next);
      if (action === "remove") {
        setSelected(next.packages[0]
          ? packageKey(next.packages[0])
          : next.standaloneExtensions[0]
            ? extensionKey(next.standaloneExtensions[0])
            : null);
        setViewMode("list");
        setActionMessage(t("i18n.packageRemoved"));
        setUpdateStatuses((current) => {
          const nextStatuses = { ...current };
          delete nextStatuses[key];
          return nextStatuses;
        });
      } else {
        const messages: Record<Exclude<PluginAction, "remove">, string> = {
          install: t("i18n.packageInstalled"),
          update: t("i18n.packageUpdated"),
          disable: t("i18n.packageDisabled"),
          enable: t("i18n.packageEnabled"),
        };
        setActionMessage(messages[action]);
        if (action === "update") {
          setUpdateStatuses((current) => {
            const nextStatuses = { ...current };
            delete nextStatuses[key];
            return nextStatuses;
          });
        }
      }
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }, [effectiveCwd, t]);

  const setGroupPackages = useCallback(async (
    scope: PluginScope,
    groupPackages: PluginPackageInfo[],
    enabled: boolean,
  ) => {
    const ownPackages = groupPackages.filter((pkg) => !pkg.plugin);
    const targets = packagesToSwitch(ownPackages, enabled);
    const keptOn = enabled ? 0 : filteredPackagesKeptOn(ownPackages).length;
    const note = keptOn > 0 ? t("plugins.bulkKeptFiltered", { count: keptOn }) : undefined;
    setActionError(null);
    setActionMessage(null);
    setGroupStatus(note ? { scope, note } : null);
    if (targets.length === 0) return;
    const action = enabled ? "enable" : "disable";
    setBusyKey(`bulk:${scope}`);
    try {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          cwd: effectiveCwd,
          packages: targets.map(({ source }) => ({ source, scope })),
        }),
      });
      const next = await readJsonOrThrow<Partial<PluginsBulkResponse>>(res);
      if (!next.results) throw new Error(`HTTP ${res.status}`);
      const { results, ...plugins } = next as PluginsBulkResponse;
      setData(plugins);
      const failures = results.filter((result) => result.error);
      if (failures.length < results.length) {
        const message = enabled ? t("plugins.bulkEnabled") : t("plugins.bulkDisabled");
        setActionMessage(sessionId ? `${message} ${t("agents.reloadRequired")}` : message);
      }
      if (failures.length > 0) {
        setGroupStatus({
          scope,
          note,
          error: [
            t("plugins.bulkFailed", { count: failures.length, total: results.length }),
            ...failures.map((failure) => `${failure.source}: ${failure.error}`),
          ].join("\n"),
        });
      }
    } catch (err) {
      setGroupStatus({ scope, note, error: errorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }, [effectiveCwd, sessionId, t]);

  const installPlugin = useCallback(async () => {
    const source = normalizePluginSourceInput(installSource).trim();
    if (!source) return;
    setInstallSource(source);
    const key = `${installScope}\0${source}`;
    setBusyKey(`install:${key}`);
    setActionError(null);
    setActionMessage(null);
    setGroupStatus(null);
    try {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "install", source, scope: installScope, cwd: effectiveCwd }),
      });
      const next = await readJsonOrThrow<PluginsResponse>(res);
      setData(next);
      const installed = findInstalledPackage(next.packages, source, installScope);
      setSelected(installed ? packageKey(installed) : key);
      setViewMode("list");
      setInstallSource("");
      setActionMessage(t("i18n.packageInstalled"));
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }, [effectiveCwd, installScope, installSource, t]);

  const reloadSession = useCallback(async () => {
    if (!sessionId) return;
    setBusyKey("reload");
    setActionError(null);
    setActionMessage(null);
    setGroupStatus(null);
    try {
      await sendAgentCommand(sessionId, { type: "reload" });
      onReloaded?.();
      await loadPlugins();
      setActionMessage(t("i18n.sessionReloaded"));
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }, [loadPlugins, onReloaded, sessionId, t]);

  const addBusy = busyKey?.startsWith("install:") ?? false;
  const availableUpdateCount = Object.values(updateStatuses).filter(
    (status) => status.state === "update-available",
  ).length;
  const hasCheckablePackages = packages.some((pkg) => pkg.canCheckForUpdates);
  const footerBusy = loading || busyKey !== null || checkingUpdates.size > 0 || updatingAll;

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.plugins")} subtitle={shortenPath(effectiveCwd)} closeLabel={t("i18n.close")} onClose={onClose}>
      <div className={`${listStyles.root} scrollbar-subtle`}>
        <div className={listStyles.inner}>
          {viewMode === "add" ? (
            <>
              <div className={listStyles.detailHeader}>
                <button type="button" className={listStyles.detailBackBtn} onClick={() => setViewMode("list")}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>返回插件列表</span>
                </button>
                <span className={listStyles.detailTitle}>{t("i18n.addPlugin")}</span>
              </div>
              <div className={listStyles.detailCard}>
                <AddPluginPanel
                  cwd={effectiveCwd}
                  source={installSource}
                  scope={installScope}
                  projectResourcesLoaded={projectResourcesLoaded}
                  busy={addBusy}
                  actionError={actionError}
                  onSourceChange={setInstallSource}
                  onScopeChange={setInstallScope}
                  onInstall={installPlugin}
                />
              </div>
            </>
          ) : viewMode === "detail" && (selectedExtension || selectedPackage) ? (
            <>
              <div className={listStyles.detailHeader}>
                <button type="button" className={listStyles.detailBackBtn} onClick={() => setViewMode("list")}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>返回插件列表</span>
                </button>
                <span className={listStyles.detailTitle}>
                  {selectedExtension ? selectedExtension.name : (selectedPackage?.packageName || selectedPackage?.source)}
                </span>
              </div>
              <div className={listStyles.detailCard}>
                {selectedExtension ? (
                  <StandaloneExtensionDetail extension={selectedExtension} />
                ) : selectedPackage ? (
                  <PackageDetail
                    key={packageKey(selectedPackage)}
                    pkg={selectedPackage}
                    cwd={effectiveCwd}
                    busyKey={busyKey}
                    actionError={actionError}
                    actionMessage={actionMessage}
                    sessionId={sessionId}
                    updateStatus={updateStatuses[packageKey(selectedPackage)]}
                    checkingUpdate={checkingUpdates.has(packageKey(selectedPackage))}
                    updateError={updateError}
                    onAction={runAction}
                    onCheckUpdate={() => void checkForUpdates(selectedPackage)}
                    onReloadSession={reloadSession}
                    onOpenPlugin={onOpenPlugin}
                    onToggleManaged={(pkg, enabled) => void toggleManagedPlugin(pkg, enabled)}
                  />
                ) : null}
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
                    disabled={footerBusy}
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
                      placeholder="搜索插件"
                      aria-label="搜索插件"
                      className={listStyles.searchInput}
                    />
                  </div>
                  <button
                    type="button"
                    className={listStyles.iconBtn}
                    title={t("i18n.refresh")}
                    aria-label={t("i18n.refresh")}
                    disabled={footerBusy}
                    onClick={() => void loadPlugins()}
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
                    onClick={() => {
                      setInstallScope(!isUserView && projectResourcesLoaded ? "project" : "global");
                      setActionError(null);
                      setActionMessage(null);
                      setViewMode("add");
                    }}
                  >
                    <span>+ {t("i18n.addPlugin")}</span>
                  </button>
                </div>
              </div>

              {!isUserView && !projectResourcesLoaded && <ConfigTrustNotice message={t("trust.pluginsNotLoaded")} />}
              {actionError && <div role="alert" className={listStyles.errorBox}>{actionError}</div>}

              {loading ? (
                <div className={listStyles.empty}>{t("i18n.loading")}</div>
              ) : error ? (
                <div role="alert" className={listStyles.errorBox}>{error}</div>
              ) : groupedPackages.length === 0 && visibleExtensions.length === 0 ? (
                <div className={listStyles.empty}>
                  {normalizedQuery ? "没有匹配的插件" : t("i18n.noPlugins")}
                </div>
              ) : (
                <>
                  {groupedPackages.map((group) => {
                    return (
                      <section key={group.scope} className={listStyles.group}>
                        <div className={listStyles.groupHeader}>
                          <h3 className={listStyles.groupTitle}>
                            <span>{t("i18n.installed")}</span>
                            <span className={listStyles.groupCount}>{group.packages.length}</span>
                          </h3>
                        </div>
                        {groupStatus?.scope === group.scope && (
                          <ConfigSidebarGroupStatus error={groupStatus.error} note={groupStatus.note} />
                        )}
                        <div className={listStyles.list}>
                          {group.packages.map((pkg) => {
                            const key = packageKey(pkg);
                            const pluginManaged = Boolean(pkg.plugin);
                            const enabled = pluginManaged ? Boolean(pkg.plugin?.enabled) : !pkg.disabled;
                            const hasUpdate = !pluginManaged && updateStatuses[key]?.state === "update-available";
                            const pkgBusy = busyKey === `enable:${key}` || busyKey === `disable:${key}`;
                            const displayName = pluginManaged ? (pkg.plugin?.name || pkg.packageName || pkg.source) : (pkg.packageName || pkg.source);
                            const desc = pluginManaged
                              ? (pkg.plugin?.description || t("plugins.pluginManagedNote", { plugin: pkg.plugin?.name ?? "" }))
                              : pkg.description || `${resourceSummary(pkg, t)} · ${pkg.source}`;
                            if (pluginManaged) {
                              return (
                                <div
                                  key={key}
                                  role="button"
                                  tabIndex={0}
                                  className="iwork-card-row"
                                  onClick={() => {
                                    setSelected(key);
                                    setActionError(null);
                                    setActionMessage(null);
                                    setViewMode("detail");
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      setSelected(key);
                                      setActionError(null);
                                      setActionMessage(null);
                                      setViewMode("detail");
                                    }
                                  }}
                                >
                                  {pkg.plugin?.icon ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={pkg.plugin.icon}
                                      alt=""
                                      width={40}
                                      height={40}
                                      referrerPolicy="no-referrer"
                                      style={{ borderRadius: 8, objectFit: "cover", display: "block", flexShrink: 0 }}
                                    />
                                  ) : (
                                    <div
                                      aria-hidden="true"
                                      style={{
                                        width: 40,
                                        height: 40,
                                        borderRadius: 8,
                                        background: "var(--bg-hover)",
                                        color: "var(--text-muted)",
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        fontWeight: 600,
                                        fontSize: 15,
                                        flexShrink: 0,
                                      }}
                                    >
                                      {displayName.slice(0, 1).toUpperCase()}
                                    </div>
                                  )}
                                  <div className="iwork-card-row-info">
                                    <div className="iwork-card-row-title">{displayName}</div>
                                    <div className="iwork-card-row-desc">{desc}</div>
                                  </div>
                                  <div
                                    className="iwork-card-row-actions"
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      className="iwork-pill-btn"
                                      disabled={pkgBusy}
                                      onClick={() => {
                                        if (enabled) onOpenPlugin?.(pkg.plugin!.id);
                                        else void toggleManagedPlugin(pkg, true);
                                      }}
                                    >
                                      {enabled ? "打开" : "启用"}
                                    </button>
                                    <label className="automation-switch" aria-label={enabled ? t("i18n.disablePackage") : t("i18n.enablePackage")}>
                                      <input
                                        type="checkbox"
                                        checked={enabled}
                                        disabled={pkgBusy || (footerBusy && !pkgBusy)}
                                        onChange={(event) => void toggleManagedPlugin(pkg, event.target.checked)}
                                      />
                                      <span className="automation-switch-track" />
                                    </label>
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <div
                                key={key}
                                role="button"
                                tabIndex={0}
                                className={`${listStyles.row}${enabled ? "" : ` ${listStyles.rowMuted}`}`}
                                onClick={() => {
                                  setSelected(key);
                                  setActionError(null);
                                  setActionMessage(null);
                                  setViewMode("detail");
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    setSelected(key);
                                    setActionError(null);
                                    setActionMessage(null);
                                    setViewMode("detail");
                                  }
                                }}
                              >
                                <div className={listStyles.rowIconBox} aria-hidden="true">
                                  {pkg.plugin?.icon ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={pkg.plugin.icon}
                                      alt=""
                                      width={20}
                                      height={20}
                                      referrerPolicy="no-referrer"
                                      style={{ borderRadius: 6, objectFit: "cover", display: "block" }}
                                    />
                                  ) : (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M9 7V2M15 7V2M6 13V8a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v5a6 6 0 0 1-12 0ZM12 19v3" />
                                  </svg>
                                  )}
                                  <span
                                    className={`${listStyles.rowStatusCorner}${
                                      pkg.status === "loaded"
                                        ? ` ${listStyles.rowStatusOk}`
                                        : pkg.status === "installed"
                                          ? ` ${listStyles.rowStatusWarn}`
                                          : pkg.status === "missing"
                                            ? ` ${listStyles.rowStatusError}`
                                            : ""
                                    }`}
                                  />
                                </div>
                                <div className={listStyles.rowBody}>
                                  <div className={listStyles.rowTitleLine}>
                                    <span className={listStyles.rowTitle}>{displayName}</span>
                                    {pkg.version && <span className={listStyles.rowBadge}>v{pkg.version}</span>}
                                    {hasUpdate && (
                                      <span className={`${listStyles.rowBadge} ${listStyles.rowBadgeAccent}`}>
                                        {t("i18n.updateAvailable")}
                                      </span>
                                    )}
                                  </div>
                                  <div className={listStyles.rowDesc}>{desc}</div>
                                </div>
                                <div
                                  className={listStyles.rowActions}
                                  onClick={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => e.stopPropagation()}
                                >
                                  {pluginManaged ? (
                                    <>
                                      <button
                                        type="button"
                                        className="iwork-pill-btn"
                                        disabled={pkgBusy}
                                        onClick={() => {
                                          if (enabled) onOpenPlugin?.(pkg.plugin!.id);
                                          else void toggleManagedPlugin(pkg, true);
                                        }}
                                      >
                                        {enabled ? "打开" : "启用"}
                                      </button>
                                      <ConfigSwitch
                                        checked={enabled}
                                        loading={pkgBusy}
                                        disabled={footerBusy && !pkgBusy}
                                        label={enabled ? t("i18n.disablePackage") : t("i18n.enablePackage")}
                                        onChange={(nextEnabled) => void toggleManagedPlugin(pkg, nextEnabled)}
                                      />
                                    </>
                                  ) : (
                                    <ConfigSwitch
                                      checked={enabled}
                                      loading={pkgBusy}
                                      disabled={footerBusy && !pkgBusy}
                                      label={enabled ? t("i18n.disablePackage") : t("i18n.enablePackage")}
                                      onChange={(nextEnabled) => void runAction(nextEnabled ? "enable" : "disable", pkg)}
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}

                  {visibleExtensions.length > 0 && (
                    <section className={listStyles.group}>
                      <div className={listStyles.groupHeader}>
                        <h3 className={listStyles.groupTitle}>
                          <span>{t("i18n.extensions")}</span>
                          <span className={listStyles.groupCount}>{visibleExtensions.length}</span>
                        </h3>
                      </div>
                      <div className={listStyles.list}>
                        {visibleExtensions.map((extension) => {
                          const key = extensionKey(extension);
                          return (
                            <div
                              key={key}
                              role="button"
                              tabIndex={0}
                              className={`${listStyles.row}${extension.enabled ? "" : ` ${listStyles.rowMuted}`}`}
                              onClick={() => {
                                setSelected(key);
                                setActionError(null);
                                setActionMessage(null);
                                setViewMode("detail");
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelected(key);
                                  setActionError(null);
                                  setActionMessage(null);
                                  setViewMode("detail");
                                }
                              }}
                            >
                              <div className={listStyles.rowIconBox} aria-hidden="true">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4" />
                                </svg>
                              </div>
                              <div className={listStyles.rowBody}>
                                <div className={listStyles.rowTitleLine}>
                                  <span className={listStyles.rowTitle}>{extension.name}</span>
                                </div>
                                <div className={listStyles.rowDesc}>{shortenPath(extension.path)}</div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              )}

              <div className={listStyles.footerBar}>
                <div>
                  {data?.diagnostics.length ? (
                    <ConfigFooterStatus
                      tone={data.diagnostics.some((d) => d.type === "error") ? "error" : "warning"}
                      summary={data.diagnostics.length === 1
                        ? t("plugins.diagnostic")
                        : t("plugins.diagnostics", { count: data.diagnostics.length })}
                      details={data.diagnostics.map(diagnosticText)}
                    />
                  ) : (
                    <span>{data ? totalsSummary(data.totals, t) : ""}</span>
                  )}
                </div>
                {hasCheckablePackages && (
                  <ConfigButton
                    variant={availableUpdateCount > 0 ? "primary" : "secondary"}
                    size="small"
                    onClick={() => void (availableUpdateCount > 0 ? updateAllPluginsAction() : checkForUpdates())}
                    disabled={footerBusy}
                  >
                    {updatingAll
                      ? t("i18n.updating")
                      : checkingAll
                        ? t("i18n.checking")
                        : availableUpdateCount > 0
                          ? `${t("i18n.updateAllPlugins")} (${availableUpdateCount})`
                          : t("i18n.checkUpdates")}
                  </ConfigButton>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </ConfigPanelShell>
  );
}
