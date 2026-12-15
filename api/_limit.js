// A rate limit that survives a serverless instance.
//
// A Map in the module scope is per-instance: Vercel runs many instances and recycles them, so a counter kept
// there is not a limit at all. The counter lives in one Postgres row per (key, window) and is bumped by an
// atomic upsert, so every instance shares one number.
//
// If the table is not there yet (the migration is additive and may not have reached this database), or the
// database is unreachable, this falls back to the old in-memory behaviour rather than turning into an outage:
// a weaker limit is better than a broken upload.
const db = require('./_db');
const log = require('./_log');

const TABLE = 'rate_hits';

// fallback counters, per instance: same shape as before, used only when the shared table cannot answer
const mem = new Map();
function memHit(key, max, windowSeconds) {
  const now = Date.now(), span = windowSeconds * 1000;
  const h = (mem.get(key) || []).filter(t => now - t < span);
  if (h.length >= max) { mem.set(key, h); return false; }
  h.push(now); mem.set(key, h); return true;
}

// the start of the window this request belongs to, so every instance agrees on the bucket
const bucketOf = windowSeconds => {
  const span = Math.max(1, windowSeconds) * 1000;
  return new Date(Math.floor(Date.now() / span) * span).toISOString();
};

// Old buckets are useless once their window has passed. The delete runs only when a bucket is created (n === 1)
// so it costs one cheap statement per window per key, not one per request.
function sweep(bucket) {
  const olderThan = new Date(Date.parse(bucket) - 864e5).toISOString();
  db.raw(`delete from ${TABLE} where bucket < $1`, [olderThan]).catch(e => log.warn('write_failed', { where: '_limit', error: String((e && e.message) || e).slice(0, 120) }));
}

// true when the request is allowed, false when the limit is used up
async function limit(key, max, windowSeconds) {
  if (!db.configured()) return memHit(key, max, windowSeconds);
  const bucket = bucketOf(windowSeconds);
  try {
    const rows = await db.raw(
      `insert into ${TABLE} (key, bucket, n) values ($1, $2, 1)
       on conflict (key, bucket) do update set n = ${TABLE}.n + 1
       returning n`,
      [String(key).slice(0, 200), bucket]
    );
    const n = Number(rows && rows[0] && rows[0].n);
    if (!Number.isFinite(n)) return memHit(key, max, windowSeconds);
    if (n === 1) sweep(bucket);
    return n <= max;
  } catch (e) {
    return memHit(key, max, windowSeconds);
  }
}

module.exports = { limit, bucketOf };
