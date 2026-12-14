/**
 * Small sliding-window rate limiter, kept in memory per server instance.
 * On serverless this is best-effort (each instance has its own window), which
 * is enough to stop a single client hammering one warm function. A shared
 * limiter (e.g. Redis) would be the next step at scale.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private limit: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** Records a hit and returns true if the caller is still under the limit. */
  allow(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((h) => t - h < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.sweep(t);
    return true;
  }

  private sweep(t: number) {
    for (const [k, v] of this.hits) {
      if (v.every((h) => t - h >= this.windowMs)) this.hits.delete(k);
    }
  }
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}
