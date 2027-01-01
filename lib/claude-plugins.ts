import {
  remoteCatalog,
  remoteIcon,
  extractRemotePlugin,
  unavailableReason,
} from "./remote-plugins";
import { parseFrontmatter } from "./frontmatter";
import { cp } from "node:fs/promises";
import {
  normalizePluginMcpServerConfig,
  normalizePluginProjectCwd,
  pluginMcpEntryFingerprint,
  pluginServerConfig,
  pluginServerName,
} from "./plugin-mcp-config";
import {
  globalPluginsRoot,
  invalidatePluginDisplayCatalogCache,
  isDanglingOrEscapingLink,
  isValidPluginId,
  readRegistry,
  readWorkspacePluginOverrides,
  resolveScopedPlugins,
  verifyProjectPluginBoundary,
  writeWorkspacePluginOverrides,
} from "./plugin-display-catalog";
import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  getAgentDir,
  SettingsManager,
  type LoadExtensionsResult,
  type PackageSource,
  type PromptTemplate,
  type ResourceDiagnostic,
  type Skill,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  editMcpConfigFile,
  McpConfigWriteError,
  type McpConfigFileTarget,
} from "./mcp-config-file";
import { serializeByKey } from "./key-serializer";
import { isPathWithinRoots } from "./path-security";
import { invalidateModelRuntimeWithExtensions } from "./model-runtime";
import { localizePluginMeta } from "./plugin-zh-i18n";
import { isRecord } from "./is-record";
import { errorMessage, refusal } from "./errors";

const execFileAsync = promisify(execFile);
const PLUGIN_WRITE_QUEUE_KEY = Symbol.for(
  "pistudio:claude-plugins-write-queue",
);

export type ClaudePluginScope = "global" | "project";
/** ZCode two-tier configuration scope: user (global default) or workspace (per-project override). */
export type ClaudePluginConfigScope = "user" | "workspace";

export type ClaudePluginSourceSpec =
  | { type: "remote"; id: string }
  | { type: "local"; path: string }
  | { type: "zip"; url: string; subdir?: string }
  | { type: "git"; url: string; subdir?: string; ref?: string }
  | { type: "skillhub"; slug: string };

export interface ClaudePluginResourceSummary {
  hasUi?: boolean;
  skills: string[];
  commands: string[];
  mcpServers: string[];
}

export interface ClaudePluginResourceItem {
  name: string;
  description: string;
}

export interface InstalledClaudePlugin {
  id: string;
  name: string;
  displayName: string;
  description: string;
  version: string;
  author: string;
  category: string;
  marketplace: string;
  icon?: string;
  homepage?: string;
  installPath: string;
  sourceLabel: string;
  /** Effective enabled state in the queried scope (`workspace` override ?? `user` default). */
  enabled: boolean;
  /** Underlying user (global) default enabled state. */
  userEnabled?: boolean;
  /** Where the effective enabled state came from. */
  enabledSource?: ClaudePluginConfigScope;
  /** True when this project explicitly overrides the user default. */
  hasWorkspaceOverride?: boolean;
  installedAt: string;
  resources: ClaudePluginResourceSummary;
  /** Skill and command descriptions read from the plugin's own files, for the detail page. */
  resourceDetails?: {
    skills: ClaudePluginResourceItem[];
    commands: ClaudePluginResourceItem[];
  };
  registeredMcpNames: string[];
  registeredMcpFingerprints?: Record<string, string>;
  scope?: ClaudePluginScope;
  projectCwd?: string;
}

export interface MarketplacePluginEntry {
  id: string;
  name: string;
  displayName: string;
  description: string;
  version?: string;
  author: string;
  category: string;
  marketplace: string;
  origin: "iwork" | "claude";
  icon?: string;
  heroImage?: string;
  examplePrompts?: string[];
  keywords?: string[];
  componentTypes?: string[];
  homepage?: string;
  source: ClaudePluginSourceSpec;
  localReady: boolean;
  unavailableReason?: string;
  onDemand?: boolean;
  installed: boolean;
  enabled: boolean;
}

export interface ClaudePluginsOverview {
  installed: InstalledClaudePlugin[];
  configScope: ClaudePluginConfigScope;
  cwd: string | null;
  marketWarning?: string;
  marketplace: MarketplacePluginEntry[];
  marketplaces: Array<{ id: string; name: string; count: number }>;
}

export interface ClaudePluginScopeOptions {
  configScope?: ClaudePluginConfigScope;
  cwd?: string | null;
  allowedRoots?: Set<string>;
  agentDir?: string;
}

const MANIFEST_CANDIDATES = [
  [".claude-plugin", "plugin.json"],
  [".zcode-plugin", "plugin.json"],
  [".uwork-plugin", "plugin.json"],
] as const;

export interface ClaudePluginOwnership {
  id: string;
  name: string;
  description: string;
  icon?: string;
  installPath: string;
  enabled: boolean;
  mcpServerNames: string[];
}

/**
 * The installed plugins and how they are enabled for a folder, for Settings
 * pages that label plugin-provided MCP servers, skills and Pi packages.
 */
export function readClaudePluginOwnership(
  options: {
    agentDir?: string;
    cwd?: string | null;
    allowedRoots?: Set<string>;
  } = {},
): ClaudePluginOwnership[] {
  const agentDir = options.agentDir ?? getAgentDir();
  const cwd =
    typeof options.cwd === "string" && options.cwd.trim()
      ? options.cwd.trim()
      : null;
  let plugins: InstalledClaudePlugin[];
  try {
    plugins = resolveScopedPlugins({
      cwd,
      agentDir,
      configScope: cwd ? "workspace" : "user",
      allowedRoots: options.allowedRoots,
    }).effectiveInstalled;
  } catch {
    plugins = readRegistry(agentDir);
  }
  return plugins.map((plugin) => ({
    id: plugin.id,
    name: plugin.displayName || plugin.name || plugin.id,
    description: plugin.description || "",
    ...(plugin.icon
      ? {
          icon: plugin.icon.startsWith("/plugin-icons/")
            ? remoteIcon(plugin.id)
            : plugin.icon,
        }
      : {}),
    installPath: plugin.installPath,
    enabled: plugin.enabled,
    mcpServerNames: plugin.registeredMcpNames ?? [],
  }));
}

/** The plugin whose installed folder holds `filePath`, when there is one. */
export function claudePluginOwnerOfPath(
  filePath: string,
  owners: readonly ClaudePluginOwnership[],
): ClaudePluginOwnership | undefined {
  const resolved = path.resolve(filePath);
  let owner: ClaudePluginOwnership | undefined;
  let bestLength = -1;
  for (const candidate of owners) {
    const root = path.resolve(candidate.installPath);
    const relative = path.relative(root, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
      continue;
    if (root.length > bestLength) {
      owner = candidate;
      bestLength = root.length;
    }
  }
  return owner;
}

export function claudePluginsRoot(agentDir = getAgentDir()): string {
  return globalPluginsRoot(agentDir);
}

export function projectPackageSource(id: string): string {
  return `./claude-plugins/${id}`;
}

function sanitizeId(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || `plugin-${Date.now()}`
  );
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  try {
    if (!existsSync(filePath)) return null;
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function writeScopedRegistry(
  rootDir: string,
  plugins: InstalledClaudePlugin[],
): void {
  mkdirSync(rootDir, { recursive: true });
  const file = path.join(rootDir, "registry.json");
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const persisted = plugins.map((plugin) => {
    const copy = { ...plugin };
    delete copy.userEnabled;
    delete copy.enabledSource;
    delete copy.hasWorkspaceOverride;
    delete copy.projectCwd;
    return copy;
  });
  writeFileSync(
    tmp,
    JSON.stringify({ version: 1, plugins: persisted }, null, 2) + "\n",
    "utf8",
  );
  renameSync(tmp, file);
}

interface WritableGlobalTarget {
  agentDir: string;
  rootDir: string;
  mcpTarget: McpConfigFileTarget;
  queueKey: string;
}

function resolveGlobalWritableTarget(agentDir: string): WritableGlobalTarget {
  const rootDir = globalPluginsRoot(agentDir);
  const boundaryRoots = new Set<string>([agentDir]);
  if (isDanglingOrEscapingLink(rootDir, boundaryRoots)) {
    throw refusal("全局插件目录是失效或越界的符号链接", 403);
  }
  return {
    agentDir,
    rootDir,
    mcpTarget: { scope: "global", agentDir },
    queueKey: `global:${normalizePluginProjectCwd(agentDir)}`,
  };
}

function resolveWorkspaceTarget(
  cwd: string | null | undefined,
  allowedRoots?: Set<string>,
): { realCwd: string; queueKey: string } {
  const trimmed = typeof cwd === "string" ? cwd.trim() : "";
  if (!trimmed) {
    throw refusal("项目级配置必须提供有效的项目目录 cwd", 400);
  }
  if (!path.isAbsolute(trimmed)) {
    throw refusal("项目目录 cwd 必须是绝对路径", 400);
  }
  let dirStat;
  try {
    dirStat = statSync(trimmed);
  } catch {
    throw refusal(`项目目录不存在：${trimmed}`, 400);
  }
  if (!dirStat.isDirectory()) {
    throw refusal(`不是有效目录：${trimmed}`, 400);
  }
  const boundary = verifyProjectPluginBoundary(trimmed, allowedRoots);
  if (!boundary.ok) {
    throw refusal(boundary.reason, 403);
  }
  return {
    realCwd: boundary.realCwd,
    queueKey: `workspace:${boundary.realCwd}`,
  };
}

function resolveSafePluginInstallDir(
  target: WritableGlobalTarget,
  id: string,
): string {
  if (!isValidPluginId(id)) {
    throw refusal(`非法的插件 ID：${id}`, 400);
  }
  const installPath = path.join(target.rootDir, id);
  if (
    isDanglingOrEscapingLink(installPath, new Set<string>([target.rootDir]))
  ) {
    throw refusal(`插件目录「${id}」是失效或越界的符号链接`, 403);
  }
  return installPath;
}

function mcpWriteErrorToRefusal(err: unknown): never {
  if (err instanceof McpConfigWriteError) {
    const status =
      err.reason === "name-taken" || err.reason === "locked"
        ? 409
        : err.reason === "link-outside" || err.reason === "link-dangling"
          ? 403
          : 400;
    throw refusal(err.message, status);
  }
  throw err;
}

function readAuthor(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (
    raw &&
    typeof raw === "object" &&
    typeof (raw as { name?: unknown }).name === "string"
  ) {
    return (raw as { name: string }).name.trim();
  }
  return "";
}

/** Read plugin manifest from .claude-plugin / .zcode-plugin / .uwork-plugin if present. */
export function readPluginManifest(
  pluginDir: string,
): Record<string, unknown> | null {
  for (const segs of MANIFEST_CANDIDATES) {
    const candidate = path.join(pluginDir, ...segs);
    const parsed = readJsonSafe(candidate);
    if (parsed) return parsed;
  }
  return null;
}

function replacePluginRootVars(value: unknown, installPath: string): unknown {
  if (typeof value === "string") {
    return value
      .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, installPath)
      .replace(/\$\{ZCODE_PLUGIN_ROOT\}/g, installPath)
      .replace(/\$\{UWORK_PLUGIN_ROOT\}/g, installPath);
  }
  if (Array.isArray(value)) {
    return value.map((item) => replacePluginRootVars(item, installPath));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = replacePluginRootVars(v, installPath);
    }
    return out;
  }
  return value;
}

function collectSkillEntries(
  pluginDir: string,
  manifest: Record<string, unknown> | null,
): { paths: string[]; names: string[] } {
  const skillRoots = new Set<string>();
  for (const relCandidate of ["skills", ".claude/skills"]) {
    const absCandidate = path.join(pluginDir, relCandidate);
    if (existsSync(absCandidate) && statSync(absCandidate).isDirectory()) {
      skillRoots.add(relCandidate);
    }
  }
  if (existsSync(path.join(pluginDir, "SKILL.md"))) {
    skillRoots.add(".");
  }
  const declared = manifest?.skills;
  const declaredList =
    typeof declared === "string"
      ? [declared]
      : Array.isArray(declared)
        ? declared
        : [];
  for (const entry of declaredList) {
    if (typeof entry !== "string") continue;
    const rel = entry.replace(/^\.\//, "");
    const abs = path.join(pluginDir, rel);
    if (existsSync(abs)) skillRoots.add(rel);
  }

  const names: string[] = [];
  for (const rel of skillRoots) {
    const abs = path.join(pluginDir, rel);
    try {
      if (statSync(abs).isDirectory()) {
        if (existsSync(path.join(abs, "SKILL.md"))) {
          names.push(path.basename(abs));
        } else {
          for (const entry of readdirSync(abs, { withFileTypes: true })) {
            if (
              entry.isDirectory() &&
              existsSync(path.join(abs, entry.name, "SKILL.md"))
            ) {
              names.push(entry.name);
            }
          }
        }
      }
    } catch {
      // Ignore unreadable directories
    }
  }
  return { paths: [...skillRoots], names };
}

function collectCommandEntries(
  pluginDir: string,
  manifest: Record<string, unknown> | null,
): { paths: string[]; names: string[] } {
  const promptRoots = new Set<string>();
  for (const relCandidate of ["commands", ".claude/commands"]) {
    const absCandidate = path.join(pluginDir, relCandidate);
    if (existsSync(absCandidate) && statSync(absCandidate).isDirectory()) {
      promptRoots.add(relCandidate);
    }
  }
  const declared = manifest?.commands;
  const declaredList =
    typeof declared === "string"
      ? [declared]
      : Array.isArray(declared)
        ? declared
        : [];
  for (const entry of declaredList) {
    if (typeof entry !== "string") continue;
    const rel = entry.replace(/^\.\//, "");
    const abs = path.join(pluginDir, rel);
    if (existsSync(abs)) promptRoots.add(rel);
  }

  const names: string[] = [];
  for (const rel of promptRoots) {
    const abs = path.join(pluginDir, rel);
    try {
      if (statSync(abs).isDirectory()) {
        for (const entry of readdirSync(abs, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith(".md")) {
            names.push(entry.name.replace(/\.md$/, ""));
          }
        }
      } else if (statSync(abs).isFile() && abs.endsWith(".md")) {
        names.push(path.basename(abs, ".md"));
      }
    } catch {
      // Ignore unreadable entries
    }
  }
  return { paths: [...promptRoots], names };
}

function collectMcpServers(
  pluginDir: string,
  manifest: Record<string, unknown> | null,
  rootPathForVars = pluginDir,
): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  const absorb = (obj: unknown) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    const rec = obj as Record<string, unknown>;
    const servers =
      rec.mcpServers &&
      typeof rec.mcpServers === "object" &&
      !Array.isArray(rec.mcpServers)
        ? (rec.mcpServers as Record<string, unknown>)
        : rec;
    for (const [name, cfg] of Object.entries(servers)) {
      if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
        const entry = cfg as Record<string, unknown>;
        if (
          typeof entry.command === "string" ||
          typeof entry.url === "string"
        ) {
          result[name] = normalizePluginMcpServerConfig(
            replacePluginRootVars(entry, rootPathForVars) as Record<
              string,
              unknown
            >,
            pluginDir,
            rootPathForVars,
          );
        }
      }
    }
  };

  const dotMcp = readJsonSafe(path.join(pluginDir, ".mcp.json"));
  if (dotMcp) absorb(dotMcp);

  const declaredMcp = manifest?.mcpServers;
  if (typeof declaredMcp === "string") {
    const refPath = path.join(pluginDir, declaredMcp.replace(/^\.\//, ""));
    const refJson = readJsonSafe(refPath);
    if (refJson) absorb(refJson);
  } else if (declaredMcp && typeof declaredMcp === "object") {
    absorb(declaredMcp);
  }

  return result;
}

/** Ensure the installed Claude/iWork plugin directory has a valid pi package.json manifest. */
export function writePiBridgeManifest(
  installPath: string,
  pluginId: string,
  manifest: Record<string, unknown> | null,
): { skills: string[]; commands: string[] } {
  const skills = collectSkillEntries(installPath, manifest);
  const commands = collectCommandEntries(installPath, manifest);
  const pkgPath = path.join(installPath, "package.json");
  const existing = readJsonSafe(pkgPath) ?? {};
  const existingPi =
    existing.pi &&
    typeof existing.pi === "object" &&
    !Array.isArray(existing.pi)
      ? (existing.pi as Record<string, unknown>)
      : {};

  const nextPi: Record<string, unknown> = {
    ...existingPi,
    ...(skills.paths.length > 0
      ? { skills: skills.paths.map((p) => (p.startsWith("./") ? p : `./${p}`)) }
      : {}),
    ...(commands.paths.length > 0
      ? {
          prompts: commands.paths.map((p) =>
            p.startsWith("./") ? p : `./${p}`,
          ),
        }
      : {}),
  };

  const nextPkg = {
    ...existing,
    name:
      typeof existing.name === "string"
        ? existing.name
        : `pi-claude-plugin-${pluginId}`,
    version:
      typeof existing.version === "string"
        ? existing.version
        : typeof manifest?.version === "string"
          ? manifest.version
          : "1.0.0",
    description:
      typeof existing.description === "string"
        ? existing.description
        : typeof manifest?.description === "string"
          ? manifest.description
          : "",
    keywords: Array.isArray(existing.keywords)
      ? Array.from(
          new Set([...existing.keywords, "pi-package", "claude-plugin"]),
        )
      : ["pi-package", "claude-plugin"],
    pi: nextPi,
  };

  writeFileSync(pkgPath, JSON.stringify(nextPkg, null, 2) + "\n", "utf8");
  return { skills: skills.names, commands: commands.names };
}

function hasPiPackageResources(installPath: string): boolean {
  const pkg = readJsonSafe(path.join(installPath, "package.json"));
  const pi = pkg?.pi;
  if (!pi || typeof pi !== "object" || Array.isArray(pi)) return false;
  const obj = pi as Record<string, unknown>;
  for (const key of ["extensions", "skills", "prompts", "themes"]) {
    const val = obj[key];
    if (Array.isArray(val) && val.length > 0) return true;
  }
  return false;
}

function syncGlobalPackageSetting(
  target: WritableGlobalTarget,
  installPath: string,
  mode: "enable" | "disable" | "remove",
): Promise<PackageSource[]> {
  const settingsManager = SettingsManager.create(
    process.cwd(),
    target.agentDir,
  );
  const current = settingsManager.getGlobalSettings().packages ?? [];
  const matchSources = new Set<string>([
    installPath,
    path.resolve(installPath),
  ]);
  const matches = (entry: PackageSource) => {
    const src = typeof entry === "string" ? entry : entry.source;
    return matchSources.has(src);
  };

  const effectiveMode =
    mode === "enable" && !hasPiPackageResources(installPath) ? "remove" : mode;

  let next: PackageSource[];
  if (effectiveMode === "remove") {
    next = current.filter((entry) => !matches(entry));
  } else if (effectiveMode === "disable") {
    const disabledEntry: PackageSource = {
      source: installPath,
      extensions: [],
      skills: [],
      prompts: [],
      themes: [],
    };
    let replaced = false;
    next = [];
    for (const entry of current) {
      if (matches(entry)) {
        if (!replaced) {
          next.push(disabledEntry);
          replaced = true;
        }
      } else {
        next.push(entry);
      }
    }
    if (!replaced) next.push(disabledEntry);
  } else {
    let replaced = false;
    next = [];
    for (const entry of current) {
      if (matches(entry)) {
        if (!replaced) {
          next.push(installPath);
          replaced = true;
        }
      } else {
        next.push(entry);
      }
    }
    if (!replaced) next.push(installPath);
  }

  settingsManager.setPackages(next);
  return settingsManager.flush().then(() => current);
}

async function restoreGlobalPackageSetting(
  target: WritableGlobalTarget,
  previous: PackageSource[],
): Promise<void> {
  const settingsManager = SettingsManager.create(
    process.cwd(),
    target.agentDir,
  );
  settingsManager.setPackages(previous);
  await settingsManager.flush();
}

/** Discover Claude / iWork plugins from local ~/.claude/plugins/marketplaces & cache. */
export function discoverMarketplacePlugins(
  home = homedir(),
  installed: InstalledClaudePlugin[] = [],
): {
  entries: MarketplacePluginEntry[];
  marketplaces: Array<{ id: string; name: string; count: number }>;
} {
  const installedById = new Map(installed.map((p) => [p.id, p]));
  const entries: MarketplacePluginEntry[] = [];
  const seenIds = new Set<string>();
  const marketplaceCounts = new Map<string, { name: string; count: number }>();

  // 1. Scan ~/.claude/plugins/marketplaces/*/.claude-plugin/marketplace.json
  const marketplacesDir = path.join(home, ".claude", "plugins", "marketplaces");
  if (existsSync(marketplacesDir)) {
    for (const dirEntry of readdirSync(marketplacesDir, {
      withFileTypes: true,
    })) {
      if (!dirEntry.isDirectory()) continue;
      const marketRoot = path.join(marketplacesDir, dirEntry.name);
      const marketJson = readJsonSafe(
        path.join(marketRoot, ".claude-plugin", "marketplace.json"),
      );
      if (!marketJson || !Array.isArray(marketJson.plugins)) continue;
      const marketId =
        typeof marketJson.name === "string" ? marketJson.name : dirEntry.name;
      let count = 0;

      for (const rawPlugin of marketJson.plugins) {
        if (!rawPlugin || typeof rawPlugin !== "object") continue;
        const p = rawPlugin as Record<string, unknown>;
        const name = typeof p.name === "string" ? p.name.trim() : "";
        if (!name) continue;
        const id = sanitizeId(name);
        if (seenIds.has(id)) continue;

        let source: ClaudePluginSourceSpec | null = null;
        let localReady = false;
        if (typeof p.source === "string") {
          const resolved = path.resolve(marketRoot, p.source);
          if (existsSync(resolved)) {
            source = { type: "local", path: resolved };
            localReady = true;
          }
        } else if (p.source && typeof p.source === "object") {
          const src = p.source as Record<string, unknown>;
          if (src.source === "git-subdir" && typeof src.url === "string") {
            source = {
              type: "git",
              url: src.url,
              subdir: typeof src.path === "string" ? src.path : undefined,
              ref: typeof src.ref === "string" ? src.ref : undefined,
            };
          } else if (src.source === "github" && typeof src.repo === "string") {
            source = {
              type: "git",
              url: `https://github.com/${src.repo}.git`,
              subdir: typeof src.path === "string" ? src.path : undefined,
              ref: typeof src.ref === "string" ? src.ref : undefined,
            };
          } else if (typeof src.url === "string") {
            source = {
              type: "git",
              url: src.url,
              subdir: typeof src.path === "string" ? src.path : undefined,
              ref: typeof src.ref === "string" ? src.ref : undefined,
            };
          }
        }

        if (!source) continue;
        seenIds.add(id);
        count++;
        const existing = installedById.get(id);
        const localized = localizePluginMeta(
          id,
          typeof p.displayName === "string" && p.displayName.trim()
            ? p.displayName.trim()
            : name,
          typeof p.description === "string" ? p.description.trim() : "",
        );
        entries.push({
          id,
          name,
          displayName: localized.displayName,
          description: localized.description,
          version: typeof p.version === "string" ? p.version : undefined,
          author: readAuthor(p.author),
          category:
            typeof p.category === "string" && p.category.trim()
              ? p.category.trim()
              : "general",
          marketplace: marketId,
          origin: "claude",
          keywords: Array.isArray(p.keywords)
            ? p.keywords.filter((k): k is string => typeof k === "string")
            : undefined,
          homepage: typeof p.homepage === "string" ? p.homepage : undefined,
          source,
          localReady,
          installed: Boolean(existing),
          enabled: existing?.enabled ?? false,
        });
      }

      marketplaceCounts.set(marketId, { name: marketId, count });
    }
  }

  // 2. Scan ~/.claude/plugins/cache/<market>/<plugin>/<version>
  const cacheDir = path.join(home, ".claude", "plugins", "cache");
  if (existsSync(cacheDir)) {
    let cacheCount = 0;
    for (const marketEntry of readdirSync(cacheDir, { withFileTypes: true })) {
      if (!marketEntry.isDirectory()) continue;
      const marketPath = path.join(cacheDir, marketEntry.name);
      for (const pluginEntry of readdirSync(marketPath, {
        withFileTypes: true,
      })) {
        if (!pluginEntry.isDirectory()) continue;
        const pluginBase = path.join(marketPath, pluginEntry.name);
        const versions = readdirSync(pluginBase, { withFileTypes: true })
          .filter((v) => v.isDirectory())
          .map((v) => v.name)
          .sort()
          .reverse();
        const latestDir = versions[0]
          ? path.join(pluginBase, versions[0])
          : pluginBase;
        const manifest = readPluginManifest(latestDir);
        if (!manifest) continue;
        const name =
          typeof manifest.name === "string" ? manifest.name : pluginEntry.name;
        const id = sanitizeId(name);
        if (seenIds.has(id)) {
          // Upgrade existing marketplace entry to localReady since it's already cached locally!
          const idx = entries.findIndex((e) => e.id === id);
          if (idx !== -1 && !entries[idx].localReady) {
            entries[idx] = {
              ...entries[idx],
              source: { type: "local", path: latestDir },
              localReady: true,
              version:
                typeof manifest.version === "string"
                  ? manifest.version
                  : entries[idx].version,
            };
          }
          continue;
        }
        seenIds.add(id);
        cacheCount++;
        const existing = installedById.get(id);
        const localized = localizePluginMeta(
          id,
          typeof manifest.displayName === "string"
            ? manifest.displayName
            : name,
          typeof manifest.description === "string" ? manifest.description : "",
        );
        entries.push({
          id,
          name,
          displayName: localized.displayName,
          description: localized.description,
          version:
            typeof manifest.version === "string"
              ? manifest.version
              : versions[0],
          author: readAuthor(manifest.author),
          category: "cached",
          marketplace: "local-cache",
          origin: "claude",
          homepage:
            typeof manifest.homepage === "string"
              ? manifest.homepage
              : undefined,
          source: { type: "local", path: latestDir },
          localReady: true,
          installed: Boolean(existing),
          enabled: existing?.enabled ?? false,
        });
      }
    }
    if (cacheCount > 0) {
      marketplaceCounts.set("local-cache", {
        name: "本机已缓存",
        count: cacheCount,
      });
    }
  }

  // Sort localReady plugins first, then alphabetically
  entries.sort((a, b) => {
    if (a.localReady !== b.localReady) return a.localReady ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });

  return {
    entries,
    marketplaces: Array.from(marketplaceCounts.entries()).map(([id, info]) => ({
      id,
      name: info.name,
      count: info.count,
    })),
  };
}

function frontmatterSummary(filePath: string): {
  name?: string;
  description: string;
} {
  try {
    const text = readFileSync(filePath, "utf8").slice(0, 256 * 1024);
    const { data, rest } = parseFrontmatter(text);
    const rawName = typeof data?.name === "string" ? data.name.trim() : "";
    const rawDescription =
      typeof data?.description === "string" ? data.description.trim() : "";
    if (rawDescription)
      return {
        ...(rawName ? { name: rawName } : {}),
        description: rawDescription,
      };
    const paragraph = rest
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#"));
    return {
      ...(rawName ? { name: rawName } : {}),
      description: paragraph ? paragraph.slice(0, 240) : "",
    };
  } catch {
    return { description: "" };
  }
}

function markdownFiles(root: string): string[] {
  const files: string[] = [];
  try {
    const stats = statSync(root);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".md"))
          files.push(path.join(root, entry.name));
      }
    } else if (stats.isFile() && root.endsWith(".md")) {
      files.push(root);
    }
  } catch {
    // Ignore unreadable resource folders.
  }
  return files;
}

function pluginResourceDetails(
  installPath: string,
  manifest: Record<string, unknown> | null,
): {
  skills: ClaudePluginResourceItem[];
  commands: ClaudePluginResourceItem[];
} {
  const skills: ClaudePluginResourceItem[] = [];
  const seenSkills = new Set<string>();
  for (const rel of collectSkillEntries(installPath, manifest).paths) {
    const root = path.join(installPath, rel);
    const candidates: string[] = [];
    try {
      const stats = statSync(root);
      if (stats.isDirectory()) {
        const direct = path.join(root, "SKILL.md");
        if (existsSync(direct)) candidates.push(direct);
        else {
          for (const entry of readdirSync(root, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const file = path.join(root, entry.name, "SKILL.md");
            if (existsSync(file)) candidates.push(file);
          }
        }
      } else if (stats.isFile()) {
        candidates.push(root);
      }
    } catch {
      continue;
    }
    for (const file of candidates) {
      const summary = frontmatterSummary(file);
      const name = summary.name || path.basename(path.dirname(file));
      if (!name || seenSkills.has(name)) continue;
      seenSkills.add(name);
      skills.push({ name, description: summary.description });
    }
  }
  const commands: ClaudePluginResourceItem[] = [];
  const seenCommands = new Set<string>();
  for (const rel of collectCommandEntries(installPath, manifest).paths) {
    for (const file of markdownFiles(path.join(installPath, rel))) {
      const summary = frontmatterSummary(file);
      const name = path.basename(file, ".md");
      if (!name || seenCommands.has(name)) continue;
      seenCommands.add(name);
      commands.push({ name, description: summary.description });
    }
  }
  return { skills, commands };
}

const pluginDetailsCache = new Map<
  string,
  { skills: ClaudePluginResourceItem[]; commands: ClaudePluginResourceItem[] }
>();

function withPluginResourceDetails(
  plugin: InstalledClaudePlugin,
): InstalledClaudePlugin {
  if (plugin.resourceDetails) return plugin;
  if (!existsSync(plugin.installPath)) return plugin;
  const key = `${plugin.installPath}\0${plugin.version}\0${plugin.resources.skills.length}\0${plugin.resources.commands.length}`;
  let details = pluginDetailsCache.get(key);
  if (!details) {
    const manifest = readPluginManifest(plugin.installPath);
    details = pluginResourceDetails(plugin.installPath, manifest);
    if (pluginDetailsCache.size >= 64)
      pluginDetailsCache.delete(
        pluginDetailsCache.keys().next().value as string,
      );
    pluginDetailsCache.set(key, details);
  }
  return { ...plugin, resourceDetails: details };
}

export function listClaudePluginsOverview(
  agentDir = getAgentDir(),
  home = homedir(),
  options: {
    cwd?: string | null;
    configScope?: ClaudePluginConfigScope;
    allowedRoots?: Set<string>;
  } = {},
): ClaudePluginsOverview {
  const trimmedCwd =
    typeof options.cwd === "string" && options.cwd.trim()
      ? options.cwd.trim()
      : null;
  const configScope: ClaudePluginConfigScope =
    options.configScope ?? (trimmedCwd ? "workspace" : "user");
  const resolved = resolveScopedPlugins({
    cwd: configScope === "workspace" ? trimmedCwd : null,
    agentDir,
    configScope,
    allowedRoots: options.allowedRoots,
  });
  const { entries, marketplaces } = discoverMarketplacePlugins(
    home,
    resolved.effectiveInstalled,
  );
  return {
    installed: resolved.effectiveInstalled.map(withPluginResourceDetails),
    configScope,
    cwd: trimmedCwd ? normalizePluginProjectCwd(trimmedCwd) : null,
    marketplace: entries,
    marketplaces,
  };
}

const DOCUMENT_OPENERS = new Set([
  "documents",
  "spreadsheets",
  "presentations",
  "pdf",
]);

export async function listAllPluginsOverview(
  agentDir = getAgentDir(),
  _home = homedir(),
  forceRefresh = false,
  options: {
    cwd?: string | null;
    configScope?: ClaudePluginConfigScope;
    allowedRoots?: Set<string>;
    installedOnly?: boolean;
    opener?: string;
  } = {},
): Promise<ClaudePluginsOverview> {
  const trimmedCwd =
    typeof options.cwd === "string" && options.cwd.trim()
      ? options.cwd.trim()
      : null;
  const configScope: ClaudePluginConfigScope =
    options.configScope ?? (trimmedCwd ? "workspace" : "user");
  const resolved = resolveScopedPlugins({
    cwd: configScope === "workspace" ? trimmedCwd : null,
    agentDir,
    configScope,
    allowedRoots: options.allowedRoots,
  });
  const installed = resolved.effectiveInstalled.map((raw) => {
    const plugin = withPluginResourceDetails(raw);
    return {
      ...plugin,
      icon: plugin.icon?.startsWith("/plugin-icons/")
        ? remoteIcon(plugin.id)
        : plugin.icon,
      resources: {
        ...plugin.resources,
        hasUi:
          plugin.resources.mcpServers.length > 0 &&
          Boolean(readPluginManifest(plugin.installPath)?.ui),
      },
    };
  });
  const overview: ClaudePluginsOverview = {
    installed,
    configScope,
    cwd: trimmedCwd ? normalizePluginProjectCwd(trimmedCwd) : null,
    marketplace: [],
    marketplaces: [],
  };
  const installedById = new Map(installed.map((p) => [p.id, p]));
  const canInstallOnDemand = (id: string) =>
    DOCUMENT_OPENERS.has(id) &&
    !installedById.has(id) &&
    resolved.workspaceOverrides[id] !== false &&
    !existsSync(path.join(globalPluginsRoot(agentDir), `.removed-${id}`));
  if (
    options.installedOnly ||
    (options.opener && !canInstallOnDemand(options.opener))
  )
    return overview;
  const { entries, warning } = await remoteCatalog(agentDir, forceRefresh);
  overview.marketWarning = warning;
  overview.marketplace = entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    displayName: entry.displayName,
    description: entry.id === "browser-use"
      ? "在 PiStudio 内置浏览器中操作网页，检查并验证交互。"
      : entry.id === "computer-use"
        ? "选择后使用 Cua Driver 操作本机应用，仅对本轮任务生效。"
        : [entry.description, entry.requirements]
          .filter(Boolean)
          .join(" · "),
    author: entry.author,
    version: entry.version,
    category: entry.category,
    componentTypes: entry.componentTypes,
    keywords: entry.keywords,
    homepage: entry.homepage,
    icon: entry.iconSha256 ? remoteIcon(entry.id) : undefined,
    marketplace: "pistudio",
    origin: "iwork",
    source: { type: "remote", id: entry.id },
    localReady: false,
    installed: installedById.has(entry.id),
    enabled: installedById.get(entry.id)?.enabled ?? false,
    unavailableReason: unavailableReason(entry),
    onDemand: canInstallOnDemand(entry.id),
  }));
  if (entries.length)
    overview.marketplaces.push({
      id: "pistudio",
      name: "PiStudio 插件市场",
      count: entries.length,
    });
  return overview;
}

function expandHome(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/")) return path.join(homedir(), trimmed.slice(2));
  return path.resolve(trimmed);
}

export interface InstallClaudePluginInput {
  source: ClaudePluginSourceSpec;
  scope?: ClaudePluginScope;
  cwd?: string | null;
  allowedRoots?: Set<string>;
  id?: string;
  name?: string;
  displayName?: string;
  description?: string;
  version?: string;
  author?: string;
  category?: string;
  marketplace?: string;
  icon?: string;
  homepage?: string;
}

function locateExtractedPluginRoot(
  extractDir: string,
  preferredSubdir?: string,
): string {
  const isPluginRoot = (dir: string) =>
    Boolean(readPluginManifest(dir)) ||
    existsSync(path.join(dir, "skills")) ||
    existsSync(path.join(dir, "commands")) ||
    existsSync(path.join(dir, ".mcp.json"));

  if (preferredSubdir) {
    const candidate = path.join(extractDir, preferredSubdir);
    if (
      existsSync(candidate) &&
      statSync(candidate).isDirectory() &&
      isPluginRoot(candidate)
    ) {
      return candidate;
    }
  }
  if (isPluginRoot(extractDir)) return extractDir;

  // Check one level down (common for zip archives with a single wrapper directory)
  const children = readdirSync(extractDir, { withFileTypes: true }).filter(
    (d) =>
      d.isDirectory() &&
      !d.name.startsWith("__MACOSX") &&
      !d.name.startsWith("."),
  );
  for (const child of children) {
    const childPath = path.join(extractDir, child.name);
    if (isPluginRoot(childPath)) return childPath;
  }
  return children.length === 1
    ? path.join(extractDir, children[0].name)
    : extractDir;
}

async function extractZipToTemp(
  zipFilePath: string,
  tempRoot: string,
  preferredSubdir?: string,
): Promise<string> {
  const extractDir = path.join(tempRoot, "extracted");
  mkdirSync(extractDir, { recursive: true });
  try {
    await execFileAsync("unzip", ["-q", "-o", zipFilePath, "-d", extractDir], {
      timeout: 60_000,
    });
  } catch (err) {
    throw refusal(`解压插件包失败：${errorMessage(err)}`, 400);
  }
  return locateExtractedPluginRoot(extractDir, preferredSubdir);
}

/**
 * A SkillHub expert-package zip (downloaded from skillhub.cn) holds
 * manifest.json, skillsets/<slug>.md and one nested zip per skill under
 * skills/<slug>.zip. Expand those into plugin skill folders so the regular
 * plugin installer can take it.
 */
function expandSkillHubExpertPackage(
  sourceDir: string,
): { slug?: string; displayName?: string; summary?: string } | null {
  const manifest = readJsonSafe(path.join(sourceDir, "manifest.json"));
  if (!manifest || manifest.type !== "skillhub-expert-package") return null;
  const skillsRoot = path.join(sourceDir, "skills");
  const zipRoot = path.join(sourceDir, ".skillhub-nested");
  const entries = Array.isArray(manifest.skills)
    ? manifest.skills.filter(
        (item): item is { slug: string; namespace?: string | null } =>
          Boolean(item) &&
          typeof (item as { slug?: unknown }).slug === "string",
      )
    : [];
  if (entries.length > 0) {
    mkdirSync(skillsRoot, { recursive: true });
    mkdirSync(zipRoot, { recursive: true });
    for (const [index, entry] of entries.entries()) {
      const slug = entry.slug;
      const nestedZip = path.join(skillsRoot, `${slug}.zip`);
      if (!existsSync(nestedZip)) continue;
      const target = path.join(skillsRoot, slug);
      if (!existsSync(path.join(target, "SKILL.md"))) {
        mkdirSync(target, { recursive: true });
        const movedZip = path.join(zipRoot, `${index}-${slug}.zip`);
        renameSync(nestedZip, movedZip);
        execFileSync("unzip", ["-q", "-o", movedZip, "-d", target], {
          timeout: 60_000,
        });
        if (!existsSync(path.join(target, "SKILL.md"))) {
          const dirs = readdirSync(target, { withFileTypes: true }).filter(
            (item) => item.isDirectory(),
          );
          if (
            dirs.length === 1 &&
            existsSync(path.join(target, dirs[0].name, "SKILL.md"))
          ) {
            const inner = path.join(target, dirs[0].name);
            for (const item of readdirSync(inner)) {
              renameSync(path.join(inner, item), path.join(target, item));
            }
            rmSync(inner, { recursive: true, force: true });
          }
        }
      } else {
        rmSync(nestedZip, { recursive: true, force: true });
      }
    }
    rmSync(zipRoot, { recursive: true, force: true });
  }
  if (
    !existsSync(path.join(sourceDir, ".claude-plugin", "plugin.json")) &&
    !existsSync(path.join(sourceDir, ".zcode-plugin", "plugin.json"))
  ) {
    const manifestDir = path.join(sourceDir, ".claude-plugin");
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(
      path.join(manifestDir, "plugin.json"),
      JSON.stringify(
        {
          name:
            typeof manifest.slug === "string" && manifest.slug
              ? manifest.slug
              : "skillhub-expert-package",
          displayName:
            typeof manifest.displayName === "string"
              ? manifest.displayName
              : undefined,
          version: "1.0.0",
          description:
            typeof manifest.summary === "string" ? manifest.summary : "",
          author: { name: "SkillHub" },
          skills: "skills",
        },
        null,
        2,
      ),
    );
  }
  return {
    ...(typeof manifest.slug === "string" && manifest.slug
      ? { slug: manifest.slug }
      : {}),
    ...(typeof manifest.displayName === "string"
      ? { displayName: manifest.displayName }
      : {}),
    ...(typeof manifest.summary === "string"
      ? { summary: manifest.summary }
      : {}),
  };
}

function parseSkillHubSlug(raw: string): string {
  const trimmed = raw.trim();
  const fromUrl = trimmed.match(
    /skillhub\.cn\/skillspackage\/([a-zA-Z0-9._-]+)/i,
  );
  const slug =
    fromUrl?.[1] ?? (/^[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : "");
  if (!slug) throw refusal("请输入 SkillHub 专家包链接或标识", 400);
  return slug;
}

async function downloadSkillHubPack(
  rawSlug: string,
  destDir: string,
): Promise<{
  slug: string;
  displayName?: string;
  summary?: string;
  iconUrl?: string;
  scene?: string;
}> {
  const slug = parseSkillHubSlug(rawSlug);
  const detailUrl = `https://api.skillhub.cn/api/v1/skillsets/${encodeURIComponent(slug)}`;
  let detailRes: Response;
  try {
    detailRes = await fetch(detailUrl, { signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw refusal(`无法访问 SkillHub：${errorMessage(error)}`, 400);
  }
  if (!detailRes.ok)
    throw refusal(`读取 SkillHub 专家包失败（HTTP ${detailRes.status}）`, 400);
  const detail = (await detailRes.json()) as {
    slug?: string;
    displayName?: string;
    summary?: string;
    iconUrl?: string;
    scene?: string;
    skills?: Array<{ slug?: string; namespace?: string | null }>;
  };
  const skills = (detail.skills ?? []).filter(
    (item): item is { slug: string; namespace?: string | null } =>
      typeof item?.slug === "string" && item.slug.length > 0,
  );
  if (skills.length === 0)
    throw refusal("该 SkillHub 专家包没有可安装的技能", 400);
  mkdirSync(path.join(destDir, "skills"), { recursive: true });
  const zipDir = path.join(destDir, ".skillhub-zips");
  mkdirSync(zipDir, { recursive: true });
  for (const [index, skill] of skills.entries()) {
    const params = new URLSearchParams({ slug: skill.slug });
    if (typeof skill.namespace === "string" && skill.namespace)
      params.set("namespace", skill.namespace);
    const downloadUrl = `https://api.skillhub.cn/api/v1/download?${params.toString()}`;
    let response: Response;
    try {
      response = await fetch(downloadUrl, {
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      throw refusal(
        `下载 SkillHub 技能「${skill.slug}」失败：${errorMessage(error)}`,
        400,
      );
    }
    if (!response.ok)
      throw refusal(
        `下载 SkillHub 技能「${skill.slug}」失败（HTTP ${response.status}）`,
        400,
      );
    const zipFile = path.join(zipDir, `${index}-${skill.slug}.zip`);
    writeFileSync(zipFile, Buffer.from(await response.arrayBuffer()));
    const target = path.join(destDir, "skills", skill.slug);
    mkdirSync(target, { recursive: true });
    try {
      await execFileAsync("unzip", ["-q", "-o", zipFile, "-d", target], {
        timeout: 60_000,
      });
    } catch (error) {
      throw refusal(
        `解压 SkillHub 技能「${skill.slug}」失败：${errorMessage(error)}`,
        400,
      );
    }
    if (!existsSync(path.join(target, "SKILL.md"))) {
      const dirs = readdirSync(target, { withFileTypes: true }).filter(
        (entry) => entry.isDirectory(),
      );
      if (
        dirs.length === 1 &&
        existsSync(path.join(target, dirs[0].name, "SKILL.md"))
      ) {
        const inner = path.join(target, dirs[0].name);
        for (const entry of readdirSync(inner)) {
          renameSync(path.join(inner, entry), path.join(target, entry));
        }
        rmSync(inner, { recursive: true, force: true });
      }
    }
  }
  rmSync(zipDir, { recursive: true, force: true });
  const manifestDir = path.join(destDir, ".claude-plugin");
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    path.join(manifestDir, "plugin.json"),
    JSON.stringify(
      {
        name: slug,
        displayName: detail.displayName || slug,
        version: "1.0.0",
        description: detail.summary || "",
        author: { name: "SkillHub" },
        skills: "skills",
      },
      null,
      2,
    ),
  );
  return {
    slug,
    displayName: detail.displayName,
    summary: detail.summary,
    iconUrl: detail.iconUrl,
    scene: detail.scene,
  };
}

export async function installClaudePlugin(
  input: InstallClaudePluginInput,
  agentDir = getAgentDir(),
): Promise<InstalledClaudePlugin> {
  let tempDir: string | null = null;
  try {
    let sourceDir: string;
    let sourceLabel: string;

    if (input.source.type === "remote") {
      const id = input.source.id;
      if (input.id && input.id !== id) throw refusal("插件标识无效", 400);
      tempDir = mkdtempSync(path.join(tmpdir(), "pistudio-remote-"));
      sourceDir = tempDir;
      const entry = await extractRemotePlugin(id, sourceDir, agentDir);
      input = {
        ...entry,
        id,
        source: input.source,
        marketplace: "pistudio",
        icon: entry.iconSha256 ? remoteIcon(id) : undefined,
      };
      sourceLabel = `remote:${id}@${entry.version}`;
    } else if (input.source.type === "local") {
      const localTarget = expandHome(input.source.path);
      if (!existsSync(localTarget)) {
        throw refusal(`插件路径不存在：${localTarget}`, 400);
      }
      if (
        statSync(localTarget).isFile() &&
        localTarget.toLowerCase().endsWith(".zip")
      ) {
        tempDir = mkdtempSync(path.join(tmpdir(), "pi-claude-zip-"));
        sourceDir = await extractZipToTemp(localTarget, tempDir);
      } else if (statSync(localTarget).isDirectory()) {
        sourceDir = localTarget;
      } else {
        throw refusal(
          `请提供插件文件夹或 .zip 压缩包路径：${localTarget}`,
          400,
        );
      }
      sourceLabel = localTarget;
    } else if (input.source.type === "zip") {
      const zipUrl = input.source.url.trim();
      if (!zipUrl) throw refusal("插件下载地址为空", 400);
      tempDir = mkdtempSync(path.join(tmpdir(), "pi-claude-zip-"));
      const zipFile = path.join(tempDir, "plugin.zip");
      const res = await fetch(zipUrl);
      if (!res.ok) {
        throw refusal(`下载插件包失败（HTTP ${res.status}）`, 400);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(zipFile, buf);
      sourceDir = await extractZipToTemp(zipFile, tempDir, input.source.subdir);
      sourceLabel = zipUrl;
    } else if (input.source.type === "skillhub") {
      tempDir = mkdtempSync(path.join(tmpdir(), "pi-claude-skillhub-"));
      const info = await downloadSkillHubPack(input.source.slug, tempDir);
      sourceDir = tempDir;
      sourceLabel = `skillhub:${info.slug}`;
      input = {
        ...input,
        id: info.slug,
        name: info.slug,
        displayName: info.displayName || info.slug,
        description: info.summary || "",
        author: "SkillHub",
        category: info.scene || "imported",
        marketplace: "skillhub",
        icon: info.iconUrl,
        version: "1.0.0",
        source: input.source,
      };
    } else {
      let gitUrl = input.source.url.trim();
      if (!gitUrl) throw refusal("请输入 Git 仓库地址或 owner/repo", 400);
      if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(gitUrl)) {
        gitUrl = `https://github.com/${gitUrl}.git`;
      }
      tempDir = mkdtempSync(path.join(tmpdir(), "pi-claude-plugin-"));
      const args = ["clone", "--depth", "1"];
      if (input.source.ref) args.push("--branch", input.source.ref);
      args.push(gitUrl, tempDir);
      try {
        await execFileAsync("git", args, { timeout: 60_000 });
      } catch (err) {
        throw refusal(`克隆插件仓库失败：${errorMessage(err)}`, 400);
      }
      sourceDir = input.source.subdir
        ? path.join(tempDir, input.source.subdir)
        : tempDir;
      if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
        throw refusal(`仓库中未找到子目录：${input.source.subdir ?? ""}`, 400);
      }
      sourceLabel = input.source.subdir
        ? `${gitUrl}#${input.source.subdir}`
        : gitUrl;
    }

    if (
      (input.source.type === "zip" ||
        (input.source.type === "local" && tempDir)) &&
      tempDir
    ) {
      const pack = expandSkillHubExpertPackage(sourceDir);
      if (pack) {
        sourceLabel = `skillhub:${pack.slug ?? path.basename(sourceDir)}`;
        input = {
          ...input,
          ...(pack.slug ? { id: pack.slug, name: pack.slug } : {}),
          displayName: pack.displayName || input.displayName,
          description: pack.summary || input.description,
          author: "SkillHub",
          marketplace: "skillhub",
          version: "1.0.0",
        };
      }
    }
    const manifest = readPluginManifest(sourceDir);
    const hasSkills = existsSync(path.join(sourceDir, "skills"));
    const hasCommands = existsSync(path.join(sourceDir, "commands"));
    const hasMcp = existsSync(path.join(sourceDir, ".mcp.json"));
    if (!manifest && !hasSkills && !hasCommands && !hasMcp) {
      throw refusal(
        "该目录不是有效的 Claude / iWork 插件（未找到 plugin.json、skills/、commands/ 或 .mcp.json）",
        400,
      );
    }

    const rawName =
      input.name?.trim() ||
      (typeof manifest?.name === "string" ? manifest.name.trim() : "") ||
      path.basename(sourceDir);
    const id = sanitizeId(input.id?.trim() || rawName);
    const target = resolveGlobalWritableTarget(agentDir);

    return await serializeByKey(
      PLUGIN_WRITE_QUEUE_KEY,
      target.queueKey,
      async () => {
        const installPath = resolveSafePluginInstallDir(target, id);
        const registry = readRegistry(agentDir);
        const previous = registry.find((p) => p.id === id);
        if (
          !previous &&
          input.source.type === "remote" &&
          existsSync(installPath)
        ) {
          throw refusal("已有同名插件目录，请先检查本地文件", 409);
        }
        if (
          previous &&
          input.source.type === "skillhub" &&
          previous.sourceLabel === sourceLabel &&
          existsSync(previous.installPath)
        ) {
          return previous;
        }
        if (previous && input.source.type === "remote") {
          if (
            previous.sourceLabel === sourceLabel &&
            existsSync(previous.installPath)
          )
            return previous;
          if (
            (!previous.sourceLabel?.startsWith(`builtin:${id}@`) &&
              !previous.sourceLabel?.startsWith(`remote:${id}@`)) ||
            !previous.enabled
          ) {
            throw refusal("请先处理已有插件或已停用的版本", 409);
          }
        }

        mkdirSync(target.rootDir, { recursive: true });
        const stagingDir = path.join(
          target.rootDir,
          `.staging-${id}-${process.pid}-${Date.now()}`,
        );
        const backupDir = path.join(
          target.rootDir,
          `.backup-${id}-${process.pid}-${Date.now()}`,
        );
        let movedOldToBackup = false;
        let movedStagingToInstall = false;
        let mcpRollback: Map<
          string,
          { existed: boolean; value: unknown }
        > | null = null;
        let previousPackages: PackageSource[] | null = null;

        try {
          mkdirSync(stagingDir, { recursive: true });
          await cp(sourceDir, stagingDir, {
            recursive: true,
            filter: (src) => path.basename(src) !== ".git",
          });

          const installedManifest = readPluginManifest(stagingDir);
          const { skills, commands } = writePiBridgeManifest(
            stagingDir,
            id,
            installedManifest,
          );
          const mcpServers = collectMcpServers(
            stagingDir,
            installedManifest,
            installPath,
          );
          const desiredMcpEntries: Array<{
            name: string;
            config: Record<string, unknown>;
            fingerprint: string;
          }> = [];
          for (const [serverKey, serverConfig] of Object.entries(mcpServers)) {
            const qualifiedName = pluginServerName(id, serverKey);
            const cfg = pluginServerConfig(serverConfig, agentDir, id);
            desiredMcpEntries.push({
              name: qualifiedName,
              config: cfg,
              fingerprint: pluginMcpEntryFingerprint(cfg),
            });
          }

          const previousOwnedNames = new Set(
            previous?.registeredMcpNames ?? [],
          );
          const desiredNames = new Set(
            desiredMcpEntries.map((entry) => entry.name),
          );
          const affectedNames = new Set([
            ...previousOwnedNames,
            ...desiredNames,
          ]);

          if (affectedNames.size > 0) {
            try {
              const outcome = await editMcpConfigFile(
                target.mcpTarget,
                ({ document, servers }) => {
                  const snapshot = new Map<
                    string,
                    { existed: boolean; value: unknown }
                  >();
                  for (const name of affectedNames) {
                    const existed = Boolean(
                      servers && Object.hasOwn(servers, name),
                    );
                    snapshot.set(name, {
                      existed,
                      value: existed
                        ? structuredClone(servers![name])
                        : undefined,
                    });
                  }

                  for (const name of previousOwnedNames) {
                    if (servers && Object.hasOwn(servers, name)) {
                      if (
                        !isMcpEntryOwnedByPlugin(
                          name,
                          servers[name],
                          previous!,
                          target.agentDir,
                        )
                      ) {
                        throw refusal(
                          `MCP 服务「${name}」已被手动修改或所有权不明确，已停止写入以避免覆盖`,
                          409,
                        );
                      }
                    }
                  }
                  for (const entry of desiredMcpEntries) {
                    if (
                      !previousOwnedNames.has(entry.name) &&
                      servers &&
                      Object.hasOwn(servers, entry.name)
                    ) {
                      throw refusal(
                        `MCP 服务名「${entry.name}」已被手动配置或其他插件占用，请先处理冲突`,
                        409,
                      );
                    }
                  }

                  let mcpServersObj = servers;
                  if (!mcpServersObj && desiredMcpEntries.length > 0) {
                    mcpServersObj = {};
                    document.mcpServers = mcpServersObj;
                  }
                  let changed = false;
                  if (mcpServersObj) {
                    for (const oldName of previousOwnedNames) {
                      if (
                        !desiredNames.has(oldName) &&
                        Object.hasOwn(mcpServersObj, oldName)
                      ) {
                        delete mcpServersObj[oldName];
                        changed = true;
                      }
                    }
                    for (const entry of desiredMcpEntries) {
                      mcpServersObj[entry.name] = entry.config;
                      changed = true;
                    }
                  }
                  return { changed, value: snapshot };
                },
              );
              if (outcome.written) mcpRollback = outcome.value;
            } catch (err) {
              mcpWriteErrorToRefusal(err);
            }
          }

          if (existsSync(installPath)) {
            renameSync(installPath, backupDir);
            movedOldToBackup = true;
          }
          renameSync(stagingDir, installPath);
          movedStagingToInstall = true;

          previousPackages = await syncGlobalPackageSetting(
            target,
            installPath,
            "enable",
          );

          const registeredMcpNames = desiredMcpEntries.map(
            (entry) => entry.name,
          );
          const registeredMcpFingerprints = Object.fromEntries(
            desiredMcpEntries.map((entry) => [entry.name, entry.fingerprint]),
          );

          const record: InstalledClaudePlugin = {
            id,
            name: rawName,
            displayName:
              input.displayName?.trim() ||
              (typeof installedManifest?.displayName === "string"
                ? installedManifest.displayName.trim()
                : "") ||
              rawName,
            description:
              input.description?.trim() ||
              (typeof installedManifest?.description === "string"
                ? installedManifest.description.trim()
                : ""),
            version:
              input.version?.trim() ||
              (typeof installedManifest?.version === "string"
                ? installedManifest.version.trim()
                : "1.0.0"),
            author:
              input.author?.trim() ||
              readAuthor(installedManifest?.author) ||
              "Community",
            category: input.category?.trim() || "imported",
            marketplace:
              input.marketplace?.trim() ||
              (input.source.type === "local"
                ? "local-import"
                : input.source.type === "zip"
                  ? "zcode-plugins-official"
                  : "git-import"),
            icon: input.icon,
            homepage:
              input.homepage ||
              (typeof installedManifest?.homepage === "string"
                ? installedManifest.homepage
                : undefined),
            installPath,
            sourceLabel,
            enabled: true,
            userEnabled: true,
            enabledSource: "user",
            hasWorkspaceOverride: false,
            installedAt: new Date().toISOString(),
            resources: {
              skills,
              commands,
              mcpServers: Object.keys(mcpServers),
            },
            registeredMcpNames,
            ...(Object.keys(registeredMcpFingerprints).length > 0
              ? { registeredMcpFingerprints }
              : {}),
            scope: "global",
          };

          const nextRegistry = [record, ...registry.filter((p) => p.id !== id)];
          writeScopedRegistry(target.rootDir, nextRegistry);
          if (movedOldToBackup)
            rmSync(backupDir, { recursive: true, force: true });
          invalidatePluginDisplayCatalogCache();
          invalidateModelRuntimeWithExtensions();
          return record;
        } catch (err) {
          if (previousPackages !== null) {
            await restoreGlobalPackageSetting(target, previousPackages).catch(
              () => {},
            );
          }
          if (mcpRollback !== null) {
            await rollbackMcpSnapshot(target.mcpTarget, mcpRollback).catch(
              () => {},
            );
          }
          if (movedStagingToInstall) {
            rmSync(installPath, { recursive: true, force: true });
          }
          if (movedOldToBackup && existsSync(backupDir)) {
            try {
              renameSync(backupDir, installPath);
            } catch {
              /* ignore */
            }
          }
          rmSync(stagingDir, { recursive: true, force: true });
          rmSync(backupDir, { recursive: true, force: true });
          throw err;
        }
      },
    );
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

function isMcpEntryOwnedByPlugin(
  name: string,
  existingEntry: unknown,
  plugin: InstalledClaudePlugin,
  agentDir: string,
): boolean {
  if (!isRecord(existingEntry)) return false;
  const normalizedExisting = normalizePluginMcpServerConfig(
    existingEntry,
    plugin.installPath,
    plugin.installPath,
  );
  const existingFp = pluginMcpEntryFingerprint(normalizedExisting);
  const storedFp = plugin.registeredMcpFingerprints?.[name];
  if (storedFp)
    return (
      existingFp === storedFp ||
      pluginMcpEntryFingerprint(existingEntry) === storedFp
    );

  // Legacy global record without stored fingerprints: verify against installed manifest.
  if (existsSync(plugin.installPath)) {
    const manifest = readPluginManifest(plugin.installPath);
    const mcpServers = collectMcpServers(
      plugin.installPath,
      manifest,
      plugin.installPath,
    );
    for (const [serverKey, serverConfig] of Object.entries(mcpServers)) {
      if (pluginServerName(plugin.id, serverKey) === name) {
        const expected = pluginServerConfig(
          serverConfig,
          agentDir,
          plugin.id,
          plugin.projectCwd,
        );
        if (pluginMcpEntryFingerprint(expected) === existingFp) return true;
      }
    }
  }
  const serialized = JSON.stringify(existingEntry);
  return serialized.includes(plugin.installPath);
}

function withPreservedMcpSwitches(
  next: Record<string, unknown>,
  existing: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...next };
  for (const key of ["enabled", "exposure", "toolExposure"]) {
    if (Object.hasOwn(existing, key)) merged[key] = existing[key];
  }
  return merged;
}

/**
 * Older imports of ZCode's bundled plugins wrote ZCode's desktop host command
 * (`ZCode Helper zcode.cjs __zcode-plugin-host …`) into `mcp.json`. Rewrite
 * those owned entries to run the plugin's own server entry with Node. Runs
 * when the plugin list is read; a no-op once the entries are current.
 */
const reconciledMcpRoots = new Set<string>();

export async function reconcilePluginMcpCommands(
  agentDir = getAgentDir(),
): Promise<void> {
  const target = resolveGlobalWritableTarget(agentDir);
  if (reconciledMcpRoots.has(target.queueKey)) return;
  await serializeByKey(PLUGIN_WRITE_QUEUE_KEY, target.queueKey, async () => {
    if (reconciledMcpRoots.has(target.queueKey)) return;
    const registry = readRegistry(agentDir);
    const desired: Array<{
      name: string;
      config: Record<string, unknown>;
      plugin: InstalledClaudePlugin;
    }> = [];
    for (const plugin of registry) {
      if (!plugin.registeredMcpNames?.length || !existsSync(plugin.installPath))
        continue;
      const manifest = readPluginManifest(plugin.installPath);
      const mcpServers = collectMcpServers(
        plugin.installPath,
        manifest,
        plugin.installPath,
      );
      for (const [serverKey, serverConfig] of Object.entries(mcpServers)) {
        const name = pluginServerName(plugin.id, serverKey);
        if (!plugin.registeredMcpNames.includes(name)) continue;
        desired.push({
          name,
          config: pluginServerConfig(
            serverConfig,
            agentDir,
            plugin.id,
            plugin.projectCwd,
          ),
          plugin,
        });
      }
    }
    if (desired.length === 0) {
      reconciledMcpRoots.add(target.queueKey);
      return;
    }
    try {
      await editMcpConfigFile(target.mcpTarget, ({ servers }) => {
        if (!servers) return { changed: false, value: undefined };
        let changed = false;
        for (const { name, config, plugin } of desired) {
          const existing = servers[name];
          if (!isRecord(existing)) continue;
          if (
            pluginMcpEntryFingerprint(existing) ===
            pluginMcpEntryFingerprint(config)
          )
            continue;
          if (!isMcpEntryOwnedByPlugin(name, existing, plugin, agentDir))
            continue;
          servers[name] = withPreservedMcpSwitches(config, existing);
          changed = true;
        }
        return { changed, value: undefined };
      });
    } catch {
      // A locked or unreadable file keeps the old entries; a later read retries.
      return;
    }
    let registryChanged = false;
    const nextRegistry = registry.map((plugin) => {
      const owned = desired.filter((entry) => entry.plugin.id === plugin.id);
      if (!owned.length || !plugin.registeredMcpFingerprints) return plugin;
      const nextFp = { ...plugin.registeredMcpFingerprints };
      let localChanged = false;
      for (const entry of owned) {
        const fingerprint = pluginMcpEntryFingerprint(entry.config);
        if (
          nextFp[entry.name] !== undefined &&
          nextFp[entry.name] !== fingerprint
        ) {
          nextFp[entry.name] = fingerprint;
          localChanged = true;
        }
      }
      if (!localChanged) return plugin;
      registryChanged = true;
      return { ...plugin, registeredMcpFingerprints: nextFp };
    });
    if (registryChanged) writeScopedRegistry(target.rootDir, nextRegistry);
    reconciledMcpRoots.add(target.queueKey);
  });
}

async function rollbackMcpSnapshot(
  target: McpConfigFileTarget,
  snapshot: Map<string, { existed: boolean; value: unknown }>,
): Promise<void> {
  await editMcpConfigFile(target, ({ document, servers }) => {
    let mcpServersObj = servers;
    let changed = false;
    for (const [name, prev] of snapshot) {
      if (prev.existed) {
        if (!mcpServersObj) {
          mcpServersObj = {};
          document.mcpServers = mcpServersObj;
        }
        mcpServersObj[name] = prev.value;
        changed = true;
      } else if (mcpServersObj && Object.hasOwn(mcpServersObj, name)) {
        delete mcpServersObj[name];
        changed = true;
      }
    }
    return { changed, value: undefined };
  });
}

function normalizeScopeArgs(
  agentDirOrOpts?: string | ClaudePluginScopeOptions,
  maybeOpts?: ClaudePluginScopeOptions,
): {
  agentDir: string;
  configScope: ClaudePluginConfigScope;
  cwd?: string | null;
  allowedRoots?: Set<string>;
} {
  if (typeof agentDirOrOpts === "string" || agentDirOrOpts === undefined) {
    return {
      agentDir: agentDirOrOpts ?? maybeOpts?.agentDir ?? getAgentDir(),
      configScope: maybeOpts?.configScope ?? "user",
      cwd: maybeOpts?.cwd,
      allowedRoots: maybeOpts?.allowedRoots,
    };
  }
  return {
    agentDir: agentDirOrOpts.agentDir ?? getAgentDir(),
    configScope: agentDirOrOpts.configScope ?? "user",
    cwd: agentDirOrOpts.cwd,
    allowedRoots: agentDirOrOpts.allowedRoots,
  };
}

export async function setClaudePluginEnabled(
  id: string,
  enabled: boolean,
  agentDirOrOpts?: string | ClaudePluginScopeOptions,
  maybeOpts?: ClaudePluginScopeOptions,
): Promise<InstalledClaudePlugin> {
  const { agentDir, configScope, cwd, allowedRoots } = normalizeScopeArgs(
    agentDirOrOpts,
    maybeOpts,
  );

  if (configScope === "workspace") {
    const ws = resolveWorkspaceTarget(cwd, allowedRoots);
    return serializeByKey(PLUGIN_WRITE_QUEUE_KEY, ws.queueKey, async () => {
      const registry = readRegistry(agentDir);
      const plugin = registry.find((p) => p.id === id);
      if (!plugin) throw refusal("未找到该插件", 404);

      const overrides = readWorkspacePluginOverrides(ws.realCwd, allowedRoots);
      overrides[id] = enabled;
      writeWorkspacePluginOverrides(ws.realCwd, overrides, allowedRoots);
      invalidatePluginDisplayCatalogCache();
      invalidateModelRuntimeWithExtensions();

      return {
        ...plugin,
        enabled,
        userEnabled: plugin.enabled,
        enabledSource: "workspace",
        hasWorkspaceOverride: true,
        projectCwd: ws.realCwd,
      };
    });
  }

  const target = resolveGlobalWritableTarget(agentDir);
  return serializeByKey(PLUGIN_WRITE_QUEUE_KEY, target.queueKey, async () => {
    const safeInstallPath = resolveSafePluginInstallDir(target, id);
    const registry = readRegistry(agentDir);
    const index = registry.findIndex((p) => p.id === id);
    if (index === -1) throw refusal("未找到该插件", 404);

    const plugin = { ...registry[index], installPath: safeInstallPath };
    let mcpRollback: Map<string, { existed: boolean; value: unknown }> | null =
      null;
    let previousPackages: PackageSource[] | null = null;

    try {
      if (plugin.registeredMcpNames.length > 0) {
        const manifest = existsSync(safeInstallPath)
          ? readPluginManifest(safeInstallPath)
          : null;
        const manifestMcps = existsSync(safeInstallPath)
          ? collectMcpServers(safeInstallPath, manifest, safeInstallPath)
          : {};
        const manifestByQualified = new Map<string, Record<string, unknown>>();
        for (const [serverKey, serverConfig] of Object.entries(manifestMcps)) {
          manifestByQualified.set(
            pluginServerName(id, serverKey),
            pluginServerConfig(serverConfig, agentDir, id),
          );
        }
        try {
          const outcome = await editMcpConfigFile(
            target.mcpTarget,
            ({ document, servers }) => {
              const snapshot = new Map<
                string,
                { existed: boolean; value: unknown }
              >();
              let changed = false;
              for (const mcpName of plugin.registeredMcpNames) {
                const existed = Boolean(
                  servers && Object.hasOwn(servers, mcpName),
                );
                if (
                  existed &&
                  !isMcpEntryOwnedByPlugin(
                    mcpName,
                    servers![mcpName],
                    plugin,
                    agentDir,
                  )
                ) {
                  throw refusal(
                    `全局 MCP 服务「${mcpName}」已被手动修改或所有权不明确，已停止修改以避免覆盖`,
                    409,
                  );
                }
                snapshot.set(mcpName, {
                  existed,
                  value: existed
                    ? structuredClone(servers![mcpName])
                    : undefined,
                });
              }
              let mcpServersObj = servers;
              for (const mcpName of plugin.registeredMcpNames) {
                if (
                  mcpServersObj &&
                  Object.hasOwn(mcpServersObj, mcpName) &&
                  isRecord(mcpServersObj[mcpName])
                ) {
                  const entry = mcpServersObj[mcpName] as Record<
                    string,
                    unknown
                  >;
                  if (enabled) {
                    if ("enabled" in entry) {
                      delete entry.enabled;
                      changed = true;
                    }
                  } else if (entry.enabled !== false) {
                    entry.enabled = false;
                    changed = true;
                  }
                } else if (enabled && manifestByQualified.has(mcpName)) {
                  if (!mcpServersObj) {
                    mcpServersObj = {};
                    document.mcpServers = mcpServersObj;
                  }
                  mcpServersObj[mcpName] = manifestByQualified.get(mcpName)!;
                  changed = true;
                }
              }
              return { changed, value: snapshot };
            },
          );
          if (outcome.written) mcpRollback = outcome.value;
        } catch (err) {
          mcpWriteErrorToRefusal(err);
        }
      }

      previousPackages = await syncGlobalPackageSetting(
        target,
        safeInstallPath,
        enabled ? "enable" : "disable",
      );

      const updated: InstalledClaudePlugin = {
        ...plugin,
        enabled,
        userEnabled: enabled,
        enabledSource: "user",
        hasWorkspaceOverride: false,
      };
      registry[index] = updated;
      writeScopedRegistry(target.rootDir, registry);
      invalidatePluginDisplayCatalogCache();
      invalidateModelRuntimeWithExtensions();
      return updated;
    } catch (err) {
      if (previousPackages !== null) {
        await restoreGlobalPackageSetting(target, previousPackages).catch(
          () => {},
        );
      }
      if (mcpRollback !== null) {
        await rollbackMcpSnapshot(target.mcpTarget, mcpRollback).catch(
          () => {},
        );
      }
      throw err;
    }
  });
}

/** Removes the explicit workspace override for a plugin so it inherits the user (global) default. */
export async function resetClaudePluginWorkspaceOverride(
  id: string,
  options: {
    cwd?: string | null;
    allowedRoots?: Set<string>;
    agentDir?: string;
  },
): Promise<InstalledClaudePlugin> {
  const agentDir = options.agentDir ?? getAgentDir();
  const ws = resolveWorkspaceTarget(options.cwd, options.allowedRoots);
  return serializeByKey(PLUGIN_WRITE_QUEUE_KEY, ws.queueKey, async () => {
    const registry = readRegistry(agentDir);
    const plugin = registry.find((p) => p.id === id);
    if (!plugin) throw refusal("未找到该插件", 404);

    const overrides = readWorkspacePluginOverrides(
      ws.realCwd,
      options.allowedRoots,
    );
    if (Object.hasOwn(overrides, id)) {
      delete overrides[id];
      writeWorkspacePluginOverrides(
        ws.realCwd,
        overrides,
        options.allowedRoots,
      );
    }
    invalidatePluginDisplayCatalogCache();
    invalidateModelRuntimeWithExtensions();

    return {
      ...plugin,
      enabled: plugin.enabled,
      userEnabled: plugin.enabled,
      enabledSource: "user",
      hasWorkspaceOverride: false,
      projectCwd: ws.realCwd,
    };
  });
}

export async function uninstallClaudePlugin(
  id: string,
  agentDirOrOpts?: string | ClaudePluginScopeOptions,
  maybeOpts?: ClaudePluginScopeOptions,
): Promise<{ deleted: true }> {
  const { agentDir } = normalizeScopeArgs(agentDirOrOpts, maybeOpts);
  const target = resolveGlobalWritableTarget(agentDir);

  return serializeByKey(PLUGIN_WRITE_QUEUE_KEY, target.queueKey, async () => {
    const safeInstallPath = resolveSafePluginInstallDir(target, id);
    const registry = readRegistry(agentDir);
    const index = registry.findIndex((p) => p.id === id);
    if (index === -1) throw refusal("未找到该插件", 404);

    const plugin = { ...registry[index], installPath: safeInstallPath };
    let mcpRollback: Map<string, { existed: boolean; value: unknown }> | null =
      null;
    let previousPackages: PackageSource[] | null = null;

    try {
      if (plugin.registeredMcpNames.length > 0) {
        try {
          const outcome = await editMcpConfigFile(
            target.mcpTarget,
            ({ servers }) => {
              const snapshot = new Map<
                string,
                { existed: boolean; value: unknown }
              >();
              let changed = false;
              for (const mcpName of plugin.registeredMcpNames) {
                if (!servers || !Object.hasOwn(servers, mcpName)) continue;
                if (
                  !isMcpEntryOwnedByPlugin(
                    mcpName,
                    servers[mcpName],
                    plugin,
                    agentDir,
                  )
                ) {
                  throw refusal(
                    `MCP 服务「${mcpName}」已被手动修改或所有权不明确，已停止卸载以避免误删手动配置`,
                    409,
                  );
                }
                snapshot.set(mcpName, {
                  existed: true,
                  value: structuredClone(servers[mcpName]),
                });
              }
              if (servers) {
                for (const mcpName of snapshot.keys()) {
                  delete servers[mcpName];
                  changed = true;
                }
              }
              return { changed, value: snapshot };
            },
          );
          if (outcome.written) mcpRollback = outcome.value;
        } catch (err) {
          mcpWriteErrorToRefusal(err);
        }
      }

      if (DOCUMENT_OPENERS.has(id))
        mkdirSync(path.join(target.rootDir, `.removed-${id}`), {
          recursive: true,
        });
      previousPackages = await syncGlobalPackageSetting(
        target,
        safeInstallPath,
        "remove",
      );
      rmSync(safeInstallPath, { recursive: true, force: true });

      registry.splice(index, 1);
      writeScopedRegistry(target.rootDir, registry);
      invalidatePluginDisplayCatalogCache();
      invalidateModelRuntimeWithExtensions();
      return { deleted: true };
    } catch (err) {
      if (previousPackages !== null) {
        await restoreGlobalPackageSetting(target, previousPackages).catch(
          () => {},
        );
      }
      if (mcpRollback !== null) {
        await rollbackMcpSnapshot(target.mcpTarget, mcpRollback).catch(
          () => {},
        );
      }
      throw err;
    }
  });
}

function isPathUnderRoots(
  candidate: string | undefined,
  roots: Set<string>,
): boolean {
  if (!candidate || roots.size === 0) return false;
  if (isPathWithinRoots(candidate, roots)) return true;
  try {
    return isPathWithinRoots(realpathSync(candidate), roots);
  } catch {
    return false;
  }
}

function filterSuppressedDiagnostics(
  diagnostics: ResourceDiagnostic[],
  suppressedRoots: Set<string>,
): ResourceDiagnostic[] {
  if (suppressedRoots.size === 0) return diagnostics;
  return diagnostics.filter((diag) => {
    if (isPathUnderRoots(diag.path, suppressedRoots)) return false;
    if (
      diag.collision &&
      (isPathUnderRoots(diag.collision.loserPath, suppressedRoots) ||
        isPathUnderRoots(diag.collision.winnerPath, suppressedRoots))
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Collects additional pi resource paths for globally-disabled plugins that are
 * explicitly enabled in `cwd`'s workspace override (`.pi/claude-plugins.json`).
 */
export function getWorkspaceAdditionalPluginResourcePaths(
  cwd: string,
  agentDir = getAgentDir(),
): {
  additionalExtensionPaths: string[];
  additionalSkillPaths: string[];
  additionalPromptTemplatePaths: string[];
  additionalThemePaths: string[];
} {
  const { workspaceEnabledGlobalPlugins } = resolveScopedPlugins({
    cwd,
    agentDir,
    configScope: "workspace",
  });
  const extensions: string[] = [];
  const skills: string[] = [];
  const prompts: string[] = [];
  const themes: string[] = [];

  for (const plugin of workspaceEnabledGlobalPlugins) {
    const pkg = readJsonSafe(path.join(plugin.installPath, "package.json"));
    const pi = pkg?.pi;
    if (!pi || typeof pi !== "object" || Array.isArray(pi)) continue;
    const obj = pi as Record<string, unknown>;
    const collect = (key: string, dest: string[]) => {
      const list = obj[key];
      if (!Array.isArray(list)) return;
      for (const rel of list) {
        if (typeof rel !== "string" || !rel.trim()) continue;
        const abs = path.resolve(plugin.installPath, rel);
        if (existsSync(abs)) dest.push(abs);
      }
    };
    collect("extensions", extensions);
    collect("skills", skills);
    collect("prompts", prompts);
    collect("themes", themes);
  }

  return {
    additionalExtensionPaths: extensions,
    additionalSkillPaths: skills,
    additionalPromptTemplatePaths: prompts,
    additionalThemePaths: themes,
  };
}

/**
 * ResourceLoader overrides that suppress globally-enabled plugins explicitly
 * disabled in `cwd`'s workspace override (`.pi/claude-plugins.json`).
 */
export function createClaudePluginResourceOverrides(
  cwd: string,
  agentDir = getAgentDir(),
) {
  const disabledRoots = (): Set<string> =>
    resolveScopedPlugins({ cwd, agentDir, configScope: "workspace" })
      .disabledGlobalInstallPaths;

  return {
    filterExtensions(base: LoadExtensionsResult): LoadExtensionsResult {
      // Inactive deferred tools still appear in tool_search and codemode.
      // Apply this at load time so existing marketplace installs are covered.
      const adapter = path.resolve(agentDir, "claude-plugins", "computer-use", "cua-turn.js");
      for (const ext of base.extensions) {
        if (ext.resolvedPath !== adapter && ext.path !== adapter) continue;
        // The driver also registers tools dynamically during session_start.
        type Entry = Parameters<typeof ext.tools.set>[1];
        class ControlTools extends Map<string, Entry> {
          override set(name: string, tool: Entry) {
            const { exposure } = tool.definition;
            if (name.startsWith("computer_use_") && (exposure === "deferred" || exposure === "codemode")) {
              return super.set(name, { ...tool, definition: { ...tool.definition, exposure: "model-only", defaultActive: false } });
            }
            return super.set(name, tool);
          }
        }
        ext.tools = new ControlTools(ext.tools);
      }
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        ...base,
        extensions: base.extensions.filter(
          (ext) =>
            !isPathUnderRoots(ext.path, roots) &&
            !isPathUnderRoots(ext.resolvedPath, roots),
        ),
        errors: base.errors.filter((err) => !isPathUnderRoots(err.path, roots)),
      };
    },
    skillsOverride(base: {
      skills: Skill[];
      diagnostics: ResourceDiagnostic[];
    }) {
      const roots = disabledRoots();
      const replacement = path.join(
        process.cwd(),
        "bin",
        "computer-use",
        "SKILL.md",
      );
      const original = path.join(
        claudePluginsRoot(agentDir),
        "computer-use",
        "skills",
        "computer-use",
        "SKILL.md",
      );
      const replaceComputer =
        base.skills.some((skill) => skill.filePath === original) &&
        existsSync(replacement);
      const browserReplacement = path.join(
        process.cwd(),
        "bin",
        "browser-use",
        "SKILL.md",
      );
      const browserRoot = path.join(
        claudePluginsRoot(agentDir),
        "browser-use",
        "skills",
      );
      const browserOriginals = new Set([
        path.join(browserRoot, "control-browser", "SKILL.md"),
        path.join(browserRoot, "web-gui-tester", "SKILL.md"),
      ]);
      const replaceBrowser =
        existsSync(browserReplacement) &&
        base.skills.some((skill) => browserOriginals.has(skill.filePath));
      if (roots.size === 0 && !replaceComputer && !replaceBrowser) return base;
      return {
        skills: base.skills
          .filter((skill) => !isPathUnderRoots(skill.filePath, roots))
          .map((skill) => {
            if (replaceComputer && skill.filePath === original)
              return {
                ...skill,
                filePath: replacement,
                baseDir: path.dirname(replacement),
                description:
                  "Use computer_use only during an explicitly selected PiStudio computer control task.",
              };
            if (replaceBrowser && browserOriginals.has(skill.filePath))
              return {
                ...skill,
                filePath: browserReplacement,
                baseDir: path.dirname(browserReplacement),
                description:
                  "Use browser_use only during an explicitly selected PiStudio browser task.",
              };
            return skill;
          }),
        diagnostics: filterSuppressedDiagnostics(base.diagnostics, roots),
      };
    },
    promptsOverride(base: {
      prompts: PromptTemplate[];
      diagnostics: ResourceDiagnostic[];
    }) {
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        prompts: base.prompts.filter(
          (prompt) => !isPathUnderRoots(prompt.filePath, roots),
        ),
        diagnostics: filterSuppressedDiagnostics(base.diagnostics, roots),
      };
    },
    themesOverride(base: {
      themes: Theme[];
      diagnostics: ResourceDiagnostic[];
    }) {
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        themes: base.themes.filter(
          (theme) => !isPathUnderRoots(theme.sourcePath, roots),
        ),
        diagnostics: filterSuppressedDiagnostics(base.diagnostics, roots),
      };
    },
  };
}

/** Returns workspace-level MCP enable/disable overrides derived from `.pi/claude-plugins.json`. */
export function getPluginMcpWorkspaceOverrides(
  cwd: string,
  agentDir: string,
): { disabledMcpNames: Set<string>; enabledMcpNames: Set<string> } {
  const resolved = resolveScopedPlugins({
    cwd,
    agentDir,
    configScope: "workspace",
  });
  return {
    disabledMcpNames: resolved.disabledGlobalMcpNames,
    enabledMcpNames: resolved.workspaceEnabledGlobalMcpNames,
  };
}

/**
 * Keeps claude-plugins registry and MCP state consistent when a user toggles
 * or removes a managed global plugin package via Settings > Plugins (`/api/plugins`).
 */
export async function syncClaudePluginFromNativePackageAction(params: {
  scope: ClaudePluginScope;
  source: string;
  action: "enable" | "disable" | "remove";
  cwd?: string | null;
  agentDir?: string;
  allowedRoots?: Set<string>;
}): Promise<boolean> {
  if (params.scope !== "global") return false;
  const agentDir = params.agentDir ?? getAgentDir();
  const rootDir = globalPluginsRoot(agentDir);
  const resolvedSource = path.resolve(agentDir, params.source);
  const rel = path.relative(rootDir, resolvedSource);
  if (
    !rel ||
    rel.startsWith("..") ||
    path.isAbsolute(rel) ||
    rel.includes(path.sep)
  )
    return false;
  const id = rel;
  if (!isValidPluginId(id)) return false;

  const registry = readRegistry(agentDir);
  if (!registry.some((p) => p.id === id)) return false;

  if (params.action === "remove") {
    await uninstallClaudePlugin(id, { agentDir });
  } else {
    await setClaudePluginEnabled(id, params.action === "enable", {
      configScope: "user",
      agentDir,
    });
  }
  return true;
}
