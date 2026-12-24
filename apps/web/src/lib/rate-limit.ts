// A token bucket per key: each key holds up to limit tokens, which refill
// evenly over per milliseconds, and each request takes one. So a visitor can
// send a burst of up to limit messages, then one every per / limit ms.
//
// The buckets live in this process's memory. That is the simplest limit that
// works on one server; Vercel runs several instances, each with its own
// buckets, so a product behind them moves the buckets to the database or a
// cache to make the limit global.

export type RateLimit = { limit: number; per: number };

export type Allowed = { ok: true } | { ok: false; retryAfterMs: number };

type Bucket = { tokens: number; at: number };

const buckets = new Map<string, Bucket>();

// The most buckets kept; past it, the ones idle the longest go first. A
// full bucket is the same as none, so dropping one changes nothing.
const MAX_BUCKETS = 10_000;

export function allow(
  key: string,
  { limit, per }: RateLimit,
  now: number = Date.now(),
): Allowed {
  const rate = limit / per;
  const bucket = buckets.get(key) ?? { tokens: limit, at: now };
  // A clock stepped back gives no negative time, which would take tokens away.
  const elapsed = Math.max(0, now - bucket.at);
  const tokens = Math.min(limit, bucket.tokens + elapsed * rate);
  buckets.delete(key);
  if (tokens < 1) {
    buckets.set(key, { tokens, at: now });
    return { ok: false, retryAfterMs: Math.ceil((1 - tokens) / rate) };
  }
  buckets.set(key, { tokens: tokens - 1, at: now });
  // A Map keeps insertion order, and each use moves its key to the end, so
  // the first keys are the ones idle the longest.
  for (const old of buckets.keys()) {
    if (buckets.size <= MAX_BUCKETS) break;
    buckets.delete(old);
  }
  return { ok: true };
}

// Empties every bucket, for the tests.
export function resetRateLimits(): void {
  buckets.clear();
}
