import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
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
