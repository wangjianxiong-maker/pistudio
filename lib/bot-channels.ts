import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { invalidateModelRuntimeWithExtensions } from "@/lib/model-runtime";
import { refusal } from "@/lib/errors";

export type BotChannelType = "feishu" | "wecom" | "dingtalk" | "webhook";

export interface BotChannelAdapterView {
  id: string;
  type: BotChannelType;
  enabled: boolean;
  // Feishu
  appId?: string;
  // WeCom
  botId?: string;
  // DingTalk
  clientId?: string;
  // Webhook
  url?: string;
  method?: string;
  // Common options
  eventMode?: string;
  respondToMentionsOnly?: boolean;
  hasSecret: boolean;
  secretPreview?: string;
}

export interface BotChannelRouteView {
  alias: string;
  adapter: string;
  recipient: string;
}

export interface BotChannelsConfigView {
  packageInstalled: boolean;
  packageVersion: string | null;
  extensionEnabled: boolean;
  bridgeEnabled: boolean;
  adapters: BotChannelAdapterView[];
  routes: BotChannelRouteView[];
}

export interface SaveAdapterInput {
  id: string;
  type: BotChannelType;
  enabled?: boolean;
  appId?: string;
  appSecret?: string;
  botId?: string;
  secret?: string;
  clientId?: string;
  clientSecret?: string;
  url?: string;
  method?: string;
  eventMode?: string;
  respondToMentionsOnly?: boolean;
}

function settingsFilePath(agentDir = getAgentDir()): string {
  return path.join(agentDir, "settings.json");
}

function piChannelsPackageDir(): string {
  return path.join(process.cwd(), "node_modules", "@amaster.ai", "pi-channels");
}

function readPackageVersion(pkgDir: string): string | null {
  try {
    const pkgFile = path.join(pkgDir, "package.json");
    if (!existsSync(pkgFile)) return null;
    const parsed = JSON.parse(readFileSync(pkgFile, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : null;
  } catch {
    return null;
  }
}

function readSettingsJson(agentDir = getAgentDir()): Record<string, unknown> {
  const file = settingsFilePath(agentDir);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function writeSettingsJson(doc: Record<string, unknown>, agentDir = getAgentDir()): void {
  const file = settingsFilePath(agentDir);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", "utf8");
  renameSync(tmp, file);
}

function maskSecret(secret: unknown): { hasSecret: boolean; secretPreview?: string } {
  if (typeof secret !== "string" || !secret.trim()) return { hasSecret: false };
  const s = secret.trim();
  if (s.startsWith("${") && s.endsWith("}")) {
    return { hasSecret: true, secretPreview: s };
  }
  if (s.length <= 6) return { hasSecret: true, secretPreview: "••••••" };
  return { hasSecret: true, secretPreview: `${s.slice(0, 3)}••••${s.slice(-3)}` };
}

function isPiChannelsPackageEntry(entry: unknown, pkgDir: string): boolean {
  const src = typeof entry === "string"
    ? entry
    : entry && typeof entry === "object" && typeof (entry as { source?: unknown }).source === "string"
      ? (entry as { source: string }).source
      : "";
  return src === pkgDir || src === "npm:@amaster.ai/pi-channels" || src.endsWith("/@amaster.ai/pi-channels");
}

function isDisabledPackageEntry(entry: unknown): boolean {
  if (typeof entry === "string" || !entry || typeof entry !== "object") return false;
  const e = entry as Record<string, unknown>;
  return Array.isArray(e.extensions) && e.extensions.length === 0;
}

export function getBotChannelsConfig(agentDir = getAgentDir()): BotChannelsConfigView {
  const pkgDir = piChannelsPackageDir();
  const packageVersion = readPackageVersion(pkgDir);
  const packageInstalled = packageVersion !== null;

  const settings = readSettingsJson(agentDir);
  const packages = Array.isArray(settings.packages) ? settings.packages : [];
  const matchedPkg = packages.find((entry) => isPiChannelsPackageEntry(entry, pkgDir));
  const extensionEnabled = Boolean(matchedPkg && !isDisabledPackageEntry(matchedPkg));

  const rawChannels =
    settings["pi-channels"] && typeof settings["pi-channels"] === "object" && !Array.isArray(settings["pi-channels"])
      ? (settings["pi-channels"] as Record<string, unknown>)
      : {};

  const rawAdapters =
    rawChannels.adapters && typeof rawChannels.adapters === "object" && !Array.isArray(rawChannels.adapters)
      ? (rawChannels.adapters as Record<string, unknown>)
      : {};

  const adapters: BotChannelAdapterView[] = [];
  for (const [id, raw] of Object.entries(rawAdapters)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const cfg = raw as Record<string, unknown>;
    const type = cfg.type;
    if (type !== "feishu" && type !== "wecom" && type !== "dingtalk" && type !== "webhook") continue;
    const secretRaw =
      type === "feishu" ? cfg.appSecret :
      type === "wecom" ? cfg.secret :
      type === "dingtalk" ? cfg.clientSecret :
      undefined;
    const { hasSecret, secretPreview } = maskSecret(secretRaw);
    adapters.push({
      id,
      type,
      enabled: cfg.enabled !== false,
      appId: typeof cfg.appId === "string" ? cfg.appId : undefined,
      botId: typeof cfg.botId === "string" ? cfg.botId : undefined,
      clientId: typeof cfg.clientId === "string" ? cfg.clientId : undefined,
      url: typeof cfg.url === "string" ? cfg.url : undefined,
      method: typeof cfg.method === "string" ? cfg.method : undefined,
      eventMode: typeof cfg.eventMode === "string" ? cfg.eventMode : undefined,
      respondToMentionsOnly: typeof cfg.respondToMentionsOnly === "boolean" ? cfg.respondToMentionsOnly : true,
      hasSecret,
      secretPreview,
    });
  }

  const rawRoutes =
    rawChannels.routes && typeof rawChannels.routes === "object" && !Array.isArray(rawChannels.routes)
      ? (rawChannels.routes as Record<string, unknown>)
      : {};
  const routes: BotChannelRouteView[] = [];
  for (const [alias, raw] of Object.entries(rawRoutes)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.adapter === "string" && typeof r.recipient === "string") {
      routes.push({ alias, adapter: r.adapter, recipient: r.recipient });
    }
  }

  const bridgeRaw =
    rawChannels.bridge && typeof rawChannels.bridge === "object" && !Array.isArray(rawChannels.bridge)
      ? (rawChannels.bridge as Record<string, unknown>)
      : {};
  const bridgeEnabled = bridgeRaw.enabled === true;

  return {
    packageInstalled,
    packageVersion,
    extensionEnabled,
    bridgeEnabled,
    adapters,
    routes,
  };
}

function ensurePiChannelsPackageInSettings(settings: Record<string, unknown>, enable: boolean): void {
  const pkgDir = piChannelsPackageDir();
  if (!existsSync(pkgDir)) return;
  const current = Array.isArray(settings.packages) ? [...settings.packages] : [];
  const idx = current.findIndex((entry) => isPiChannelsPackageEntry(entry, pkgDir));
  if (enable) {
    if (idx === -1) current.push(pkgDir);
    else current[idx] = pkgDir;
  } else if (idx !== -1) {
    current[idx] = {
      source: pkgDir,
      extensions: [],
      skills: [],
      prompts: [],
      themes: [],
    };
  }
  settings.packages = current;
}

export function setBotChannelsExtensionEnabled(enabled: boolean, agentDir = getAgentDir()): BotChannelsConfigView {
  const settings = readSettingsJson(agentDir);
  ensurePiChannelsPackageInSettings(settings, enabled);
  writeSettingsJson(settings, agentDir);
  invalidateModelRuntimeWithExtensions();
  return getBotChannelsConfig(agentDir);
}

export function setBotChannelsBridgeEnabled(enabled: boolean, agentDir = getAgentDir()): BotChannelsConfigView {
  const settings = readSettingsJson(agentDir);
  const channels =
    settings["pi-channels"] && typeof settings["pi-channels"] === "object" && !Array.isArray(settings["pi-channels"])
      ? { ...(settings["pi-channels"] as Record<string, unknown>) }
      : {};
  const bridge =
    channels.bridge && typeof channels.bridge === "object" && !Array.isArray(channels.bridge)
      ? { ...(channels.bridge as Record<string, unknown>) }
      : {};
  bridge.enabled = enabled;
  channels.bridge = bridge;
  settings["pi-channels"] = channels;
  if (enabled) ensurePiChannelsPackageInSettings(settings, true);
  writeSettingsJson(settings, agentDir);
  invalidateModelRuntimeWithExtensions();
  return getBotChannelsConfig(agentDir);
}

export function saveBotChannelAdapter(input: SaveAdapterInput, agentDir = getAgentDir()): BotChannelsConfigView {
  const id = (input.id ?? "").trim();
  if (!id) throw refusal("通道标识不能为空", 400);

  const settings = readSettingsJson(agentDir);
  const channels =
    settings["pi-channels"] && typeof settings["pi-channels"] === "object" && !Array.isArray(settings["pi-channels"])
      ? { ...(settings["pi-channels"] as Record<string, unknown>) }
      : {};
  const adapters =
    channels.adapters && typeof channels.adapters === "object" && !Array.isArray(channels.adapters)
      ? { ...(channels.adapters as Record<string, unknown>) }
      : {};
  const prev =
    adapters[id] && typeof adapters[id] === "object" && !Array.isArray(adapters[id])
      ? (adapters[id] as Record<string, unknown>)
      : {};

  const next: Record<string, unknown> = { type: input.type };
  if (input.enabled === false) next.enabled = false;

  if (input.type === "feishu") {
    const appId = (input.appId ?? "").trim();
    const appSecret = (input.appSecret ?? "").trim() || (typeof prev.appSecret === "string" ? prev.appSecret : "");
    if (!appId) throw refusal("请填写飞书 App ID", 400);
    if (!appSecret) throw refusal("请填写飞书 App Secret", 400);
    next.appId = appId;
    next.appSecret = appSecret;
    next.eventMode = input.eventMode || "websocket";
    next.respondToMentionsOnly = input.respondToMentionsOnly ?? true;
  } else if (input.type === "wecom") {
    const botId = (input.botId ?? "").trim();
    const secret = (input.secret ?? "").trim() || (typeof prev.secret === "string" ? prev.secret : "");
    if (!botId) throw refusal("请填写企业微信 Bot ID", 400);
    if (!secret) throw refusal("请填写企业微信 Secret", 400);
    next.botId = botId;
    next.secret = secret;
    next.eventMode = input.eventMode || "websocket";
    next.respondToMentionsOnly = input.respondToMentionsOnly ?? true;
  } else if (input.type === "dingtalk") {
    const clientId = (input.clientId ?? "").trim();
    const clientSecret = (input.clientSecret ?? "").trim() || (typeof prev.clientSecret === "string" ? prev.clientSecret : "");
    if (!clientId) throw refusal("请填写钉钉 Client ID (AppKey)", 400);
    if (!clientSecret) throw refusal("请填写钉钉 Client Secret", 400);
    next.clientId = clientId;
    next.clientSecret = clientSecret;
    next.eventMode = input.eventMode || "stream";
    next.respondToMentionsOnly = input.respondToMentionsOnly ?? true;
  } else if (input.type === "webhook") {
    const url = (input.url ?? "").trim();
    if (!url) throw refusal("请填写 Webhook URL", 400);
    next.url = url;
    next.method = input.method || "POST";
  }

  adapters[id] = next;
  channels.adapters = adapters;
  settings["pi-channels"] = channels;
  ensurePiChannelsPackageInSettings(settings, true);
  writeSettingsJson(settings, agentDir);
  invalidateModelRuntimeWithExtensions();
  return getBotChannelsConfig(agentDir);
}

export function deleteBotChannelAdapter(id: string, agentDir = getAgentDir()): BotChannelsConfigView {
  const settings = readSettingsJson(agentDir);
  const channels =
    settings["pi-channels"] && typeof settings["pi-channels"] === "object" && !Array.isArray(settings["pi-channels"])
      ? { ...(settings["pi-channels"] as Record<string, unknown>) }
      : {};
  const adapters =
    channels.adapters && typeof channels.adapters === "object" && !Array.isArray(channels.adapters)
      ? { ...(channels.adapters as Record<string, unknown>) }
      : {};
  delete adapters[id];
  channels.adapters = adapters;
  settings["pi-channels"] = channels;
  writeSettingsJson(settings, agentDir);
  invalidateModelRuntimeWithExtensions();
  return getBotChannelsConfig(agentDir);
}

export function saveBotChannelRoute(alias: string, adapter: string, recipient: string, agentDir = getAgentDir()): BotChannelsConfigView {
  const cleanAlias = alias.trim();
  const cleanAdapter = adapter.trim();
  const cleanRecipient = recipient.trim();
  if (!cleanAlias || !cleanAdapter || !cleanRecipient) {
    throw refusal("请完整填写路由别名、通道与接收目标 ID", 400);
  }
  const settings = readSettingsJson(agentDir);
  const channels =
    settings["pi-channels"] && typeof settings["pi-channels"] === "object" && !Array.isArray(settings["pi-channels"])
      ? { ...(settings["pi-channels"] as Record<string, unknown>) }
      : {};
  const routes =
    channels.routes && typeof channels.routes === "object" && !Array.isArray(channels.routes)
      ? { ...(channels.routes as Record<string, unknown>) }
      : {};
  routes[cleanAlias] = { adapter: cleanAdapter, recipient: cleanRecipient };
  channels.routes = routes;
  settings["pi-channels"] = channels;
  writeSettingsJson(settings, agentDir);
  invalidateModelRuntimeWithExtensions();
  return getBotChannelsConfig(agentDir);
}

export function deleteBotChannelRoute(alias: string, agentDir = getAgentDir()): BotChannelsConfigView {
  const settings = readSettingsJson(agentDir);
  const channels =
    settings["pi-channels"] && typeof settings["pi-channels"] === "object" && !Array.isArray(settings["pi-channels"])
      ? { ...(settings["pi-channels"] as Record<string, unknown>) }
      : {};
  const routes =
    channels.routes && typeof channels.routes === "object" && !Array.isArray(channels.routes)
      ? { ...(channels.routes as Record<string, unknown>) }
      : {};
  delete routes[alias];
  channels.routes = routes;
  settings["pi-channels"] = channels;
  writeSettingsJson(settings, agentDir);
  invalidateModelRuntimeWithExtensions();
  return getBotChannelsConfig(agentDir);
}
