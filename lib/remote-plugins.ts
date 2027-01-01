import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { refusal } from "./errors";

const decompress = promisify(gunzip);
const DEFAULT_REVISION = "7394e126440503d0c8c787704a8b6e2138f6f075";
const DEFAULT_SHA = "c61a9a1d969f30de35f79f6d81b6304a9b4370bfb69c562a0477250ba4e0bb70";
const CATALOG_LIMIT = 1024 * 1024;
const TTL = 15 * 60_000;

export interface RemotePlugin {
  id: string; name: string; displayName: string; version: string; description: string;
  author: string; category: string; requirements: string; componentTypes: string[];
  keywords?: string[]; homepage?: string; iconSha256?: string;
  files: number; bytes: number; sha256: string;
}

function release() {
  const revision = process.env.PISTUDIO_MARKET_REVISION || DEFAULT_REVISION;
  const sha = process.env.PISTUDIO_MARKET_SHA256 || DEFAULT_SHA;
  if (!/^[a-f0-9]{40}$/.test(revision) || !/^[a-f0-9]{64}$/.test(sha)) throw refusal("插件市场版本配置错误", 400);
  return { base: `https://raw.githubusercontent.com/wangjianxiong-maker/pistudio/${revision}`, sha };
}

export function remoteIcon(id: string) {
  return `${release().base}/public/plugin-icons/${id}.png`;
}

async function download(file: string, limit: number, timeout: number) {
  const response = await fetch(`${release().base}/bundled-plugins/${file}`, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error(`无法下载插件资源 ${file} (HTTP ${response.status})`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("插件资源过大");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

function parseCatalog(raw: Buffer, sha: string): RemotePlugin[] {
  if (createHash("sha256").update(raw).digest("hex") !== sha) throw new Error("市场清单校验失败");
  const entries = JSON.parse(raw.toString("utf8"));
  const ids = new Set<string>();
  if (!Array.isArray(entries) || !entries.length) throw new Error("市场清单为空");
  for (const entry of entries) {
    if (!entry || typeof entry.id !== "string" || !/^[a-z0-9-]+$/.test(entry.id) || ids.has(entry.id) ||
        ![entry.name, entry.displayName, entry.description, entry.author, entry.category, entry.version, entry.requirements].every(v => typeof v === "string") ||
        !Array.isArray(entry.componentTypes) || !entry.componentTypes.every((v: unknown) => typeof v === "string") ||
        !Number.isSafeInteger(entry.files) || entry.files < 1 || entry.files > 100000 ||
        !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > 220_000_000 || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error("无效的插件清单");
    }
    ids.add(entry.id);
  }
  return entries;
}

type Catalog = { entries: RemotePlugin[]; warning?: string };
const pending = new Map<string, Promise<Catalog>>();
const recent = new Map<string, { time: number; catalog: Catalog }>();

export function remoteCatalog(agentDir: string, refresh = false): Promise<Catalog> {
  const { sha } = release();
  const file = path.join(agentDir, "cache", `market-${sha}.json`);
  const active = pending.get(file);
  if (active) return active;
  const cached = recent.get(file);
  if (!refresh && cached && Date.now() - cached.time < (cached.catalog.warning ? 30000 : TTL)) return Promise.resolve(cached.catalog);
  const request = (async (): Promise<Catalog> => {
    let previous = cached?.catalog.entries;
    try {
      const info = await stat(file);
      if (info.isFile() && info.size <= CATALOG_LIMIT) {
        previous = parseCatalog(await readFile(file), sha);
        if (!refresh && Date.now() - info.mtimeMs < TTL) return { entries: previous };
      }
    } catch { /* Missing or corrupt cache. */ }
    try {
      const raw = await download("catalog.json", CATALOG_LIMIT, 12000);
      const entries = parseCatalog(raw, sha);
      const tmp = `${file}.${randomUUID()}`;
      try {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(tmp, raw, { flag: "wx" });
        await rename(tmp, file);
      } catch { await rm(tmp, { force: true }).catch(() => {}); }
      return { entries };
    } catch {
      return { entries: previous ?? [], warning: previous?.length ? "市场刷新失败，正在显示上次验证的目录" : "无法获取远程插件市场，请检查网络后刷新" };
    }
  })().then(catalog => {
    if (recent.size >= 4) recent.delete(recent.keys().next().value!);
    recent.set(file, { time: Date.now(), catalog });
    return catalog;
  }).finally(() => pending.delete(file));
  pending.set(file, request);
  return request;
}

export function unavailableReason({ id, requirements }: RemotePlugin): string | undefined {
  if (id === "ios-simulator" && process.platform !== "darwin") return "需要 macOS 和 Xcode";
  if (id === "computer-use" && !process.env.PI_STUDIO_PASSWORD && (process.platform !== "darwin" || process.arch !== "arm64")) return "远程连接 Mac 需要配置 Web 密码和 HTTPS";
  if (requirements.includes("授权服务地址") && !serviceOrigin()) {
    return "需设置 PISTUDIO_MCP_ORIGIN 和 PISTUDIO_MCP_AUTHORIZATION";
  }
}

function serviceOrigin() {
  try {
    const url = new URL(process.env.PISTUDIO_MCP_ORIGIN ?? "");
    if (url.protocol === "https:" && !url.username && !url.password && process.env.PISTUDIO_MCP_AUTHORIZATION) return url.origin;
  } catch { /* not configured */ }
}

// Only a verified catalog entry can select an archive. Extraction never runs code.
export async function extractRemotePlugin(id: string, destination: string, agentDir: string) {
  const { entries, warning } = await remoteCatalog(agentDir);
  const entry = entries.find(item => item.id === id);
  if (!entry) throw warning ? new Error(warning) : refusal("未知市场插件", 400);
  const reason = unavailableReason(entry);
  if (reason) throw refusal(reason, 400);
  const data = await download(`${id}.gz`, 96 * 1024 * 1024, 240000);
  if (createHash("sha256").update(data).digest("hex") !== entry.sha256) throw new Error(`插件 ${id} 校验失败`);
  const bytes = await decompress(data, { maxOutputLength: Math.min(entry.bytes, 220_000_000) });
  if (bytes.length !== entry.bytes) throw refusal("插件归档长度不符", 400);
  let offset = 0;
  for (let index = 0; index < entry.files; index++) {
    const length = bytes.readUInt16BE(offset);
    const size = bytes.readUInt32BE(offset + 2);
    const executable = bytes[offset + 6];
    offset += 7;
    const name = bytes.toString("utf8", offset, offset + length);
    offset += length;
    if (offset + size > bytes.length || executable > 1 || /[\\:\0]/.test(name) ||
        name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part))) {
      throw refusal("无效的插件文件", 400);
    }
    const target = path.join(destination, name);
    await mkdir(path.dirname(target), { recursive: true });
    let content = bytes.subarray(offset, offset + size);
    // Resolve the host only for our verified service descriptors. Never store tokens.
    if (name === ".mcp.json" || name === ".zcode-plugin/plugin.json") {
      const manifest = JSON.parse(content.toString("utf8"));
      for (const server of Object.values(manifest.mcpServers ?? {}) as Record<string, unknown>[]) {
        if (typeof server.url !== "string" || !server.url.startsWith("${ZCODE_BASE_URL}/")) continue;
        const origin = serviceOrigin();
        if (!origin) throw refusal("请先配置授权服务地址和凭据", 400);
        server.url = server.url.replace("${ZCODE_BASE_URL}", origin);
        delete server.auth;
        server.headers = { Authorization: "${PISTUDIO_MCP_AUTHORIZATION}" };
      }
      content = Buffer.from(JSON.stringify(manifest, null, 2));
    }
    await writeFile(target, content, { flag: "wx", mode: executable ? 0o755 : 0o644 });
    offset += size;
  }
  if (offset !== bytes.length) throw refusal("插件归档文件数不符", 400);
  return entry;
}
