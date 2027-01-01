import { controlHub, digest, type Packet } from "@/lib/computer-control";
import { computerEnabled, cuaInstalled } from "@/lib/computer-extension";
import { startLocalComputer } from "@/lib/computer-local";
import { isLoopbackHost } from "@/lib/open-in-file-manager";
import { resolveSessionPath } from "@/lib/session-reader";
import { getLiveRpcSession, startRpcSession } from "@/lib/rpc-manager";
import {
  hasJsonContentType,
  isApiRequestAllowed,
} from "@/lib/request-security";
import { isWebPasswordEnabled } from "@/lib/web-auth";

const reply = (data: Packet, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const denied = () =>
  reply({ error: "请使用本机地址或已登录的 HTTPS 站点" }, 403);
export async function POST(request: Request) {
  if (!hasJsonContentType(request) || !isApiRequestAllowed(request))
    return denied();
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  const local =
    isLoopbackHost(host) &&
    !request.headers.has("forwarded") &&
    ["127.0.0.1", "::1", "::ffff:127.0.0.1", null].includes(
      request.headers.get("x-forwarded-for"),
    );
  const secure =
    isWebPasswordEnabled(process.env.PI_STUDIO_PASSWORD) &&
    (new URL(request.url).protocol === "https:" ||
      request.headers.get("x-forwarded-proto") === "https");
  const length = Number(request.headers.get("content-length"));
  if (!length || length > 4_000_000)
    return reply({ error: "请求大小无效" }, 413);
  const body: Packet | null = await request.json().catch(() => null);
  if (!body || typeof body.action !== "string") return denied();
  const { action, session, proof } = body;
  try {
    if (action === "poll" || action === "pair") {
      if (!secure || origin || typeof proof !== "string" || proof.length > 100)
        return denied();
      if (action === "pair" && typeof body.code === "string") {
        controlHub.pair(body.code, proof);
        return reply({});
      }
      const remote = controlHub.remote;
      if (!remote || remote.proofHash !== digest(proof)) return denied();
      return reply(await remote.poll(body));
    }
    if (
      !origin ||
      new URL(origin).host !== host ||
      (!local && new URL(origin).protocol !== "https:") ||
      length > 2048 ||
      (!local && !secure)
    )
      return denied();
    if (action === "code" && secure)
      return reply({ code: controlHub.issueCode() });
    if (action === "revoke" && secure) {
      controlHub.revoke();
      return reply({});
    }
    if (action === "start") {
      if (!local || body.remote === true) return denied();
      await startLocalComputer();
    }
    const remote = body.remote === true || !local;
    if (remote && !secure) return denied();
    const cua = !remote && cuaInstalled();
    if (cua && (action === "status" || action === "start"))
      return reply({ local, secure, remote, backend: "cua" });
    const device = remote ? controlHub.remote : controlHub.local;
    const id = typeof session === "string" ? session : "";
    if (action === "cancel" && id && typeof body.ticket === "string") {
      if (local) controlHub.cua.stop(id, body.ticket);
      if (local) controlHub.local?.cancel(id, body.ticket);
      if (secure) controlHub.remote?.cancel(id, body.ticket);
      return reply({});
    }
    if (action === "stop" && id) {
      if (local) controlHub.cua.stop(id);
      device?.stop(id);
    }
    else if (action === "authorize") {
      if (!id || id.length > 100) return denied();
      const path = !getLiveRpcSession(id) && (await resolveSessionPath(id));
      if (path) await startRpcSession(id, path, undefined);
      const wrapper = getLiveRpcSession(id);
      if (!wrapper?.canControlComputer() || wrapper.isRunning())
        throw new Error("请在空闲的普通主会话启用写入工具，并确认插件已启用");
      const allowed = () =>
        getLiveRpcSession(id) === wrapper &&
        wrapper.canControlComputer() &&
        computerEnabled(wrapper.cwd);
      if (remote) controlHub.local?.stop(id);
      else controlHub.remote?.stop(id);
      if (cua) {
        if (!wrapper.hasCuaTools()) throw new Error("请在插件市场启用电脑控制并新建会话");
        return reply({ ticket: controlHub.cua.issue(id, allowed) });
      }
      if (!device) throw new Error("电脑控制助手未连接");
      const ticket = await device.authorize(id, allowed, request.signal);
      return reply({ ticket });
    } else if (action === "permission" && local && !remote && device)
      await device.permission(String(body.kind));
    else if (action !== "status" && action !== "start") return denied();
    return reply({
      local,
      secure,
      remote,
      online: false,
      ...device?.status(id),
    });
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "连接失败" }, 409);
  }
}
