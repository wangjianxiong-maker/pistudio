import { NextResponse } from "next/server";
import { getAllowedFileRoots } from "@/lib/file-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { preparePluginPanelHtml } from "@/lib/plugin-panel-html";
import { loadPluginUiSurface, proxyPluginUiRpc } from "@/lib/plugin-ui-runtime";
import { errorMessage, httpErrorStatus, refusal } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const pluginId = url.searchParams.get("pluginId") ?? "";
    const surfaceId = url.searchParams.get("surfaceId") ?? undefined;
    const rawCwd = url.searchParams.get("cwd")?.trim() || null;
    if (!pluginId) throw refusal("缺少 pluginId 参数", 400);
    const allowedRoots = rawCwd ? await getAllowedFileRoots() : undefined;
    const result = await loadPluginUiSurface({ pluginId, surfaceId, cwd: rawCwd, allowedRoots });
    result.html = preparePluginPanelHtml(result.html);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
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
      pluginId?: string;
      serverName?: string;
      cwd?: string;
      method?: string;
      params?: unknown;
    };
    if (!body.pluginId || !body.serverName || !body.method) {
      throw refusal("缺少 pluginId、serverName 或 method", 400);
    }
    const rawCwd = typeof body.cwd === "string" && body.cwd.trim() ? body.cwd.trim() : null;
    const allowedRoots = rawCwd ? await getAllowedFileRoots() : undefined;
    const result = await proxyPluginUiRpc({
      pluginId: body.pluginId,
      serverName: body.serverName,
      cwd: rawCwd,
      allowedRoots,
      method: body.method,
      rpcParams: body.params,
    });
    return NextResponse.json({ result });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
