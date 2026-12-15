import { NextResponse } from "next/server";
import { inspectPreinstalledTools, installPreinstalledTool } from "@/lib/preinstalled-tools";
import { isLoopbackHost } from "@/lib/open-in-file-manager";
import { errorMessage } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const result = await inspectPreinstalledTools();
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!isLoopbackHost(request.headers.get("host"))) {
      return NextResponse.json({ error: "仅支持在本机访问时执行自动安装" }, { status: 403 });
    }
    const body = await request.json() as { id?: unknown };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    const result = await installPreinstalledTool(id);
    if (!result.ok) {
      return NextResponse.json(result, { status: 422 });
    }
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
