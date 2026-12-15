"use client";

import { modelIconKey, resolveCustomIcon } from "./model-icons";
import { useEffect, useRef, useState } from "react";

interface BuiltinSymbolSpec {
  symbol: string;
  color: boolean;
  label: string;
}

export const PROVIDER_ICON_PRESETS: readonly BuiltinSymbolSpec[] = [
  { symbol: "openai", color: false, label: "OpenAI" },
  { symbol: "anthropic", color: false, label: "Anthropic" },
  { symbol: "google", color: true, label: "Google" },
  { symbol: "deepseek", color: true, label: "DeepSeek" },
  { symbol: "qwen", color: true, label: "通义千问" },
  { symbol: "zhipu", color: true, label: "智谱" },
  { symbol: "zai", color: false, label: "Z.ai" },
  { symbol: "kimi", color: true, label: "Kimi" },
  { symbol: "moonshot", color: false, label: "Moonshot" },
  { symbol: "minimax", color: true, label: "MiniMax" },
  { symbol: "xai", color: false, label: "xAI" },
  { symbol: "grok", color: false, label: "Grok" },
  { symbol: "mistral", color: true, label: "Mistral" },
  { symbol: "openrouter", color: false, label: "OpenRouter" },
  { symbol: "groq", color: false, label: "Groq" },
  { symbol: "together", color: true, label: "Together" },
  { symbol: "cohere", color: true, label: "Cohere" },
  { symbol: "perplexity", color: true, label: "Perplexity" },
  { symbol: "githubcopilot", color: false, label: "Copilot" },
  { symbol: "aws", color: true, label: "Bedrock" },
  { symbol: "azure", color: true, label: "Azure" },
  { symbol: "nvidia", color: true, label: "NVIDIA" },
  { symbol: "huggingface", color: true, label: "HuggingFace" },
  { symbol: "fireworks", color: true, label: "Fireworks" },
  { symbol: "cerebras", color: true, label: "Cerebras" },
  { symbol: "cloudflare", color: true, label: "Cloudflare" },
  { symbol: "vercel", color: false, label: "Vercel" },
  { symbol: "antgroup", color: true, label: "AntGroup" },
  { symbol: "xiaomimimo", color: false, label: "Xiaomi" },
  { symbol: "llama-cpp", color: false, label: "llama.cpp" },
  { symbol: "opencode", color: false, label: "OpenCode" },
];

const SYMBOL_BY_NAME = new Map<string, BuiltinSymbolSpec>(
  PROVIDER_ICON_PRESETS.map((item) => [item.symbol, item]),
);

const PROVIDER_ICONS: Record<string, { symbol: string; color: boolean }> = {
  anthropic: { symbol: "anthropic", color: false },
  openai: { symbol: "openai", color: false },
  "openai-codex": { symbol: "openai", color: false },
  google: { symbol: "google", color: true },
  "google-vertex": { symbol: "google", color: true },
  "google-gemini-cli": { symbol: "google", color: true },
  "google-antigravity": { symbol: "google", color: true },
  "ant-ling": { symbol: "antgroup", color: true },
  deepseek: { symbol: "deepseek", color: true },
  groq: { symbol: "groq", color: false },
  "llama.cpp": { symbol: "llama-cpp", color: false },
  mistral: { symbol: "mistral", color: true },
  moonshotai: { symbol: "moonshot", color: false },
  "moonshotai-cn": { symbol: "moonshot", color: false },
  moonshot: { symbol: "moonshot", color: false },
  minimax: { symbol: "minimax", color: true },
  "minimax-cn": { symbol: "minimax", color: true },
  fireworks: { symbol: "fireworks", color: true },
  huggingface: { symbol: "huggingface", color: true },
  cerebras: { symbol: "cerebras", color: true },
  openrouter: { symbol: "openrouter", color: false },
  xai: { symbol: "xai", color: false },
  "cloudflare-ai-gateway": { symbol: "cloudflare", color: true },
  "cloudflare-workers-ai": { symbol: "cloudflare", color: true },
  "vercel-ai-gateway": { symbol: "vercel", color: false },
  "github-copilot": { symbol: "githubcopilot", color: false },
  "amazon-bedrock": { symbol: "aws", color: true },
  azure: { symbol: "azure", color: true },
  // pi's id before 1.0.3; a models.json block may still name it.
  "azure-openai-responses": { symbol: "azure", color: true },
  "kimi-coding": { symbol: "kimi", color: true },
  nvidia: { symbol: "nvidia", color: true },
  opencode: { symbol: "opencode", color: false },
  "opencode-go": { symbol: "opencode", color: false },
  qwen: { symbol: "qwen", color: true },
  dashscope: { symbol: "qwen", color: true },
  xiaomi: { symbol: "xiaomimimo", color: false },
  "xiaomi-token-plan-ams": { symbol: "xiaomimimo", color: false },
  "xiaomi-token-plan-cn": { symbol: "xiaomimimo", color: false },
  "xiaomi-token-plan-sgp": { symbol: "xiaomimimo", color: false },
  zai: { symbol: "zai", color: false },
  "zai-coding-cn": { symbol: "zai", color: false },
  zhipu: { symbol: "zhipu", color: true },
  bigmodel: { symbol: "zhipu", color: true },
  cohere: { symbol: "cohere", color: true },
  perplexity: { symbol: "perplexity", color: true },
  together: { symbol: "together", color: true },
  grok: { symbol: "grok", color: false },
};

const KEYWORD_MATCHERS: Array<{ test: RegExp; symbol: string }> = [
  { test: /(?:^|[-_/.])(?:anthropic|claude)(?:$|[-_/.])/i, symbol: "anthropic" },
  { test: /(?:^|[-_/.])(?:openai|chatgpt|codex|gpt)(?:$|[-_/.0-9])/i, symbol: "openai" },
  { test: /(?:^|[-_/.])(?:google|gemini|gemma|vertex|antigravity)(?:$|[-_/.])/i, symbol: "google" },
  { test: /(?:^|[-_/.])deepseek(?:$|[-_/.])/i, symbol: "deepseek" },
  { test: /(?:^|[-_/.])(?:qwen|qwq|dashscope|aliyun|alibaba)(?:$|[-_/.0-9])/i, symbol: "qwen" },
  { test: /(?:^|[-_/.])(?:zhipu|bigmodel|glm)(?:$|[-_/.0-9])/i, symbol: "zhipu" },
  { test: /(?:^|[-_/.])kimi(?:$|[-_/.])/i, symbol: "kimi" },
  { test: /(?:^|[-_/.])moonshot(?:$|[-_/.])/i, symbol: "moonshot" },
  { test: /(?:^|[-_/.])minimax(?:$|[-_/.])/i, symbol: "minimax" },
  { test: /(?:^|[-_/.])grok(?:$|[-_/.0-9])/i, symbol: "grok" },
  { test: /(?:^|[-_/.])xai(?:$|[-_/.])/i, symbol: "xai" },
  { test: /(?:^|[-_/.])(?:mistral|mixtral|codestral|pixtral)(?:$|[-_/.])/i, symbol: "mistral" },
  { test: /(?:^|[-_/.])openrouter(?:$|[-_/.])/i, symbol: "openrouter" },
  { test: /(?:^|[-_/.])groq(?:$|[-_/.])/i, symbol: "groq" },
  { test: /(?:^|[-_/.])together(?:$|[-_/.])/i, symbol: "together" },
  { test: /(?:^|[-_/.])cohere(?:$|[-_/.])/i, symbol: "cohere" },
  { test: /(?:^|[-_/.])perplexity(?:$|[-_/.])/i, symbol: "perplexity" },
  { test: /(?:^|[-_/.])copilot(?:$|[-_/.])/i, symbol: "githubcopilot" },
  { test: /(?:^|[-_/.])(?:bedrock|aws)(?:$|[-_/.])/i, symbol: "aws" },
  { test: /(?:^|[-_/.])azure(?:$|[-_/.])/i, symbol: "azure" },
  { test: /(?:^|[-_/.])nvidia(?:$|[-_/.])/i, symbol: "nvidia" },
  { test: /(?:^|[-_/.])huggingface(?:$|[-_/.])/i, symbol: "huggingface" },
  { test: /(?:^|[-_/.])fireworks(?:$|[-_/.])/i, symbol: "fireworks" },
  { test: /(?:^|[-_/.])cerebras(?:$|[-_/.])/i, symbol: "cerebras" },
  { test: /(?:^|[-_/.])cloudflare(?:$|[-_/.])/i, symbol: "cloudflare" },
  { test: /(?:^|[-_/.])vercel(?:$|[-_/.])/i, symbol: "vercel" },
  { test: /(?:^|[-_/.])(?:llama\.?cpp|llamacpp)(?:$|[-_/.])/i, symbol: "llama-cpp" },
  { test: /(?:^|[-_/.])xiaomi(?:$|[-_/.])/i, symbol: "xiaomimimo" },
  { test: /(?:^|[-_/.])zai(?:$|[-_/.])/i, symbol: "zai" },
  { test: /(?:^|[-_/.])opencode(?:$|[-_/.])/i, symbol: "opencode" },
];

// ── Client-side shared custom icon store ─────────────────────────────────────

let customIconsCache: Record<string, string> = {};
let customIconsLoaded = false;
let customIconsFlight: Promise<Record<string, string>> | null = null;
const customIconListeners = new Set<(icons: Record<string, string>) => void>();

function notifyCustomIcons(next: Record<string, string>) {
  customIconsCache = next;
  customIconsLoaded = true;
  for (const listener of customIconListeners) listener(next);
}

function ensureCustomIconsLoaded(): Promise<Record<string, string>> {
  if (customIconsLoaded) return Promise.resolve(customIconsCache);
  if (!customIconsFlight) {
    customIconsFlight = fetch("/api/provider-icons", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { icons?: Record<string, string> } | null) => {
        const next = data?.icons && typeof data.icons === "object" ? data.icons : {};
        notifyCustomIcons(next);
        return next;
      })
      .catch(() => {
        customIconsFlight = null;
        return customIconsCache;
      });
  }
  return customIconsFlight;
}

export function useCustomProviderIcons(): Record<string, string> {
  const [icons, setIcons] = useState<Record<string, string>>(() => customIconsCache);
  useEffect(() => {
    const listener = (next: Record<string, string>) => setIcons(next);
    customIconListeners.add(listener);
    if (customIconsLoaded) {
      setIcons(customIconsCache);
    } else {
      void ensureCustomIconsLoaded();
    }
    return () => {
      customIconListeners.delete(listener);
    };
  }, []);
  return icons;
}

export async function saveCustomProviderIcon(providerId: string, icon: string | null): Promise<Record<string, string>> {
  const res = await fetch("/api/provider-icons", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId, icon }),
  });
  const data = await res.json().catch(() => ({})) as { icons?: Record<string, string>; error?: string };
  if (!res.ok) throw new Error(data.error || "保存图标失败");
  const next = data.icons ?? {};
  notifyCustomIcons(next);
  return next;
}

export async function renameCustomProviderIcon(from: string, to: string): Promise<void> {
  if (!from || !to || from === to || !customIconsCache[from]) return;
  try {
    const res = await fetch("/api/provider-icons", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rename: { from, to } }),
    });
    const data = await res.json().catch(() => ({})) as { icons?: Record<string, string> };
    if (res.ok && data.icons) notifyCustomIcons(data.icons);
  } catch {
    // non-fatal
  }
}

export async function deleteCustomProviderIcon(providerId: string): Promise<void> {
  if (!providerId || !customIconsCache[providerId]) return;
  try {
    const res = await fetch("/api/provider-icons", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deleteId: providerId }),
    });
    const data = await res.json().catch(() => ({})) as { icons?: Record<string, string> };
    if (res.ok && data.icons) notifyCustomIcons(data.icons);
  } catch {
    // non-fatal
  }
}

function matchBuiltinSymbol(text: string): { symbol: string; color: boolean } | null {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return null;
  if (PROVIDER_ICONS[normalized]) return PROVIDER_ICONS[normalized];
  for (const matcher of KEYWORD_MATCHERS) {
    if (matcher.test.test(normalized)) {
      const spec = SYMBOL_BY_NAME.get(matcher.symbol);
      if (spec) return { symbol: spec.symbol, color: spec.color };
    }
  }
  return null;
}

function renderSymbolSvg(symbol: string, color: boolean, size: number) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={color ? undefined : "currentColor"}
      style={{ color: "var(--text-muted)", flexShrink: 0, display: "block" }}
    >
      <use href={`/provider-icons.svg#${symbol}`} />
    </svg>
  );
}

export function ProviderIcon({
  id,
  size,
  modelId,
  customIcon,
}: {
  id: string;
  size: number;
  /** Look up this model’s override before falling back to the provider. */
  modelId?: string;
  /** Explicit override icon value (`symbol:<name>` or image URL / data URL). */
  customIcon?: string | null;
}) {
  const customIcons = useCustomProviderIcons();
  const resolvedCustom = customIcon !== undefined ? customIcon : resolveCustomIcon(customIcons, id, modelId);

  if (resolvedCustom) {
    if (resolvedCustom.startsWith("symbol:")) {
      const symbolName = resolvedCustom.slice("symbol:".length);
      const spec = SYMBOL_BY_NAME.get(symbolName);
      if (spec) return renderSymbolSvg(spec.symbol, spec.color, size);
    } else if (/^(?:https?:\/\/|data:image\/)/i.test(resolvedCustom)) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={resolvedCustom}
          alt=""
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          aria-hidden="true"
          style={{
            width: size,
            height: size,
            borderRadius: Math.max(3, Math.round(size * 0.2)),
            objectFit: "cover",
            flexShrink: 0,
            display: "block",
          }}
        />
      );
    }
  }

  const byProvider = matchBuiltinSymbol(id);
  if (byProvider) return renderSymbolSvg(byProvider.symbol, byProvider.color, size);

  if (modelId) {
    const byModel = matchBuiltinSymbol(modelId);
    if (byModel) return renderSymbolSvg(byModel.symbol, byModel.color, size);
  }

  const label = id
    .split(/[-_]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        border: "1px solid var(--border)",
        borderRadius: Math.max(4, Math.round(size * 0.22)),
        color: "var(--text-dim)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        fontSize: Math.max(8, Math.floor(size * 0.42)),
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      {label}
    </span>
  );
}

/** Resize an uploaded raster image to <=96x96 PNG data URL; SVG files pass through as base64 data URL. */
function fileToCompactDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.type === "image/svg+xml") {
      if (file.size > 128 * 1024) {
        reject(new Error("SVG 图标不能超过 128KB"));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 96;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || maxSide) * scale));
        const h = Math.max(1, Math.round((img.height || maxSide) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(String(reader.result ?? ""));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      };
      img.onerror = () => reject(new Error("无法解析该图片文件"));
      img.src = String(reader.result ?? "");
    };
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export function ProviderIconPicker({ providerId, modelId }: { providerId: string; modelId?: string }) {
  const customIcons = useCustomProviderIcons();
  const iconKey = modelId ? modelIconKey(providerId, modelId) : providerId;
  const currentValue = customIcons[iconKey] ?? "";
  const [gridOpen, setGridOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(() => (currentValue.startsWith("http") ? currentValue : ""));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUrlDraft(currentValue.startsWith("http") ? currentValue : "");
    setError(null);
  }, [iconKey, currentValue]);

  const applyValue = async (next: string | null) => {
    setSaving(true);
    setError(null);
    try {
      await saveCustomProviderIcon(iconKey, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存图标失败");
    } finally {
      setSaving(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("请选择图片文件（PNG / JPG / WebP / SVG）");
      return;
    }
    try {
      const dataUrl = await fileToCompactDataUrl(file);
      await applyValue(dataUrl);
      setGridOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传图标失败");
    }
  };

  return (
    <div className="uwork-provider-icon-picker">
      <div className="uwork-provider-icon-top">
        <span className="uwork-provider-icon-preview" title={currentValue ? "自定义图标" : "自动识别"}>
          <ProviderIcon id={providerId} modelId={modelId} size={20} />
        </span>

        <div className="uwork-provider-icon-actions">
          <button
            type="button"
            className={`uwork-provider-icon-btn${gridOpen ? " is-active" : ""}`}
            disabled={saving}
            onClick={() => setGridOpen((v) => !v)}
          >
            <span>{gridOpen ? "收起内置图标" : "选择内置图标"}</span>
          </button>

          <button
            type="button"
            className="uwork-provider-icon-btn"
            disabled={saving}
            onClick={() => fileInputRef.current?.click()}
          >
            <span>上传图片</span>
          </button>

          {currentValue && (
            <button
              type="button"
              className="uwork-provider-icon-btn"
              disabled={saving}
              onClick={() => void applyValue(null)}
            >
              <span>{modelId ? "跟随渠道" : "重置默认"}</span>
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
          style={{ display: "none" }}
          onChange={(e) => void handleFileChange(e)}
        />
      </div>

      <div className="uwork-provider-icon-url-row">
        <input
          type="url"
          className="uwork-provider-icon-url-input"
          placeholder="或粘贴图片链接 https://..."
          value={urlDraft}
          disabled={saving}
          onChange={(e) => setUrlDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const trimmed = urlDraft.trim();
              if (trimmed) void applyValue(trimmed);
            }
          }}
          onBlur={() => {
            const trimmed = urlDraft.trim();
            if (trimmed && trimmed !== currentValue) {
              void applyValue(trimmed);
            }
          }}
        />
        {urlDraft.trim() && urlDraft.trim() !== currentValue && (
          <button
            type="button"
            className="uwork-provider-icon-btn"
            disabled={saving}
            onClick={() => void applyValue(urlDraft.trim())}
          >
            应用
          </button>
        )}
      </div>

      {gridOpen && (
        <div className="uwork-provider-icon-grid scrollbar-subtle" role="listbox" aria-label="内置图标">
          {PROVIDER_ICON_PRESETS.map((preset) => {
            const val = `symbol:${preset.symbol}`;
            const active = currentValue === val;
            return (
              <button
                key={preset.symbol}
                type="button"
                role="option"
                aria-selected={active}
                className={`uwork-provider-icon-preset${active ? " is-active" : ""}`}
                onClick={() => {
                  void applyValue(val);
                  setGridOpen(false);
                }}
              >
                {renderSymbolSvg(preset.symbol, preset.color, 20)}
                <span className="uwork-provider-icon-preset-label">{preset.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && <div className="uwork-provider-icon-error">{error}</div>}
    </div>
  );
}
