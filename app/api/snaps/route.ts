import { NextResponse } from "next/server";
import { clampTtl, getStore, MAX_PAYLOAD_BYTES } from "@/lib/store";
import { clientIp, RateLimiter } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new RateLimiter(20, 60_000); // 20 snaps per minute per IP

/**
 * POST /api/snaps?ttl=<seconds>
 * Body: raw ciphertext (application/octet-stream). The server never receives the key.
 */
export async function POST(req: Request) {
  if (!limiter.allow(clientIp(req))) {
    return NextResponse.json({ error: "Too many snaps. Try again in a minute." }, { status: 429 });
  }

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_PAYLOAD_BYTES) {
    return NextResponse.json({ error: "Snap is too large." }, { status: 413 });
  }

  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length === 0) {
    return NextResponse.json({ error: "Empty body." }, { status: 400 });
  }
  if (body.length > MAX_PAYLOAD_BYTES) {
    return NextResponse.json({ error: "Snap is too large." }, { status: 413 });
  }

  const ttl = clampTtl(Number(new URL(req.url).searchParams.get("ttl") ?? 86_400));
  const id = await getStore().create(body, ttl);
  return NextResponse.json({ id, expiresIn: ttl }, { status: 201 });
}
