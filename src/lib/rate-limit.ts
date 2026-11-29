import type { NextRequest } from "next/server";

// Small in-memory rate limiter for public endpoints. It's per server instance, so it's a speed bump
// against enumeration and spam rather than a hard guarantee — but it stops casual abuse.

const buckets = new Map<string, number[]>();

export function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}

/** Returns true if this key has made `max` or more requests in the last `windowMs`. */
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
  return false;
}
