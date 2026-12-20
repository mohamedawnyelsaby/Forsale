// /api/health            -> which keys are configured (true/false only)
// /api/health?test=1     -> also sends a tiny live request to each AI provider and reports the exact result
//
// In production this endpoint is closed unless HEALTH_KEY is set in the environment: with no key configured it
// answers 404 rather than describing the deployment to anyone who asks. The key is compared in constant time.
const crypto = require('crypto');
const log = require('./_log');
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
const { ipKey } = require('./_util');
    if (!(await limit('cron:' + ipKey(ip), 10, 600))) return res.status(429).json({ error: 'too many attempts' });
    const given = String((req.headers || {}).authorization || '').replace(/^Bearer\s+/i, '');
    if (!same(given, cronSecret)) return res.status(401).json({ error: 'unauthorized' });
    const { runDaily } = require('./_jobs');
    const run = await runDaily(db);
    // The endpoint reports what the run found, not a hard-coded success: a cron that could not read the database must
    // not answer 200 {"ok":true}. 503 is what a scheduler reads as "this run did not work".
    return res.status(run.ok === false ? 503 : 200).json({ ...run });
  }

  // The beacon: one small answer for the owner's page. It lives on this function because a thirteenth function is not
  // allowed, it authorises on the app's own session (no second credential, no key page), and it is never cached - a
  // cached "ok" is a green bar over a dead database. Every check is tri-state, and "unknown" is never "ok".
  if (String((req.query || {}).beacon || '') === '1') {
    res.setHeader('Cache-Control', 'no-store');
    const nonce = String((req.query || {}).nonce || '').slice(0, 64);
    let me;
    try {
      me = await require('./_auth').requireUser(req);
    } catch (e) {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    // The bar is the owner's. Anyone else gets the same answer a route that does not exist gives - 404 with the same
    // body - so the endpoint is not discoverable by a buyer who guesses at it, and there is one owner test in the
    // codebase rather than two that can drift.
    // The line between "we asked and the answer is no" and "we could not ask": only the first is a 404. The page
    // conceals the bar on a 404 by design, so answering 404 when the profiles read threw, or when a valid session has
    // no profile row at all, left the owner with no health indication during the one failure this endpoint exists to
    // report. Those two answer 503 with db 'fail' and the checks it never asked 'unknown', the shape this endpoint had
    // before the owner gate, and the bar goes red. A red bar for a buyer during an outage is harmless: the site is
    // visibly broken at that moment.
    let isOwner = false;
    // Two different reasons produce the same red bar, and the answer says which one it is. 'unreadable' means the read
    // itself failed - the database did not answer - so db 'fail' is a fact this code established. 'no-profile' means
    // the read answered and the row is not there: the database is up, and blaming it would be a diagnosis nothing here
    // checked. The bar is red in both cases; only the cause differs.
    let ownerUnknown = null;
    try {
      const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${encodeURIComponent(me.uid)}&select=role` });
      if (!Array.isArray(rows) || rows.length === 0) ownerUnknown = 'no-profile';
      else isOwner = rows[0].role === 'admin';
    } catch (e) {
      ownerUnknown = 'unreadable';
      log.warn('beacon', { check: 'owner', error: String((e && e.message) || e).slice(0, 120) });
    }
    if (ownerUnknown) {
      return res.status(503).json({
        ok: false,
        schema_version: require('./_beacon_config').CONFIG.schema_version,
        nonce,
        owner_reason: ownerUnknown,
        checks: { db: ownerUnknown === 'unreadable' ? 'fail' : 'unknown', jobs: 'unknown', invariants: 'unknown' },
        jobs_reason: null,
        checked_at: new Date().toISOString(),
        incidents: null
      });
    }
    // 401 for no session, 404 for a session that is not the owner, and the difference is deliberate: an anonymous
    // caller learns only that this needs a session, which is true of every route behind login, while a signed-in buyer
    // gets the same answer as a route that does not exist. Do not "fix" this into one status without reading that.
    if (!isOwner) return res.status(404).json({ error: 'not found' });
    // And a ceiling, because this endpoint runs eight money counts and the incident bookkeeping on every call.
    try {
      const { limit } = require('./_limit');
      if (!(await limit('beacon:' + me.uid, 60, 60))) return res.status(429).json({ error: 'too many requests' });
    } catch (e) { /* a limiter that cannot answer must not take the beacon down with it */ }
    const checks = { db: 'unknown', jobs: 'unknown', invariants: 'unknown' };
    let staleness = null, invariants = null;   // kept for the incidents, which record what the checks found
    let jobsReason = null;                     // why the jobs check is not ok, when it is not
    // A live read of the schema, with a short statement timeout, so an outage is detected here rather than by a job
    // that may itself be dead. It is db.ping(), not `select 1`: a connection to a database whose tables are missing
    // answers select 1 happily, and the beacon called that db:ok.
    // The timeout is set with `set local` inside one transaction, so it dies with that transaction and its connection
    // goes back to the pool as it was. Setting it with a plain `set` and resetting it later was two pool.query calls
    // on a pool: with two overlapping invocations the set and the reset landed on different connections, and the one
    // that kept the 2s cut the next unrelated query on it - an invariant check, runDaily, the console overview.
    try {
      await db.tx(async t => {
        await t.raw('set local statement_timeout = 2000');
        await db.ping(t.raw);
      });
      checks.db = 'ok';
    } catch (e) {
      checks.db = 'fail';
      log.warn('beacon', { check: 'db', error: String((e && e.message) || e).slice(0, 120) });
    }
    // With the database down, the other two checks are 'unknown', never 'fail': we did not ask them.
    if (checks.db === 'ok') {
      try {
        staleness = await require('./_jobs').jobStaleness(db);
        // Grace is unproven, not ok: the cron exists but this job has not had its turn yet, so nothing has been
        // shown to work. The bar answers amber ("some checks could not run") rather than a green tick over a job
        // that has never once completed.
        checks.jobs = staleness.available === false ? 'unknown'
          : (staleness.stale.length ? 'fail' : ((staleness.grace && staleness.grace.length) ? 'unknown' : 'ok'));
        // Two different facts share the amber, so the answer says which one it is: a job that has not had its turn
        // yet (nothing is wrong) and a job that could not be checked (something is wrong with the beacon itself).
        if (checks.jobs === 'unknown') jobsReason = staleness.available === false ? 'unreadable' : 'grace';
      } catch (e) {
        checks.jobs = 'unknown';
        log.warn('beacon', { check: 'jobs', error: String((e && e.message) || e).slice(0, 120) });
      }
      try {
        invariants = await require('./_jobs').checkInvariants(db);
        checks.invariants = (invariants.unavailable > 0) ? 'unknown' : (invariants.ok ? 'ok' : 'fail');
      } catch (e) {
        checks.invariants = 'unknown';
        log.warn('beacon', { check: 'invariants', error: String((e && e.message) || e).slice(0, 120) });
      }
    }
    // A failing check is an incident, and a passing check closes one. The beacon is where the answer is already
    // computed, so it is where the record is kept - otherwise the console and the bar are two opinions.
    // Only when the database answered: with it down, this write cannot happen, and the beacon says so anyway.
    let incidents = null;
    if (checks.db === 'ok') {
      try {
        incidents = await require('./_incidents').sync(db, { staleness, invariants });
      } catch (e) {
        // sync never throws; if it somehow does, the beacon's answer is unchanged and the failure is logged
        log.warn('beacon', { check: 'incidents', error: String((e && e.message) || e).slice(0, 120) });
      }
    }
    // The heartbeat, so an empty incident list has an age on screen instead of reading as a fact about now.
    if (checks.db === 'ok') {
      try { await require('./_jobs').recordBeacon(db); } catch (e) { /* recordBeacon already swallows its own errors */ }
    }
    // A beacon that could not record what it found has not finished its job, so it does not call itself ok. With the
    // incidents table missing, every write fails, the bar would go green over an incident log that is not being
    // written at all, and the owner would be told all checks passed by a beacon that cannot remember anything.
    const incidentsFailed = Boolean(incidents && incidents.failed > 0);
    const allOk = Object.keys(checks).every(k => checks[k] === 'ok') && !incidentsFailed;
    return res.status(checks.db === 'fail' ? 503 : 200).json({
      ok: allOk,
      schema_version: require('./_beacon_config').CONFIG.schema_version,
      nonce,
      checks,
      jobs_reason: jobsReason,
      checked_at: new Date().toISOString(),
      incidents: incidents ? { raised: incidents.raised.length, resolved: incidents.resolved.length, failed: incidents.failed } : null
    });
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
  // `database` above says the URL is configured, which is not the same as the database answering. Say both: a page that
  // reports database:true while the connection is dead is the lie this endpoint exists to prevent.
  out.database_ok = db.configured() ? (out.runtime.db_ms != null) : false;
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
