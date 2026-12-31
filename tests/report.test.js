// Reports, and the rule that keeps throwaway accounts from taking a listing down.
//
// A report is stored whoever sends it. It counts towards the flag only when the reporter's profile is at least
// REPORTER_MIN_AGE_DAYS old, so three accounts made minutes apart cannot flag a real seller's listing.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-reports';
const { issue } = require('../api/_session');

const LISTING = '11111111-1111-4111-8111-111111111111';
const SELLER = 'u-seller';
const days = n => new Date(Date.now() - n * 864e5).toISOString();

/* ---------- a small stand-in for api/_db.js ---------- */
function fake(tables) {
  const calls = [];
  const match = (row, filters) => filters.every(([col, op, val]) => {
    const v = row[col];
    if (op === 'eq') return String(v) === String(val);
    if (op === 'neq') return String(v) !== String(val);
    if (op === 'gte') return v != null && String(v) >= String(val);
    if (op === 'in') return val.includes(String(v));
    throw new Error('fake db: unsupported op ' + op);
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body, prefer });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      const op = v.slice(0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',') : []]); }
      else filters.push([k, op, val]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') {
      const out = rows.filter(r => match(r, filters));
      const lim = qs.get('limit');
      return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') {
      if (String(prefer || '').includes('ignore-duplicates')
        && rows.some(r => String(r.listing_id) === String(body.listing_id) && String(r.reporter_uid) === String(body.reporter_uid))) return undefined;
      rows.push({ ...body });
      return rep ? [rows[rows.length - 1]] : undefined;
    }
    if (method === 'PATCH') {
      const out = rows.filter(r => match(r, filters));
      out.forEach(r => Object.assign(r, body));
      return rep ? out : undefined;
    }
    throw new Error('fake db: unsupported method ' + method);
  };
  // Issue 8: the daily cap is the shared atomic counter now, not a count of rows. This fake answers the upsert with a
  // count of 1, which keeps every test in this file under the cap it is not about.
  const raw = async () => [{ n: 1 }];
  return { configured: () => true, rest, raw, calls, tables, publicUrl: p => 'https://cdn.test/' + p };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  const m = require.resolve('../api/report.js');
  delete require.cache[m];
  return { report: require('../api/report.js') };
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const call = async (handler, { method = 'POST', uid, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/report', query: {}, body, headers: uid ? { authorization: 'Bearer ' + issue({ uid, username: uid.replace('u-', '') }) } : {} }, r);
  return r;
};

// one listing, one seller, and a set of reporters with a given account age in days
const base = ages => ({
  listings: [{ id: LISTING, owner_uid: SELLER, status: 'active', title: 'Flat', created_at: days(30) }],
  profiles: [{ pi_uid: SELLER, username: 'seller', created_at: days(90) }]
    .concat(ages.map((age, i) => ({ pi_uid: 'u-r' + i, username: 'r' + i, created_at: days(age) }))),
  reports: []
});

const report = (uid, extra = {}) => ({ method: 'POST', uid, body: { listing_id: LISTING, reason: 'spam', ...extra } });

test('three established reporters flag the listing', async () => {
  const tables = base([30, 20, 8]);
  const db = fake(tables); const api = routes(db);
  for (let i = 0; i < 3; i++) assert.equal((await call(api.report, report('u-r' + i))).c, 200);
  assert.equal(tables.listings[0].status, 'flagged');
});

test('three brand-new reporters do not flag it, but their reports are stored', async () => {
  const tables = base([0, 1, 6]);
  const db = fake(tables); const api = routes(db);
  for (let i = 0; i < 3; i++) assert.equal((await call(api.report, report('u-r' + i))).c, 200);
  assert.equal(tables.listings[0].status, 'active', 'a sybil of new accounts cannot take a listing down');
  assert.equal(tables.reports.length, 3, 'the reports themselves are kept for a human to read');
});

test('two established reporters and one new one are not enough', async () => {
  const tables = base([30, 10, 2]);
  const db = fake(tables); const api = routes(db);
  for (let i = 0; i < 3; i++) assert.equal((await call(api.report, report('u-r' + i))).c, 200);
  assert.equal(tables.listings[0].status, 'active');
});

test('a reporter with no profile row never counts, and does not block the ones that do', async () => {
  const tables = base([30, 30, 30]);
  tables.reports = ['u-ghost1', 'u-ghost2', 'u-ghost3'].map(uid => ({ listing_id: LISTING, reporter_uid: uid, reason: 'spam' }));
  const db = fake(tables); const api = routes(db);
  await call(api.report, report('u-r0'));
  await call(api.report, report('u-r1'));
  assert.equal(tables.listings[0].status, 'active', 'three unknown accounts plus two real ones are not three real ones');
  await call(api.report, report('u-r2'));
  assert.equal(tables.listings[0].status, 'flagged', 'the third established reporter is what flags it');
});

test('the same established reporter reporting twice counts once', async () => {
  const tables = base([30, 30]);
  const db = fake(tables); const api = routes(db);
  await call(api.report, report('u-r0'));
  await call(api.report, report('u-r0'));   // duplicate: stored once, counted once
  await call(api.report, report('u-r1'));
  assert.equal(tables.reports.length, 2);
  assert.equal(tables.listings[0].status, 'active', 'two distinct established reporters are not three');
});

test('the per-user daily limit still applies', async () => {
  const tables = base([30]);
  const db = fake(tables); const api = routes(db);
  for (let i = 0; i < 20; i++) tables.reports.push({ listing_id: 'other-' + i, reporter_uid: 'u-r0', reason: 'spam', created_at: new Date().toISOString() });
  const r = await call(api.report, report('u-r0'));
  assert.equal(r.c, 429);
});
