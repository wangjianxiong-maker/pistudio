import { NextResponse } from "next/server";
import { createAutomation, listAutomations, type CreateAutomationInput } from "@/lib/automations";
import { errorMessage, httpErrorStatus, refusal } from "@/lib/errors";

export async function GET() {
  try {
    const tasks = listAutomations();
    return NextResponse.json({ tasks });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => {
      throw refusal("请求体必须是合法 JSON", 400);
    }) as Partial<CreateAutomationInput>;
    const task = createAutomation({
      name: typeof body.name === "string" ? body.name : "",
      prompt: typeof body.prompt === "string" ? body.prompt : "",
      cron: typeof body.cron === "string" ? body.cron : "",
      cwd: typeof body.cwd === "string" ? body.cwd : null,
      enabled: body.enabled,
    });
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
