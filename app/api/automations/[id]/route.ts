import { NextResponse } from "next/server";
import { deleteAutomation, updateAutomation, type UpdateAutomationInput } from "@/lib/automations";
import { errorMessage, httpErrorStatus, refusal } from "@/lib/errors";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => {
      throw refusal("请求体必须是合法 JSON", 400);
    }) as UpdateAutomationInput;
    const task = updateAutomation(id, body);
    return NextResponse.json({ task });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const result = deleteAutomation(id);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
