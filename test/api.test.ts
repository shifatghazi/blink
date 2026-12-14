/**
 * Exercises the real route handlers end to end against the in-memory store:
 * encrypt -> upload -> check -> open -> decrypt -> second open is refused.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { POST as create } from "@/app/api/snaps/route";
import { GET as status } from "@/app/api/snaps/[id]/route";
import { POST as open } from "@/app/api/snaps/[id]/open/route";
import { GET as purge } from "@/app/api/cron/purge/route";
import { decryptSnap, encryptSnap } from "@/lib/crypto";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);

beforeEach(() => {
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
});

describe("snap API", () => {
  it("full flow: upload, open once, decrypt, then 410 Gone", async () => {
    const image = crypto.getRandomValues(new Uint8Array(10_000));
    const { ciphertext, key } = await encryptSnap({ mime: "image/jpeg", seconds: 3 }, image);

    const up = await create(req("/api/snaps?ttl=3600", { method: "POST", body: ciphertext as BodyInit }));
    expect(up.status).toBe(201);
    const { id } = await up.json();

    expect(await (await status(req(`/api/snaps/${id}`), ctx(id))).json()).toEqual({ available: true });

    const first = await open(req(`/api/snaps/${id}/open`, { method: "POST" }), ctx(id));
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    const opened = await decryptSnap(new Uint8Array(await first.arrayBuffer()), key);
    expect(opened.image).toEqual(image);

    const second = await open(req(`/api/snaps/${id}/open`, { method: "POST" }), ctx(id));
    expect(second.status).toBe(410);
    expect(await (await status(req(`/api/snaps/${id}`), ctx(id))).json()).toEqual({ available: false });
  });

  it("rejects empty and oversized bodies", async () => {
    expect((await create(req("/api/snaps", { method: "POST", body: new Uint8Array(0) }))).status).toBe(400);
    const big = new Uint8Array(4 * 1024 * 1024 + 1);
    expect((await create(req("/api/snaps", { method: "POST", body: big }))).status).toBe(413);
  });

  it("returns 404 for malformed ids without touching the store", async () => {
    const res = await open(req("/api/snaps/../../etc/open", { method: "POST" }), ctx("../../etc"));
    expect(res.status).toBe(404);
  });

  it("purge endpoint requires the cron secret", async () => {
    process.env.CRON_SECRET = "s3cret";
    expect((await purge(req("/api/cron/purge"))).status).toBe(401);
    const ok = await purge(req("/api/cron/purge", { headers: { authorization: "Bearer s3cret" } }));
    expect(ok.status).toBe(200);
  });
});
