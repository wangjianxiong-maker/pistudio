import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { materialAction, materialPage } from "@/lib/materials-server";

const render = promisify(execFile);

async function pdfCover(id: string, signal: AbortSignal) {
  const resolved = await materialAction({ action: "resolve", ids: [id] });
  if (!resolved.ok) return resolved;
  const {
    paths: [path],
  } = await resolved.json();
  if (!/\.pdf$/i.test(path)) return new Response(null, { status: 404 });
  try {
    const { stdout } = await render(
      "pdftocairo",
      ["-singlefile", "-f", "1", "-l", "1", "-scale-to", "960", "-jpeg", path, "-"],
      { encoding: "buffer", timeout: 5000, maxBuffer: 2 * 1024 * 1024, signal },
    );
    return new Response(new Uint8Array(stdout), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return new Response(null, { status: 422 });
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const cover = params.get("cover");
  if (cover) return pdfCover(cover, request.signal);
  const offset = Number(params.get("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return Response.json({}, { status: 400 });
  try {
    return Response.json(await materialPage(offset, request.signal), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "无法读取资料空间" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({}, { status: 415 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({}, { status: 400 });
  try {
    return await materialAction(body);
  } catch {
    return Response.json({ error: "操作失败，请检查资料目录权限" }, { status: 500 });
  }
}
