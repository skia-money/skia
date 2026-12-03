interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const lastCalls = new Map<string, number>();

export interface RateLimitResult {
  limit: number;
  remaining: number;
  reset: number;
  ok: boolean;
  retryAfter: number;
}

/** Fixed-window in-memory rate limiter (per process, simulation grade). */
export function checkRateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return { limit, remaining: limit - 1, reset: Math.ceil(resetAt / 1000), ok: true, retryAfter: 0 };
  }
  bucket.count += 1;
  const ok = bucket.count <= limit;
  return {
    limit,
    remaining: Math.max(0, limit - bucket.count),
    reset: Math.ceil(bucket.resetAt / 1000),
    ok,
    retryAfter: ok ? 0 : Math.ceil((bucket.resetAt - now) / 1000),
  };
}

export function rateLimitHeaders(r: RateLimitResult): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(r.limit),
    "X-RateLimit-Remaining": String(r.remaining),
    "X-RateLimit-Reset": String(r.reset),
  };
}

/** True if at least `windowMs` elapsed since the last allowed call for `key`. */
export function cooldownOk(
  key: string,
  windowMs: number
): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const last = lastCalls.get(key) ?? 0;
  const elapsed = now - last;
  if (elapsed >= windowMs) {
    lastCalls.set(key, now);
    return { ok: true, retryAfter: 0 };
  }
  return { ok: false, retryAfter: Math.ceil((windowMs - elapsed) / 1000) };
}
