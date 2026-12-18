import { NextResponse } from "next/server";
import {
  enterpriseStatus,
  listEnterpriseOrganizations,
  logoutEnterprise,
  pollEnterpriseLogin,
  startEnterpriseLogin,
  syncEnterpriseGateway,
} from "@/lib/enterprise-identity";
import { invalidateModelsCache } from "@/lib/models-cache";
import { invalidateModelRuntimeWithExtensions } from "@/lib/model-runtime";
import { errorMessage, httpErrorStatus } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await enterpriseStatus());
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function POST(req: Request) {
  let body: { action?: unknown; orgId?: unknown; attemptId?: unknown };
  try {
    body = await req.json() as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action : "";
  try {
    if (action === "orgs") {
      const result = await listEnterpriseOrganizations();
      return NextResponse.json({ orgs: result.orgs });
    }
    if (action === "login_start") {
      const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
      if (!orgId) return NextResponse.json({ error: "请选择登录组织" }, { status: 400 });
      return NextResponse.json(await startEnterpriseLogin(orgId));
    }
    if (action === "login_poll") {
      const attemptId = typeof body.attemptId === "string" ? body.attemptId.trim() : "";
      if (!attemptId) return NextResponse.json({ error: "缺少登录请求标识" }, { status: 400 });
      const result = await pollEnterpriseLogin(attemptId);
      if (result.status === "authenticated") {
        invalidateModelsCache();
        invalidateModelRuntimeWithExtensions();
      }
      return NextResponse.json(result);
    }
    if (action === "sync") {
      const gateway = await syncEnterpriseGateway();
      invalidateModelsCache();
      invalidateModelRuntimeWithExtensions();
      return NextResponse.json({ gateway });
    }
    if (action === "logout") {
      logoutEnterprise();
      invalidateModelsCache();
      invalidateModelRuntimeWithExtensions();
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
