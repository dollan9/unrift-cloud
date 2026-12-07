interface Bucket {
  count: number;
  resetAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __unriftRateLimit?: Map<string, Bucket>;
};

function store(): Map<string, Bucket> {
  if (!globalStore.__unriftRateLimit) {
    globalStore.__unriftRateLimit = new Map();
  }
  return globalStore.__unriftRateLimit;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/** Best-effort in-process limiter. Single instance; documented limitation. */
export function consumeRateLimit(
  key: string,
  limit = 6,
  windowMs = 10 * 60 * 1000,
  now = Date.now(),
): RateLimitResult {
  const buckets = store();
  for (const [bucketKey, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(bucketKey);
  }
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }
  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return {
    allowed: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds,
  };
}

export function resetRateLimit(key: string): void {
  store().delete(key);
}

/** Prevent TOTP replay within a time-step (best effort per instance). */
const replayStore = globalThis as typeof globalThis & {
  __unriftTotpSteps?: Map<string, number>;
};

export function acceptTotpStep(subject: string, step: number, now = Date.now()): boolean {
  if (!replayStore.__unriftTotpSteps) replayStore.__unriftTotpSteps = new Map();
  const map = replayStore.__unriftTotpSteps;
  const last = map.get(subject);
  if (last !== undefined && step <= last) return false;
  map.set(subject, step);
  if (map.size > 500) {
    const cutoff = Math.floor(now / 1000) - 600;
    for (const [key, value] of map) {
      if (value < cutoff) map.delete(key);
    }
  }
  return true;
}
