import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export function normalizePluginProjectCwd(cwd: string): string {
  const resolved = path.resolve(cwd);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function projectPluginScopeHash(projectCwd: string): string {
  const normalized = normalizePluginProjectCwd(projectCwd);
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

export function pluginDataDir(agentDir: string, id: string, projectCwd?: string | null): string {
  if (projectCwd) {
    return path.join(agentDir, "claude-plugins-data", "projects", projectPluginScopeHash(projectCwd), id);
  }
  return path.join(agentDir, "claude-plugins-data", id);
}

/** pi starts stdio servers in the session cwd. ZCode's template variables are not shell variables. */
export function pluginServerConfig(
  config: Record<string, unknown>,
  agentDir: string,
  id: string,
  projectCwd?: string | null,
) {
  const result = { ...config };
  if (result.cwd === "${ZCODE_PROJECT_DIR}") delete result.cwd;
  if (result.env && typeof result.env === "object") {
    const env = { ...result.env } as Record<string, unknown>;
    for (const [key, value] of Object.entries(env)) {
      if (value === "${ZCODE_PLUGIN_DATA}") env[key] = pluginDataDir(agentDir, id, projectCwd);
      else if (value === "${ZCODE_PROJECT_DIR}" || (typeof value === "string" && /^\$\{user_config\.\w+\}$/.test(value))) {
        delete env[key];
      }
    }
    result.env = env;
  }
  return result;
}


function stringArgs(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** The suffix of `entryPath` that names an existing file inside `sourceDir`. */
function pluginRelativeEntry(entryPath: string, sourceDir: string): string | null {
  const segments = entryPath.split(/[\\/]+/).filter(Boolean);
  for (let index = 0; index < segments.length; index += 1) {
    const relative = segments.slice(index).join(path.sep);
    try {
      const candidate = path.join(sourceDir, relative);
      if (existsSync(candidate) && statSync(candidate).isFile()) return relative;
    } catch {
      // Keep looking for a shorter suffix.
    }
  }
  return null;
}

/**
 * ZCode's bundled plugins declare their MCP server as
 * `ZCode Helper zcode.cjs __zcode-plugin-host <server.mjs>`, a runner of the
 * ZCode desktop app. The server entry is an ordinary stdio MCP server, so run
 * the plugin's installed copy with the Node that runs PiStudio instead.
 */
export function normalizePluginMcpServerConfig(
  config: Record<string, unknown>,
  sourceDir: string,
  outputDir: string,
): Record<string, unknown> {
  const args = stringArgs(config.args);
  const command = typeof config.command === "string" ? config.command : "";
  const hostIndex = args.indexOf("__zcode-plugin-host");
  if (hostIndex === -1 && !/ZCode Helper|zcode\.cjs/i.test(command)) return config;
  const entryIndex = hostIndex !== -1
    ? args.findIndex((arg, index) => index > hostIndex && !arg.startsWith("-"))
    : args.findIndex((arg) => /\.(?:mjs|cjs|js)$/i.test(arg) && !/zcode\.cjs$/i.test(arg));
  if (entryIndex === -1) return config;
  const relative = pluginRelativeEntry(args[entryIndex], sourceDir);
  if (!relative) return config;
  const next: Record<string, unknown> = {
    ...config,
    command: "node",
    args: [path.join(outputDir, relative), ...args.slice(entryIndex + 1)],
  };
  if (config.env && typeof config.env === "object" && !Array.isArray(config.env)) {
    const env = { ...(config.env as Record<string, unknown>) };
    delete env.ELECTRON_RUN_AS_NODE;
    next.env = env;
  }
  return next;
}

export function pluginServerName(id: string, server: string) {
  const name = id === server || (id === "typst-workbench" && server === "typst") ? server : `${id}-${server}`;
  return name.replace(/[^a-zA-Z0-9_-]/g, "-");
}

function canonicalizeValue(value: unknown, isTopLevel = false): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalizeValue(item, false));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (isTopLevel && (key === "enabled" || key === "exposure")) continue;
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = canonicalizeValue(item, false);
    }
    return out;
  }
  return value;
}

/** Deterministic fingerprint of a plugin-managed MCP entry, ignoring runtime enable/exposure switches. */
export function pluginMcpEntryFingerprint(entry: unknown): string {
  return JSON.stringify(canonicalizeValue(entry, true));
}
