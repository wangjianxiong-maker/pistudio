import { bundledIcon, bundledPlugins, extractBundledPlugin, unavailableReason } from "./bundled-plugins";
import {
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
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const PLUGIN_WRITE_QUEUE_KEY = Symbol.for("pistudio:claude-plugins-write-queue");

export type ClaudePluginScope = "global" | "project";
/** ZCode two-tier configuration scope: user (global default) or workspace (per-project override). */
export type ClaudePluginConfigScope = "user" | "workspace";

export type ClaudePluginSourceSpec =
  | { type: "bundled"; id: string }
  | { type: "local"; path: string }
  | { type: "zip"; url: string; subdir?: string }
  | { type: "git"; url: string; subdir?: string; ref?: string };

export interface ClaudePluginResourceSummary {
  skills: string[];
  commands: string[];
  mcpServers: string[];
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

export function claudePluginsRoot(agentDir = getAgentDir()): string {
  return globalPluginsRoot(agentDir);
}

export function projectPackageSource(id: string): string {
  return `./claude-plugins/${id}`;
}

function sanitizeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || `plugin-${Date.now()}`;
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

function writeScopedRegistry(rootDir: string, plugins: InstalledClaudePlugin[]): void {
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
  writeFileSync(tmp, JSON.stringify({ version: 1, plugins: persisted }, null, 2) + "\n", "utf8");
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

function resolveWorkspaceTarget(cwd: string | null | undefined, allowedRoots?: Set<string>): { realCwd: string; queueKey: string } {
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

function resolveSafePluginInstallDir(target: WritableGlobalTarget, id: string): string {
  if (!isValidPluginId(id)) {
    throw refusal(`非法的插件 ID：${id}`, 400);
  }
  const installPath = path.join(target.rootDir, id);
  if (isDanglingOrEscapingLink(installPath, new Set<string>([target.rootDir]))) {
    throw refusal(`插件目录「${id}」是失效或越界的符号链接`, 403);
  }
  return installPath;
}

function mcpWriteErrorToRefusal(err: unknown): never {
  if (err instanceof McpConfigWriteError) {
    const status = err.reason === "name-taken" || err.reason === "locked"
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
  if (raw && typeof raw === "object" && typeof (raw as { name?: unknown }).name === "string") {
    return (raw as { name: string }).name.trim();
  }
  return "";
}

/** Read plugin manifest from .claude-plugin / .zcode-plugin / .uwork-plugin if present. */
export function readPluginManifest(pluginDir: string): Record<string, unknown> | null {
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

function collectSkillEntries(pluginDir: string, manifest: Record<string, unknown> | null): { paths: string[]; names: string[] } {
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
  const declaredList = typeof declared === "string" ? [declared] : Array.isArray(declared) ? declared : [];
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
            if (entry.isDirectory() && existsSync(path.join(abs, entry.name, "SKILL.md"))) {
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

function collectCommandEntries(pluginDir: string, manifest: Record<string, unknown> | null): { paths: string[]; names: string[] } {
  const promptRoots = new Set<string>();
  for (const relCandidate of ["commands", ".claude/commands"]) {
    const absCandidate = path.join(pluginDir, relCandidate);
    if (existsSync(absCandidate) && statSync(absCandidate).isDirectory()) {
      promptRoots.add(relCandidate);
    }
  }
  const declared = manifest?.commands;
  const declaredList = typeof declared === "string" ? [declared] : Array.isArray(declared) ? declared : [];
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
      rec.mcpServers && typeof rec.mcpServers === "object" && !Array.isArray(rec.mcpServers)
        ? (rec.mcpServers as Record<string, unknown>)
        : rec;
    for (const [name, cfg] of Object.entries(servers)) {
      if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
        const entry = cfg as Record<string, unknown>;
        if (typeof entry.command === "string" || typeof entry.url === "string") {
          result[name] = replacePluginRootVars(entry, rootPathForVars) as Record<string, unknown>;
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
    existing.pi && typeof existing.pi === "object" && !Array.isArray(existing.pi)
      ? (existing.pi as Record<string, unknown>)
      : {};

  const nextPi: Record<string, unknown> = {
    ...existingPi,
    ...(skills.paths.length > 0 ? { skills: skills.paths.map((p) => (p.startsWith("./") ? p : `./${p}`)) } : {}),
    ...(commands.paths.length > 0 ? { prompts: commands.paths.map((p) => (p.startsWith("./") ? p : `./${p}`)) } : {}),
  };

  const nextPkg = {
    ...existing,
    name: typeof existing.name === "string" ? existing.name : `pi-claude-plugin-${pluginId}`,
    version: typeof existing.version === "string" ? existing.version : (typeof manifest?.version === "string" ? manifest.version : "1.0.0"),
    description: typeof existing.description === "string" ? existing.description : (typeof manifest?.description === "string" ? manifest.description : ""),
    keywords: Array.isArray(existing.keywords)
      ? Array.from(new Set([...existing.keywords, "pi-package", "claude-plugin"]))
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
  const settingsManager = SettingsManager.create(process.cwd(), target.agentDir);
  const current = settingsManager.getGlobalSettings().packages ?? [];
  const matchSources = new Set<string>([installPath, path.resolve(installPath)]);
  const matches = (entry: PackageSource) => {
    const src = typeof entry === "string" ? entry : entry.source;
    return matchSources.has(src);
  };

  const effectiveMode = mode === "enable" && !hasPiPackageResources(installPath) ? "remove" : mode;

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

async function restoreGlobalPackageSetting(target: WritableGlobalTarget, previous: PackageSource[]): Promise<void> {
  const settingsManager = SettingsManager.create(process.cwd(), target.agentDir);
  settingsManager.setPackages(previous);
  await settingsManager.flush();
}

const IWORK_OFFICIAL_MARKETPLACE_URL = "https://cdn-zcode.z.ai/zcode/official-plugin/marketplace.json";
const IWORK_CACHE_TTL_MS = 15 * 60 * 1000;

let cachedIWorkMarketplace: { fetchedAt: number; data: Record<string, unknown> } | null = null;

function iworkCacheFilePath(agentDir = getAgentDir()): string {
  return path.join(claudePluginsRoot(agentDir), "iwork-marketplace-cache.json");
}

function pickZhOrDefault(i18n: unknown, fallback: string): string {
  if (i18n && typeof i18n === "object" && !Array.isArray(i18n)) {
    const rec = i18n as Record<string, unknown>;
    if (typeof rec["zh-CN"] === "string" && rec["zh-CN"].trim()) return rec["zh-CN"].trim();
    if (typeof rec.zh === "string" && rec.zh.trim()) return rec.zh.trim();
    if (typeof rec.en === "string" && rec.en.trim()) return rec.en.trim();
  }
  return fallback;
}

async function fetchIWorkMarketplace(agentDir = getAgentDir(), forceRefresh = false): Promise<Record<string, unknown> | null> {
  const now = Date.now();
  if (!forceRefresh && cachedIWorkMarketplace && now - cachedIWorkMarketplace.fetchedAt < IWORK_CACHE_TTL_MS) {
    return cachedIWorkMarketplace.data;
  }

  const cacheFile = iworkCacheFilePath(agentDir);
  if (!forceRefresh && existsSync(cacheFile)) {
    try {
      const stat = statSync(cacheFile);
      if (now - stat.mtimeMs < IWORK_CACHE_TTL_MS) {
        const disk = readJsonSafe(cacheFile);
        if (disk) {
          cachedIWorkMarketplace = { fetchedAt: stat.mtimeMs, data: disk };
          return disk;
        }
      }
    } catch {
      // Fall through to network fetch
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(IWORK_OFFICIAL_MARKETPLACE_URL, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as unknown;
      if (json && typeof json === "object" && !Array.isArray(json)) {
        const data = json as Record<string, unknown>;
        cachedIWorkMarketplace = { fetchedAt: now, data };
        try {
          mkdirSync(path.dirname(cacheFile), { recursive: true });
          writeFileSync(cacheFile, JSON.stringify(data), "utf8");
        } catch {
          // Cache write failure is non-fatal
        }
        return data;
      }
    }
  } catch {
    // Offline or timeout: fall back to stale disk cache if any
  }

  return readJsonSafe(cacheFile);
}

function parseIWorkMarketplaceEntries(
  marketJson: Record<string, unknown> | null,
  installedById: Map<string, InstalledClaudePlugin>,
): MarketplacePluginEntry[] {
  if (!marketJson || !Array.isArray(marketJson.plugins)) return [];
  const marketId = typeof marketJson.name === "string" ? marketJson.name : "zcode-plugins-official";
  const entries: MarketplacePluginEntry[] = [];

  for (const rawPlugin of marketJson.plugins) {
    if (!rawPlugin || typeof rawPlugin !== "object") continue;
    const p = rawPlugin as Record<string, unknown>;
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (!name) continue;
    const id = sanitizeId(name);

    let source: ClaudePluginSourceSpec | null = null;
    if (p.source && typeof p.source === "object") {
      const src = p.source as Record<string, unknown>;
      if (src.type === "zip" && typeof src.url === "string") {
        source = {
          type: "zip",
          url: src.url,
          subdir: typeof src.path === "string" ? src.path : undefined,
        };
      } else if (typeof src.url === "string") {
        source = {
          type: src.url.endsWith(".zip") ? "zip" : "git",
          url: src.url,
          subdir: typeof src.path === "string" ? src.path : undefined,
          ref: typeof src.ref === "string" ? src.ref : undefined,
        };
      }
    }
    if (!source) continue;

    const fallbackName = typeof p.displayName === "string" && p.displayName.trim() ? p.displayName.trim() : name;
    const fallbackDesc = typeof p.description === "string" ? p.description.trim() : "";
    const existing = installedById.get(id);
    const componentTypes = Array.isArray(p.componentTypes)
      ? p.componentTypes.filter((c): c is string => typeof c === "string")
      : undefined;
    const keywords = Array.isArray(p.keywords)
      ? p.keywords.filter((k): k is string => typeof k === "string")
      : undefined;
    const examplePromptsI18n =
      p.examplePrompts_i18n && typeof p.examplePrompts_i18n === "object" && !Array.isArray(p.examplePrompts_i18n)
        ? (p.examplePrompts_i18n as Record<string, unknown>)
        : null;
    const rawPrompts =
      (Array.isArray(examplePromptsI18n?.["zh-CN"]) ? examplePromptsI18n["zh-CN"] : null) ??
      (Array.isArray(examplePromptsI18n?.en) ? examplePromptsI18n.en : null) ??
      (Array.isArray(p.examplePrompts) ? p.examplePrompts : null);
    const examplePrompts = rawPrompts
      ? rawPrompts.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : undefined;

    const localized = localizePluginMeta(
      id,
      pickZhOrDefault(p.displayName_i18n, fallbackName),
      pickZhOrDefault(p.description_i18n, fallbackDesc),
    );

    entries.push({
      id,
      name,
      displayName: localized.displayName,
      description: localized.description,
      version: typeof p.version === "string" ? p.version : undefined,
      author: readAuthor(p.author) || "iWork",
      category: typeof p.category === "string" && p.category.trim() ? p.category.trim() : "general",
      marketplace: marketId,
      origin: "iwork",
      icon: typeof p.icon === "string" && p.icon.trim() ? p.icon.trim() : undefined,
      heroImage: typeof p.heroImage === "string" && p.heroImage.trim() ? p.heroImage.trim() : undefined,
      examplePrompts,
      keywords,
      componentTypes,
      homepage: typeof p.homepage === "string" ? p.homepage : undefined,
      source,
      localReady: false,
      installed: Boolean(existing),
      enabled: existing?.enabled ?? false,
    });
  }
  return entries;
}

/** Discover Claude / iWork plugins from local ~/.claude/plugins/marketplaces & cache. */
export function discoverMarketplacePlugins(home = homedir(), installed: InstalledClaudePlugin[] = []): {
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
    for (const dirEntry of readdirSync(marketplacesDir, { withFileTypes: true })) {
      if (!dirEntry.isDirectory()) continue;
      const marketRoot = path.join(marketplacesDir, dirEntry.name);
      const marketJson = readJsonSafe(path.join(marketRoot, ".claude-plugin", "marketplace.json"));
      if (!marketJson || !Array.isArray(marketJson.plugins)) continue;
      const marketId = typeof marketJson.name === "string" ? marketJson.name : dirEntry.name;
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
          typeof p.displayName === "string" && p.displayName.trim() ? p.displayName.trim() : name,
          typeof p.description === "string" ? p.description.trim() : "",
        );
        entries.push({
          id,
          name,
          displayName: localized.displayName,
          description: localized.description,
          version: typeof p.version === "string" ? p.version : undefined,
          author: readAuthor(p.author),
          category: typeof p.category === "string" && p.category.trim() ? p.category.trim() : "general",
          marketplace: marketId,
          origin: "claude",
          keywords: Array.isArray(p.keywords) ? p.keywords.filter((k): k is string => typeof k === "string") : undefined,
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
      for (const pluginEntry of readdirSync(marketPath, { withFileTypes: true })) {
        if (!pluginEntry.isDirectory()) continue;
        const pluginBase = path.join(marketPath, pluginEntry.name);
        const versions = readdirSync(pluginBase, { withFileTypes: true })
          .filter((v) => v.isDirectory())
          .map((v) => v.name)
          .sort()
          .reverse();
        const latestDir = versions[0] ? path.join(pluginBase, versions[0]) : pluginBase;
        const manifest = readPluginManifest(latestDir);
        if (!manifest) continue;
        const name = typeof manifest.name === "string" ? manifest.name : pluginEntry.name;
        const id = sanitizeId(name);
        if (seenIds.has(id)) {
          // Upgrade existing marketplace entry to localReady since it's already cached locally!
          const idx = entries.findIndex((e) => e.id === id);
          if (idx !== -1 && !entries[idx].localReady) {
            entries[idx] = {
              ...entries[idx],
              source: { type: "local", path: latestDir },
              localReady: true,
              version: typeof manifest.version === "string" ? manifest.version : entries[idx].version,
            };
          }
          continue;
        }
        seenIds.add(id);
        cacheCount++;
        const existing = installedById.get(id);
        const localized = localizePluginMeta(
          id,
          typeof manifest.displayName === "string" ? manifest.displayName : name,
          typeof manifest.description === "string" ? manifest.description : "",
        );
        entries.push({
          id,
          name,
          displayName: localized.displayName,
          description: localized.description,
          version: typeof manifest.version === "string" ? manifest.version : versions[0],
          author: readAuthor(manifest.author),
          category: "cached",
          marketplace: "local-cache",
          origin: "claude",
          homepage: typeof manifest.homepage === "string" ? manifest.homepage : undefined,
          source: { type: "local", path: latestDir },
          localReady: true,
          installed: Boolean(existing),
          enabled: existing?.enabled ?? false,
        });
      }
    }
    if (cacheCount > 0) {
      marketplaceCounts.set("local-cache", { name: "本机已缓存", count: cacheCount });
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

export function listClaudePluginsOverview(
  agentDir = getAgentDir(),
  home = homedir(),
  options: { cwd?: string | null; configScope?: ClaudePluginConfigScope; allowedRoots?: Set<string> } = {},
): ClaudePluginsOverview {
  const trimmedCwd = typeof options.cwd === "string" && options.cwd.trim() ? options.cwd.trim() : null;
  const configScope: ClaudePluginConfigScope = options.configScope ?? (trimmedCwd ? "workspace" : "user");
  const resolved = resolveScopedPlugins({
    cwd: configScope === "workspace" ? trimmedCwd : null,
    agentDir,
    configScope,
    allowedRoots: options.allowedRoots,
  });
  const { entries, marketplaces } = discoverMarketplacePlugins(home, resolved.effectiveInstalled);
  return {
    installed: resolved.effectiveInstalled,
    configScope,
    cwd: trimmedCwd ? normalizePluginProjectCwd(trimmedCwd) : null,
    marketplace: entries,
    marketplaces,
  };
}

const ZCODE_ICON_ASSETS_BASE_URL = "https://cdn-zcode.z.ai/zcode/official-plugin/assets/";

function loadZCodeIconSourceMap(home: string): Map<string, string> {
  const iconMap = new Map<string, string>();
  const file = path.join(home, ".zcode", "cli", "plugins", "icon-sources.json");
  if (!existsSync(file)) return iconMap;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return iconMap;
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as { name?: unknown; icon?: unknown };
      if (typeof e.name === "string" && typeof e.icon === "string" && e.name.trim() && e.icon.trim()) {
        const rawIcon = e.icon.trim();
        const url = /^https?:\/\//i.test(rawIcon) ? rawIcon : ZCODE_ICON_ASSETS_BASE_URL + rawIcon.replace(/^\/+/, "");
        iconMap.set(e.name.trim(), url);
      }
    }
  } catch {
    // ignore
  }
  return iconMap;
}

function parseZCodeBundledEntries(
  home: string,
  installedById: Map<string, InstalledClaudePlugin>,
  iconMap: Map<string, string>,
): MarketplacePluginEntry[] {
  const bundledFile = path.join(
    home,
    ".zcode",
    "cli",
    "plugins",
    "marketplaces",
    "zcode-plugins-official",
    "bundled-marketplace.json",
  );
  const raw = readJsonSafe(bundledFile);
  if (!raw) return [];
  const manifest = raw.manifest && typeof raw.manifest === "object" && !Array.isArray(raw.manifest)
    ? (raw.manifest as Record<string, unknown>)
    : raw;
  const plugins = Array.isArray(manifest.plugins) ? manifest.plugins : [];
  const entries: MarketplacePluginEntry[] = [];
  // Match ZCode plugin-store-visibility.ts: hide internal runtime/retired entries
  const HIDDEN_INTERNAL_NAMES = new Set(["node-repl-host", "restore-legacy-sessions"]);
  for (const item of plugins) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (!name || HIDDEN_INTERNAL_NAMES.has(name)) continue;
    const cachePath = typeof p.cachePath === "string" ? p.cachePath.trim() : "";
    if (!cachePath || !existsSync(cachePath)) continue;
    const id = sanitizeId(name);
    const existing = installedById.get(id);
    const displayNameI18n =
      p.displayName_i18n && typeof p.displayName_i18n === "object" && !Array.isArray(p.displayName_i18n)
        ? (p.displayName_i18n as Record<string, unknown>)
        : null;
    const descI18n =
      p.description_i18n && typeof p.description_i18n === "object" && !Array.isArray(p.description_i18n)
        ? (p.description_i18n as Record<string, unknown>)
        : null;
    const fallbackName = typeof p.displayName === "string" && p.displayName.trim() ? p.displayName.trim() : name;
    const fallbackDesc = typeof p.description === "string" ? p.description.trim() : "";
    const zhName = typeof displayNameI18n?.["zh-CN"] === "string" ? (displayNameI18n["zh-CN"] as string).trim() : "";
    const zhDesc = typeof descI18n?.["zh-CN"] === "string" ? (descI18n["zh-CN"] as string).trim() : "";
    const componentTypes = Array.isArray(p.componentTypes)
      ? p.componentTypes.filter((c): c is string => typeof c === "string")
      : undefined;
    const keywords = Array.isArray(p.keywords)
      ? p.keywords.filter((k): k is string => typeof k === "string")
      : undefined;
    const examplePromptsI18n =
      p.examplePrompts_i18n && typeof p.examplePrompts_i18n === "object" && !Array.isArray(p.examplePrompts_i18n)
        ? (p.examplePrompts_i18n as Record<string, unknown>)
        : null;
    const rawPrompts =
      Array.isArray(examplePromptsI18n?.["zh-CN"])
        ? examplePromptsI18n["zh-CN"]
        : Array.isArray(p.examplePrompts)
          ? p.examplePrompts
          : [];
    const examplePrompts = rawPrompts.filter((s): s is string => typeof s === "string" && s.trim().length > 0);

    entries.push({
      id,
      name,
      displayName: zhName || fallbackName,
      description: zhDesc || fallbackDesc,
      version: typeof p.version === "string" ? p.version : undefined,
      author: readAuthor(p.author) || "Z.ai",
      category: typeof p.category === "string" && p.category.trim() ? p.category.trim() : "other",
      marketplace: "zcode-plugins-official",
      origin: "iwork",
      icon: iconMap.get(name) || (typeof p.icon === "string" && p.icon.trim() ? p.icon.trim() : undefined),
      heroImage: typeof p.heroImage === "string" && p.heroImage.trim() ? p.heroImage.trim() : undefined,
      examplePrompts: examplePrompts.length > 0 ? examplePrompts : undefined,
      keywords,
      componentTypes,
      homepage: typeof p.homepage === "string" ? p.homepage : undefined,
      source: { type: "local", path: cachePath },
      localReady: true,
      installed: Boolean(existing),
      enabled: existing?.enabled ?? false,
    });
  }
  return entries;
}

export async function listAllPluginsOverview(
  agentDir = getAgentDir(),
  home = homedir(),
  forceRefresh = false,
  options: { cwd?: string | null; configScope?: ClaudePluginConfigScope; allowedRoots?: Set<string> } = {},
): Promise<ClaudePluginsOverview> {
  const trimmedCwd = typeof options.cwd === "string" && options.cwd.trim() ? options.cwd.trim() : null;
  const configScope: ClaudePluginConfigScope = options.configScope ?? (trimmedCwd ? "workspace" : "user");
  const resolved = resolveScopedPlugins({
    cwd: configScope === "workspace" ? trimmedCwd : null,
    agentDir,
    configScope,
    allowedRoots: options.allowedRoots,
  });
  const installed = resolved.effectiveInstalled;
  const installedById = new Map(installed.map((p) => [p.id, p]));
  const iconMap = loadZCodeIconSourceMap(home);
  const [iworkJson, bundledEntries] = await Promise.all([
    forceRefresh ? fetchIWorkMarketplace(agentDir, true) : cachedIWorkMarketplace?.data ?? readJsonSafe(iworkCacheFilePath(agentDir)),
    Promise.resolve(parseZCodeBundledEntries(home, installedById, iconMap)),
  ]);

  const cdnEntries = parseIWorkMarketplaceEntries(iworkJson, installedById).map((entry) => ({
    ...entry,
    icon: entry.icon || iconMap.get(entry.name),
  }));
  const builtins: MarketplacePluginEntry[] = Array.from(bundledPlugins.values(), entry => ({
    id: entry.id, name: entry.name, displayName: entry.displayName,
    description: [entry.description, entry.requirements].filter(Boolean).join(" · "),
    author: entry.author, version: entry.version, category: entry.category,
    componentTypes: entry.componentTypes, keywords: entry.keywords, homepage: entry.homepage,
    icon: bundledIcon(entry.id), marketplace: "pistudio", origin: "iwork",
    source: { type: "bundled", id: entry.id }, localReady: true,
    installed: false, enabled: false, unavailableReason: unavailableReason(entry.id),
    onDemand: ["documents", "spreadsheets", "presentations", "pdf"].includes(entry.id)
      && !installedById.has(entry.id) && resolved.workspaceOverrides[entry.id] !== false
      && !existsSync(path.join(globalPluginsRoot(agentDir), `.removed-${entry.id}`)),
  }));
  const seenIds = new Set<string>();
  const mergedEntries: MarketplacePluginEntry[] = [];
  for (const entry of [...builtins, ...bundledEntries, ...cdnEntries]) {
    if (seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    const existing = installedById.get(entry.id);
    mergedEntries.push({
      ...entry,
      installed: Boolean(existing),
      enabled: existing?.enabled ?? false,
    });
  }

  const marketplaces: Array<{ id: string; name: string; count: number }> = [];
  if (mergedEntries.length > 0) {
    marketplaces.push({ id: "zcode-plugins-official", name: "公开插件市场", count: mergedEntries.length });
  }

  return {
    installed,
    configScope,
    cwd: trimmedCwd ? normalizePluginProjectCwd(trimmedCwd) : null,
    marketplace: mergedEntries,
    marketplaces,
  };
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

function locateExtractedPluginRoot(extractDir: string, preferredSubdir?: string): string {
  const isPluginRoot = (dir: string) =>
    Boolean(readPluginManifest(dir)) ||
    existsSync(path.join(dir, "skills")) ||
    existsSync(path.join(dir, "commands")) ||
    existsSync(path.join(dir, ".mcp.json"));

  if (preferredSubdir) {
    const candidate = path.join(extractDir, preferredSubdir);
    if (existsSync(candidate) && statSync(candidate).isDirectory() && isPluginRoot(candidate)) {
      return candidate;
    }
  }
  if (isPluginRoot(extractDir)) return extractDir;

  // Check one level down (common for zip archives with a single wrapper directory)
  const children = readdirSync(extractDir, { withFileTypes: true }).filter(
    (d) => d.isDirectory() && !d.name.startsWith("__MACOSX") && !d.name.startsWith("."),
  );
  for (const child of children) {
    const childPath = path.join(extractDir, child.name);
    if (isPluginRoot(childPath)) return childPath;
  }
  return children.length === 1 ? path.join(extractDir, children[0].name) : extractDir;
}

async function extractZipToTemp(zipFilePath: string, tempRoot: string, preferredSubdir?: string): Promise<string> {
  const extractDir = path.join(tempRoot, "extracted");
  mkdirSync(extractDir, { recursive: true });
  try {
    await execFileAsync("unzip", ["-q", "-o", zipFilePath, "-d", extractDir], { timeout: 60_000 });
  } catch (err) {
    throw refusal(`解压插件包失败：${errorMessage(err)}`, 400);
  }
  return locateExtractedPluginRoot(extractDir, preferredSubdir);
}

export async function installClaudePlugin(
  input: InstallClaudePluginInput,
  agentDir = getAgentDir(),
): Promise<InstalledClaudePlugin> {
  let tempDir: string | null = null;
  try {
    let sourceDir: string;
    let sourceLabel: string;

    if (input.source.type === "bundled") {
      const id = input.source.id;
      if (!bundledPlugins.has(id) || (input.id && input.id !== id)) throw refusal("内置插件标识无效", 400);
      const reason = unavailableReason(id);
      if (reason) throw refusal(reason, 400);
      tempDir = mkdtempSync(path.join(tmpdir(), "pistudio-builtin-"));
      sourceDir = tempDir;
      const entry = await extractBundledPlugin(id, sourceDir);
      input = { ...entry, id, source: input.source, marketplace: "pistudio", icon: bundledIcon(id) };
      sourceLabel = `builtin:${id}@${entry.version}`;
    } else if (input.source.type === "local") {
      const localTarget = expandHome(input.source.path);
      if (!existsSync(localTarget)) {
        throw refusal(`插件路径不存在：${localTarget}`, 400);
      }
      if (statSync(localTarget).isFile() && localTarget.toLowerCase().endsWith(".zip")) {
        tempDir = mkdtempSync(path.join(tmpdir(), "pi-claude-zip-"));
        sourceDir = await extractZipToTemp(localTarget, tempDir);
      } else if (statSync(localTarget).isDirectory()) {
        sourceDir = localTarget;
      } else {
        throw refusal(`请提供插件文件夹或 .zip 压缩包路径：${localTarget}`, 400);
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
      sourceDir = input.source.subdir ? path.join(tempDir, input.source.subdir) : tempDir;
      if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
        throw refusal(`仓库中未找到子目录：${input.source.subdir ?? ""}`, 400);
      }
      sourceLabel = input.source.subdir ? `${gitUrl}#${input.source.subdir}` : gitUrl;
    }

    const manifest = readPluginManifest(sourceDir);
    const hasSkills = existsSync(path.join(sourceDir, "skills"));
    const hasCommands = existsSync(path.join(sourceDir, "commands"));
    const hasMcp = existsSync(path.join(sourceDir, ".mcp.json"));
    if (!manifest && !hasSkills && !hasCommands && !hasMcp) {
      throw refusal("该目录不是有效的 Claude / iWork 插件（未找到 plugin.json、skills/、commands/ 或 .mcp.json）", 400);
    }

    const rawName =
      input.name?.trim() ||
      (typeof manifest?.name === "string" ? manifest.name.trim() : "") ||
      path.basename(sourceDir);
    const id = sanitizeId(input.id?.trim() || rawName);
    const target = resolveGlobalWritableTarget(agentDir);

    return await serializeByKey(PLUGIN_WRITE_QUEUE_KEY, target.queueKey, async () => {
      const installPath = resolveSafePluginInstallDir(target, id);
      const registry = readRegistry(agentDir);
      const previous = registry.find((p) => p.id === id);
      if (!previous && input.source.type === "bundled" && existsSync(installPath)) {
        throw refusal("已有同名插件目录，请先检查本地文件", 409);
      }
      if (previous && input.source.type === "bundled") {
        if (previous.sourceLabel === sourceLabel && existsSync(previous.installPath)) return previous;
        if (!previous.sourceLabel?.startsWith(`builtin:${id}@`) || !previous.enabled) {
          throw refusal("请先处理已有插件或已停用的版本", 409);
        }
      }

      mkdirSync(target.rootDir, { recursive: true });
      const stagingDir = path.join(target.rootDir, `.staging-${id}-${process.pid}-${Date.now()}`);
      const backupDir = path.join(target.rootDir, `.backup-${id}-${process.pid}-${Date.now()}`);
      let movedOldToBackup = false;
      let movedStagingToInstall = false;
      let mcpRollback: Map<string, { existed: boolean; value: unknown }> | null = null;
      let previousPackages: PackageSource[] | null = null;

      try {
        mkdirSync(stagingDir, { recursive: true });
        cpSync(sourceDir, stagingDir, {
          recursive: true,
          filter: (src) => path.basename(src) !== ".git",
        });

        const installedManifest = readPluginManifest(stagingDir);
        const { skills, commands } = writePiBridgeManifest(stagingDir, id, installedManifest);
        const mcpServers = collectMcpServers(stagingDir, installedManifest, installPath);
        const desiredMcpEntries: Array<{ name: string; config: Record<string, unknown>; fingerprint: string }> = [];
        for (const [serverKey, serverConfig] of Object.entries(mcpServers)) {
          const qualifiedName = pluginServerName(id, serverKey);
          const cfg = pluginServerConfig(serverConfig, agentDir, id);
          desiredMcpEntries.push({
            name: qualifiedName,
            config: cfg,
            fingerprint: pluginMcpEntryFingerprint(cfg),
          });
        }

        const previousOwnedNames = new Set(previous?.registeredMcpNames ?? []);
        const desiredNames = new Set(desiredMcpEntries.map((entry) => entry.name));
        const affectedNames = new Set([...previousOwnedNames, ...desiredNames]);

        if (affectedNames.size > 0) {
          try {
            const outcome = await editMcpConfigFile(target.mcpTarget, ({ document, servers }) => {
              const snapshot = new Map<string, { existed: boolean; value: unknown }>();
              for (const name of affectedNames) {
                const existed = Boolean(servers && Object.hasOwn(servers, name));
                snapshot.set(name, { existed, value: existed ? structuredClone(servers![name]) : undefined });
              }

              for (const name of previousOwnedNames) {
                if (servers && Object.hasOwn(servers, name)) {
                  if (!isMcpEntryOwnedByPlugin(name, servers[name], previous!, target.agentDir)) {
                    throw refusal(`MCP 服务「${name}」已被手动修改或所有权不明确，已停止写入以避免覆盖`, 409);
                  }
                }
              }
              for (const entry of desiredMcpEntries) {
                if (!previousOwnedNames.has(entry.name) && servers && Object.hasOwn(servers, entry.name)) {
                  throw refusal(`MCP 服务名「${entry.name}」已被手动配置或其他插件占用，请先处理冲突`, 409);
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
                  if (!desiredNames.has(oldName) && Object.hasOwn(mcpServersObj, oldName)) {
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
            });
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

        previousPackages = await syncGlobalPackageSetting(target, installPath, "enable");

        const registeredMcpNames = desiredMcpEntries.map((entry) => entry.name);
        const registeredMcpFingerprints = Object.fromEntries(
          desiredMcpEntries.map((entry) => [entry.name, entry.fingerprint]),
        );

        const record: InstalledClaudePlugin = {
          id,
          name: rawName,
          displayName:
            input.displayName?.trim() ||
            (typeof installedManifest?.displayName === "string" ? installedManifest.displayName.trim() : "") ||
            rawName,
          description:
            input.description?.trim() ||
            (typeof installedManifest?.description === "string" ? installedManifest.description.trim() : ""),
          version:
            input.version?.trim() ||
            (typeof installedManifest?.version === "string" ? installedManifest.version.trim() : "1.0.0"),
          author: input.author?.trim() || readAuthor(installedManifest?.author) || "Community",
          category: input.category?.trim() || "imported",
          marketplace:
            input.marketplace?.trim()
            || (input.source.type === "local" ? "local-import" : input.source.type === "zip" ? "zcode-plugins-official" : "git-import"),
          icon: input.icon,
          homepage:
            input.homepage ||
            (typeof installedManifest?.homepage === "string" ? installedManifest.homepage : undefined),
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
          ...(Object.keys(registeredMcpFingerprints).length > 0 ? { registeredMcpFingerprints } : {}),
          scope: "global",
        };

        const nextRegistry = [record, ...registry.filter((p) => p.id !== id)];
        writeScopedRegistry(target.rootDir, nextRegistry);
        if (movedOldToBackup) rmSync(backupDir, { recursive: true, force: true });
        invalidatePluginDisplayCatalogCache();
        invalidateModelRuntimeWithExtensions();
        return record;
      } catch (err) {
        if (previousPackages !== null) {
          await restoreGlobalPackageSetting(target, previousPackages).catch(() => {});
        }
        if (mcpRollback !== null) {
          await rollbackMcpSnapshot(target.mcpTarget, mcpRollback).catch(() => {});
        }
        if (movedStagingToInstall) {
          rmSync(installPath, { recursive: true, force: true });
        }
        if (movedOldToBackup && existsSync(backupDir)) {
          try { renameSync(backupDir, installPath); } catch { /* ignore */ }
        }
        rmSync(stagingDir, { recursive: true, force: true });
        rmSync(backupDir, { recursive: true, force: true });
        throw err;
      }
    });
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
  const existingFp = pluginMcpEntryFingerprint(existingEntry);
  const storedFp = plugin.registeredMcpFingerprints?.[name];
  if (storedFp) return existingFp === storedFp;

  // Legacy global record without stored fingerprints: verify against installed manifest.
  if (existsSync(plugin.installPath)) {
    const manifest = readPluginManifest(plugin.installPath);
    const mcpServers = collectMcpServers(plugin.installPath, manifest, plugin.installPath);
    for (const [serverKey, serverConfig] of Object.entries(mcpServers)) {
      if (pluginServerName(plugin.id, serverKey) === name) {
        const expected = pluginServerConfig(serverConfig, agentDir, plugin.id, plugin.projectCwd);
        if (pluginMcpEntryFingerprint(expected) === existingFp) return true;
      }
    }
  }
  const serialized = JSON.stringify(existingEntry);
  return serialized.includes(plugin.installPath);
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
): { agentDir: string; configScope: ClaudePluginConfigScope; cwd?: string | null; allowedRoots?: Set<string> } {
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
  const { agentDir, configScope, cwd, allowedRoots } = normalizeScopeArgs(agentDirOrOpts, maybeOpts);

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
    let mcpRollback: Map<string, { existed: boolean; value: unknown }> | null = null;
    let previousPackages: PackageSource[] | null = null;

    try {
      if (plugin.registeredMcpNames.length > 0) {
        const manifest = existsSync(safeInstallPath) ? readPluginManifest(safeInstallPath) : null;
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
          const outcome = await editMcpConfigFile(target.mcpTarget, ({ document, servers }) => {
            const snapshot = new Map<string, { existed: boolean; value: unknown }>();
            let changed = false;
            for (const mcpName of plugin.registeredMcpNames) {
              const existed = Boolean(servers && Object.hasOwn(servers, mcpName));
              if (existed && !isMcpEntryOwnedByPlugin(mcpName, servers![mcpName], plugin, agentDir)) {
                throw refusal(`全局 MCP 服务「${mcpName}」已被手动修改或所有权不明确，已停止修改以避免覆盖`, 409);
              }
              snapshot.set(mcpName, { existed, value: existed ? structuredClone(servers![mcpName]) : undefined });
            }
            let mcpServersObj = servers;
            for (const mcpName of plugin.registeredMcpNames) {
              if (mcpServersObj && Object.hasOwn(mcpServersObj, mcpName) && isRecord(mcpServersObj[mcpName])) {
                const entry = mcpServersObj[mcpName] as Record<string, unknown>;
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
          });
          if (outcome.written) mcpRollback = outcome.value;
        } catch (err) {
          mcpWriteErrorToRefusal(err);
        }
      }

      previousPackages = await syncGlobalPackageSetting(target, safeInstallPath, enabled ? "enable" : "disable");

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
        await restoreGlobalPackageSetting(target, previousPackages).catch(() => {});
      }
      if (mcpRollback !== null) {
        await rollbackMcpSnapshot(target.mcpTarget, mcpRollback).catch(() => {});
      }
      throw err;
    }
  });
}

/** Removes the explicit workspace override for a plugin so it inherits the user (global) default. */
export async function resetClaudePluginWorkspaceOverride(
  id: string,
  options: { cwd?: string | null; allowedRoots?: Set<string>; agentDir?: string },
): Promise<InstalledClaudePlugin> {
  const agentDir = options.agentDir ?? getAgentDir();
  const ws = resolveWorkspaceTarget(options.cwd, options.allowedRoots);
  return serializeByKey(PLUGIN_WRITE_QUEUE_KEY, ws.queueKey, async () => {
    const registry = readRegistry(agentDir);
    const plugin = registry.find((p) => p.id === id);
    if (!plugin) throw refusal("未找到该插件", 404);

    const overrides = readWorkspacePluginOverrides(ws.realCwd, options.allowedRoots);
    if (Object.hasOwn(overrides, id)) {
      delete overrides[id];
      writeWorkspacePluginOverrides(ws.realCwd, overrides, options.allowedRoots);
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
    let mcpRollback: Map<string, { existed: boolean; value: unknown }> | null = null;
    let previousPackages: PackageSource[] | null = null;

    try {
      if (plugin.registeredMcpNames.length > 0) {
        try {
          const outcome = await editMcpConfigFile(target.mcpTarget, ({ servers }) => {
            const snapshot = new Map<string, { existed: boolean; value: unknown }>();
            let changed = false;
            for (const mcpName of plugin.registeredMcpNames) {
              if (!servers || !Object.hasOwn(servers, mcpName)) continue;
              if (!isMcpEntryOwnedByPlugin(mcpName, servers[mcpName], plugin, agentDir)) {
                throw refusal(`MCP 服务「${mcpName}」已被手动修改或所有权不明确，已停止卸载以避免误删手动配置`, 409);
              }
              snapshot.set(mcpName, { existed: true, value: structuredClone(servers[mcpName]) });
            }
            if (servers) {
              for (const mcpName of snapshot.keys()) {
                delete servers[mcpName];
                changed = true;
              }
            }
            return { changed, value: snapshot };
          });
          if (outcome.written) mcpRollback = outcome.value;
        } catch (err) {
          mcpWriteErrorToRefusal(err);
        }
      }

      if (bundledPlugins.has(id)) mkdirSync(path.join(target.rootDir, `.removed-${id}`), { recursive: true });
      previousPackages = await syncGlobalPackageSetting(target, safeInstallPath, "remove");
      rmSync(safeInstallPath, { recursive: true, force: true });

      registry.splice(index, 1);
      writeScopedRegistry(target.rootDir, registry);
      invalidatePluginDisplayCatalogCache();
      invalidateModelRuntimeWithExtensions();
      return { deleted: true };
    } catch (err) {
      if (previousPackages !== null) {
        await restoreGlobalPackageSetting(target, previousPackages).catch(() => {});
      }
      if (mcpRollback !== null) {
        await rollbackMcpSnapshot(target.mcpTarget, mcpRollback).catch(() => {});
      }
      throw err;
    }
  });
}

function isPathUnderRoots(candidate: string | undefined, roots: Set<string>): boolean {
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
    if (diag.collision && (isPathUnderRoots(diag.collision.loserPath, suppressedRoots) || isPathUnderRoots(diag.collision.winnerPath, suppressedRoots))) {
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
export function createClaudePluginResourceOverrides(cwd: string, agentDir = getAgentDir()) {
  const disabledRoots = (): Set<string> =>
    resolveScopedPlugins({ cwd, agentDir, configScope: "workspace" }).disabledGlobalInstallPaths;

  return {
    filterExtensions(base: LoadExtensionsResult): LoadExtensionsResult {
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        ...base,
        extensions: base.extensions.filter(
          (ext) => !isPathUnderRoots(ext.path, roots) && !isPathUnderRoots(ext.resolvedPath, roots),
        ),
        errors: base.errors.filter((err) => !isPathUnderRoots(err.path, roots)),
      };
    },
    skillsOverride(base: { skills: Skill[]; diagnostics: ResourceDiagnostic[] }) {
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        skills: base.skills.filter((skill) => !isPathUnderRoots(skill.filePath, roots)),
        diagnostics: filterSuppressedDiagnostics(base.diagnostics, roots),
      };
    },
    promptsOverride(base: { prompts: PromptTemplate[]; diagnostics: ResourceDiagnostic[] }) {
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        prompts: base.prompts.filter((prompt) => !isPathUnderRoots(prompt.filePath, roots)),
        diagnostics: filterSuppressedDiagnostics(base.diagnostics, roots),
      };
    },
    themesOverride(base: { themes: Theme[]; diagnostics: ResourceDiagnostic[] }) {
      const roots = disabledRoots();
      if (roots.size === 0) return base;
      return {
        themes: base.themes.filter((theme) => !isPathUnderRoots(theme.sourcePath, roots)),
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
  const resolved = resolveScopedPlugins({ cwd, agentDir, configScope: "workspace" });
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
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) return false;
  const id = rel;
  if (!isValidPluginId(id)) return false;

  const registry = readRegistry(agentDir);
  if (!registry.some((p) => p.id === id)) return false;

  if (params.action === "remove") {
    await uninstallClaudePlugin(id, { agentDir });
  } else {
    await setClaudePluginEnabled(id, params.action === "enable", { configScope: "user", agentDir });
  }
  return true;
}
