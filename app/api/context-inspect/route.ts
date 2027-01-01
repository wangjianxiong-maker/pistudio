import { cwdAccessRefusal } from "@/lib/file-access";
import { inspectContext } from "@/lib/context-inspector";
import { errorMessage } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Read-only effective context inspection. Starts no session, loads no extension, connects no MCP. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cwd = url.searchParams.get("cwd") ?? "";
  const sessionId = url.searchParams.get("sessionId");
  const refused = await cwdAccessRefusal(cwd);
  if (refused) return refused;
  if (sessionId !== null && sessionId.length > 120) {
    return Response.json({ error: "Invalid session id" }, { status: 400 });
  }
  try {
    return Response.json(await inspectContext({ cwd, sessionId: sessionId ?? undefined }), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 500 });
  }
}
