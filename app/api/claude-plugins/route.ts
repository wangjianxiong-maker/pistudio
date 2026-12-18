import { NextResponse } from "next/server";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import {
  installClaudePlugin,
  listAllPluginsOverview,
  reconcilePluginMcpCommands,
  resetClaudePluginWorkspaceOverride,
  setClaudePluginEnabled,
  uninstallClaudePlugin,
  type ClaudePluginConfigScope,
  type ClaudePluginSourceSpec,
} from "@/lib/claude-plugins";
import { pluginCommandPatterns } from "@/lib/plugin-display-catalog";
import { disposePluginUiClients } from "@/lib/plugin-ui-runtime";
import { reloadRpcSessionsForPluginScope, retryReloadRpcSessions } from "@/lib/rpc-manager";
import { errorMessage, httpErrorStatus, refusal } from "@/lib/errors";

export const dynamic = "force-dynamic";

function parseConfigScope(raw: unknown, fallback: ClaudePluginConfigScope): ClaudePluginConfigScope {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (raw === "user" || raw === "global") return "user";
  if (raw === "workspace" || raw === "project") return "workspace";
  throw refusal(`不支持的配置范围：${String(raw)}`, 400);
}

async function resolveOptionalCwd(rawCwd: unknown): Promise<{ cwd: string | null; allowedRoots?: Set<string> }> {
  const cwd = typeof rawCwd === "string" && rawCwd.trim() ? rawCwd.trim() : null;
  if (!cwd) return { cwd: null };
  const allowedRoots = await getAllowedFileRoots();
  if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
    throw refusal("项目目录不在允许访问的范围内", 403);
  }
  return { cwd, allowedRoots };
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const { cwd, allowedRoots } = await resolveOptionalCwd(url.searchParams.get("cwd"));
    await reconcilePluginMcpCommands();
    const configScope = parseConfigScope(
      url.searchParams.get("configScope") ?? url.searchParams.get("scope"),
      cwd ? "workspace" : "user",
    );
    const overview = await listAllPluginsOverview(undefined, undefined, forceRefresh, {
      cwd,
      configScope,
      allowedRoots,
      installedOnly: url.searchParams.has("chat"),
    });
    if (url.searchParams.has("chat")) {
      return NextResponse.json(
        {
          ...overview,
          installed: overview.installed.map((plugin) => ({
            ...plugin,
            patterns: pluginCommandPatterns(plugin),
          })),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.json(overview, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  try {
    const body = await req.json().catch(() => {
      throw refusal("请求体必须是合法 JSON", 400);
    }) as {
      action?: string;
      id?: string;
      enabled?: boolean;
      configScope?: unknown;
      scope?: unknown;
      cwd?: unknown;
      sessionIds?: unknown;
      source?: ClaudePluginSourceSpec;
      name?: string;
      displayName?: string;
      description?: string;
      version?: string;
      author?: string;
      category?: string;
      marketplace?: string;
      icon?: string;
      homepage?: string;
    };

    if (body.action === "retry_reload") {
      const sessionIds = Array.isArray(body.sessionIds)
        ? body.sessionIds.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : [];
      const sessionSync = await retryReloadRpcSessions(sessionIds);
      return NextResponse.json({ sessionSync });
    }

    const configScope = parseConfigScope(body.configScope ?? body.scope, "user");
    const rawCwd = typeof body.cwd === "string" && body.cwd.trim() ? body.cwd.trim() : null;
    if (configScope === "workspace" && !rawCwd) {
      throw refusal("项目配置操作必须提供有效的项目目录 cwd", 400);
    }
    const { cwd, allowedRoots } = await resolveOptionalCwd(rawCwd);

    if (body.action === "install") {
      if (!body.source) throw refusal("缺少插件来源 source", 400);
      const plugin = await installClaudePlugin({
        source: body.source,
        id: body.id,
        name: body.name,
        displayName: body.displayName,
        description: body.description,
        version: body.version,
        author: body.author,
        category: body.category,
        marketplace: body.marketplace,
        icon: body.icon,
        homepage: body.homepage,
      });
      disposePluginUiClients({ pluginId: plugin.id });
      const sessionSync = await reloadRpcSessionsForPluginScope("user");
      const overview = await listAllPluginsOverview(undefined, undefined, false, {
        cwd,
        configScope,
        allowedRoots,
      });
      return NextResponse.json({ plugin, overview, sessionSync });
    }

    if (body.action === "enable" || body.action === "disable" || body.action === "toggle") {
      if (!body.id) throw refusal("缺少插件 id", 400);
      const enabled = body.action === "toggle"
        ? body.enabled !== false
        : body.action === "enable";
      const plugin = await setClaudePluginEnabled(body.id, enabled, {
        configScope,
        cwd: configScope === "workspace" ? cwd : undefined,
        allowedRoots,
      });
      disposePluginUiClients({
        pluginId: plugin.id,
        ...(configScope === "workspace" && cwd ? { cwd } : {}),
      });
      const sessionSync = await reloadRpcSessionsForPluginScope(configScope, cwd);
      const overview = await listAllPluginsOverview(undefined, undefined, false, {
        cwd,
        configScope,
        allowedRoots,
      });
      return NextResponse.json({ plugin, overview, sessionSync });
    }

    if (body.action === "reset_override") {
      if (!body.id) throw refusal("缺少插件 id", 400);
      if (!cwd) throw refusal("恢复用户默认需要提供项目目录 cwd", 400);
      const plugin = await resetClaudePluginWorkspaceOverride(body.id, { cwd, allowedRoots });
      disposePluginUiClients({ pluginId: plugin.id, cwd });
      const sessionSync = await reloadRpcSessionsForPluginScope("workspace", cwd);
      const overview = await listAllPluginsOverview(undefined, undefined, false, {
        cwd,
        configScope: "workspace",
        allowedRoots,
      });
      return NextResponse.json({ plugin, overview, sessionSync });
    }

    if (body.action === "uninstall") {
      if (!body.id) throw refusal("缺少插件 id", 400);
      await uninstallClaudePlugin(body.id);
      disposePluginUiClients({ pluginId: body.id });
      const sessionSync = await reloadRpcSessionsForPluginScope("user");
      const overview = await listAllPluginsOverview(undefined, undefined, false, {
        cwd,
        configScope,
        allowedRoots,
      });
      return NextResponse.json({ deleted: true, overview, sessionSync });
    }

    throw refusal(`不支持的操作：${String(body.action ?? "")}`, 400);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
