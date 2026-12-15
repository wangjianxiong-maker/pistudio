import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

const MAX_ICON_VALUE_LENGTH = 262_144; // 256 KB cap for uploaded data URLs

export const ALLOWED_PROVIDER_ICON_SYMBOLS = new Set([
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "qwen",
  "zhipu",
  "zai",
  "kimi",
  "moonshot",
  "minimax",
  "xai",
  "grok",
  "mistral",
  "cohere",
  "groq",
  "together",
  "openrouter",
  "aws",
  "azure",
  "githubcopilot",
  "huggingface",
  "fireworks",
  "cerebras",
  "cloudflare",
  "vercel",
  "nvidia",
  "perplexity",
  "antgroup",
  "xiaomimimo",
  "llama-cpp",
  "opencode",
]);

function storePath(agentDir = getAgentDir()): string {
  return path.join(agentDir, "pistudio-provider-icons.json");
}

export function isValidProviderIconValue(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.length > MAX_ICON_VALUE_LENGTH) return false;
  if (value.startsWith("symbol:")) {
    return ALLOWED_PROVIDER_ICON_SYMBOLS.has(value.slice("symbol:".length));
  }
  if (/^https?:\/\/\S+$/i.test(value)) {
    return true;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(value)) {
    return true;
  }
  return false;
}

export function readProviderIcons(agentDir = getAgentDir()): Record<string, string> {
  const file = storePath(agentDir);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const rawIcons = (parsed as { icons?: unknown }).icons;
    if (!rawIcons || typeof rawIcons !== "object" || Array.isArray(rawIcons)) return {};
    const out: Record<string, string> = {};
    for (const [key, val] of Object.entries(rawIcons)) {
      const k = key.trim();
      if (k && typeof val === "string" && isValidProviderIconValue(val)) {
        out[k] = val.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeProviderIcons(icons: Record<string, string>, agentDir = getAgentDir()): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(icons)) {
    const k = key.trim();
    const v = typeof val === "string" ? val.trim() : "";
    if (k && v && isValidProviderIconValue(v)) {
      clean[k] = v;
    }
  }
  const file = storePath(agentDir);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ icons: clean }, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, file);
  return clean;
}
