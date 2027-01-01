"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { readWidgetState, saveWidgetState } from "@/lib/panel-widget-state";
import { getFileApiUrl, useFileWatch } from "@/hooks/useFileWatch";
import { FileToolbar } from "./FileToolbar";

export const RIGHT_PANEL_MCP_APP_TAB_PREFIX = "mcp-app:";

export interface McpAppTabData {
  id: string;
  sessionId: string;
  filePath?: string;
  cwd?: string;
  server: string;
  toolName: string;
  resourceUri: string;
  title: string;
  iconUrl?: string;
  restore?: boolean;
  unread?: boolean;
  toolCallId?: string;
  toolInput?: unknown;
  toolResult?: unknown;
  isError?: boolean;
  inputRevision: number;
  resultRevision: number;
}

export function makeMcpAppTabId(sessionId: string, server: string, resourceUri: string): string {
  return `${RIGHT_PANEL_MCP_APP_TAB_PREFIX}${sessionId}:${server}:${resourceUri}`;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function detectHostTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  const theme = (document.documentElement.dataset.theme ?? "").toLowerCase();
  if (
    theme.includes("dark")
    || theme === "pine"
    || theme === "dusk"
    || theme === "ember"
    || theme === "slate"
    || theme === "zenburn"
  ) {
    return "dark";
  }
  return "light";
}

function normalizeToolResultForMcpApp(toolResult: unknown, isError?: boolean): Record<string, unknown> {
  if (isRecord(toolResult)) {
    return {
      content: Array.isArray(toolResult.content) ? toolResult.content : [],
      ...(isRecord(toolResult.structuredContent) ? { structuredContent: toolResult.structuredContent } : {}),
      ...(isRecord(toolResult.details) && !toolResult.structuredContent ? { structuredContent: toolResult.details } : {}),
      ...(isError || toolResult.isError ? { isError: true } : {}),
    };
  }
  return {
    content: typeof toolResult === "string" ? [{ type: "text", text: toolResult }] : [],
    ...(isError ? { isError: true } : {}),
  };
}

function triggerDownloadFromParams(params: Record<string, unknown>): void {
  const contents = Array.isArray(params.contents) ? params.contents : [];
  const item = contents.find(isRecord);
  const first = item && isRecord(item.resource) ? item.resource : item;
  if (!first) throw new Error("下载内容为空");
  const uri = typeof first.uri === "string" ? first.uri : "";
  const fileName = (typeof params.filename === "string" && params.filename.trim())
    || (typeof first.name === "string" && first.name)
    || uri.split("/").pop()
    || "download";
  const mimeType = typeof first.mimeType === "string" ? first.mimeType : "application/octet-stream";

  let blob: Blob | null = null;
  if (typeof first.blob === "string") {
    const bin = atob(first.blob);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    blob = new Blob([bytes], { type: mimeType });
  } else if (typeof first.text === "string") {
    blob = new Blob([first.text], { type: mimeType });
  }
  if (!blob) throw new Error("下载内容格式不受支持");

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const FORWARDED_RPC_METHODS = new Set(["tools/call", "resources/read"]);

export function McpAppTab({
  tab,
  visible,
  onReference,
  onRestore,
  onActiveDiagram,
  onOpenInPlugin,
}: {
  tab: McpAppTabData;
  visible: boolean;
  onOpenInPlugin: (path: string, server: string) => void;
  onRestore: (old: McpAppTabData, next: McpAppTabData) => void;
  onReference?: (path: string, selection: string) => void;
  onActiveDiagram: (tabId: string, id: string | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const initializedRef = useRef(false);
  const deliveredInputRevRef = useRef(0);
  const deliveredResultRevRef = useRef(0);
  const editorTokenRef = useRef<string | null>(null);
  const contextRef = useRef<{ path?: string; text: string } | null>(null);
  const latestTabRef = useRef(tab);
  latestTabRef.current = tab;

  const [listening, setListening] = useState(false);

  const { sessionId, server, resourceUri } = tab;
  const widgetKey = tab.id;
  const [retry, retryConnection] = useState(0);
  const [connected, setConnected] = useState(false);
  const [failure, setFailure] = useState("");
  const restore = Boolean(tab.restore || retry);
  useEffect(() => {
    if (!restore || !visible) return;
    const controller = new AbortController();
    const { filePath } = tab;
    const endpoint = `/api/agent/${encodeURIComponent(sessionId)}/mcp-app`;
    const reconnect = async () => {
      const response = await fetch(filePath ? `${endpoint}/open-file` : endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify(filePath ? { path: filePath, server } : { method: "connect", server }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? data.error ?? "无法连接插件");
      const app = filePath ? data : data.app;
      if (app.server !== server || app.resourceUri !== resourceUri) throw new Error("插件已变化，请重新打开");
      if (controller.signal.aborted) return;
      onRestore(tab, { ...tab, ...app, unread: false, restore: false, inputRevision: filePath ? 1 : 0, resultRevision: filePath ? 1 : 0 });
      retryConnection(0);
    };
    queueMicrotask(() => {
      if (!controller.signal.aborted) void reconnect().catch(error => {
        if (!controller.signal.aborted) setFailure(error.message);
      });
    });
    return () => controller.abort();
  }, [restore, retry, visible, tab, sessionId, server, resourceUri, onRestore]);
  useEffect(() => {
    if (restore || connected || !visible) return;
    const timer = setTimeout(() => setFailure("插件尚未响应"), 30000);
    return () => clearTimeout(timer);
  }, [restore, connected, visible]);
  const structured = isRecord(tab.toolResult) ? tab.toolResult.structuredContent : undefined;
  const doc = isRecord(structured) && isRecord(structured.document) ? structured.document : undefined;
  const kind = tab.filePath?.split(".").pop()?.toLowerCase();
  const units = kind === "xlsx" ? "个工作表" : kind === "pptx" ? "张幻灯片" : kind === "pdf" ? "页" : null;
  // Document apps render only a non-interactive glance in inline mode.
  const documentViewer = ["documents", "spreadsheets", "presentations", "pdf"].includes(server);
  const { bust, size: watchedSize } = useFileWatch({ filePath: tab.filePath ?? "", sourceSessionId: sessionId,
    enabled: visible && connected && documentViewer && Boolean(tab.filePath) });
  const [meta, setMeta] = useState<{ path: string; size: number }>();
  const size = typeof doc?.bytes === "number" ? doc.bytes
    : documentViewer ? watchedSize ?? undefined
    : meta?.path === tab.filePath ? meta?.size : undefined;
  useEffect(() => {
    const path = tab.filePath;
    if (documentViewer || !path || !visible || typeof doc?.bytes === "number") return;
    const controller = new AbortController();
    void fetch(getFileApiUrl(path, "meta", sessionId), { signal: controller.signal })
      .then(response => response.json())
      .then(data => { if (typeof data.size === "number") setMeta({ path, size: data.size }); })
      .catch(() => { /* A panel can also represent an unsaved document. */ });
    return () => controller.abort();
  }, [documentViewer, tab.filePath, visible, sessionId, doc?.bytes]);
  const synced = useRef(1);
  useEffect(() => { synced.current = 1; }, [tab.filePath]);
  useEffect(() => {
    if (!visible || !tab.filePath || !documentViewer || bust <= synced.current) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/agent/${encodeURIComponent(sessionId)}/mcp-app/open-file`, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({ path: tab.filePath, server }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (controller.signal.aborted) return;
        synced.current = bust;
        onRestore(tab, { ...tab, ...data, inputRevision: tab.inputRevision + 1, resultRevision: tab.resultRevision + 1 });
      } catch { if (!controller.signal.aborted) setFailure("文件更新失败，仍显示之前的版本"); }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [bust, visible, documentViewer, server, sessionId, onRestore, tab]);
  const fullPanelOnly = documentViewer || server === "jupyter-notebook" || server === "typst";
  // Keep the mode across resize/theme notifications without restarting the RPC
  // listener (its cleanup aborts requests and detaches active editors).
  const displayMode = useRef<"fullscreen" | "inline">(fullPanelOnly ? "fullscreen" : "inline");
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  const iframeSrc = `/api/agent/${encodeURIComponent(tab.sessionId)}/mcp-app?server=${encodeURIComponent(tab.server)}&uri=${encodeURIComponent(tab.resourceUri)}${documentViewer ? "&hostToolbar=1" : ""}`;

  const postToIframe = useCallback((payload: unknown) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(payload, "*");
  }, []);

  const buildHostContext = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    return {
      theme: detectHostTheme(),
      displayMode: displayMode.current,
      availableDisplayModes: fullPanelOnly ? ["fullscreen"] : ["inline", "fullscreen"],
      containerDimensions: {
        width: Math.max(320, Math.round(rect?.width ?? 720)),
        height: Math.max(240, Math.round(rect?.height ?? 600)),
      },
      locale: typeof navigator !== "undefined" ? navigator.language || "zh-CN" : "zh-CN",
      platform: "web",
    };
  }, [fullPanelOnly]);

  const flushToolNotifications = useCallback(() => {
    if (!initializedRef.current) return;
    const current = latestTabRef.current;
    if (current.inputRevision > deliveredInputRevRef.current) {
      deliveredInputRevRef.current = current.inputRevision;
      postToIframe({
        jsonrpc: "2.0",
        method: "ui/notifications/tool-input",
        params: {
          arguments: isRecord(current.toolInput) ? current.toolInput : {},
        },
      });
    }
    if (current.resultRevision > deliveredResultRevRef.current && current.toolResult !== undefined) {
      deliveredResultRevRef.current = current.resultRevision;
      if (current.filePath && current.server === "documents") {
        const offset = readWidgetState(`scroll:${current.id}:${current.filePath}`);
        postToIframe({ type: "pi:restore-scroll", top: typeof offset === "number" ? offset : 0 });
      }
      postToIframe({
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: normalizeToolResultForMcpApp(current.toolResult, current.isError),
      });
    }
  }, [postToIframe]);

  // Deliver subsequent open_* tool inputs & results when this tab is already mounted.
  useEffect(() => {
    flushToolNotifications();
  }, [tab.inputRevision, tab.resultRevision, flushToolNotifications]);

  // Main MCP Apps JSON-RPC 2.0 postMessage bridge.
  useEffect(() => {
    const lifecycleController = new AbortController();
    initializedRef.current = false;
    deliveredInputRevRef.current = 0;
    deliveredResultRevRef.current = 0;
    editorTokenRef.current = null;


    const replyResult = (id: string | number, result: unknown) => {
      postToIframe({ jsonrpc: "2.0", id, result });
    };

    const replyError = (id: string | number, code: number, message: string, data?: unknown) => {
      postToIframe({
        jsonrpc: "2.0",
        id,
        error: { code, message, ...(data !== undefined ? { data } : {}) },
      });
    };

    const handleMessage = (event: MessageEvent) => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (!iframeWindow || event.source !== iframeWindow) return;
      const current = latestTabRef.current;
      if (event.data?.type === "pi:scroll" && current.server === "documents" && current.filePath && Number.isFinite(event.data.top)) {
        try { saveWidgetState(`scroll:${current.id}:${current.filePath}`, event.data.top); } catch { /* optional */ }
        return;
      }
      const msg = event.data as JsonRpcMessage | null;
      if (!isRecord(msg) || msg.jsonrpc !== "2.0") return;
      const method = typeof msg.method === "string" ? msg.method : null;
      if (!method) return;
      const id = msg.id;
      const hasId = typeof id === "string" || typeof id === "number";
      const params = isRecord(msg.params) ? msg.params : {};

      if (method === "ui/initialize") {
        if (hasId) {
          const protocolVersion = typeof params.protocolVersion === "string" && params.protocolVersion
            ? params.protocolVersion
            : "2026-01-26";
          replyResult(id, {
            protocolVersion,
            hostInfo: { name: "PiStudio", version: process.env.NEXT_PUBLIC_APP_VERSION || "dev" },
            hostCapabilities: {
              downloadFile: {},
              openLinks: {},
              updateModelContext: { text: {} },
              experimental: { "zcode/widgetState": {} },
              serverTools: { listChanged: false },
              serverResources: { listChanged: false },
            },
            hostContext: { ...buildHostContext(), "zcode/widgetState": readWidgetState(widgetKey) },
          });
        }
        return;
      }

      if (method === "ui/notifications/initialized") {
        initializedRef.current = true;
        setConnected(true);
        setFailure("");
        flushToolNotifications();
        return;
      }

      if (FORWARDED_RPC_METHODS.has(method)) {
        if (!hasId) return;
        const reqId = id;
        const isAttachCall = method === "tools/call" && params.name === "_editor_attach";
        void fetch(`/api/agent/${encodeURIComponent(sessionId)}/mcp-app`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ server, resourceUri, method, params }),
          signal: lifecycleController.signal,
        })
          .then(async (res) => {
            const payload = await res.json().catch(() => null) as {
              result?: unknown;
              error?: { code?: number; message?: string; data?: unknown };
            } | null;
            if (lifecycleController.signal.aborted) return;
            if (!payload) {
              replyError(reqId, -32603, `MCP App bridge HTTP ${res.status}`);
              return;
            }
            if (payload.error) {
              if (isAttachCall || res.status === 404 || res.status === 503) setFailure(payload.error.message || "插件连接中断");
              replyError(
                reqId,
                typeof payload.error.code === "number" ? payload.error.code : -32603,
                payload.error.message || "MCP App RPC error",
                payload.error.data,
              );
              return;
            }
            if (isAttachCall && isRecord(payload.result) && isRecord(payload.result.structuredContent)) {
              const token = payload.result.structuredContent.token;
              if (typeof token === "string" && token) editorTokenRef.current = token;
            }
            replyResult(reqId, payload.result ?? {});
          })
          .catch((err: unknown) => {
            if (lifecycleController.signal.aborted) return;
            const message = err instanceof Error ? err.message : String(err);
            replyError(reqId, -32000, message);
          });
        return;
      }

      if (method === "ui/download-file") {
        if (!hasId) return;
        try {
          triggerDownloadFromParams(params);
          replyResult(id, {});
        } catch (error) {
          replyError(id, -32602, error instanceof Error ? error.message : "下载失败");
        }
        return;
      }

      if (method === "ui/set-widget-state") {
        try {
          saveWidgetState(widgetKey, params.widgetState);
          if (hasId) replyResult(id, {});
        } catch {
          if (hasId) replyError(id, -32000, "无法保存面板状态");
        }
        return;
      }

      if (method === "ui/update-model-context") {
        const info = params.structuredContent;
        if (server === "excalidraw" && isRecord(info) && info.kind === "active-diagram") {
          const diagramId = info.documentId;
          onActiveDiagram(widgetKey, typeof diagramId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(diagramId) ? diagramId : null);
          if (hasId) replyResult(id, {});
          return;
        }
        // A selection is transient. Only insert it when the user chooses 引用到对话.
        const text = Array.isArray(params.content) ? params.content.filter(isRecord)
          .map(item => item.type === "text" && typeof item.text === "string" ? item.text : "")
          .filter(Boolean).join("\n") : "";
        contextRef.current = { path: latestTabRef.current.filePath, text };
        if (hasId) replyResult(id, {});
        return;
      }

      if (method === "ui/request-display-mode") {
        const requested = params.mode;
        const previous = displayMode.current;
        if (requested === "fullscreen" || (requested === "inline" && !fullPanelOnly)) {
          displayMode.current = requested;
        }
        if (hasId) replyResult(id, { mode: displayMode.current });
        // The app renders from hostContext, not the response to its request.
        if (previous !== displayMode.current) {
          postToIframe({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: buildHostContext() });
        }
        return;
      }

      if (method === "ui/open-link") {
        let url: URL | undefined;
        try { if (typeof params.url === "string") url = new URL(params.url); } catch { /* invalid link */ }
        if (!url || !["http:", "https:"].includes(url.protocol) || !containerRef.current?.getClientRects().length) {
          if (hasId) replyResult(id, { isError: true });
          return;
        }
        // A sandboxed iframe's postMessage may arrive without user activation.
        if (navigator.userActivation?.isActive && document.activeElement === iframeRef.current) {
          window.open(url.href, "_blank", "noopener,noreferrer");
        } else {
          setPendingLink(url.href);
        }
        if (hasId) replyResult(id, {});
        return;
      }

      if (hasId) {
        if (method === "ping") replyResult(id, {});
        else replyError(id, -32601, `Unsupported method: ${method}`);
      }
    };

    const detachEditor = () => {
      const token = editorTokenRef.current;
      editorTokenRef.current = null;
      if (token) {
        // Best-effort detach so PhotoCraft / editor bridge releases its token cleanly when the tab is closed.
        void fetch(`/api/agent/${encodeURIComponent(sessionId)}/mcp-app`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            server, resourceUri,
            method: "tools/call",
            params: { name: "_editor_detach", arguments: { token } },
          }),
          keepalive: true,
        }).catch(() => {});
      }
    };
    // Browser navigation does not run React cleanup. A page kept in the
    // back/forward cache still owns its editor and will resume using it.
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) detachEditor();
    };
    window.addEventListener("message", handleMessage);
    window.addEventListener("pagehide", onPageHide);
    setListening(true);

    return () => {
      window.removeEventListener("message", handleMessage);
      window.removeEventListener("pagehide", onPageHide);
      lifecycleController.abort();
      detachEditor();
    };
  }, [sessionId, server, resourceUri, widgetKey, fullPanelOnly, buildHostContext, flushToolNotifications, postToIframe, onActiveDiagram, restore]);

  // Keep host theme & container dimensions synced with the mounted MCP App.
  useEffect(() => {
    const notifyContext = () => {
      if (!initializedRef.current) return;
      postToIframe({
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: buildHostContext(),
      });
    };

    const observer = new MutationObserver(notifyContext);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = typeof ResizeObserver !== "undefined" && containerRef.current
      ? new ResizeObserver(() => {
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(notifyContext, 120);
        })
      : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      observer.disconnect();
      resizeObserver?.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
    };
  }, [buildHostContext, postToIframe]);

  return (
    <div
      ref={containerRef}
      aria-busy={!connected && !failure}
      style={{
        display: visible ? "flex" : "none",
        height: "100%",
        flexDirection: "column",
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        position: "relative",
        background: "var(--bg)",
      }}
    >
      {tab.filePath && <FileToolbar key={tab.filePath} filePath={tab.filePath} cwd={tab.cwd} sourceSessionId={sessionId}
        activeServer={server} onOpenInPlugin={onOpenInPlugin}
        onMention={onReference ? () => {
          const selection = contextRef.current;
          if (tab.filePath) onReference(tab.filePath, selection?.path === tab.filePath ? selection.text : "");
        } : undefined}
        extra={<>
          <span>{kind?.toUpperCase()}</span>
          {units && typeof doc?.units === "number" && <span>{doc.units} {units}</span>}
          {size !== undefined && <span>{size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`}</span>}
        </>} />}
      {failure && <div role="alert" style={{ padding: 12, color: "var(--text-muted)", fontSize: 13, textAlign: "center" }}>
        {failure}
        <button type="button" style={{ marginLeft: 10, color: "var(--accent)" }} onClick={() => {
          if (connected && !window.confirm("重新连接会重新加载插件，未保存的修改可能丢失。继续吗？")) return;
          setFailure(""); setConnected(false); retryConnection(n => n + 1);
        }}>重新连接</button>
      </div>}
      {pendingLink && <div role="status" className="flex items-center gap-2 px-3 py-2 text-sm">
        <a className="min-w-0 flex-1 truncate text-accent underline" href={pendingLink} target="_blank" rel="noopener noreferrer"
          onClick={() => setPendingLink(null)}>打开 {pendingLink}</a>
        <button type="button" onClick={() => setPendingLink(null)}>关闭</button>
      </div>}
      {listening && !restore && <iframe
        ref={iframeRef}
        src={iframeSrc}
        title={tab.title}
        aria-label={tab.title}
        sandbox="allow-scripts allow-same-origin"
        style={{
          flex: 1,
          minHeight: 0,
          width: "100%",
          height: "100%",
          border: 0,
          background: "var(--bg)",
        }}
      />}
    </div>
  );
}
