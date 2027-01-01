import { NextResponse } from "next/server";
import { resolveSessionPath, openSessionForBrowsing, buildSessionContext, buildSessionContextAround } from "@/lib/session-reader";
import { getLiveRpcSession } from "@/lib/rpc-manager";
import { attachTranscriptNotices, readSessionTranscriptNotices } from "@/lib/transcript-notices-server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(req.url);
  const leafId = url.searchParams.get("leafId") ?? undefined;
  const deferThinking = url.searchParams.has("deferThinking");
  const deferToolResultImages = url.searchParams.has("deferMedia");
  // `tail` caps the ancestor chain returned (default 50); `before` rewinds the
  // walk start to an older entry so the client can page upward without
  // re-fetching the whole active branch.
  const rawTail = Number(url.searchParams.get("tail"));
  const tail = Number.isFinite(rawTail) && rawTail > 0 ? Math.min(rawTail, 1000) : 50;
  const before = url.searchParams.get("before") ?? undefined;
  const anchor = url.searchParams.get("anchor") ?? undefined;

  try {
    const liveRpc = getLiveRpcSession(id);
    const filePath = liveRpc ? null : await resolveSessionPath(id);
    if (!liveRpc && !filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    const sm = liveRpc?.inner.sessionManager ?? await openSessionForBrowsing(filePath!, req.signal);
    // `before` is the oldest entry already on the client; fetch its ancestors
    // only (excludeLeaf) so prepending the page does not duplicate `before`.
    const entries = sm.getEntries();
    // Without a leaf, pi's own, as the full read walks from: the reply names it.
    const branchLeafId = leafId ?? sm.getLeafId();
    const transcriptNotices = readSessionTranscriptNotices({
      entries: entries,
      cwd: sm.getHeader()?.cwd ?? "",
      leafId: branchLeafId,
      models: liveRpc?.inner.modelRuntime,
    });
    const rawContext = anchor
      ? buildSessionContextAround(entries, branchLeafId, anchor, {
          deferThinking,
          deferToolResultImages,
          tail,
          sessionId: id,
        })
      : buildSessionContext(entries, before ?? branchLeafId, {
          deferThinking,
          deferToolResultImages,
          tail,
          excludeLeaf: Boolean(before),
          sessionId: id,
        });
    if (!rawContext) return NextResponse.json({ error: "Anchor not found on this branch", code: "anchor_not_found" }, { status: 404 });
    const context = attachTranscriptNotices(rawContext, transcriptNotices);
    return NextResponse.json({ context, tail, before: before ?? null, anchor: anchor ?? null, leafId: branchLeafId });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
