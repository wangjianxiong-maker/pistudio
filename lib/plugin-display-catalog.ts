import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getAgentDir, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import type { ClaudePluginConfigScope, ClaudePluginScope, InstalledClaudePlugin } from "./claude-plugins";
import { goalDraftDisplay, goalModes } from "./goal-mode";
import { isExistingPathWithinRoots, isPathWithinRoots, resolveRealRoots } from "./path-security";
import { normalizePluginProjectCwd } from "./plugin-mcp-config";
import { PROJECT_SETTINGS_MAX_BYTES, readRegularFileText } from "./regular-file";
import { parseLeadingUserMentions, pluginInvocationDisplay } from "./user-message-mentions";

const REGISTRY_MAX_BYTES = PROJECT_SETTINGS_MAX_BYTES * 2;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

export function isValidPluginId(id: string): boolean {
  if (!id || id.length > 160) return false;
  if (id === "." || id === ".." || id.includes("..") || id.includes("/") || id.includes("\\")) return false;
  return path.basename(id) === id && PLUGIN_ID_RE.test(id);
}

export function globalPluginsRoot(agentDir = getAgentDir()): string {
  return path.join(agentDir, "claude-plugins");
}

export function projectPluginsRoot(cwd: string): string {
  return path.join(normalizePluginProjectCwd(cwd), ".pi", "claude-plugins");
}

export function workspacePluginOverridesPath(cwd: string): string {
  return path.join(normalizePluginProjectCwd(cwd), ".pi", "claude-plugins.json");
}

export function isDanglingOrEscapingLink(targetPath: string, boundaryRoots: Set<string>): boolean {
  let stat;
  try {
    stat = lstatSync(targetPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    return true;
  }
  const realRoots = resolveRealRoots(boundaryRoots);
  if (realRoots.size === 0) return true;
  try {
    const real = realpathSync(targetPath);
    if (!isPathWithinRoots(real, realRoots)) return true;
  } catch {
    return true;
  }
  if (stat.isSymbolicLink()) {
    return !isExistingPathWithinRoots(targetPath, boundaryRoots);
  }
  return false;
}

export function verifyProjectPluginBoundary(
  cwd: string,
  allowedRoots?: Set<string>,
): { ok: true; realCwd: string; rootDir: string; overridesPath: string } | { ok: false; reason: string } {
  const realCwd = normalizePluginProjectCwd(cwd);
  const boundaryRoots = new Set<string>([realCwd]);
  if (allowedRoots && !isExistingPathWithinRoots(realCwd, allowedRoots)) {
    return { ok: false, reason: "项目目录不在允许访问的范围内" };
  }
  const piDir = path.join(realCwd, ".pi");
  if (isDanglingOrEscapingLink(piDir, boundaryRoots)) {
    return { ok: false, reason: "项目 .pi 目录是失效或越界的符号链接" };
  }
  if (existsSync(piDir)) {
    try {
      if (!lstatSync(piDir).isDirectory() && !realpathSync(piDir)) {
        return { ok: false, reason: "项目 .pi 不是有效目录" };
      }
    } catch {
      return { ok: false, reason: "项目 .pi 无法访问" };
    }
  }
  const rootDir = path.join(piDir, "claude-plugins");
  if (isDanglingOrEscapingLink(rootDir, boundaryRoots)) {
    return { ok: false, reason: "项目 .pi/claude-plugins 是失效或越界的符号链接" };
  }
  const overridesPath = path.join(piDir, "claude-plugins.json");
  if (isDanglingOrEscapingLink(overridesPath, boundaryRoots)) {
    return { ok: false, reason: "项目插件配置文件 .pi/claude-plugins.json 是失效或越界的符号链接" };
  }
  return { ok: true, realCwd, rootDir, overridesPath };
}

export function readWorkspacePluginOverrides(
  cwd: string | null | undefined,
  allowedRoots?: Set<string>,
): Record<string, boolean> {
  const trimmed = typeof cwd === "string" ? cwd.trim() : "";
  if (!trimmed || !path.isAbsolute(trimmed)) return {};
  const boundary = verifyProjectPluginBoundary(trimmed, allowedRoots);
  if (!boundary.ok) return {};
  let rawText: string | undefined;
  try {
    rawText = readRegularFileText(boundary.overridesPath, PROJECT_SETTINGS_MAX_BYTES);
  } catch {
    return {};
  }
  if (!rawText) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const enabledPlugins = (parsed as { enabledPlugins?: unknown }).enabledPlugins;
  if (!enabledPlugins || typeof enabledPlugins !== "object" || Array.isArray(enabledPlugins)) return {};
  const result: Record<string, boolean> = {};
  for (const [id, val] of Object.entries(enabledPlugins as Record<string, unknown>)) {
    if (isValidPluginId(id) && typeof val === "boolean") {
      result[id] = val;
    }
  }
  return result;
}

export function writeWorkspacePluginOverrides(
  cwd: string,
  enabledPlugins: Record<string, boolean>,
  allowedRoots?: Set<string>,
): void {
  const boundary = verifyProjectPluginBoundary(cwd, allowedRoots);
  if (!boundary.ok) {
    throw new Error(boundary.reason);
  }
  const piDir = path.dirname(boundary.overridesPath);
  mkdirSync(piDir, { recursive: true });
  const clean: Record<string, boolean> = {};
  for (const key of Object.keys(enabledPlugins).sort()) {
    if (isValidPluginId(key) && typeof enabledPlugins[key] === "boolean") {
      clean[key] = enabledPlugins[key];
    }
  }
  const tmp = `${boundary.overridesPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, enabledPlugins: clean }, null, 2) + "\n", "utf8");
  renameSync(tmp, boundary.overridesPath);
}

function normalizeRegistryEntry(
  raw: Record<string, unknown>,
  rootDir: string,
  scope: ClaudePluginScope,
  projectCwd?: string,
): InstalledClaudePlugin | null {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isValidPluginId(id)) return null;

  const boundaryRoots = new Set<string>([rootDir]);
  const expectedInstallPath = path.join(rootDir, id);
  if (isDanglingOrEscapingLink(expectedInstallPath, boundaryRoots)) return null;

  const resourcesRaw = raw.resources && typeof raw.resources === "object" && !Array.isArray(raw.resources)
    ? (raw.resources as Record<string, unknown>)
    : {};
  const toStringList = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];

  const fingerprintsRaw =
    raw.registeredMcpFingerprints && typeof raw.registeredMcpFingerprints === "object" && !Array.isArray(raw.registeredMcpFingerprints)
      ? (raw.registeredMcpFingerprints as Record<string, unknown>)
      : null;
  const registeredMcpFingerprints: Record<string, string> | undefined = fingerprintsRaw
    ? Object.fromEntries(
        Object.entries(fingerprintsRaw).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
        ),
      )
    : undefined;

  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id;
  const userEnabled = raw.enabled !== false;
  return {
    id,
    name,
    displayName: typeof raw.displayName === "string" && raw.displayName.trim() ? raw.displayName.trim() : name,
    description: id === "browser-use"
      ? "在 PiStudio 内置浏览器中操作网页，检查并验证交互。"
      : typeof raw.description === "string" ? raw.description : "",
    version: typeof raw.version === "string" && raw.version.trim() ? raw.version.trim() : "1.0.0",
    author: typeof raw.author === "string" ? raw.author : "",
    category: typeof raw.category === "string" && raw.category.trim() ? raw.category.trim() : "utilities",
    marketplace: typeof raw.marketplace === "string" && raw.marketplace.trim() ? raw.marketplace.trim() : "local-import",
    icon: typeof raw.icon === "string" && raw.icon.trim() ? raw.icon.trim()
      : id === "computer-use" ? "/icons/computer-use.png" : undefined,
    homepage: typeof raw.homepage === "string" && raw.homepage.trim() ? raw.homepage.trim() : undefined,
    installPath: expectedInstallPath,
    sourceLabel: typeof raw.sourceLabel === "string" ? raw.sourceLabel : "",
    enabled: userEnabled,
    userEnabled,
    enabledSource: "user",
    hasWorkspaceOverride: false,
    installedAt: typeof raw.installedAt === "string" ? raw.installedAt : "",
    resources: {
      skills: toStringList(resourcesRaw.skills),
      commands: toStringList(resourcesRaw.commands),
      mcpServers: toStringList(resourcesRaw.mcpServers),
    },
    registeredMcpNames: toStringList(raw.registeredMcpNames),
    ...(registeredMcpFingerprints && Object.keys(registeredMcpFingerprints).length > 0
      ? { registeredMcpFingerprints }
      : {}),
    scope,
    ...(projectCwd ? { projectCwd } : {}),
  };
}

function readRegistryFromRoot(
  rootDir: string,
  scope: ClaudePluginScope,
  projectCwd?: string,
): InstalledClaudePlugin[] {
  const file = path.join(rootDir, "registry.json");
  let rawText: string | undefined;
  try {
    rawText = readRegularFileText(file, REGISTRY_MAX_BYTES);
  } catch {
    return [];
  }
  if (!rawText) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { plugins?: unknown }).plugins)) {
    return [];
  }
  const seen = new Set<string>();
  const result: InstalledClaudePlugin[] = [];
  for (const item of (parsed as { plugins: unknown[] }).plugins) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const normalized = normalizeRegistryEntry(item as Record<string, unknown>, rootDir, scope, projectCwd);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    result.push(normalized);
  }
  return result;
}

export function readRegistry(agentDir = getAgentDir()): InstalledClaudePlugin[] {
  return readRegistryFromRoot(globalPluginsRoot(agentDir), "global");
}

export interface ResolvedScopedPlugins {
  /** User (global) inventory with user-level enabled states. */
  globalInstalled: InstalledClaudePlugin[];
  /** Effective plugins for the requested view (user or workspace). */
  effectiveInstalled: InstalledClaudePlugin[];
  /** Explicit workspace overrides map (`<cwd>/.pi/claude-plugins.json`). */
  workspaceOverrides: Record<string, boolean>;
  /** Global plugins disabled in this workspace (global=true, workspace=false). */
  disabledGlobalInstallPaths: Set<string>;
  disabledGlobalMcpNames: Set<string>;
  /** Global plugins enabled in this workspace despite being globally disabled (global=false, workspace=true). */
  workspaceEnabledGlobalPlugins: InstalledClaudePlugin[];
  workspaceEnabledGlobalMcpNames: Set<string>;
}

/**
 * Resolves ZCode-style two-tier plugin state:
 *   effectiveEnabled = workspace.enabledPlugins[id] ?? user.enabled
 */
export function resolveScopedPlugins(options: {
  cwd?: string | null;
  agentDir?: string;
  configScope?: ClaudePluginConfigScope;
  allowedRoots?: Set<string>;
} = {}): ResolvedScopedPlugins {
  const agentDir = options.agentDir ?? getAgentDir();
  const globalInstalled = readRegistry(agentDir);
  const trimmedCwd = typeof options.cwd === "string" && options.cwd.trim() ? options.cwd.trim() : null;
  const wantWorkspace = options.configScope !== "user" && Boolean(trimmedCwd);

  const workspaceOverrides = wantWorkspace
    ? readWorkspacePluginOverrides(trimmedCwd, options.allowedRoots)
    : {};

  const disabledGlobalInstallPaths = new Set<string>();
  const disabledGlobalMcpNames = new Set<string>();
  const workspaceEnabledGlobalPlugins: InstalledClaudePlugin[] = [];
  const workspaceEnabledGlobalMcpNames = new Set<string>();

  const effectiveInstalled = globalInstalled.map((plugin): InstalledClaudePlugin => {
    const userEnabled = plugin.enabled;
    if (!wantWorkspace) {
      return {
        ...plugin,
        enabled: userEnabled,
        userEnabled,
        enabledSource: "user",
        hasWorkspaceOverride: false,
      };
    }
    const hasOverride = Object.hasOwn(workspaceOverrides, plugin.id);
    const effectiveEnabled = hasOverride ? workspaceOverrides[plugin.id] : userEnabled;

    if (userEnabled && !effectiveEnabled) {
      disabledGlobalInstallPaths.add(plugin.installPath);
      try { disabledGlobalInstallPaths.add(realpathSync(plugin.installPath)); } catch { /* ignore */ }
      for (const mcpName of plugin.registeredMcpNames) disabledGlobalMcpNames.add(mcpName);
    } else if (!userEnabled && effectiveEnabled) {
      workspaceEnabledGlobalPlugins.push(plugin);
      for (const mcpName of plugin.registeredMcpNames) workspaceEnabledGlobalMcpNames.add(mcpName);
    }

    return {
      ...plugin,
      enabled: effectiveEnabled,
      userEnabled,
      enabledSource: hasOverride ? "workspace" : "user",
      hasWorkspaceOverride: hasOverride,
      projectCwd: trimmedCwd ? normalizePluginProjectCwd(trimmedCwd) : undefined,
    };
  });

  return {
    globalInstalled,
    effectiveInstalled,
    workspaceOverrides,
    disabledGlobalInstallPaths,
    disabledGlobalMcpNames,
    workspaceEnabledGlobalPlugins,
    workspaceEnabledGlobalMcpNames,
  };
}

export function pluginCommandPatterns(plugin: InstalledClaudePlugin) {
  const patterns = [];
  const roots = new Set([plugin.installPath]);
  for (const command of plugin.resources.commands) {
    if (path.basename(command) !== command) continue;
    for (const directory of ["commands", ".claude/commands"]) {
      const file = path.join(plugin.installPath, directory, `${command}.md`);
      if (!isExistingPathWithinRoots(file, roots)) continue;
      try {
        const source = readRegularFileText(file, 64 * 1024);
        if (!source) continue;
        const { body } = parseFrontmatter(source);
        const parts = body.trim().split(/\$(?:ARGUMENTS|@)/);
        if (parts.length === 2 && (parts[0].trim() || parts[1].trim())) {
          patterns.push({ command, before: parts[0], after: parts[1] });
        }
        break;
      } catch { /* An unavailable template leaves the original message visible. */ }
    }
  }
  return patterns;
}

function readDisplayCatalog(agentDir: string, cwd?: string | null) {
  const { effectiveInstalled } = resolveScopedPlugins({
    cwd,
    agentDir,
    configScope: cwd ? "workspace" : "user",
  });
  return effectiveInstalled
    .filter((p) => p.resources && typeof p.installPath === "string")
    .map((p) => ({
      displayName: p.displayName || p.name,
      installPath: p.installPath,
      skills: p.resources.skills,
      commands: p.resources.commands,
      patterns: pluginCommandPatterns(p),
    }));
}

const DISPLAY_CATALOG_CACHE_MAX = 64;
const displayCatalogCache = new Map<string, { until: number; plugins: ReturnType<typeof readDisplayCatalog> }>();

export function invalidatePluginDisplayCatalogCache(): void {
  displayCatalogCache.clear();
}

export function pluginMessageTitle(text: string, cwd?: string | null) {
  const goal = goalDraftDisplay(text);
  if (goal) return goal.topic || goalModes[goal.mode].label;
  const agentDir = getAgentDir();
  const normalizedCwd = cwd ? normalizePluginProjectCwd(cwd) : "";
  const cacheKey = `${agentDir}\0${normalizedCwd}`;
  const now = Date.now();
  let entry = displayCatalogCache.get(cacheKey);
  if (!entry || entry.until <= now) {
    if (displayCatalogCache.size >= DISPLAY_CATALOG_CACHE_MAX) displayCatalogCache.clear();
    entry = { until: now + 5000, plugins: readDisplayCatalog(agentDir, cwd) };
    displayCatalogCache.set(cacheKey, entry);
  }
  if (text.trimStart().startsWith("[使用插件")) {
    const { tokens, rest } = parseLeadingUserMentions(text.trimStart());
    const marker = tokens[0];
    if (marker?.kind === "plugin" && entry.plugins.some((p) => p.displayName === marker.label)) {
      return rest.trim() || marker.label;
    }
  }
  const plugin = pluginInvocationDisplay(text, entry.plugins);
  return plugin ? plugin.args.trim() || plugin.label : undefined;
}
