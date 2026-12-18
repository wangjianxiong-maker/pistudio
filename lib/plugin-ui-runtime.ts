import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ClaudePluginScope } from "./claude-plugins";
import { isValidPluginId, resolveScopedPlugins } from "./plugin-display-catalog";
import {
  normalizePluginMcpServerConfig,
  normalizePluginProjectCwd,
  pluginDataDir as resolveScopedPluginDataDir,
} from "./plugin-mcp-config";
import { isExistingPathWithinRoots } from "./path-security";
import { refusal } from "./errors";

export interface PluginUiSurfaceSpec {
  id: string;
  title: string;
  icon?: string;
  server: string;
  resourceUri: string;
  availability?: string;
}

interface PluginMcpServerSpec {
  type?: string;
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const IDLE_TTL_MS = 10 * 60 * 1000;

function ensurePluginDataDir(pluginId: string, agentDir = getAgentDir(), projectCwd?: string | null): string {
  const dir = resolveScopedPluginDataDir(agentDir, pluginId, projectCwd);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function resolveLocalizedTitle(raw: unknown, fallback: string): string {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    for (const key of ["zh-CN", "zh_CN", "zh", "en-US", "en"]) {
      if (typeof obj[key] === "string" && (obj[key] as string).trim()) {
        return (obj[key] as string).trim();
      }
    }
    for (const v of Object.values(obj)) {
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return fallback;
}

export function readPluginManifest(pluginDir: string): Record<string, unknown> | null {
  for (const rel of [
    ".zcode-plugin/plugin.json",
    ".claude-plugin/plugin.json",
    "plugin.json",
  ]) {
    const doc = readJsonSafe(path.join(pluginDir, rel));
    if (doc) return doc;
  }
  return null;
}

export function extractPluginUiSurfaces(pluginDir: string): PluginUiSurfaceSpec[] {
  const manifest = readPluginManifest(pluginDir);
  if (!manifest) return [];
  const ui = manifest.ui;
  if (!ui || typeof ui !== "object" || Array.isArray(ui)) return [];
  const rawSurfaces = (ui as Record<string, unknown>).surfaces;
  if (!Array.isArray(rawSurfaces)) return [];

  const result: PluginUiSurfaceSpec[] = [];
  for (const item of rawSurfaces) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const s = item as Record<string, unknown>;
    const id = typeof s.id === "string" ? s.id.trim() : "";
    const server = typeof s.server === "string" ? s.server.trim() : "";
    const resourceUri = typeof s.resourceUri === "string" ? s.resourceUri.trim() : "";
    if (!id || !server || !resourceUri) continue;
    result.push({
      id,
      title: resolveLocalizedTitle(s.title, id),
      icon: typeof s.icon === "string" ? s.icon : undefined,
      server,
      resourceUri,
      availability: typeof s.availability === "string" ? s.availability : undefined,
    });
  }
  return result;
}

function interpolateTemplate(
  value: string,
  vars: Record<string, string>,
): string {
  return value.replace(/\$\{([^}]+)\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    if (key in vars) return vars[key];
    return "";
  });
}

function resolvePluginMcpServer(
  pluginId: string,
  pluginDir: string,
  serverName: string,
  cwd: string,
  options: { agentDir?: string; scope?: ClaudePluginScope; projectCwd?: string | null } = {},
): PluginMcpServerSpec {
  const manifest = readPluginManifest(pluginDir);
  const userConfigDefaults: Record<string, string> = {};
  if (manifest?.userConfig && typeof manifest.userConfig === "object" && !Array.isArray(manifest.userConfig)) {
    for (const [k, v] of Object.entries(manifest.userConfig as Record<string, unknown>)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const def = (v as Record<string, unknown>).default;
        userConfigDefaults[`user_config.${k}`] = typeof def === "string" ? def : def != null ? String(def) : "";
      }
    }
  }

  const servers: Record<string, unknown> = {};
  if (manifest?.mcpServers && typeof manifest.mcpServers === "object" && !Array.isArray(manifest.mcpServers)) {
    Object.assign(servers, manifest.mcpServers as Record<string, unknown>);
  }
  const mcpJson = readJsonSafe(path.join(pluginDir, ".mcp.json"));
  if (mcpJson?.mcpServers && typeof mcpJson.mcpServers === "object" && !Array.isArray(mcpJson.mcpServers)) {
    Object.assign(servers, mcpJson.mcpServers as Record<string, unknown>);
  }

  const raw = servers[serverName];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw refusal(`插件「${pluginId}」未定义 MCP 服务「${serverName}」`, 404);
  }
  const spec = raw as Record<string, unknown>;
  const rawCommand = typeof spec.command === "string" ? spec.command.trim() : "";
  if (!rawCommand) {
    throw refusal(`插件「${pluginId}」的 MCP 服务「${serverName}」缺少启动命令`, 400);
  }

  const dataDir = ensurePluginDataDir(
    pluginId,
    options.agentDir ?? getAgentDir(),
    options.scope === "project" ? options.projectCwd : undefined,
  );
  const vars: Record<string, string> = {
    ZCODE_PLUGIN_ROOT: pluginDir,
    CLAUDE_PLUGIN_ROOT: pluginDir,
    ZCODE_PROJECT_DIR: cwd,
    ZCODE_WORKSPACE_ROOT: cwd,
    ZCODE_PLUGIN_DATA: dataDir,
    ...userConfigDefaults,
  };

  const interpolated: Record<string, unknown> = {
    ...spec,
    command: interpolateTemplate(rawCommand, vars),
    args: Array.isArray(spec.args)
      ? spec.args.filter((a): a is string => typeof a === "string").map((a) => interpolateTemplate(a, vars))
      : undefined,
    env: spec.env && typeof spec.env === "object" && !Array.isArray(spec.env)
      ? Object.fromEntries(
        Object.entries(spec.env as Record<string, unknown>)
          .filter((entry): entry is [string, string] => typeof entry[1] === "string")
          .map(([k, v]) => [k, interpolateTemplate(v, vars)]),
      )
      : undefined,
  };
  const normalized = normalizePluginMcpServerConfig(interpolated, pluginDir, pluginDir);
  const normalizedCommand = typeof normalized.command === "string" ? normalized.command : rawCommand;
  const command = normalizedCommand === "node" ? process.execPath : normalizedCommand;
  const args = Array.isArray(normalized.args)
    ? normalized.args.filter((a): a is string => typeof a === "string")
    : [];
  const resolvedCwd = typeof spec.cwd === "string" && spec.cwd.trim()
    ? interpolateTemplate(spec.cwd.trim(), vars) || cwd
    : cwd;

  const env: Record<string, string> = {};
  if (normalized.env && typeof normalized.env === "object" && !Array.isArray(normalized.env)) {
    for (const [k, v] of Object.entries(normalized.env as Record<string, unknown>)) {
      if (typeof v === "string") env[k] = v;
    }
  }

  return {
    type: typeof spec.type === "string" ? spec.type : "stdio",
    command,
    args,
    cwd: existsSync(resolvedCwd) ? resolvedCwd : pluginDir,
    env,
    timeoutMs: typeof spec.timeoutMs === "number" ? spec.timeoutMs : 60_000,
  };
}

class StdioMcpClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private buffer = "";
  private pending = new Map<number, PendingRpc>();
  private readyPromise: Promise<void> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private stderrTail = "";

  constructor(
    private readonly key: string,
    private readonly spec: PluginMcpServerSpec,
    private readonly onDispose: () => void,
  ) {}

  private touchIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.dispose(), IDLE_TTL_MS);
  }

  private rejectAll(err: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof msg.id === "number" && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error && typeof msg.error === "object") {
        const errObj = msg.error as { message?: unknown; code?: unknown };
        entry.reject(new Error(typeof errObj.message === "string" ? errObj.message : `MCP error (${String(errObj.code ?? "unknown")})`));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.readyPromise && this.proc && !this.proc.killed) {
      this.touchIdle();
      return this.readyPromise;
    }
    this.readyPromise = (async () => {
      const proc = spawn(this.spec.command, this.spec.args ?? [], {
        cwd: this.spec.cwd,
        env: { ...process.env, ...(this.spec.env ?? {}) },
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.proc = proc;
      this.buffer = "";
      this.stderrTail = "";

      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => {
        this.buffer += chunk;
        let idx = this.buffer.indexOf("\n");
        while (idx !== -1) {
          const line = this.buffer.slice(0, idx);
          this.buffer = this.buffer.slice(idx + 1);
          this.handleLine(line);
          idx = this.buffer.indexOf("\n");
        }
      });

      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (chunk: string) => {
        this.stderrTail = (this.stderrTail + chunk).slice(-2000);
      });

      proc.on("exit", (code, signal) => {
        const reason = this.stderrTail.trim()
          ? `MCP 服务已退出 (${code ?? signal}): ${this.stderrTail.trim().slice(-300)}`
          : `MCP 服务已退出 (${code ?? signal})`;
        this.rejectAll(new Error(reason));
        this.proc = null;
        this.readyPromise = null;
        this.onDispose();
      });

      proc.on("error", (err) => {
        this.rejectAll(err);
        this.proc = null;
        this.readyPromise = null;
        this.onDispose();
      });

      await this.rawRequest("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": {
              mimeTypes: ["text/html;profile=mcp-app", "text/html+mcp"],
            },
          },
        },
        clientInfo: { name: "PiStudio", version: "0.21.0" },
      }, 30_000);

      this.rawNotify("notifications/initialized", {});
      this.touchIdle();
    })();
    return this.readyPromise;
  }

  private rawNotify(method: string, params: unknown): void {
    if (!this.proc || !this.proc.stdin.writable) return;
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  private rawRequest(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.proc || !this.proc.stdin.writable) {
        reject(new Error(`MCP 服务「${this.key}」未运行`));
        return;
      }
      const id = this.nextId++;
      const timeout = timeoutMs ?? this.spec.timeoutMs ?? 60_000;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP 请求 ${method} 超时`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async request(method: string, params: unknown): Promise<unknown> {
    await this.ensureStarted();
    this.touchIdle();
    return this.rawRequest(method, params);
  }

  dispose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.rejectAll(new Error("MCP 会话已关闭"));
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    this.proc = null;
    this.readyPromise = null;
    this.onDispose();
  }
}

interface ManagedPluginUiClient {
  client: StdioMcpClient;
  pluginId: string;
  scope: ClaudePluginScope;
  cwd: string;
}

const globalClients = (globalThis as unknown as { __piStudioPluginUiClients?: Map<string, ManagedPluginUiClient> })
  .__piStudioPluginUiClients ??= new Map<string, ManagedPluginUiClient>();

export function disposePluginUiClients(filter?: {
  pluginId?: string;
  scope?: ClaudePluginScope;
  cwd?: string | null;
}): void {
  const targetCwd = filter?.cwd ? normalizePluginProjectCwd(filter.cwd) : null;
  for (const [key, entry] of [...globalClients.entries()]) {
    if (filter?.pluginId && entry.pluginId !== filter.pluginId) continue;
    if (filter?.scope && entry.scope !== filter.scope) continue;
    if (targetCwd && entry.cwd !== targetCwd) continue;
    globalClients.delete(key);
    entry.client.dispose();
  }
}

interface ResolvedPluginUiInstance {
  pluginId: string;
  scope: ClaudePluginScope;
  pluginDir: string;
  resolvedCwd: string;
  projectCwd: string | null;
  agentDir: string;
}

function resolveEnabledPluginInstance(params: {
  pluginId: string;
  cwd?: string | null;
  agentDir?: string;
  allowedRoots?: Set<string>;
}): ResolvedPluginUiInstance {
  const safeId = params.pluginId.trim();
  if (!isValidPluginId(safeId)) {
    throw refusal("非法的插件 ID", 400);
  }
  const agentDir = params.agentDir ?? getAgentDir();
  const rawCwd = typeof params.cwd === "string" ? params.cwd.trim() : "";
  let projectCwd: string | null = null;

  if (rawCwd) {
    if (!path.isAbsolute(rawCwd)) {
      throw refusal("项目目录 cwd 必须是绝对路径", 400);
    }
    if (!existsSync(rawCwd) || !statSync(rawCwd).isDirectory()) {
      throw refusal(`项目目录不存在：${rawCwd}`, 400);
    }
    if (params.allowedRoots && !isExistingPathWithinRoots(rawCwd, params.allowedRoots)) {
      throw refusal("项目目录不在允许访问的范围内", 403);
    }
    projectCwd = normalizePluginProjectCwd(rawCwd);
  }

  const { effectiveInstalled } = resolveScopedPlugins({
    cwd: projectCwd,
    agentDir,
    configScope: projectCwd ? "workspace" : "user",
    allowedRoots: params.allowedRoots,
  });
  const plugin = effectiveInstalled.find((p) => p.id === safeId);
  if (!plugin) {
    throw refusal(`插件「${safeId}」在当前作用域未安装或不可用`, 404);
  }
  if (!plugin.enabled) {
    throw refusal(`插件「${safeId}」当前已停用`, 403);
  }
  if (!existsSync(plugin.installPath)) {
    throw refusal(`插件「${safeId}」的安装目录不存在`, 404);
  }
  const pluginDir = (() => {
    try {
      return realpathSync(plugin.installPath);
    } catch {
      return plugin.installPath;
    }
  })();

  return {
    pluginId: safeId,
    scope: plugin.scope ?? "global",
    pluginDir,
    resolvedCwd: projectCwd ?? process.cwd(),
    projectCwd,
    agentDir,
  };
}

function getClient(instance: ResolvedPluginUiInstance, serverName: string): StdioMcpClient {
  const key = `${instance.scope}::${instance.pluginDir}::${serverName}::${instance.resolvedCwd}`;
  const existing = globalClients.get(key);
  if (existing) return existing.client;
  const spec = resolvePluginMcpServer(instance.pluginId, instance.pluginDir, serverName, instance.resolvedCwd, {
    agentDir: instance.agentDir,
    scope: instance.scope,
    projectCwd: instance.projectCwd,
  });
  const client = new StdioMcpClient(key, spec, () => {
    if (globalClients.get(key)?.client === client) globalClients.delete(key);
  });
  globalClients.set(key, {
    client,
    pluginId: instance.pluginId,
    scope: instance.scope,
    cwd: instance.resolvedCwd,
  });
  return client;
}

export async function loadPluginUiSurface(params: {
  pluginId: string;
  surfaceId?: string;
  cwd?: string | null;
  agentDir?: string;
  allowedRoots?: Set<string>;
}): Promise<{
  pluginId: string;
  scope: ClaudePluginScope;
  surface: PluginUiSurfaceSpec;
  html: string;
  mimeType: string;
}> {
  const instance = resolveEnabledPluginInstance(params);
  const surfaces = extractPluginUiSurfaces(instance.pluginDir);
  if (surfaces.length === 0) {
    throw refusal(`插件「${instance.pluginId}」没有声明可视化 UI 面板`, 404);
  }
  const surface = params.surfaceId
    ? surfaces.find((s) => s.id === params.surfaceId) ?? surfaces[0]
    : surfaces[0];

  const client = getClient(instance, surface.server);
  const res = await client.request("resources/read", { uri: surface.resourceUri }) as {
    contents?: Array<{ text?: string; blob?: string; mimeType?: string }>;
  };
  const first = Array.isArray(res?.contents) ? res.contents[0] : undefined;
  const html = typeof first?.text === "string"
    ? first.text
    : typeof first?.blob === "string"
      ? Buffer.from(first.blob, "base64").toString("utf8")
      : "";
  if (!html) {
    throw new Error(`插件「${instance.pluginId}」的 UI 资源「${surface.resourceUri}」为空`);
  }
  return {
    pluginId: instance.pluginId,
    scope: instance.scope,
    surface,
    html,
    mimeType: first?.mimeType || "text/html",
  };
}

export async function proxyPluginUiRpc(params: {
  pluginId: string;
  serverName: string;
  cwd?: string | null;
  agentDir?: string;
  allowedRoots?: Set<string>;
  method: string;
  rpcParams?: unknown;
}): Promise<unknown> {
  const allowedMethods = new Set([
    "tools/call",
    "tools/list",
    "resources/read",
    "resources/list",
    "resources/templates/list",
  ]);
  if (!allowedMethods.has(params.method)) {
    throw refusal(`不支持的插件 RPC 方法: ${params.method}`, 400);
  }
  const instance = resolveEnabledPluginInstance(params);
  const client = getClient(instance, params.serverName);
  return client.request(params.method, params.rpcParams ?? {});
}
