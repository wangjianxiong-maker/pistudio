import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { isLoopbackHost } from "@/lib/open-in-file-manager";
import { macFileApps, openMacFile } from "@/lib/mac-file-apps";

export async function POST(request: Request) {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  if (!isLoopbackHost(host) || (origin !== `http://${host}` && origin !== `https://${host}`)
    || !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "仅允许从本机打开" }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.path !== "string" || !isAbsolute(body.path) || (body.action !== "list" && body.action !== "open")) {
    return Response.json({ error: "无效的文件请求" }, { status: 400 });
  }
  if (process.platform !== "darwin") return Response.json({ apps: [] });
  try {
    const roots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(body.path, roots)) {
      return Response.json({ error: "文件不在工作区内" }, { status: 403 });
    }
    const file = await realpath(body.path);
    if (!isExistingFilePathAllowed(file, roots) || !(await stat(file)).isFile()) {
      return Response.json({ error: "文件不在工作区内" }, { status: 403 });
    }
    if (body.action === "list") {
      const apps = await macFileApps(file);
      return Response.json({ apps: apps.map(({ id, name, bundle, icon, preferred }) => ({ id, name, bundle, icon, preferred })) });
    }
    if (!await openMacFile(file, body.id)) return Response.json({ error: "应用不可用" }, { status: 400 });
    return Response.json({ opened: true });
  } catch {
    return Response.json({ error: "无法访问文件或本机应用" }, { status: 500 });
  }
}
