import { NextResponse } from "next/server";
import {
  loginUnitAccount,
  logoutUnitAccount,
  saveUnitAdminOrigin,
  syncUnitAccount,
  unitAccountStatus,
} from "@/lib/enterprise-identity";
import { invalidateModelsCache } from "@/lib/models-cache";
import { invalidateModelRuntimeWithExtensions } from "@/lib/model-runtime";
import { errorMessage, httpErrorStatus } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await unitAccountStatus());
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function POST(req: Request) {
  let body: { action?: unknown; username?: unknown; password?: unknown; adminOrigin?: unknown };
  try {
    body = await req.json() as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action : "";
  try {
    if (action === "save_origin") {
      const origin = await saveUnitAdminOrigin(typeof body.adminOrigin === "string" ? body.adminOrigin : "");
      return NextResponse.json({ adminOrigin: origin });
    }
    if (action === "login") {
      const username = typeof body.username === "string" ? body.username.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!username || !password) return NextResponse.json({ error: "请输入用户名和密码" }, { status: 400 });
      const status = await loginUnitAccount({
        username,
        password,
        ...(typeof body.adminOrigin === "string" && body.adminOrigin.trim() ? { adminOrigin: body.adminOrigin } : {}),
      });
      invalidateModelsCache();
      invalidateModelRuntimeWithExtensions();
      return NextResponse.json(status);
    }
    if (action === "sync") {
      const status = await syncUnitAccount();
      invalidateModelsCache();
      invalidateModelRuntimeWithExtensions();
      return NextResponse.json(status);
    }
    if (action === "logout") {
      await logoutUnitAccount();
      invalidateModelsCache();
      invalidateModelRuntimeWithExtensions();
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
