import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import catalog from "../bundled-plugins/catalog.json";
import { refusal } from "./errors";

const decompress = promisify(gunzip);
export const bundledPlugins = new Map(catalog.map(entry => [entry.id, entry]));
export const bundledIcon = (id: string) => bundledPlugins.get(id)?.iconSource ? `/plugin-icons/${id}.png` : undefined;

export function unavailableReason(id: string): string | undefined {
  if (id === "ios-simulator" && process.platform !== "darwin") return "需要 macOS 和 Xcode";
  if (id === "computer-use" && (process.platform !== "darwin" || process.arch !== "arm64")) return "仅支持 Apple Silicon";
  if (bundledPlugins.get(id)?.requirements.includes("授权服务地址") && !serviceOrigin()) {
    return "需设置 PISTUDIO_MCP_ORIGIN 和 PISTUDIO_MCP_AUTHORIZATION";
  }
}

function serviceOrigin() {
  try {
    const url = new URL(process.env.PISTUDIO_MCP_ORIGIN ?? "");
    if (url.protocol === "https:" && !url.username && !url.password && process.env.PISTUDIO_MCP_AUTHORIZATION) return url.origin;
  } catch { /* not configured */ }
}

// The launcher starts Next in the installed package directory. Only a locked
// id can select a file. Archives contain regular files, never links or scripts
// to execute during extraction. Each record is name length, size, mode, name, data.
export async function extractBundledPlugin(id: string, destination: string) {
  const entry = bundledPlugins.get(id);
  if (!entry || !/^[a-z0-9-]+$/.test(id)) throw refusal("未知内置插件", 400);
  const root = process.cwd();
  let file = path.join(root, "bundled-plugins", `${entry.id}.gz`);
  if (!existsSync(file)) {
    const packages = JSON.parse(await readFile(path.join(root, "bundled-plugins", "packages.json"), "utf8"));
    const name = packages[id];
    if (typeof name !== "string" || !/^@wangjianxiong\/pistudio-assets-[a-z]+$/.test(name)) {
      throw refusal(`缺少内置插件 ${id}`, 400);
    }
    const fromPackage = process.getBuiltinModule("module").createRequire(path.join(root, "package.json"));
    file = fromPackage.resolve(`${name}/${id}.gz`);
  }
  if ((await stat(file)).size > 96 * 1024 * 1024) throw refusal("插件归档过大", 400);
  const data = await readFile(file);
  if (createHash("sha256").update(data).digest("hex") !== entry.sha256) throw refusal(`内置插件 ${id} 校验失败`, 400);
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
      throw refusal("无效的内置插件文件", 400);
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
