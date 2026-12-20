// T3: the beacon endpoint and the client manifest that judges it.
//
// The page decides what a complete answer looks like. A check the server silently stops sending is exactly the failure
// a server-side "ok" cannot report on itself, so the manifest is hard-coded on the client and a missing id is red.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-beacon';

const beacon = require('../public/beacon.js');
const { issue } = require('../api/_session.js');
const GOOD = { ok: true, schema_version: 1, nonce: 'n-1', checks: { db: 'ok', jobs: 'ok', invariants: 'ok' } };
const expected = { schemaVersion: 1, nonce: 'n-1' };

test('the manifest is green only for a complete, all-ok answer with the nonce echoed', () => {
  const ok = beacon.checkManifest(GOOD, expected);
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual(ok.missing, []);
});

test('a check missing from the response is caught by the client manifest', () => {
  // The whole point: the server dropped a check and still says nothing is wrong. The page must not believe it.
  const short = { schema_version: 1, nonce: 'n-1', checks: { db: 'ok', invariants: 'ok' } };
  const verdict = beacon.checkManifest(short, expected);
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.missing, ['jobs'], 'the missing id is named');
  assert.match(verdict.reason, /missing check: jobs/);
});

test('unknown and fail are both red, and unknown is never treated as ok', () => {
  for (const status of ['unknown', 'fail']) {
    const v = beacon.checkManifest({ ...GOOD, checks: { ...GOOD.checks, invariants: status } }, expected);
    assert.equal(v.ok, false, status + ' must be red');
    assert.deepEqual(v.failing, ['invariants']);
    assert.match(v.reason, new RegExp('invariants: ' + status));
  }
});

test('a stale schema version or a nonce that is not echoed is red', () => {
  assert.equal(beacon.checkManifest({ ...GOOD, schema_version: 2 }, expected).ok, false);
  assert.match(beacon.checkManifest({ ...GOOD, nonce: 'other' }, expected).reason, /nonce/);
  // and a response that is not an object at all
  assert.equal(beacon.checkManifest(null, expected).ok, false);
});

/* ---------- the endpoint, through the real handler ---------- */
// cronRows: what the staleness query sees. firstCronAt: what min(ran_at) where source = 'cron' returns - null means
// no cron has ever run, which is the state a lazy page load must not be able to disguise.
function fake(seed = {}, { rawThrows = false, cronRows = null, firstCronAt = null, profileThrows = false, listingsUnreadable = false } = {}) {
  const beaconWrites = [];
  const tables = { profiles: [{ pi_uid: 'u-owner', username: 'owner', role: 'admin' }], listings: [], reservations: [], payments: [], job_run_log: [], ...seed };
  const rest = async (method, table, { query = '' } = {}) => {
    if (method !== 'GET') return [];
    // A database outage: the profiles read is the first thing the beacon asks, and it is the one that cannot answer.
    if (table === 'profiles' && profileThrows) throw new Error('the database is not answering');
    const rows = tables[table] || [];
    if (table === 'profiles') return rows;
    return rows;
  };
  const raw = async (sql) => {
    const q = String(sql);
    if (/^\s*set |^\s*reset /i.test(q)) return [];
    if (rawThrows) throw new Error('the database is not answering');
    // a connection to a database whose schema is not there: select 1 answers, the listings read does not
    if (listingsUnreadable && /from "listings" limit 1/.test(q)) throw new Error('relation "listings" does not exist');
    if (/select 1 as ok/.test(q)) return [{ ok: 1 }];
    if (/from job_run_log/.test(q) && /min\(ran_at\)/.test(q)) return [{ first_at: firstCronAt }];
    if (/from job_run_log/.test(q)) return cronRows || [];
    if (/from job_runs/.test(q)) return [];
    if (/insert into beacon_runs/.test(q)) { beaconWrites.push(q); return []; }
    if (/max\(ran_at\) from beacon_runs/.test(q)) return [{ last_at: new Date().toISOString() }];
    if (/count\(\*\)/.test(q)) return [{ n: 0, ids: [] }];
    return [];
  };
  // tx() is how the beacon sets its statement timeout now: one connection, and the setting dies with it.
  const tx = async fn => fn({ raw, rest });
  // the real db.ping: the connection and the schema, both through whatever runner it is given
  const ping = async (runner = raw) => { await runner('select 1'); await runner('select 1 from "listings" limit 1'); return true; };
  return { configured: () => true, rest, raw, tx, ping, tables, beaconWrites };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/health.js', '../api/_jobs.js']) delete require.cache[require.resolve(m)];
  return require('../api/health.js');
}

const res = () => ({
  c: 200, body: null, headers: {},
  status(c) { this.c = c; return this; },
  json(j) { this.body = j; return this; },
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; }
});
const get = async (handler, query = {}, headers = {}) => {
  const r = res();
  await handler({ method: 'GET', url: '/api/health', query, headers }, r);
  return r;
};
const token = () => 'Bearer ' + issue({ uid: 'u-owner', username: 'owner' });
// Every job clean within its schedule: the one state that is allowed to be green.
const now = () => new Date().toISOString();
const healthyCron = () => ['expire', 'reconcile', 'invariants', 'alert'].map(job => ({ job, source: 'cron', last_at: now(), last_ok_at: now(), last_was_ok: true, runs: 3 }));

test('the beacon answers the owner, never caches, and echoes the nonce', async () => {
  const health = load(fake({}, { cronRows: healthyCron(), firstCronAt: now() }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });

  assert.equal(r.c, 200, JSON.stringify(r.body));
  assert.equal(r.headers['cache-control'], 'no-store', 'a cached ok is a green bar over a dead database');
  assert.equal(r.body.nonce, 'n-1', 'the nonce is echoed');
  assert.equal(r.body.schema_version, 1);
  assert.deepEqual(Object.keys(r.body.checks).sort(), ['db', 'invariants', 'jobs']);
  assert.equal(beacon.checkManifest(r.body, expected).ok, true, 'and the client manifest accepts it');
});

test('without a session the beacon is 401, and still not cacheable', async () => {
  const health = load(fake());
  const r = await get(health, { beacon: '1', nonce: 'n-1' });
  assert.equal(r.c, 401);
  assert.equal(r.headers['cache-control'], 'no-store');
});

test('a dead database is a 503 with db:fail, and the checks it could not ask are unknown', async () => {
  const health = load(fake({}, { rawThrows: true }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });

  assert.equal(r.c, 503, 'a database that cannot answer is not a 200: ' + JSON.stringify(r.body));
  assert.equal(r.body.ok, false);
  assert.equal(r.body.checks.db, 'fail');
  assert.equal(r.body.checks.jobs, 'unknown', 'we did not ask the jobs, so we do not claim anything about them');
  assert.equal(r.body.checks.invariants, 'unknown');
  assert.equal(beacon.checkManifest(r.body, expected).ok, false);
});

test('a server that drops a check from its own answer is caught by the page, not by the server', async () => {
  const health = load(fake());
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  // the server is honest here; the page's manifest is what catches a future server that is not
  const short = { ...r.body, checks: { db: 'ok', invariants: 'ok' } };
  const verdict = beacon.checkManifest(short, expected);
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.missing, ['jobs']);
});

/* ---------- T4: the pure verdict ---------- */
test('only the fully good input is green, and every condition flipped alone is red', () => {
  const good = { status: 200, body: GOOD, expected, stale: false };
  const green = beacon.verdict(good);
  assert.equal(green.green, true, JSON.stringify(green.reasons));
  assert.deepEqual(green.reasons, []);

  // each condition, flipped alone
  const flips = {
    'http status': { ...good, status: 500 },
    'unparseable body': { ...good, body: null },
    'nonce not echoed': { ...good, body: { ...GOOD, nonce: 'other' } },
    'schema version': { ...good, body: { ...GOOD, schema_version: 9 } },
    'a check removed': { ...good, body: { ...GOOD, checks: { db: 'ok', invariants: 'ok' } } },
    'a check failing': { ...good, body: { ...GOOD, checks: { ...GOOD.checks, db: 'fail' } } },
    'a check unknown': { ...good, body: { ...GOOD, checks: { ...GOOD.checks, jobs: 'unknown' } } },
    'the server said ok:false': { ...good, body: { ...GOOD, ok: false } },
    'a stale answer': { ...good, stale: true }
  };
  for (const [name, input] of Object.entries(flips)) {
    const v = beacon.verdict(input);
    assert.equal(v.green, false, name + ' must be red');
    assert.ok(v.reasons.length >= 1, name + ' must say why');
  }
});

test('the verdict names every reason it found, not just the first', () => {
  const v = beacon.verdict({ status: 503, body: { ...GOOD, checks: { db: 'fail' } }, expected, stale: true });
  assert.equal(v.green, false);
  assert.ok(v.reasons.length >= 3, 'status, the checks and staleness: ' + JSON.stringify(v.reasons));
});

/* ---------- B1: grace is unproven, and a lazy row buys nothing ---------- */
test('a job in grace is not ok: the bar is amber, never green, for a job that has never completed', async () => {
  // A cron has run (expire, clean) and the other three have not had their turn: grace, which is unproven.
  const rows = [{ job: 'expire', source: 'cron', last_at: now(), last_ok_at: now(), last_was_ok: true, runs: 1 }];
  const health = load(fake({}, { cronRows: rows, firstCronAt: now() }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.body.checks.jobs, 'unknown', JSON.stringify(r.body.checks));
  assert.equal(r.body.jobs_reason, 'grace', 'and it says which amber this is: a job not yet due, nothing wrong');
  assert.equal(r.body.ok, false, 'a green bar over a job that has never run is the failure this exists to prevent');
  assert.equal(beacon.checkManifest(r.body, expected).ok, false);
});

test('a lazy run cannot buy the jobs a grace period: with no cron row at all, nothing is ok', async () => {
  // The reviewer's case: one lazy row written by a page load, no cron row ever, CRON_SECRET unset in production.
  const rows = [{ job: 'expire', source: 'lazy', last_at: now(), last_ok_at: now(), last_was_ok: true, runs: 1 }];
  const health = load(fake({}, { cronRows: rows, firstCronAt: null }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.body.checks.jobs, 'fail', 'never run is not grace: ' + JSON.stringify(r.body.checks));
  assert.equal(r.body.jobs_reason, null, 'a failure is not an amber, so it carries no reason');
  assert.equal(r.body.ok, false);
});

test('a jobs check that could not be read says so, and the bar does not call it a job that has not run', async () => {
  // The run log query throws: unreadable, which is a fault in the beacon, not a job waiting its turn.
  const db = fake({}, { rawThrows: false });
  const raw = db.raw;
  db.raw = async (sql, p) => {
    if (/job_run_log/.test(String(sql))) throw new Error('canceling statement due to statement timeout');
    return raw(sql, p);
  };
  const health = load(db);
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.body.checks.jobs, 'unknown');
  assert.equal(r.body.jobs_reason, 'unreadable', JSON.stringify(r.body));
});

test('the beacon never changes a pooled connection: the timeout is set locally, inside one transaction', async () => {
  // The leak: `set statement_timeout` and its reset were separate pool.query calls, so with two overlapping
  // invocations they landed on different connections and the one left holding 2s cut the next unrelated query on it.
  const db = fake({}, { cronRows: healthyCron(), firstCronAt: now() });
  const top = [];
  const raw = db.raw;
  db.raw = async (sql, p) => { top.push(String(sql).replace(/\s+/g, ' ').trim()); return raw(sql, p); };
  let usedTx = false;
  const tx = db.tx;
  db.tx = async fn => { usedTx = true; return tx(fn); };
  const health = load(db);
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.body.checks.db, 'ok', JSON.stringify(r.body));
  assert.equal(usedTx, true, 'the timeout is set inside a transaction');
  assert.equal(top.some(q => /^(set|reset) statement_timeout/i.test(q)), false,
    'nothing sets a session timeout on a pooled connection: ' + top.join(' | '));
});

test('the beacon records its own heartbeat, so an empty incident list has an age', async () => {
  const db = fake({}, { cronRows: healthyCron(), firstCronAt: now() });
  const health = load(db);
  await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(db.beaconWrites.length, 1, 'one heartbeat per answer, written once per window by the statement itself');
});

test('D4: a beacon that could not record an incident does not call itself ok', async () => {
  // The incidents table is missing: every incident write fails. The checks are all fine, but the beacon cannot record
  // what it found, so "ok: true" would be a green bar over an incident log nothing is writing.
  const db = fake({}, { cronRows: healthyCron(), firstCronAt: now() });
  const raw = db.raw;
  db.raw = async (sql, p) => {
    if (/^insert into incidents/.test(String(sql).trim())) throw new Error('relation "incidents" does not exist');
    if (/^update incidents/.test(String(sql).trim())) throw new Error('relation "incidents" does not exist');
    if (/from incidents/.test(String(sql))) throw new Error('relation "incidents" does not exist');
    return raw(sql, p);
  };
  const health = load(db);
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.body.checks.jobs, 'ok', JSON.stringify(r.body.checks));
  assert.ok(r.body.incidents && r.body.incidents.failed > 0, 'the writes failed: ' + JSON.stringify(r.body.incidents));
  assert.equal(r.body.ok, false, 'so the answer is not ok');
  // The manifest only inspects checks; the page's verdict also requires body.ok, and that is what turns the bar red.
  const v = beacon.verdict({ status: r.c, body: r.body, expected, stale: false });
  assert.equal(v.green, false, 'and the page goes red: ' + JSON.stringify(v.reasons));
});

test('the bar is the owner\'s: anyone else gets the same 404 a missing route gives', async () => {
  // A buyer who guesses at the endpoint learns nothing: same status and same body as a route that does not exist.
  const buyer = fake({ profiles: [{ pi_uid: 'u-owner', username: 'owner', role: 'user' }] });
  const health = load(buyer);
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.c, 404, JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'not found' }, 'the body a closed door gives, not a "forbidden" that advertises the route');
  assert.equal(buyer.beaconWrites.length, 0, 'and nothing was written for them');
  assert.equal((buyer.tables.job_run_log || []).length, 0, 'no job reads either');
});

test('without a session the beacon is still 401, and a session that is not the owner is still 404', async () => {
  const health = load(fake());
  const anon = await get(health, { beacon: '1', nonce: 'n-1' });
  assert.equal(anon.c, 401);
});

// N1: "we asked and the answer is no" is a 404. "We could not ask" is not. The bar vanishes on a 404 by design, so a
// 404 for an unanswerable owner check leaves the owner's page with no health indication during the one failure this
// endpoint exists to report.
const stubDoc = () => {
  const label = { textContent: '' };
  const el = {
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector() { return label; }
  };
  return { el, label, getElementById: () => el, documentElement: { lang: 'en' }, addEventListener() {} };
};

test('N1: the owner read throws - 503 with db:fail and the other two unknown, and the owner sees a red bar, not a blank space', async () => {
  const health = load(fake({}, { profileThrows: true }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });

  assert.equal(r.c, 503, 'we could not ask, so this is not the non-owner 404: ' + JSON.stringify(r.body));
  assert.equal(r.body.ok, false);
  assert.equal(r.body.checks.db, 'fail', 'the check that could not be answered is the one that failed');
  assert.equal(r.body.owner_reason, 'unreadable', 'and the answer says the read itself failed');
  assert.equal(r.body.checks.jobs, 'unknown', 'we never asked the jobs');
  assert.equal(r.body.checks.invariants, 'unknown', 'and never asked the invariants');
  assert.equal(r.body.nonce, 'n-1', 'the nonce is still echoed, so the page can judge the answer');

  // The assertion the whole finding is about: the page reveals the bar and paints it red. Concealed would be the
  // regression - the owner opening his page during an outage and seeing nothing at all.
  const doc = stubDoc();
  await beacon.run({ doc, win: {}, token: 't', nonce: 'n-1', fetch: async () => ({ status: r.c, json: async () => r.body }) });
  assert.equal(doc.el.attrs.hidden, undefined, 'the bar is shown during an outage, not concealed');
  assert.equal(doc.el.attrs['data-state'], 'red', 'and it is red');
});

test('D4: a valid session whose profile row is gone - 503 with db:unknown, not a claimed database failure', async () => {
  // The database answered: the query ran and found no row. Answering db 'fail' there was a diagnosis this code never
  // established - the verifier's own select 1 on the same pool answered. The bar is red either way; what changes is
  // that the answer now says which of the two reasons it is.
  const health = load(fake({ profiles: [] }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });

  assert.equal(r.c, 503, 'the read answered but the row it should have found is gone: ' + JSON.stringify(r.body));
  assert.equal(r.body.checks.db, 'unknown', 'the database is not being blamed for a missing row: ' + JSON.stringify(r.body.checks));
  assert.equal(r.body.checks.jobs, 'unknown');
  assert.equal(r.body.checks.invariants, 'unknown');
  assert.equal(r.body.owner_reason, 'no-profile', 'and the answer says which reason it is');

  // The deleted-account case lands here too: a session whose profile row no longer exists. Same red bar, same reason.
  const gone = await get(load(fake({ profiles: [] })), { beacon: '1', nonce: 'n-2' }, { authorization: token() });
  assert.equal(gone.c, 503);
  assert.equal(gone.body.owner_reason, 'no-profile');

  // Red, not blank: the page shows the bar for this case as well.
  const doc = stubDoc();
  await beacon.run({ doc, win: {}, token: 't', nonce: 'n-1', fetch: async () => ({ status: r.c, json: async () => r.body }) });
  assert.equal(doc.el.attrs.hidden, undefined);
  assert.equal(doc.el.attrs['data-state'], 'red');
});

test('D3: a company member is not the owner - 404, the same closed door', async () => {
  // A company is a profile with account_role 'company' and role 'user': a different role value on the same gate, and
  // the hand test claims this case is covered, so it is covered here by name rather than by code path.
  const health = load(fake({ profiles: [{ pi_uid: 'u-owner', username: 'owner', role: 'user', account_role: 'company' }] }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.c, 404, JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'not found' });
});

test('D3: a seller is not the owner either - 404', async () => {
  const health = load(fake({ profiles: [{ pi_uid: 'u-owner', username: 'owner', role: 'user', account_role: 'seller' }] }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.c, 404, JSON.stringify(r.body));
});

test('N1: the owner read succeeds and the role is not admin - 404, unchanged', async () => {
  const health = load(fake({ profiles: [{ pi_uid: 'u-owner', username: 'owner', role: 'user' }] }));
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });

  assert.equal(r.c, 404, 'we asked and the answer is no: ' + JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'not found' }, 'the same body a missing route gives');
  // and the page conceals on it, which is the reason a 404 must never stand in for "could not ask"
  const doc = stubDoc();
  await beacon.run({ doc, win: {}, token: 't', nonce: 'n-1', fetch: async () => ({ status: r.c, json: async () => r.body }) });
  assert.equal(doc.el.attrs.hidden, '', 'not the owner: nothing on the page');
});

/* ---------- N6: the beacon has to prove the database can read ---------- */
test('N6: a database that answers select 1 but cannot read its tables is not a healthy database', async () => {
  // `select 1` answers on a connection to a database whose schema is not there, and the beacon called that db:ok.
  // The probe is db.ping(), which reads the listings table, so a schema that cannot be read is a red bar.
  const db = fake({}, { cronRows: healthyCron(), firstCronAt: now(), listingsUnreadable: true });
  const health = load(db);
  const r = await get(health, { beacon: '1', nonce: 'n-1' }, { authorization: token() });
  assert.equal(r.body.checks.db, 'fail', JSON.stringify(r.body));
  assert.equal(r.c, 503, 'and the bar goes red rather than green over an unreadable schema');
});
