import { preparePluginPanelHtml } from "@/lib/plugin-panel-html";
import { adaptDocumentAsset } from "@/lib/mcp-app-bridge";
import { resolveSessionPath } from "@/lib/session-reader";
import { getRpcSession, startRpcSession } from "@/lib/rpc-manager";
import { errorMessage } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

// Also isolate the HTML when someone opens the resource URL directly.
const panelHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox allow-scripts allow-same-origin; default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; connect-src blob:; worker-src blob:; frame-ancestors 'self'",
};

export async function GET(req: Request, { params }: Context) {
  const wrapper = getRpcSession((await params).id);
  if (!wrapper?.isAlive()) return new Response("会话已结束", { status: 404 });
  const query = new URL(req.url).searchParams;
  const apps = wrapper.listMcpApps?.() ?? [];
  if (query.get("list") === "1") return Response.json({ apps });
  const app = apps.find((item) => item.server === query.get("server") && item.resourceUri === query.get("uri"));
  if (!app) return new Response("当前会话尚未连接此面板", { status: 404 });
  try {
    const result = await wrapper.callMcpAppJsonRpc(app.server, "resources/read", { uri: app.resourceUri }, { signal: req.signal });
    const { contents } = result as { contents?: { uri: string; mimeType?: string; text?: string; blob?: string }[] };
    const panel = contents?.find((item) => item.uri === app.resourceUri && item.mimeType?.split(";")[0] === "text/html");
    if (!panel || (!panel.text && !panel.blob)) return new Response("面板未返回 HTML", { status: 502 });
    let html = panel.text ?? Buffer.from(panel.blob!, "base64").toString("utf8");
    // Only replace the document title bar. Keep the app's search and editing tools.
    if (query.get("hostToolbar") === "1" && /^ui:\/\/(documents|presentations|spreadsheets|pdf)\/panel\.html$/.test(app.resourceUri)) {
      html = html.replace(/<\/head>/i, "<style>header.docbar:has(> .doctitle){display:none!important}</style></head>");
    }
    // The sandboxed Word viewer cannot access browser storage. Only exchange a numeric scroll offset.
    if (query.get("hostToolbar") === "1" && app.resourceUri === "ui://documents/panel.html") {
      html = html.replace(/<\/head>/i, `<script>(() => {
        let restoring = false, timer;
        const stop = () => { clearInterval(timer); restoring = false; };
        for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) addEventListener(type, stop, true);
        addEventListener('message', e => {
          if (e.source !== parent || e.data?.type !== 'pi:restore-scroll' || !Number.isFinite(e.data.top)) return;
          stop(); restoring = true;
          let attempts = 0;
          timer = setInterval(() => {
            const el = document.querySelector('.docx-scroll');
            if (el && el.scrollHeight > el.clientHeight) el.scrollTop = e.data.top;
            if (++attempts >= 60 || (attempts >= 30 && el && Math.abs(el.scrollTop - e.data.top) < 1)) stop();
          }, 100);
        });
        document.addEventListener('scroll', e => {
          if (!restoring && e.target.matches?.('.docx-scroll')) parent.postMessage({ type:'pi:scroll', top:e.target.scrollTop }, '*');
        }, true);
      })()</script></head>`);
    }
    return new Response(preparePluginPanelHtml(html), { headers: panelHeaders });
  } catch (error) {
    return new Response(errorMessage(error), { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  let wrapper = getRpcSession(id);
  const body = await req.json().catch(() => null);
  // The launcher attaches to the agent's transport without running any tools.
  if (body?.method === "connect" && typeof body.server === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(body.server)) {
    try {
      if (!wrapper?.isAlive()) {
        const saved = await resolveSessionPath(id);
        if (!saved) return Response.json({ error: "找不到会话" }, { status: 404 });
        wrapper = (await startRpcSession(id, saved, undefined)).session;
      }
      const app = wrapper.listMcpApps().find(item => item.server === body.server)
        ?? await wrapper.connectMcpApp?.(body.server, req.signal);
      if (!app) return Response.json({ error: "当前会话未启用此插件" }, { status: 409 });
      return Response.json({ app });
    } catch (error) {
      return Response.json({ error: errorMessage(error) }, { status: 502 });
    }
  }
  if (!wrapper?.isAlive()) return Response.json({ error: { code: -32000, message: "会话已结束" } }, { status: 404 });
  const app = wrapper.listMcpApps?.().find((item) => item.server === body?.server && item.resourceUri === body?.resourceUri);
  if (!app || !["tools/call", "resources/read"].includes(body.method)) {
    return Response.json({ error: { code: -32601, message: "此面板未提供该操作" } }, { status: 400 });
  }
  try {
    const result = await wrapper.callMcpAppJsonRpc(app.server, body.method, body.params, { signal: req.signal });
    if (["ui://documents/panel.html", "ui://spreadsheets/panel.html", "ui://pdf/panel.html"].includes(app.resourceUri) && body.method === "resources/read") {
      const { contents } = result as { contents?: { uri: string; text?: string }[] };
      for (const item of contents ?? []) {
        if (typeof item.text === "string") item.text = adaptDocumentAsset(item.uri, item.text);
      }
    }
    return Response.json({ result });
  } catch (error) {
    return Response.json({ error: { code: -32000, message: errorMessage(error) } });
  }
}
