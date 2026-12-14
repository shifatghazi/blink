import { NextResponse } from "next/server";
import { getStore, isValidSnapId } from "@/lib/store";
import { clientIp, RateLimiter } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new RateLimiter(60, 60_000);

/**
 * POST /api/snaps/:id/open  ->  ciphertext bytes, then the snap is gone.
 *
 * Opening is a POST on purpose. Link previewers (iMessage, Slack, Discord)
 * fetch shared URLs with GET; if opening were a GET, a preview bot could burn
 * the snap before the real recipient ever saw it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!limiter.allow(clientIp(req))) {
    return NextResponse.json({ error: "Slow down." }, { status: 429 });
  }
  const { id } = await params;
  if (!isValidSnapId(id)) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const payload = await getStore().consume(id);
  if (!payload) {
    return NextResponse.json(
      { error: "This snap was already opened or has expired." },
      { status: 410, headers: { "Cache-Control": "no-store" } },
    );
  }

  return new Response(Buffer.from(payload), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
