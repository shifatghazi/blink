/**
 * Snap storage. The server only ever sees ciphertext.
 *
 * The key guarantee is VIEW-ONCE: `consume` must return the payload to at most
 * one caller, even when many requests race for the same snap. PostgreSQL gets
 * this from a single atomic `DELETE ... RETURNING`; the in-memory store gets it
 * from JavaScript's single-threaded event loop.
 */
import { randomBytes } from "node:crypto";
import { Pool } from "pg";

export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // stays under Vercel's 4.5 MB request limit
export const MIN_TTL_SECONDS = 60;
export const MAX_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface SnapStore {
  /** Stores a ciphertext and returns its unguessable id. */
  create(payload: Uint8Array, ttlSeconds: number): Promise<string>;
  /** Atomically returns AND deletes a snap. Returns null if missing, opened or expired. */
  consume(id: string): Promise<Uint8Array | null>;
  /** Returns true if the snap exists and has not expired, without consuming it. */
  exists(id: string): Promise<boolean>;
  /** Deletes expired snaps and returns how many were removed. */
  purgeExpired(): Promise<number>;
}

/** 128 random bits, base64url: 22 characters. */
export function newSnapId(): string {
  return randomBytes(16).toString("base64url");
}

export function isValidSnapId(id: string): boolean {
  return /^[A-Za-z0-9_-]{22}$/.test(id);
}

export function clampTtl(seconds: number): number {
  if (!Number.isFinite(seconds)) return 24 * 60 * 60;
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, Math.floor(seconds)));
}

// ---------------------------------------------------------------------------
// In-memory store: for local development and tests only. Serverless functions
// do not share memory, so production must use PostgreSQL.
// ---------------------------------------------------------------------------

export class MemoryStore implements SnapStore {
  private snaps = new Map<string, { payload: Uint8Array; expiresAt: number }>();
  constructor(private now: () => number = Date.now) {}

  async create(payload: Uint8Array, ttlSeconds: number): Promise<string> {
    const id = newSnapId();
    this.snaps.set(id, { payload, expiresAt: this.now() + ttlSeconds * 1000 });
    return id;
  }

  async consume(id: string): Promise<Uint8Array | null> {
    const snap = this.snaps.get(id);
    if (!snap) return null;
    this.snaps.delete(id); // delete before any await so racing callers see nothing
    return snap.expiresAt > this.now() ? snap.payload : null;
  }

  async exists(id: string): Promise<boolean> {
    const snap = this.snaps.get(id);
    return !!snap && snap.expiresAt > this.now();
  }

  async purgeExpired(): Promise<number> {
    let n = 0;
    const t = this.now();
    for (const [id, snap] of this.snaps) {
      if (snap.expiresAt <= t) {
        this.snaps.delete(id);
        n++;
      }
    }
    return n;
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL store (Neon, Supabase, Vercel Postgres, or any Postgres).
// ---------------------------------------------------------------------------

export class PostgresStore implements SnapStore {
  constructor(private pool: Pool) {}

  async create(payload: Uint8Array, ttlSeconds: number): Promise<string> {
    const id = newSnapId();
    await this.pool.query(
      `INSERT INTO snaps (id, payload, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))`,
      [id, Buffer.from(payload), ttlSeconds],
    );
    return id;
  }

  async consume(id: string): Promise<Uint8Array | null> {
    // One statement: find, delete and return the row atomically. If 50 requests
    // race, the row lock means exactly one DELETE returns the payload.
    const { rows } = await this.pool.query<{ payload: Buffer }>(
      `DELETE FROM snaps WHERE id = $1 AND expires_at > now() RETURNING payload`,
      [id],
    );
    return rows.length ? new Uint8Array(rows[0].payload) : null;
  }

  async exists(id: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM snaps WHERE id = $1 AND expires_at > now()`,
      [id],
    );
    return rows.length > 0;
  }

  async purgeExpired(): Promise<number> {
    const { rowCount } = await this.pool.query(`DELETE FROM snaps WHERE expires_at <= now()`);
    return rowCount ?? 0;
  }
}

// ---------------------------------------------------------------------------
// Singleton selection. Cached on globalThis so Next.js hot reload and warm
// serverless invocations reuse one pool instead of opening new connections.
// ---------------------------------------------------------------------------

const g = globalThis as unknown as { __blinkStore?: SnapStore };

export function getStore(): SnapStore {
  if (g.__blinkStore) return g.__blinkStore;
  const url = process.env.DATABASE_URL;
  if (url) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const pool = new Pool({
      connectionString: url,
      max: 3,
      idleTimeoutMillis: 10_000,
      ssl: local ? undefined : { rejectUnauthorized: true },
    });
    g.__blinkStore = new PostgresStore(pool);
  } else {
    if (process.env.VERCEL) {
      throw new Error("DATABASE_URL is not set. Add a Postgres database in the Vercel dashboard.");
    }
    console.warn("[blink] DATABASE_URL not set: using in-memory store (local dev only).");
    g.__blinkStore = new MemoryStore();
  }
  return g.__blinkStore;
}
