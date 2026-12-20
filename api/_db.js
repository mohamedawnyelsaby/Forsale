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
const { signRequest } = require('./_s3');
const log = require('./_log');

const BUCKET = 'listing-photos';
const DATABASE_URL = () => (process.env.DATABASE_URL || '').trim();
const configured = () => Boolean(DATABASE_URL());

let pool = null;
// The driver warns on every connection when the URL carries an sslmode it treats as an alias (require, prefer,
// verify-ca), and each warning lands in the runtime log at error level, which inflates the project's error rate
// with lines that are not failures. The TLS settings are set explicitly below, so the URL's sslmode is dropped.
const connectionString = () => {
  const raw = DATABASE_URL();
  const [base, query] = raw.split('?');
  if (!query) return raw;
  const kept = query.split('&').filter(p => p && !/^sslmode=/i.test(p));
  return kept.length ? `${base}?${kept.join('&')}` : base;
};
function db() {
  if (!pool) {
    // required lazily so a project without the driver installed still boots the pages that never touch data
    const { Pool } = require('pg');
    /* A pool sized for a serverless function, not for a server.
       - max 3: one invocation is one request, and a request here issues a handful of queries. Three connections
         leave room for the one statement that overlaps another without holding a connection open per caller.
       - idleTimeoutMillis 10s: an instance that is not being invoked should not keep a connection alive, which is
         also what lets Neon's compute go to zero.
       - connectionTimeoutMillis 10s: a database that cannot be reached answers as an error in ten seconds rather
         than hanging the function until the platform kills it.
       - allowExitOnIdle: with it, the process can exit as soon as the event loop is empty instead of waiting for a
         pooled socket, so a finished invocation does not keep a warm instance alive for nothing.
       - statement_timeout 15s: a runaway query is cut off by the server. It is deliberately longer than the
         function's own budget: a query that takes 15 seconds is already an incident, and the log will show it.
       - ssl: TLS everywhere except a local database, with certificate verification off because the platform's
         certificate chain is not in the image. The connection is still encrypted.
       PGPOOL_MAX overrides the size without a code change. */
    pool = new Pool({
      connectionString: connectionString(),
      max: Number(process.env.PGPOOL_MAX) > 0 ? Number(process.env.PGPOOL_MAX) : 3,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      allowExitOnIdle: true,
      statement_timeout: 15000,
      application_name: 'forsale',
      ssl: /localhost|127\.0\.0\.1/.test(DATABASE_URL()) ? false : { rejectUnauthorized: false }
    });
  }
  return pool;
}

// Postgres error codes that mean "the request was wrong", not "the server is broken".
// 42P01 (undefined_table) is deliberately NOT here: a table that is missing is our schema, not the caller's
// mistake, and answering 400 meant the fault was never logged and read as a bad request.
const BAD_REQUEST = new Set(['23505', '23503', '23514', '22P02', '23502']);

// The one place a statement is sent, so the pool and a transaction run exactly the same code.
async function restOn(runner, method, table, { query = '', body, prefer } = {}) {
  const q = translate(method, table, { query, body, prefer });
  try {
    const r = await runner(q.text, q.values);
    if (q.rows === 'never') return undefined;
    return r.rows;
  } catch (e) {
    const code = e && e.code;
    const status = BAD_REQUEST.has(code) ? 400 : 502;
    // never log values: they can carry a session token or a payment id. One structured line, like every other
    // failure in this app: a raw console print is a line nothing indexes and nothing scrubs.
    if (status >= 500) log.error('db_error', { method, table, code: code || e.name, error: String(e.message).slice(0, 200) });
    throw Object.assign(new Error(status === 400 ? 'database rejected the request' : 'database error'), { status, code });
  }
}

async function rest(method, table, opts = {}) {
  if (!configured()) throw Object.assign(new Error('database not configured'), { status: 503 });
  return restOn((text, values) => db().query(text, values), method, table, opts);
}

/* A transaction, for the few places where two writes are one decision.
   The admin console is the only caller: an owner's action and the audit row that records it must both happen or
   neither, because an action nobody can find in the log afterwards is an action that cannot be reviewed. The
   callback receives the same rest()/raw() shapes bound to one connection, so the code inside it reads exactly like
   the code outside it. Anything it throws rolls the whole thing back and is rethrown to the caller. */
async function tx(fn) {
  if (!configured()) throw Object.assign(new Error('database not configured'), { status: 503 });
  const client = await db().connect();
  const runner = (text, values) => client.query(text, values);
  try {
    await client.query('begin');
    const out = await fn({
      rest: (method, table, opts) => restOn(runner, method, table, opts),
      raw: async (text, values) => (await runner(text, values)).rows
    });
    await client.query('commit');
    return out;
  } catch (e) {
    try { await client.query('rollback'); } catch (rollbackError) { /* the connection is already gone; the server rolls back */ }
    throw e;
  } finally {
    try { client.release(); } catch (releaseError) { /* nothing left to release */ }
  }
}

// Escape hatch for the four things db.rest() cannot express: scripts/db-check.js cleanup, the atomic counter in
// api/_limit.js (insert ... on conflict do update returning n), the one statement in api/_pay.js that moves a
// listing and inserts its reservation together, and the search in api/_search.js (row-value keyset comparisons
// against a generated tsvector). tx() is the fifth: an admin action and its audit row, together or not at all.
// Nothing else. Values are always parameters.
async function raw(text, values) {
  if (!configured()) throw Object.assign(new Error('database not configured'), { status: 503 });
  return (await db().query(text, values)).rows;
}

// Prove the connection AND the schema are there: `select 1` answers on a connection to a database whose tables are
// missing, so the second statement is the one that says the app can read what it writes. `runner` lets a caller run
// both through a connection it already holds (the beacon's transaction, which carries its own statement timeout).
async function ping(runner = null) {
  const run = runner || ((text, values) => db().query(text, values));
  await run('select 1');
  await run('select 1 from "listings" limit 1');
  return true;
}

/* Object storage: Neon Object Storage, S3-style, reached with a signed request. Configuration is five
   environment variables; until they are all present these throw a clear 503 rather than silently dropping a
   file, so a listing never claims a photo that was never stored. */
const storageConfig = () => {
  const endpoint = (process.env.OBJECT_STORAGE_URL || '').trim().replace(/\/$/, '');
  const bucket = (process.env.OBJECT_STORAGE_BUCKET || '').trim() || BUCKET;
  const region = (process.env.OBJECT_STORAGE_REGION || '').trim() || 'aws-eu-central-1';
  const accessKeyId = (process.env.OBJECT_STORAGE_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY || '').trim();
  const missing = [!endpoint && 'OBJECT_STORAGE_URL', !accessKeyId && 'OBJECT_STORAGE_ACCESS_KEY_ID',
    !secretAccessKey && 'OBJECT_STORAGE_SECRET_ACCESS_KEY'].filter(Boolean);
  return { endpoint, bucket, region, accessKeyId, secretAccessKey, missing };
};

function storage() {
  const c = storageConfig();
  if (c.missing.length) throw Object.assign(new Error(`object storage is not configured (missing ${c.missing.join(', ')})`), { status: 503 });
  return c;
}

// One object key per photo, never escaping the bucket: no leading slash, no '..', bounded length.
function objectKey(path) {
  const key = String(path || '').replace(/^\/+/, '');
  if (!key || key.includes('..') || key.length > 400 || /[\s]/.test(key)) {
    throw Object.assign(new Error('invalid object path'), { status: 400 });
  }
  return key;
}

function publicUrl(path) {
  const c = storage();
  // The empty path means the bucket root, the prefix every object lives under. objectKey refuses it, and three callers
  // caught that refusal and degraded silently: og:image was never set, the duplicate-photo flag was never raised, and
  // account deletion left every photo in the bucket. The root is answered here; real keys keep objectKey's guarantees.
  const root = String(path == null ? '' : path).replace(/^\/+/, '');
  if (!root) return `${c.endpoint}/${c.bucket}/`;
  return `${c.endpoint}/${c.bucket}/${objectKey(root)}`;
}

async function upload(path, buf, type) {
  const c = storage();
  const key = objectKey(path);
  const url = `${c.endpoint}/${c.bucket}/${key}`;
  const signed = signRequest({
    method: 'PUT', url, body: buf,
    headers: { 'content-type': type || 'application/octet-stream', 'content-length': String(buf.length) },
    region: c.region, accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey
  });
  const r = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': type || 'application/octet-stream', 'content-length': String(buf.length), 'x-amz-content-sha256': signed['x-amz-content-sha256'], 'x-amz-date': signed['x-amz-date'], authorization: signed.authorization },
    body: buf, signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw Object.assign(new Error(`object storage rejected the upload (${r.status})`), { status: 502 });
  return publicUrl(key);
}

// Delete one stored object. Used by account deletion, which removes a person's photos rather than leaving them behind.
// A missing object is not an error: the point is that it is not there afterwards.
async function remove(path) {
  const c = storage();
  const key = objectKey(path);
  const url = `${c.endpoint}/${c.bucket}/${key}`;
  const signed = signRequest({
    method: 'DELETE', url, body: '',
    headers: {}, region: c.region, accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey
  });
  const r = await fetch(url, {
    method: 'DELETE',
    headers: { 'x-amz-content-sha256': signed['x-amz-content-sha256'], 'x-amz-date': signed['x-amz-date'], authorization: signed.authorization },
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok && r.status !== 404) throw Object.assign(new Error(`object storage refused the delete (${r.status})`), { status: 502 });
  return true;
}

async function bucketExists() {
  const c = storage();
  const url = `${c.endpoint}/${c.bucket}`;
  const signed = signRequest({ method: 'HEAD', url, body: '', region: c.region, accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey });
  const r = await fetch(url, { method: 'HEAD', headers: { 'x-amz-content-sha256': signed['x-amz-content-sha256'], 'x-amz-date': signed['x-amz-date'], authorization: signed.authorization }, signal: AbortSignal.timeout(8000) });
  return r.ok;
}

module.exports = { configured, rest, raw, tx, upload, remove, publicUrl, objectKey, storageConfig, BUCKET, ping, bucketExists, connectionString };
