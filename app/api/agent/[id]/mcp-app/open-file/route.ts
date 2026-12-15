import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { getRpcSession, startRpcSession } from "@/lib/rpc-manager";
import { resolveSessionPath } from "@/lib/session-reader";
import { isExistingFilePathAllowed } from "@/lib/file-access";
import { errorMessage } from "@/lib/errors";
import { pluginOpenerFor } from "@/lib/plugin-file-openers";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const path = body?.path;
  const opener = typeof path === "string" ? pluginOpenerFor(path, body.server) : null;
  if (typeof path !== "string" || !isAbsolute(path) || !opener) {
    return Response.json({ error: "该文件类型没有对应的插件打开方式" }, { status: 400 });
  }
  try {
    let session = getRpcSession(id);
    if (!session?.isAlive()) {
      const saved = await resolveSessionPath(id);
      if (!saved) return Response.json({ error: "找不到文件所属的会话" }, { status: 404 });
      session = (await startRpcSession(id, saved, undefined)).session;
    }
    if (!isExistingFilePathAllowed(path, new Set([session.cwd]))) {
      return Response.json({ error: "文件必须位于当前会话的工作区内" }, { status: 403 });
    }
    const file = relative(await realpath(session.cwd), await realpath(path)).split(sep).join("/");
    let args: Record<string, unknown> = { path: file };
    if (opener.server === "pdf" && Number.isSafeInteger(body.page) && body.page > 0) {
      args.at = `page:${body.page}`;
    }
    if (opener.server === "jupyter-notebook") {
      // A notebook needs a Jupyter Server rooted at the workspace; start_server is idempotent.
      const started = await session.openMcpAppFile(opener.server, "start_server", {}, req.signal);
      const serverInfo = isRecord(started.result) && isRecord(started.result.structuredContent)
        ? started.result.structuredContent.server : null;
      const serverId = isRecord(serverInfo) && typeof serverInfo.id === "string" ? serverInfo.id : undefined;
      if (!serverId) throw new Error("Jupyter Server 未能启动");
      args = { path: file, server: serverId };
    }
    const { app, result } = await session.openMcpAppFile(opener.server, opener.tool, args, req.signal);
    return Response.json({ type: "mcp_app_open", ...app, toolCallId: randomUUID(), toolInput: args, toolResult: result });
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 502 });
  }
}
