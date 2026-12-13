// The data layer, on Postgres (Neon) through node-postgres.
//
// Same exported names and the same call shape the routes already use, so no handler changes:
//   rest(method, table, { query, body, prefer })  -> rows (GET, or when return=representation is asked for)
//   upload(path, buffer, contentType)             -> public URL
//   publicUrl(path), configured(), ping(), bucketExists(), BUCKET
//
// The PostgREST dialect in `query` is translated by ./_pg, which is a pure function and throws on anything it
// cannot express faithfully. Nothing here guesses: an unsupported shape is an error, never a quiet wrong answer.
const { translate } = require('./_pg');

const BUCKET = 'listing-photos';
const DATABASE_URL = () => (process.env.DATABASE_URL || '').trim();
const configured = () => Boolean(DATABASE_URL());

let pool = null;
function db() {
  if (!pool) {
    // required lazily so a project without the driver installed still boots the pages that never touch data
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: DATABASE_URL(),
      max: Number(process.env.PGPOOL_MAX) > 0 ? Number(process.env.PGPOOL_MAX) : 3,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: /localhost|127\.0\.0\.1/.test(DATABASE_URL()) ? false : { rejectUnauthorized: false }
    });
  }
  return pool;
}

// Postgres error codes that mean "the request was wrong", not "the server is broken".
const BAD_REQUEST = new Set(['23505', '23503', '23514', '22P02', '23502', '42P01']);

async function rest(method, table, { query = '', body, prefer } = {}) {
  if (!configured()) throw Object.assign(new Error('database not configured'), { status: 503 });
  const q = translate(method, table, { query, body, prefer });
  try {
    const r = await db().query(q.text, q.values);
    if (q.rows === 'never') return undefined;
    return r.rows;
  } catch (e) {
    const code = e && e.code;
    const status = BAD_REQUEST.has(code) ? 400 : 502;
    // never log values: they can carry a session token or a payment id
    if (status >= 500) console.error('[db]', method, table, code || e.name, String(e.message).slice(0, 200));
    throw Object.assign(new Error(status === 400 ? 'database rejected the request' : 'database error'), { status, code });
  }
}

// Escape hatch for maintenance scripts only (scripts/db-check.js cleanup). Never called from a route.
async function raw(text, values) {
  if (!configured()) throw Object.assign(new Error('database not configured'), { status: 503 });
  return (await db().query(text, values)).rows;
}

// Used by /api/health?test=1 to prove the connection and the schema are there.
async function ping() {
  await db().query('select 1');
  await db().query('select 1 from "listings" limit 1');
  return true;
}

/* Object storage (Neon Object Storage, S3-style) is wired in the photos step. Until it is configured these
   throw rather than silently dropping a file, so a listing never claims a photo that was never stored. */
const storage = () => {
  const endpoint = (process.env.OBJECT_STORAGE_URL || '').trim();
  const bucket = (process.env.OBJECT_STORAGE_BUCKET || '').trim() || BUCKET;
  if (!endpoint) throw Object.assign(new Error('object storage is not configured'), { status: 503 });
  return { endpoint: endpoint.replace(/\/$/, ''), bucket };
};
const publicUrl = path => {
  const { endpoint, bucket } = storage();
  return `${endpoint}/${bucket}/${String(path).replace(/^\/+/, '')}`;
};
async function upload() {
  storage();
  throw Object.assign(new Error('object storage upload is not implemented yet'), { status: 503 });
}
async function bucketExists() {
  const { endpoint, bucket } = storage();
  const r = await fetch(`${endpoint}/${bucket}`, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
  return r.ok;
}

module.exports = { configured, rest, raw, upload, publicUrl, BUCKET, ping, bucketExists };
