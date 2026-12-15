import { NextResponse } from "next/server";
import { isValidProviderIconValue, readProviderIcons, writeProviderIcons } from "@/lib/provider-icons-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json({ icons: readProviderIcons() });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json() as {
      providerId?: unknown;
      icon?: unknown;
      rename?: { from?: unknown; to?: unknown };
      deleteId?: unknown;
    };
    const current = readProviderIcons();

    if (body.rename && typeof body.rename.from === "string" && typeof body.rename.to === "string") {
      const from = body.rename.from.trim();
      const to = body.rename.to.trim();
      if (from && to && from !== to && current[from]) {
        current[to] = current[from];
        delete current[from];
      }
      const saved = writeProviderIcons(current);
      return NextResponse.json({ icons: saved });
    }

    if (typeof body.deleteId === "string" && body.deleteId.trim()) {
      delete current[body.deleteId.trim()];
      const saved = writeProviderIcons(current);
      return NextResponse.json({ icons: saved });
    }

    const providerId = typeof body.providerId === "string" ? body.providerId.trim() : "";
    if (!providerId) {
      return NextResponse.json({ error: "providerId is required" }, { status: 400 });
    }

    if (body.icon === null || body.icon === undefined || (typeof body.icon === "string" && body.icon.trim() === "")) {
      delete current[providerId];
      const saved = writeProviderIcons(current);
      return NextResponse.json({ icons: saved });
    }

    if (typeof body.icon !== "string" || !isValidProviderIconValue(body.icon)) {
      return NextResponse.json({ error: "Invalid provider icon value" }, { status: 400 });
    }

    current[providerId] = body.icon.trim();
    const saved = writeProviderIcons(current);
    return NextResponse.json({ icons: saved });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
