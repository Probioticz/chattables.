const buckets = new Map();

export function rateLimit(key, limit, windowMs) {
  const ts = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.reset <= ts) {
    bucket = { count: 0, reset: ts + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 50_000) {
    for (const [k, b] of buckets) if (b.reset <= ts) buckets.delete(k);
  }
  return { ok: bucket.count <= limit, remaining: Math.max(0, limit - bucket.count), retryAfter: Math.ceil((bucket.reset - ts) / 1000) };
}

export function resetLimits() {
  buckets.clear();
}
