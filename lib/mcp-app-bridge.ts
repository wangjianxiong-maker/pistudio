import { createMcpToolName } from "@earendil-works/pi-mcp";

/** Minimal transport surface `McpAppBridge` attaches to (same shape as `ObservedTransport`). */
export interface BridgeableMcpTransport {
  send(message: unknown): Promise<void>;
  onMessage(listener: (message: unknown) => void): () => void;
  onClose(listener: () => void): () => void;
}

export interface McpAppToolDescriptor {
  server: string;
  toolName: string;
  fullToolName: string;
  resourceUri: string;
  surface?: string;
  title: string;
}

export type McpAppAllowedMethod = "tools/call" | "resources/read";

export class McpAppRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "McpAppRpcError";
    this.code = code;
    this.data = data;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractToolResourceUri(tool: Record<string, unknown>): { resourceUri: string; surface?: string } | null {
  const meta = isRecord(tool._meta) ? tool._meta : null;
  if (!meta) return null;
  const ui = isRecord(meta.ui) ? meta.ui : null;
  if (ui && typeof ui.resourceUri === "string" && ui.resourceUri.trim()) {
    return {
      resourceUri: ui.resourceUri.trim(),
      surface: typeof ui.surface === "string" ? ui.surface : undefined,
    };
  }
  // Legacy / alternative key used by some MCP App servers
  const legacyUri = meta["ui/resourceUri"];
  if (typeof legacyUri === "string" && legacyUri.trim()) {
    return { resourceUri: legacyUri.trim() };
  }
  return null;
}

function friendlyServerTitle(server: string): string {
  const map: Record<string, string> = {
    photocraft: "PhotoCraft",
    wordcraft: "WordCraft", gridcraft: "GridCraft", deckcraft: "DeckCraft", pdfcraft: "PdfCraft",
    designcraft: "DesignCraft", vectorcraft: "VectorCraft", soundcraft: "SoundCraft", cadcraft: "CADCraft",
    typst: "Typst 工作台",
    spreadsheets: "电子表格",
    excalidraw: "Excalidraw",
    "jupyter-notebook": "Jupyter Notebook",
    pdf: "PDF",
    presentations: "演示文档",
    documents: "Word文档",
  };
  return map[server.toLowerCase()] ?? server;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

const DEFAULT_RPC_TIMEOUT_MS = 60_000;
const MAX_RPC_TIMEOUT_MS = 120_000;

/**
 * Side-channel MCP Apps bridge attached to one live `McpTransport` before `McpClient`
 * subscribes to it.
 *
 * - Passively taps `tools/list` / `server/discover` responses to discover every tool
 *   carrying `_meta.ui.resourceUri` (MCP Apps `ui://...` panels).
 * - Sends host-initiated JSON-RPC requests (`tools/call`, `resources/read`)
 *   using isolated `__pistudio_mcp_app_*` request IDs and intercepts their responses before
 *   they reach `McpClient` (which rejects unknown response IDs).
 */
export class McpAppTransportBridge {
  readonly server: string;
  private readonly rawSend: (message: unknown) => Promise<void>;
  private readonly pending = new Map<string, PendingRpc>();
  private readonly listRequestIds = new Set<unknown>();
  private readonly initRequestIds = new Set<unknown>();
  private readonly panelTools = new Set<string>();
  private readonly toolsByName = new Map<string, McpAppToolDescriptor>();
  private readonly toolsByFullName = new Map<string, McpAppToolDescriptor>();
  private serverTitle: string;
  private closed = false;
  private seq = 0;

  constructor(server: string, transport: BridgeableMcpTransport) {
    this.server = server;
    this.serverTitle = friendlyServerTitle(server);

    const rawSend = transport.send.bind(transport);
    const rawOnMessage = transport.onMessage.bind(transport);
    this.rawSend = rawSend;

    // Track `initialize`, `server/discover`, and `tools/list` requests made by McpClient.
    transport.send = (message: unknown) => {
      if (isRecord(message) && typeof message.method === "string" && message.id !== undefined) {
        if (message.method === "tools/list" || message.method === "server/discover") {
          this.listRequestIds.add(message.id);
        }
        if (message.method === "initialize" || message.method === "server/discover") {
          this.initRequestIds.add(message.id);
        }
      }
      return rawSend(message);
    };

    // Intercept side-channel responses before any downstream listener (watchTransport / McpClient) sees them.
    transport.onMessage = (listener: (message: unknown) => void) => {
      return rawOnMessage((message) => {
        if (this.isOwnResponse(message)) return;
        listener(message);
      });
    };

    // Install our own listener directly on the raw transport so we handle both
    // side-channel responses and passive discovery from McpClient responses.
    rawOnMessage((message) => {
      this.handleIncoming(message);
    });

    transport.onClose(() => {
      this.closed = true;
      for (const [id, entry] of this.pending) {
        this.pending.delete(id);
        clearTimeout(entry.timer);
        if (entry.signal && entry.onAbort) {
          entry.signal.removeEventListener("abort", entry.onAbort);
        }
        entry.reject(new McpAppRpcError(-32000, `MCP server "${this.server}" connection closed`));
      }
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  getTools(): McpAppToolDescriptor[] {
    return [...this.toolsByName.values()];
  }

  findTool(fullToolName: string): McpAppToolDescriptor | null {
    return this.toolsByFullName.get(fullToolName) ?? null;
  }

  private isOwnResponse(message: unknown): boolean {
    if (!isRecord(message)) return false;
    if (message.method !== undefined) return false;
    return typeof message.id === "string" && message.id.startsWith("__pistudio_mcp_app_");
  }

  private handleIncoming(message: unknown): void {
    if (!isRecord(message) || message.method !== undefined || message.id === undefined) return;

    if (typeof message.id === "string" && message.id.startsWith("__pistudio_mcp_app_")) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (entry.signal && entry.onAbort) {
        entry.signal.removeEventListener("abort", entry.onAbort);
      }
      if (isRecord(message.error)) {
        const code = typeof message.error.code === "number" ? message.error.code : -32603;
        const msg = typeof message.error.message === "string" ? message.error.message : "MCP RPC error";
        entry.reject(new McpAppRpcError(code, msg, message.error.data));
      } else {
        entry.resolve(message.result);
      }
      return;
    }

    if (this.initRequestIds.delete(message.id) && isRecord(message.result)) {
      const info = isRecord(message.result.serverInfo) ? message.result.serverInfo : null;
      const title = (typeof info?.title === "string" && info.title.trim())
        || (typeof info?.name === "string" && info.name.trim())
        || null;
      if (title) {
        this.serverTitle = friendlyServerTitle(title);
      }
    }

    if (this.listRequestIds.delete(message.id) && isRecord(message.result)) {
      const tools = Array.isArray(message.result.tools) ? message.result.tools : [];
      for (const rawTool of tools) {
        if (!isRecord(rawTool) || typeof rawTool.name !== "string") continue;
        const meta = isRecord(rawTool._meta) ? rawTool._meta : {};
        const visibility = isRecord(meta.ui) ? meta.ui.visibility : null;
        // The Office viewers finish a file import by calling open_document,
        // explicitly shared between the app and the model. Keep all other
        // shared tools behind the existing host-mediated path.
        const sharedDocumentOpener = rawTool.name === "open_document"
          && ["pdf", "documents", "presentations", "spreadsheets"].includes(this.server);
        if (Array.isArray(visibility) && visibility.includes("app") && (!visibility.includes("model") || sharedDocumentOpener)) {
          this.panelTools.add(rawTool.name);
        }
        const ui = extractToolResourceUri(rawTool);
        if (!ui) continue;
        const fullToolName = createMcpToolName(this.server, rawTool.name);
        const descriptor: McpAppToolDescriptor = {
          server: this.server,
          toolName: rawTool.name,
          fullToolName,
          resourceUri: ui.resourceUri,
          surface: ui.surface,
          title: this.serverTitle,
        };
        this.toolsByName.set(rawTool.name, descriptor);
        this.toolsByFullName.set(fullToolName, descriptor);
      }
    }
  }

  /** Open a workspace file through one of this server's panel tools (open_editor / open_document / …). */
  async openFile(toolName: string, args: Record<string, unknown>, signal: AbortSignal, timeoutMs?: number) {
    const app = this.toolsByName.get(toolName);
    if (!app) throw new Error(`插件 ${this.server} 未提供 ${toolName}`);
    const result = await this.request("tools/call", { name: app.toolName, arguments: args }, { signal, timeoutMs });
    if (!isRecord(result) || result.isError) {
      const first = isRecord(result) && Array.isArray(result.content) ? result.content[0] : null;
      const text = isRecord(first) && typeof first.text === "string" ? first.text : null;
      throw new Error(text || `插件 ${this.server} 无法打开该文件`);
    }
    return { app, result };
  }

  callJsonRpc(
    method: McpAppAllowedMethod,
    params: Record<string, unknown> = {},
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<unknown> {
    if (method === "tools/call" && !this.panelTools.has(String(params?.name))) {
      return Promise.reject(new McpAppRpcError(-32601, "Tool is not exposed for panel callbacks"));
    }
    const diagram = this.server === "excalidraw" && typeof params.uri === "string"
      && /^excalidraw:\/\/document\/[A-Za-z0-9_-]{1,128}$/.test(params.uri);
    if (method === "resources/read" && !diagram && (typeof params?.uri !== "string" || !params.uri.startsWith("ui://"))) {
      return Promise.reject(new McpAppRpcError(-32602, "Expected a UI resource URI"));
    }
    return this.request(method, params, options);
  }

  private request(method: McpAppAllowedMethod, params: Record<string, unknown>, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new McpAppRpcError(-32000, `MCP server "${this.server}" is not connected`));
    }
    if (options?.signal?.aborted) {
      return Promise.reject(new McpAppRpcError(-32001, "Request aborted"));
    }

    const id = `__pistudio_mcp_app_${++this.seq}`;
    const timeoutMs = Math.min(
      Math.max(1000, options?.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS),
      MAX_RPC_TIMEOUT_MS,
    );

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        clearTimeout(entry.timer);
        if (entry.signal && entry.onAbort) {
          entry.signal.removeEventListener("abort", entry.onAbort);
        }
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new McpAppRpcError(-32002, `MCP App request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const onAbort = () => {
        cleanup();
        // Best-effort cancellation notification so long polls like `_editor_poll` unblock cleanly.
        void this.rawSend({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: id, reason: "Client closed" },
        }).catch(() => {});
        reject(new McpAppRpcError(-32001, "Request aborted"));
      };

      if (options?.signal) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      this.pending.set(id, { resolve, reject, timer, onAbort, signal: options?.signal });

      this.rawSend({
        jsonrpc: "2.0",
        id,
        method,
        params,
      }).catch((err: unknown) => {
        cleanup();
        reject(
          err instanceof Error
            ? new McpAppRpcError(-32000, err.message)
            : new McpAppRpcError(-32000, String(err)),
        );
      });
    });
  }
}

const WORD_CANVAS_PADDING = 4;

export function adaptDocumentAsset(uri: string, text: string): string {
  // The Word viewer uses the same inset for fitting pages and anchoring zoom.
  if (uri === "ui://documents/assets/panel.css") {
    return text.replace(/(\.docx-scroll\s*\{\s*padding:\s*)16px/, `$1${WORD_CANVAS_PADDING}px`);
  }
  if (/^ui:\/\/documents\/assets\/bundle-\d+\.txt$/.test(uri)) {
    return text.replace(/(var (\w+)=)16(?=,\w+=\(0,\w+\.forwardRef\)[\s\S]{0,600}\.width-\2\*2\))/, `$1${WORD_CANVAS_PADDING}`);
  }
  // Chromium fails to fetch a blob module worker from the opaque sandbox origin.
  // The bundled XLSX reader has no imports or exports. Its only module syntax
  // supplies the fallback WASM base URL. Keep the sandbox and CSP intact.
  if (/^ui:\/\/pdf\/assets\/bundle-\d+\.txt$/.test(uri)) {
    return text.replace(/(port:new Worker\(\w+),\{type:"module"\}\)/, "$1)");
  }
  if (uri === "ui://pdf/assets/pdf-worker.js") {
    return text.replaceAll("import.meta.url", "self.location.href").replace("export{WorkerMessageHandler};", "");
  }
  if (/^ui:\/\/spreadsheets\/assets\/bundle-\d+\.txt$/.test(uri)) {
    return text.replace('new Worker(globalThis.__officeXlsxWorkerUrl,{type:"module"})',
      'new Worker(globalThis.__officeXlsxWorkerUrl)');
  }
  if (uri === "ui://spreadsheets/assets/xlsx-worker.js") {
    return text.replace('new URL("duke_sheets_wasm_bg.wasm",import.meta.url)',
      'new URL("duke_sheets_wasm_bg.wasm",self.location.href)');
  }
  return text;
}
