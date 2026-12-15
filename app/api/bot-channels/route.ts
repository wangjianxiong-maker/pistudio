import { NextResponse } from "next/server";
import {
  deleteBotChannelAdapter,
  deleteBotChannelRoute,
  getBotChannelsConfig,
  saveBotChannelAdapter,
  saveBotChannelRoute,
  setBotChannelsBridgeEnabled,
  setBotChannelsExtensionEnabled,
  type SaveAdapterInput,
} from "@/lib/bot-channels";
import { errorMessage, httpErrorStatus, refusal } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(getBotChannelsConfig(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json().catch(() => {
      throw refusal("请求体必须是合法 JSON", 400);
    }) as {
      action?: string;
      enabled?: boolean;
      adapter?: SaveAdapterInput;
      route?: { alias?: string; adapter?: string; recipient?: string };
    };

    if (body.action === "set-extension") {
      return NextResponse.json(setBotChannelsExtensionEnabled(Boolean(body.enabled)));
    }
    if (body.action === "set-bridge") {
      return NextResponse.json(setBotChannelsBridgeEnabled(Boolean(body.enabled)));
    }
    if (body.action === "save-adapter" && body.adapter) {
      return NextResponse.json(saveBotChannelAdapter(body.adapter));
    }
    if (body.action === "save-route" && body.route) {
      return NextResponse.json(
        saveBotChannelRoute(
          body.route.alias ?? "",
          body.route.adapter ?? "",
          body.route.recipient ?? "",
        ),
      );
    }
    throw refusal("不支持的操作", 400);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function DELETE(req: Request) {
  try {
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id") ?? "";
    if (!id) throw refusal("缺少 id", 400);
    if (kind === "route") {
      return NextResponse.json(deleteBotChannelRoute(id));
    }
    return NextResponse.json(deleteBotChannelAdapter(id));
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
