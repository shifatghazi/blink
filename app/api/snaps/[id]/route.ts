import { NextResponse } from "next/server";
import { getStore, isValidSnapId } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/snaps/:id  ->  { available: boolean }
 * Safe to call any number of times; never consumes the snap.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const available = isValidSnapId(id) && (await getStore().exists(id));
  return NextResponse.json({ available }, { headers: { "Cache-Control": "no-store" } });
}
