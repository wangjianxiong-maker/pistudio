import { NextResponse } from "next/server";
import { executeAutomation } from "@/lib/automations";
import { errorMessage, httpErrorStatus } from "@/lib/errors";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const result = await executeAutomation(id, "manual");
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: httpErrorStatus(error) });
  }
}
