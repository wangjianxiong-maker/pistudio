"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { readWidgetState, saveWidgetState } from "@/lib/panel-widget-state";

interface LoadedSurface {
  pluginId: string;
  surface: {
    id: string;
    title: string;
    server: string;
    resourceUri: string;
  };
  html: string;
  mimeType: string;
}

function readHostTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  const attr = document.documentElement.getAttribute("data-theme") ?? "";
  if (/dark|pine|dusk|ember|slate|zenburn/i.test(attr)) return "dark";
  return "light";
}

function readHostCssVariables(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const cs = getComputedStyle(document.documentElement);
  const get = (name: string) => cs.getPropertyValue(name).trim();
  const vars: Record<string, string> = {};
  // Strictly official McpUiStyleVariableKey names (@modelcontextprotocol/ext-apps)
  const map: Record<string, string> = {
    "--color-background-primary": get("--bg"),
    "--color-background-secondary": get("--bg-panel"),
    "--color-background-tertiary": get("--bg-hover"),
    "--color-background-ghost": get("--bg-hover"),
    "--color-background-danger": get("--danger"),
    "--color-background-success": get("--success"),
    "--color-background-warning": get("--warning"),
    "--color-text-primary": get("--text"),
    "--color-text-secondary": get("--text-muted"),
    "--color-text-tertiary": get("--text-dim"),
    "--color-text-info": get("--accent"),
    "--color-text-danger": get("--danger"),
    "--color-text-success": get("--success"),
    "--color-text-warning": get("--warning"),
    "--color-border-primary": get("--border"),
    "--color-border-secondary": get("--border"),
    "--color-border-info": get("--accent"),
    "--color-border-danger": get("--danger"),
    "--color-border-success": get("--success"),
    "--color-border-warning": get("--warning"),
    "--color-ring-primary": get("--accent"),
    "--color-ring-info": get("--accent"),
    "--color-ring-danger": get("--danger"),
    "--color-ring-success": get("--success"),
    "--color-ring-warning": get("--warning"),
  };
  for (const [k, v] of Object.entries(map)) {
    if (v) vars[k] = v;
  }
  return vars;
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content && typeof content === "object" && "text" in content && typeof (content as { text?: unknown }).text === "string") {
    return (content as { text: string }).text;
  }
  return "";
}

export function PluginUiIframePane({
  pluginId,
  pluginName,
  cwd,
  onSendToChat,
}: {
  pluginId: string;
  pluginName: string;
  cwd: string;
  onSendToChat?: (text: string) => void;
}) {
  const [loaded, setLoaded] = useState<LoadedSurface | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const loadSeqRef = useRef(0);

  const loadSurface = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setLoaded(null);
    try {
      const qs = new URLSearchParams({ pluginId });
      if (cwd.trim()) qs.set("cwd", cwd.trim());
      const res = await fetch(`/api/plugin-ui?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : `无法加载插件「${pluginName}」界面`);
      }
      setLoaded(data as LoadedSurface);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : `无法加载插件「${pluginName}」界面`);
      setLoaded(null);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [pluginId, pluginName, cwd]);

  useEffect(() => {
    void loadSurface();
  }, [loadSurface, reloadNonce]);

  useEffect(() => {
    if (!loaded) return;
    const serverName = loaded.surface.server;
    const widgetKey = JSON.stringify([cwd, pluginId, loaded.surface.id]);

    const reply = (id: unknown, payload: { result?: unknown; error?: { code: number; message: string } }) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      win.postMessage(
        payload.error
          ? { jsonrpc: "2.0", id, error: payload.error }
          : { jsonrpc: "2.0", id, result: payload.result ?? {} },
        "*",
      );
    };

    const onMessage = async (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object" || (data as { jsonrpc?: unknown }).jsonrpc !== "2.0") return;
      const msg = data as { id?: unknown; method?: unknown; params?: Record<string, unknown> };
      const method = typeof msg.method === "string" ? msg.method : "";
      const hasId = msg.id !== undefined && msg.id !== null;

      if (!method) return;

      if (method === "ui/initialize") {
        const protocolVersion =
          typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2026-01-26";
        if (hasId) {
          reply(msg.id, {
            result: {
              protocolVersion,
              hostInfo: { name: "PiStudio", version: "0.21.0" },
              hostCapabilities: {
                openLinks: {},
                serverTools: {},
                serverResources: {},
                logging: {},
                message: { text: {} },
                updateModelContext: { text: {} },
                experimental: {
                  "zcode/widgetState": {},
                  "zcode/surface": { id: loaded.surface.id },
                },
              },
              hostContext: {
                "zcode/widgetState": readWidgetState(widgetKey),
                theme: readHostTheme(),
                displayMode: "fullscreen",
                availableDisplayModes: ["fullscreen", "inline"],
                locale: typeof navigator !== "undefined" && navigator.language ? navigator.language : "zh-CN",
                platform: "desktop",
                styles: {
                  variables: readHostCssVariables(),
                },
              },
            },
          });
        }
        return;
      }

      if (method === "ui/set-widget-state") {
        try {
          saveWidgetState(widgetKey, msg.params?.widgetState);
          if (hasId) reply(msg.id, { result: {} });
        } catch {
          if (hasId) reply(msg.id, { error: { code: -32000, message: "无法保存面板状态" } });
        }
        return;
      }

      if (method === "ping") {
        if (hasId) reply(msg.id, { result: {} });
        return;
      }

      if (method === "ui/request-display-mode") {
        if (hasId) reply(msg.id, { result: { mode: "fullscreen" } });
        return;
      }

      if (
        method === "ui/notifications/initialized" ||
        method === "ui/notifications/size-changed" ||
        method === "notifications/message"
      ) {
        return;
      }

      if (method === "ui/open-link") {
        const rawUrl = typeof msg.params?.url === "string" ? msg.params.url : "";
        if (/^https?:\/\//i.test(rawUrl)) {
          window.open(rawUrl, "_blank", "noopener,noreferrer");
        }
        if (hasId) reply(msg.id, { result: {} });
        return;
      }

      if (method === "ui/message" || method === "ui/update-model-context") {
        const text = extractTextFromContent(msg.params?.content);
        if (text && onSendToChat) {
          onSendToChat(text);
        }
        if (hasId) reply(msg.id, { result: {} });
        return;
      }

      if (
        method === "tools/call" ||
        method === "tools/list" ||
        method === "resources/read" ||
        method === "resources/list" ||
        method === "resources/templates/list"
      ) {
        try {
          const res = await fetch("/api/plugin-ui", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pluginId,
              serverName,
              cwd,
              method,
              params: msg.params ?? {},
            }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (hasId) {
              reply(msg.id, {
                error: { code: -32000, message: typeof body.error === "string" ? body.error : "插件调用失败" },
              });
            }
            return;
          }
          if (hasId) reply(msg.id, { result: body.result });
        } catch (err) {
          if (hasId) {
            reply(msg.id, {
              error: { code: -32000, message: err instanceof Error ? err.message : "网络请求失败" },
            });
          }
        }
        return;
      }

      if (hasId) {
        reply(msg.id, { error: { code: -32601, message: `Method not supported: ${method}` } });
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [loaded, pluginId, cwd, onSendToChat]);

  if (loading) {
    return (
      <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, color: "var(--text-muted)", fontSize: 13 }}>
        <div>正在启动「{pluginName}」应用界面…</div>
      </div>
    );
  }

  if (error || !loaded) {
    return (
      <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 24, textAlign: "center" }}>
        <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}>无法打开「{pluginName}」</div>
        <div style={{ fontSize: 12.5, color: "var(--text-muted)", maxWidth: 420, lineHeight: 1.5 }}>
          {error || "未能读取插件 UI 资源"}
        </div>
        <button
          type="button"
          className="uwork-plugin-tab-secondary-btn"
          onClick={() => setReloadNonce((n) => n + 1)}
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      key={`${loaded.pluginId}:${loaded.surface.id}:${reloadNonce}`}
      title={loaded.surface.title || pluginName}
      srcDoc={loaded.html}
      sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"
      style={{
        width: "100%",
        height: "100%",
        border: 0,
        display: "block",
        background: "var(--bg)",
      }}
    />
  );
}
