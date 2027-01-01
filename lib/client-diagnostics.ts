export interface ClientDiagnosticEntry {
  id: string;
  at: number;
  area: string;
  source: "boundary" | "window" | "unhandledrejection";
  name: string;
  message: string;
  stack?: string;
  componentStack?: string;
  path?: string;
  sessionId?: string;
  version?: string;
}

const STORAGE_KEY = "pistudio.client.diagnostics.v1";
const MAX_ENTRIES = 30;
const MAX_TEXT = 6000;

/** Remove common credential shapes before error text leaves memory for the UI/clipboard/agent. */
export function redactDiagnosticText(value: unknown): string {
  let text = typeof value === "string" ? value : String(value ?? "");
  text = text.replace(/data:[^;,\s]+;base64,[A-Za-z0-9+/=]+/gi, "[data-url]");
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
  text = text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]");
  text = text.replace(
    /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|password|passwd|secret|authorization|cookie)\s*["']?\s*[:=]\s*["']?)([^\s"',;&}]+)/gi,
    "$1[redacted]",
  );
  text = text.replace(
    /([?&](?:token|key|password|secret|code)=)[^&#\s]+/gi,
    "$1[redacted]",
  );
  text = text.replace(/[A-Za-z0-9+/]{120,}={0,2}/g, "[base64]");
  text = text.trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

export function isIgnorableDiagnostic(name: string, message: string): boolean {
  const combined = `${name} ${message}`;
  return /\bAbortError\b|The user aborted a request|signal is aborted|ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i.test(
    combined,
  );
}

function errorDetails(error: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: error.name || "Error",
      message: error.message || nameFallback(error),
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  if (typeof error === "string") return { name: "Error", message: error };
  if (error && typeof error === "object") {
    const record = error as {
      name?: unknown;
      message?: unknown;
      stack?: unknown;
    };
    return {
      name: typeof record.name === "string" ? record.name : "Error",
      message: typeof record.message === "string" ? record.message : "未知错误",
      ...(typeof record.stack === "string" ? { stack: record.stack } : {}),
    };
  }
  return { name: "Error", message: String(error ?? "未知错误") };
}
function nameFallback(error: Error): string {
  return error.name || "未知错误";
}

export function makeClientDiagnostic(input: {
  error: unknown;
  area: string;
  source: ClientDiagnosticEntry["source"];
  componentStack?: string | null;
  sessionId?: string;
}): ClientDiagnosticEntry | null {
  const details = errorDetails(input.error);
  if (isIgnorableDiagnostic(details.name, details.message)) return null;
  const message = redactDiagnosticText(details.message);
  const stack = details.stack ? redactDiagnosticText(details.stack) : undefined;
  const componentStack = input.componentStack
    ? redactDiagnosticText(input.componentStack)
    : undefined;
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    area: redactDiagnosticText(input.area).slice(0, 80),
    source: input.source,
    name: redactDiagnosticText(details.name).slice(0, 80),
    message,
    ...(stack ? { stack } : {}),
    ...(componentStack ? { componentStack } : {}),
    path: typeof window !== "undefined" ? window.location.pathname : undefined,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    version: process.env.NEXT_PUBLIC_APP_VERSION,
  };
}

function loadStored(): ClientDiagnosticEntry[] {
  try {
    if (typeof sessionStorage === "undefined") return [];
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is ClientDiagnosticEntry => {
        if (!entry || typeof entry !== "object") return false;
        const e = entry as Partial<ClientDiagnosticEntry>;
        return (
          typeof e.id === "string" &&
          typeof e.at === "number" &&
          typeof e.area === "string" &&
          (e.source === "boundary" ||
            e.source === "window" ||
            e.source === "unhandledrejection") &&
          typeof e.name === "string" &&
          typeof e.message === "string"
        );
      })
      .slice(0, MAX_ENTRIES)
      .map((entry) => ({
        ...entry,
        message: redactDiagnosticText(entry.message),
        ...(entry.stack ? { stack: redactDiagnosticText(entry.stack) } : {}),
        ...(entry.componentStack
          ? { componentStack: redactDiagnosticText(entry.componentStack) }
          : {}),
      }));
  } catch {
    return [];
  }
}

let entries: ClientDiagnosticEntry[] = loadStored();
const listeners = new Set<() => void>();
function persist() {
  try {
    if (typeof sessionStorage !== "undefined")
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* storage optional */
  }
}
function emit() {
  for (const listener of listeners) listener();
}
export function subscribeClientDiagnostics(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getClientDiagnostics() {
  return entries;
}
export function recordClientError(
  input: Parameters<typeof makeClientDiagnostic>[0] & {
    direct?: ClientDiagnosticEntry | null;
  },
): ClientDiagnosticEntry | null {
  const entry = input.direct ?? makeClientDiagnostic(input);
  if (!entry) return null;
  // React may report the same caught error through window too: keep one occurrence in a short window.
  const duplicate = entries.some(
    (existing) =>
      existing.name === entry.name &&
      existing.message === entry.message &&
      Math.abs(existing.at - entry.at) < 2500,
  );
  if (duplicate) return entry;
  entries = [entry, ...entries].slice(0, MAX_ENTRIES);
  persist();
  emit();
  return entry;
}
export function addClientDiagnostic(entry: ClientDiagnosticEntry) {
  return recordClientError({
    direct: entry,
    error: new Error(entry.message),
    area: entry.area,
    source: entry.source,
  });
}
export function clearClientDiagnostics() {
  entries = [];
  persist();
  emit();
}

export function formatClientDiagnostic(
  entry: ClientDiagnosticEntry,
  forAgent = false,
): string {
  const stack = entry.stack
    ? entry.stack.split("\n").slice(0, 8).join("\n")
    : "";
  if (forAgent) {
    return [
      "请帮我排查这个 PiStudio 界面错误（先分析原因并给修复建议，不要自动修改文件）：",
      `区域：${entry.area}`,
      `错误：${entry.name}: ${entry.message}`,
      stack ? `堆栈：\n${stack}` : "",
      entry.version ? `版本：${entry.version}` : "",
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 2400);
  }
  return [
    `[${new Date(entry.at).toISOString()}] ${entry.area} (${entry.source}) ${entry.name}: ${entry.message}`,
    entry.path ? `页面：${entry.path}` : "",
    stack,
    entry.componentStack
      ? `组件：${entry.componentStack.split("\n").slice(0, 6).join(" | ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

let installed = false;
export function installClientDiagnostics(): () => void {
  if (typeof window === "undefined" || installed) return () => {};
  installed = true;
  const onError = (event: ErrorEvent) => {
    if (!event.error) return;
    recordClientError({ error: event.error, area: "window", source: "window" });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    recordClientError({
      error: event.reason,
      area: "window",
      source: "unhandledrejection",
    });
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    installed = false;
  };
}
