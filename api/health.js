// /api/health            -> which keys are configured (true/false only)
// /api/health?test=1     -> also sends a tiny live request to each AI provider and reports the exact result
//
// In production this endpoint is closed unless HEALTH_KEY is set in the environment: with no key configured it
// answers 404 rather than describing the deployment to anyone who asks. The key is compared in constant time.
const crypto = require('crypto');
const { PROVIDERS, state } = require('./ai');
const db = require('./_db');
const IS_PROD = () => process.env.VERCEL_ENV === 'production';
let lastTest = 0;

function same(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  if (!x.length || x.length !== y.length) return false;   // length is all this reveals
  return crypto.timingSafeEqual(x, y);
}
module.exports = async (req, res) => {
  const has = k => Boolean(process.env[k]);
  res.setHeader('Cache-Control', 'no-store');

  // The daily job, before the health-key check: it has its own credential, and a cron has no browser to hold one.
  // Vercel's Hobby plan runs a cron at most once a day, so the jobs are written to be true whenever they run.
  if (String((req.query || {}).job || '') === 'daily') {
    const cronSecret = String(process.env.CRON_SECRET || '');
    if (!cronSecret) return res.status(404).json({ error: 'not found' });   // unset means the door does not exist
    // Cheap refusal first: a wrong token costs one counter bump and nothing else, so the route cannot be used to
    // burn invocations or to guess the token at speed. Ten attempts per ten minutes per caller.
    const ip = String(((req.headers || {})['x-forwarded-for'] || '')).split(',')[0].trim() || 'unknown';
    const { limit } = require('./_limit');
    if (!(await limit('cron:' + ip, 10, 600))) return res.status(429).json({ error: 'too many attempts' });
    const given = String((req.headers || {}).authorization || '').replace(/^Bearer\s+/i, '');
    if (!same(given, cronSecret)) return res.status(401).json({ error: 'unauthorized' });
    const { runDaily } = require('./_jobs');
    const run = await runDaily(db);
    // The endpoint reports what the run found, not a hard-coded success: a cron that could not read the database must
    // not answer 200 {"ok":true}. 503 is what a scheduler reads as "this run did not work".
    return res.status(run.ok === false ? 503 : 200).json({ ...run });
  }

  const key = process.env.HEALTH_KEY;
  if (!key) {
    // closed by default in production: an endpoint that lists which keys exist is not public information
    if (IS_PROD()) return res.status(404).json({ error: 'not found' });
  } else if (!same((req.query || {}).key, key)) {
    return res.status(401).json({ error: 'key required' });
  }
  const out = {
    pi_server_key: has('PI_NETWORK_API_KEY') || has('PI_API_KEY'),
    ai: { gemini: has('GEMINI_API_KEY'), groq: has('GROQ_API_KEY'), anthropic: has('ANTHROPIC_API_KEY') },
    ai_ready: has('GEMINI_API_KEY') || has('GROQ_API_KEY') || has('ANTHROPIC_API_KEY'),
    database: db.configured(),
    ai_failover: [has('GEMINI_API_KEY'), has('GROQ_API_KEY'), has('ANTHROPIC_API_KEY')].filter(Boolean).length >= 2
  };
  // Only for a caller who has the key: which optional migrations this database actually has. A missing one is not
  // an error - the code degrades safely - but it has to be visible, or "the badge never shows" is a mystery.
  if (db.configured()) {
    try { out.schema = await require('./_schema').probe(db); }
    catch (e) { out.schema = { error: 'unavailable' }; }
  }
  // Runtime probes: the things that fail on the platform rather than in the code. Each reports ok:false rather than
  // throwing, because a health endpoint that 500s tells you less than one that says which piece is broken.
  // db_ms is here to expose a Neon cold start: the first request after scale-to-zero has been measured at about 4 s
  // against about 0.7 s warm, and a number beats an impression.
  out.runtime = { node: process.version, sharp: null, db_ms: null };
  try {
    const sharp = require('sharp');
    await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer();
    out.runtime.sharp = { ok: true, version: String((sharp.versions && sharp.versions.sharp) || '') };
  } catch (e) {
    // the native binary is what breaks on a platform change, so a failure here is the useful answer
    out.runtime.sharp = { ok: false, error: String(e.message || e).slice(0, 120) };
  }
  if (db.configured()) {
    const t0 = Date.now();
    try { await db.raw('select 1 as ok'); out.runtime.db_ms = Date.now() - t0; }
    catch (e) { out.runtime.db_ms = null; out.runtime.db_error = String(e.message || e).slice(0, 120); }
  }
  // How many payments are stuck unapplied, and since when.
  if (db.configured()) {
    try {
      const rows = await db.rest('GET', 'payments', { query: 'status=eq.unapplied&select=created_at&order=created_at.asc&limit=1000' });
      out.payments_unapplied = { count: rows.length, oldest: rows.length ? rows[0].created_at : null, truncated: rows.length >= 1000 };
    } catch (e) {
      out.payments_unapplied = { error: 'unavailable' };
    }
  }

  // The money invariants, read-only: counts and a few ids, so a violation is visible without opening the database.
  if (db.configured()) {
    try { out.invariants = await require('./_jobs').checkInvariants(db); }
    catch (e) { out.invariants = { error: 'unavailable' }; }
  }

  // The heartbeat: when each job last finished. A cron that stopped running is the failure mode nothing else here
  // can show, and it looks exactly like a quiet day. available:false means the table is not there yet, not a fault.
  if (db.configured()) {
    try { out.jobs = await require('./_jobs').jobHealth(db); }
    catch (e) { out.jobs = { available: false }; }
  }

  if (req.query && req.query.test) {
    if (Date.now() - lastTest < 8000) return res.status(429).json({ ...out, test: 'Please wait a few seconds and retry.' });
    lastTest = Date.now();
    out.test = {};
    await Promise.all(Object.keys(PROVIDERS).filter(n => has(PROVIDERS[n][0])).map(async n => {
      const t0 = Date.now();
      try {
        const text = await PROVIDERS[n][1]('Reply language: English\nFocus property: null\nAll listings: []\n\nRequest: Reply with the single word OK.');
        out.test[n] = { ok: Boolean(text), ms: Date.now() - t0, sample: String(text || '').slice(0, 30) };
      } catch (e) {
        out.test[n] = { ok: false, ms: Date.now() - t0, code: e.code || e.name, error: String(e.message || e).slice(0, 200) };
      }
    }));
  }
  if (out.test && db.configured()) {
    out.test.database = await db.ping().then(() => ({ ok: true }), e => ({ ok: false, error: String(e.message).slice(0, 160) }));
    out.test.photo_bucket = await db.bucketExists().then(ok => ({ ok }), e => ({ ok: false, error: String(e.message).slice(0, 160) }));
  }
  if (out.test) out.models = { gemini: state.gemini, groq: state.groq };
  res.json(out);
};
