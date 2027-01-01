import { existsSync } from "node:fs";
import path from "node:path";
import {
  DefaultResourceLoader,
  getAgentDir,
  type ResourceDiagnostic,
} from "@earendil-works/pi-coding-agent";
import type { SkillInfo } from "./api-types";
import { getAllowedFileRoots } from "./file-access";
import { getGlobalSettingsPath } from "./global-settings-file";
import { readRegularFileText } from "./regular-file";
import {
  getProjectTrustStatus,
  projectTrustReloadOptions,
} from "./project-trust";
import { annotateSkillsWithInstallInfo } from "./skill-lock";
import {
  claudePluginOwnerOfPath,
  createClaudePluginResourceOverrides,
  getWorkspaceAdditionalPluginResourcePaths,
  readClaudePluginOwnership,
} from "./claude-plugins";
import { resolveScopedPlugins as resolveVisualScopedPlugins } from "./plugin-display-catalog";
import { readMcpOverview } from "./mcp-config-read";
import { getLiveRpcSession } from "./rpc-manager";
import type { ContextInspection, ContextItem } from "./context-inspector-types";

const MAX_FIELD = 500;
const clip = (value: unknown, max = MAX_FIELD): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
};
const safeString = (value: unknown): string | undefined =>
  clip(value, MAX_FIELD);

function readJsonSettings(file: string): {
  value: Record<string, unknown> | null;
  error?: string;
} {
  try {
    if (!existsSync(file)) return { value: {} };
    const text = readRegularFileText(file, 512_000);
    if (text === undefined) return { value: null, error: "无法读取设置文件" };
    const clean = text.replace(/^\uFEFF/, "");
    if (!clean.trim()) return { value: {} };
    const parsed = JSON.parse(clean) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return { value: null, error: "设置文件不是 JSON 对象" };
    return { value: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      value: null,
      error:
        clip(error instanceof Error ? error.message : String(error), 240) ??
        "设置文件解析失败",
    };
  }
}

function diagnosticMessage(diagnostic: ResourceDiagnostic): {
  message: string;
  path?: string;
} {
  return {
    message:
      clip(
        `${diagnostic.type === "collision" ? "资源冲突" : diagnostic.type === "error" ? "加载错误" : "加载警告"}：${diagnostic.message}`,
        320,
      ) ?? "资源加载失败",
    ...(diagnostic.path ? { path: diagnostic.path } : {}),
  };
}

export async function inspectContext(options: {
  cwd: string;
  sessionId?: string;
}): Promise<ContextInspection> {
  const cwd = path.resolve(options.cwd);
  const agentDir = getAgentDir();
  const allowedRoots = await getAllowedFileRoots();
  const trust = getProjectTrustStatus(cwd, agentDir);
  const projectTrusted = trust.trusted;
  const items: ContextItem[] = [];
  const diagnostics: ContextInspection["diagnostics"] = [];
  const notices: string[] = [];
  const overrides = createClaudePluginResourceOverrides(cwd, agentDir);
  const { additionalSkillPaths, additionalPromptTemplatePaths } =
    getWorkspaceAdditionalPluginResourcePaths(cwd, agentDir);

  // One read-only resource pass: no extensions, no session, no lifecycle hooks.
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    noExtensions: true,
    additionalSkillPaths,
    additionalPromptTemplatePaths,
    skillsOverride: overrides.skillsOverride,
    promptsOverride: overrides.promptsOverride,
  });
  await loader.reload(projectTrustReloadOptions(cwd, agentDir));
  const agents = loader.getAgentsFiles();
  for (const file of agents.agentsFiles) {
    const isGlobal =
      file.path.startsWith(agentDir + path.sep) ||
      file.path === path.join(agentDir, "SYSTEM.md");
    items.push({
      id: `instruction:${file.path}`,
      kind: "instruction",
      name: path.basename(file.path),
      scope: isGlobal ? "global" : "project",
      state: "active",
      source: file.path,
      detail: isGlobal ? "全局指令文件" : "项目/祖先目录指令文件",
    });
  }
  const systemPromptSource = loader.getSystemPromptSource()?.path;
  if (systemPromptSource) {
    const isGlobal = systemPromptSource.startsWith(agentDir + path.sep);
    items.push({
      id: `instruction:${systemPromptSource}`,
      kind: "instruction",
      name: `SYSTEM · ${path.basename(systemPromptSource)}`,
      scope: isGlobal ? "global" : "project",
      state: "active",
      source: systemPromptSource,
      detail: "系统提示源文件",
    });
  }

  const skillResult = loader.getSkills();
  const annotatedSkills = annotateSkillsWithInstallInfo(
    skillResult.skills as SkillInfo[],
    { cwd, agentDir },
  );
  const owners = readClaudePluginOwnership({ agentDir, cwd, allowedRoots });
  for (const skill of annotatedSkills) {
    const owner = claudePluginOwnerOfPath(skill.filePath, owners);
    items.push({
      id: `skill:${skill.filePath}`,
      kind: "skill",
      name: skill.name,
      scope: skill.sourceInfo?.scope === "project" ? "project" : "global",
      state: skill.disableModelInvocation ? "disabled" : "active",
      source: skill.filePath,
      ...(clip(skill.description, 180)
        ? { detail: clip(skill.description, 180) }
        : {}),
      ...(skill.disableModelInvocation
        ? { reason: "已禁用模型自动调用，仅可手动使用" }
        : {}),
      ...(owner && !owner.enabled
        ? { reason: "所属插件已在当前作用域停用" }
        : {}),
    });
    if (skill.disableModelInvocation)
      items[items.length - 1].state = "disabled";
  }
  const promptResult = loader.getPrompts();
  for (const prompt of promptResult.prompts) {
    items.push({
      id: `prompt:${prompt.filePath}`,
      kind: "prompt",
      name: prompt.name,
      scope: prompt.sourceInfo?.scope === "project" ? "project" : "global",
      state: "active",
      source: prompt.filePath,
      ...(clip(prompt.description, 160)
        ? { detail: clip(prompt.description, 160) }
        : {}),
    });
  }
  for (const diagnostic of [
    ...skillResult.diagnostics,
    ...promptResult.diagnostics,
  ]) {
    const entry = diagnosticMessage(diagnostic);
    diagnostics.push({ kind: "skill", ...entry });
  }
  for (const extensionError of loader.getExtensions().errors ?? []) {
    const error = extensionError as {
      path?: string;
      error?: unknown;
      message?: unknown;
    };
    diagnostics.push({
      kind: "plugin",
      message:
        clip(
          error.error instanceof Error
            ? error.error.message
            : (error.error ?? error.message ?? String(extensionError)),
          320,
        ) ?? "扩展读取失败",
      ...(typeof error.path === "string" ? { path: error.path } : {}),
    });
  }

  // Plugins and their workspace overrides; no extension is imported here.
  let scoped;
  try {
    scoped = resolveVisualScopedPlugins({
      cwd,
      agentDir,
      configScope: "workspace",
      allowedRoots,
    });
  } catch (error) {
    scoped = {
      effectiveInstalled: [] as ReturnType<
        typeof resolveVisualScopedPlugins
      >["effectiveInstalled"],
    };
    diagnostics.push({
      kind: "plugin",
      message:
        clip(error instanceof Error ? error.message : String(error), 300) ??
        "插件配置读取失败",
    });
  }
  for (const plugin of scoped.effectiveInstalled) {
    const name = plugin.displayName || plugin.name || plugin.id;
    const exists =
      Boolean(plugin.installPath) && existsSync(plugin.installPath);
    const resourceCount =
      (plugin.resources?.skills?.length ?? 0) +
      (plugin.resources?.commands?.length ?? 0) +
      (plugin.resources?.mcpServers?.length ?? 0);
    let state: ContextItem["state"] = plugin.enabled ? "active" : "disabled";
    let reason: string | undefined;
    if (!exists) {
      state = "error";
      reason = "安装目录不存在";
    } else if (plugin.hasWorkspaceOverride && !plugin.enabled)
      reason = "项目 .pi/claude-plugins.json 已停用";
    else if (
      plugin.hasWorkspaceOverride &&
      plugin.enabled &&
      !plugin.userEnabled
    )
      reason = "项目 .pi/claude-plugins.json 已覆盖为启用";
    else if (!plugin.userEnabled) reason = "全局插件设置已停用";
    items.push({
      id: `plugin:${plugin.id}`,
      kind: "plugin",
      name,
      scope: plugin.hasWorkspaceOverride ? "project" : "global",
      state,
      source: plugin.installPath,
      detail: `v${plugin.version ?? "?"} · ${resourceCount} 项资源${plugin.author ? ` · ${plugin.author}` : ""}`,
      ...(reason ? { reason } : {}),
    });
  }

  // MCP: existing read-only overview never connects or resolves secret values.
  try {
    const mcp = await readMcpOverview({
      agentDir,
      project: { cwd, allowedRoots },
    });
    for (const server of mcp.servers) {
      let state: ContextItem["state"] = "active";
      let reason: string | undefined;
      if (!server.enabled) {
        state = "disabled";
        reason = "配置已停用";
      }
      if (server.invalidError) {
        state = "error";
        reason = clip(server.invalidError, 260) ?? "配置无效";
      }
      if (server.plugin && !server.plugin.enabled) {
        state = "disabled";
        reason = `所属插件「${server.plugin.name}」已停用`;
      }
      if (server.shadowedByProject) {
        state = "overridden";
        reason = "被项目同名服务覆盖";
      }
      const detail = [
        server.transport,
        server.exposure,
        server.plugin ? `插件 ${server.plugin.name}` : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      items.push({
        id: `mcp:${server.scope}:${server.name}`,
        kind: "mcp",
        name: server.name,
        scope: server.scope === "project" ? "project" : "global",
        state,
        source: server.sourcePath,
        ...(detail ? { detail } : {}),
        ...(reason ? { reason } : {}),
      });
    }
    for (const file of mcp.files) {
      for (const problem of file.problems ?? []) {
        if (problem.reason === "auto-enable-codemode-invalid") continue;
        diagnostics.push({
          kind: "mcp",
          message: clip(problem.error, 300) ?? "MCP 配置文件有问题",
          path: file.path,
        });
      }
    }
  } catch (error) {
    diagnostics.push({
      kind: "mcp",
      message:
        clip(error instanceof Error ? error.message : String(error), 300) ??
        "MCP 配置读取失败",
    });
  }

  // Tools: use the live wrapper's in-memory loadout when present; otherwise report configured defaults only.
  const sessionId =
    typeof options.sessionId === "string" && options.sessionId
      ? options.sessionId
      : undefined;
  const live = sessionId ? getLiveRpcSession(sessionId) : undefined;
  const liveTools = live?.getToolInspection?.();
  const globalSettingsPath = getGlobalSettingsPath(agentDir);
  const globalSettings = readJsonSettings(globalSettingsPath);
  if (globalSettings.error && existsSync(globalSettingsPath)) {
    diagnostics.push({
      kind: "tool",
      message: globalSettings.error,
      path: globalSettingsPath,
    });
  }
  const projectSettingsPath = path.join(cwd, ".pi", "settings.json");
  const projectSettings = projectTrusted
    ? readJsonSettings(projectSettingsPath)
    : { value: null as Record<string, unknown> | null };
  if (projectSettings.error)
    diagnostics.push({
      kind: "tool",
      message: projectSettings.error,
      path: projectSettingsPath,
    });
  if (!projectTrusted && existsSync(projectSettingsPath))
    notices.push("项目尚未信任：项目指令、技能、提示与项目设置未加载。");

  const defaultToolsFrom = (
    settings: Record<string, unknown> | null | undefined,
  ): string[] | undefined => {
    if (!settings || !Array.isArray(settings.defaultTools)) return undefined;
    const tools = settings.defaultTools
      .filter((entry): entry is string => typeof entry === "string")
      .slice(0, 200);
    return tools;
  };
  const globalTools = defaultToolsFrom(globalSettings.value);
  const projectTools = defaultToolsFrom(projectSettings.value);
  if (liveTools) {
    const registered = new Map<string, { name: string; exposure?: string }>();
    for (const entry of liveTools.registered) registered.set(entry.name, entry);
    for (const name of liveTools.active) registered.delete(name);
    for (const name of liveTools.active) {
      items.push({
        id: `tool:${name}`,
        kind: "tool",
        name,
        scope: "session",
        state: "active",
        detail: liveTools.chatOnly ? "Chat only / 无工具" : "当前会话已启用",
      });
    }
    for (const entry of registered.values()) {
      items.push({
        id: `tool:${entry.name}`,
        kind: "tool",
        name: entry.name,
        scope: "session",
        state: "disabled",
        detail: "已注册，但当前会话未启用",
      });
    }
    if (liveTools.active.length === 0) {
      items.push({
        id: "tool:none",
        kind: "tool",
        name: "当前会话未启用工具",
        scope: "session",
        state: "disabled",
      });
    }
  } else {
    if (globalTools?.length) {
      for (const name of globalTools)
        items.push({
          id: `tool:global:${name}`,
          kind: "tool",
          name,
          scope: "global",
          state: "active",
          source: globalSettingsPath,
          detail: "全局默认工具（发送后确定实际启用项）",
        });
    }
    if (projectTools?.length) {
      for (const name of projectTools)
        items.push({
          id: `tool:project:${name}`,
          kind: "tool",
          name,
          scope: "project",
          state: "active",
          source: projectSettingsPath,
          detail: "项目默认工具（发送后确定实际启用项）",
        });
    }
    if (!globalTools?.length && !projectTools?.length) {
      items.push({
        id: "tool:default",
        kind: "tool",
        name: "pi 默认工具集",
        scope: "builtin",
        state: "active",
        detail:
          "未在 settings.json 显式指定 defaultTools；发送后确定实际启用项",
      });
    }
  }

  // Models and reasoning defaults.
  const modelItems = (
    settings: Record<string, unknown> | null | undefined,
    scope: "global" | "project",
    source: string,
  ) => {
    if (!settings) return;
    const provider = safeString(settings.defaultProvider);
    const modelId = safeString(settings.defaultModel);
    const thinking = safeString(settings.defaultThinkingLevel);
    if (provider || modelId || thinking) {
      items.push({
        id: `model:${scope}`,
        kind: "model",
        name:
          provider && modelId
            ? `${provider} / ${modelId}`
            : thinking
              ? `思考级别 ${thinking}`
              : "模型默认值",
        scope,
        state: "active",
        source,
        detail: [
          modelId
            ? `模型 ${modelId}`
            : provider
              ? `Provider ${provider}`
              : undefined,
          thinking ? `思考 ${thinking}` : undefined,
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
  };
  const beforeModel = items.length;
  modelItems(globalSettings.value, "global", globalSettingsPath);
  modelItems(projectSettings.value, "project", projectSettingsPath);
  if (items.slice(beforeModel).length === 0) {
    items.push({
      id: "model:default",
      kind: "model",
      name: "pi 默认模型设置",
      scope: "builtin",
      state: "active",
      detail: "未在 settings.json 设置默认值；当前会话以输入框为准",
    });
  } else if (projectSettings.value) {
    // Project defaults shadow global defaults for the same key.
    for (const item of items.slice(beforeModel)) {
      if (
        item.kind === "model" &&
        item.scope === "global" &&
        items.some(
          (other) => other.kind === "model" && other.scope === "project",
        )
      ) {
        item.state = "overridden";
        item.reason = "被项目 .pi/settings.json 覆盖";
      }
    }
  }

  // Surface collisions and diagnostics for skills/prompts.
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== "skill" && item.kind !== "prompt") continue;
    if (
      items.some(
        (other, j) =>
          j !== i && other.kind === item.kind && other.name === item.name,
      )
    ) {
      item.state = item.state === "active" ? "overridden" : item.state;
      item.reason = [item.reason, "同名项目存在多个来源，仅一个生效"]
        .filter(Boolean)
        .join("；");
    }
  }

  return {
    generatedAt: Date.now(),
    cwd,
    ...(sessionId ? { sessionId } : {}),
    projectTrusted,
    items,
    diagnostics,
    notices,
    ...(systemPromptSource ? { systemPromptSource } : {}),
  };
}
