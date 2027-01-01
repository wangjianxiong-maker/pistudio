import { browserHub, BrowserSession } from "@/lib/browser-session";
import { browserEnabled } from "@/lib/browser-extension";
import { isLoopbackHost } from "@/lib/open-in-file-manager";
import { getLiveRpcSession, startRpcSession } from "@/lib/rpc-manager";
import { resolveSessionPath } from "@/lib/session-reader";
import {
  hasJsonContentType,
  isApiRequestAllowed,
} from "@/lib/request-security";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(req: Request) {
  const host = req.headers.get("host");
  const length = Number(req.headers.get("content-length"));
  if (
    !isApiRequestAllowed(req) ||
    !hasJsonContentType(req) ||
    !isLoopbackHost(host) ||
    req.headers.get("origin") !== `${new URL(req.url).protocol}//${host}` ||
    req.headers.has("forwarded") ||
    ![null, "127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
      req.headers.get("x-forwarded-for"),
    ) ||
    !length ||
    length > 64000
  )
    return reply({ error: "内置浏览器仅限本机使用" }, 403);
  const body = await req.json().catch(() => null);
  const id = body?.session;
  if (typeof id !== "string" || !id || id.length > 100)
    return reply({ error: "无效会话" }, 400);
  try {
    let current = browserHub.sessions.get(id);
    if (body.action === "issue" || body.action === "manual") {
      const path = !getLiveRpcSession(id) && (await resolveSessionPath(id));
      if (path) await startRpcSession(id, path, undefined);
      const wrapper = getLiveRpcSession(id);
      if (
        !wrapper ||
        wrapper.isRunning() ||
        !wrapper.canBrowse() ||
        !browserEnabled(wrapper.cwd)
      )
        return reply(
          { error: "请在空闲的主会话启用浏览器操作和写入工具" },
          409,
        );
      if (current && (current.closed || !current.allowed())) {
        browserHub.remove(id);
        current = undefined;
      }
      if (!current) {
        current = new BrowserSession(
          () =>
            getLiveRpcSession(id) === wrapper &&
            wrapper.canBrowse() &&
            browserEnabled(wrapper.cwd),
          () => browserHub.remove(id, current),
        );
        browserHub.sessions.set(id, current);
      }
      return reply(body.action === "manual" ? current.openManual() : current.issue());
    }
    if (!current || current.key !== body.key)
      return reply({ error: "浏览器已关闭，请重新选择浏览器操作" }, 410);
    if (body.action === "dispose") {
      browserHub.remove(id, current);
      return reply({ closed: true });
    }
    return reply(await current.panel(body));
  } catch (error) {
    return reply(
      {
        error:
          error instanceof Error
            ? error.message.split("\n")[0]
            : "浏览器连接失败",
      },
      409,
    );
  }
}
