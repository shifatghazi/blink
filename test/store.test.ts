import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { clampTtl, isValidSnapId, MemoryStore, PostgresStore, type SnapStore } from "@/lib/store";

const payload = () => crypto.getRandomValues(new Uint8Array(2048));

/** Behaviour every store must have. */
function contract(name: string, make: () => { store: SnapStore; advance?: (ms: number) => void }) {
  describe(name, () => {
    it("issues unguessable 22-char ids", async () => {
      const { store } = make();
      const id = await store.create(payload(), 3600);
      expect(isValidSnapId(id)).toBe(true);
    });

    it("returns the exact bytes once, then never again", async () => {
      const { store } = make();
      const p = payload();
      const id = await store.create(p, 3600);
      expect(await store.exists(id)).toBe(true);
      expect(await store.consume(id)).toEqual(p);
      expect(await store.consume(id)).toBeNull();
      expect(await store.exists(id)).toBe(false);
    });

    it("exists() never consumes", async () => {
      const { store } = make();
      const id = await store.create(payload(), 3600);
      for (let i = 0; i < 5; i++) expect(await store.exists(id)).toBe(true);
      expect(await store.consume(id)).not.toBeNull();
    });

    it("returns null for unknown ids", async () => {
      const { store } = make();
      expect(await store.consume("AAAAAAAAAAAAAAAAAAAAAA")).toBeNull();
    });

    it("VIEW-ONCE: 50 concurrent opens yield exactly one success", async () => {
      const { store } = make();
      const id = await store.create(payload(), 3600);
      const results = await Promise.all(Array.from({ length: 50 }, () => store.consume(id)));
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    });
  });
}

// ---------------- in-memory ----------------

contract("MemoryStore", () => ({ store: new MemoryStore() }));

describe("MemoryStore expiry", () => {
  it("expired snaps cannot be opened and are purged", async () => {
    let now = 1_000_000;
    const store = new MemoryStore(() => now);
    const a = await store.create(payload(), 60);
    const b = await store.create(payload(), 3600);
    now += 61_000;
    expect(await store.exists(a)).toBe(false);
    expect(await store.consume(a)).toBeNull();
    expect(await store.purgeExpired()).toBe(0); // a was already removed by consume
    const c = await store.create(payload(), 60);
    now += 61_000;
    expect(await store.purgeExpired()).toBe(1); // c
    expect(await store.exists(b)).toBe(true);
    expect(await store.exists(c)).toBe(false);
  });
});

describe("clampTtl", () => {
  it("keeps TTLs between 1 minute and 7 days", () => {
    expect(clampTtl(5)).toBe(60);
    expect(clampTtl(10 ** 9)).toBe(604800);
    expect(clampTtl(NaN)).toBe(86400);
    expect(clampTtl(3600.9)).toBe(3600);
  });
});

// ---------------- PostgreSQL (runs when TEST_DATABASE_URL is set) ----------------

const pgUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!pgUrl)("PostgresStore", () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: pgUrl, max: 20 });
    await pool.query(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
  });
  beforeEach(async () => {
    await pool.query("TRUNCATE snaps");
  });
  afterAll(async () => {
    await pool?.end();
  });

  // The pool has 20 connections, so the 50 concurrent opens truly race in the database.
  contract("PostgresStore contract", () => ({ store: new PostgresStore(pool) }));

  it("expired snaps cannot be opened and are purged", async () => {
    const store = new PostgresStore(pool);
    const live = await store.create(payload(), 3600);
    const dead = await store.create(payload(), 3600);
    await pool.query("UPDATE snaps SET expires_at = now() - interval '1 second' WHERE id = $1", [dead]);
    expect(await store.consume(dead)).toBeNull();
    expect(await store.purgeExpired()).toBe(1);
    expect(await store.exists(live)).toBe(true);
  });

  it("stores only ciphertext-sized bytes and an expiry (no metadata columns)", async () => {
    const { rows } = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'snaps' ORDER BY column_name",
    );
    expect(rows.map((r) => r.column_name)).toEqual(["created_at", "expires_at", "id", "payload"]);
  });
});
