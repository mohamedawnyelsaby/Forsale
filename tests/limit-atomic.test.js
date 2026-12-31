// Issue 8: the caps are atomic, and the ones that guard money or a login fail closed.
//
// Two findings. api/_limit.js fell back to a per-instance Map whenever the database could not answer, and on a
// serverless platform a per-instance counter is not a limit at all. And the daily listing and report caps counted
// rows and then inserted, so twenty-one requests arriving together all read the same count and all inserted.
const test = require('node:test'), assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-limits';
const { makeDb } = require('./helpers/fake-db');
const { issue } = require('../api/_session.js');

const bearer = uid => 'Bearer ' + issue({ uid, username: uid });
const UID = 'u-person';
const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });

// The shared counter, modelled the way Postgres does it: one row per (key, bucket), bumped by an upsert that returns
// the new value. `fail` makes the statement throw, which is the database refusing, not the table being absent.
function withCounters(seed = {}, { fail = false } = {}) {
  const db = makeDb(seed);
  const counters = new Map();
  const raw = async (sql, params = []) => {
    if (/insert into rate_hits/.test(sql)) {
      if (fail) throw new Error('injected database failure');
      const [key, bucket] = params;
      const k = `${key}|${bucket}`;
      const n = (counters.get(k) || 0) + 1;
      counters.set(k, n);
      return [{ n }];
    }
    if (/delete from rate_hits/.test(sql)) return [];
    return db.raw(sql, params);
  };
  return { ...db, raw, counters };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_limit.js', '../api/listings.js', '../api/report.js', '../api/_fields.js', '../api/_own.js']) delete require.cache[require.resolve(m)];
  return { limit: require('../api/_limit.js').limit, listings: require('../api/listings.js'), report: require('../api/report.js') };
}

const post = async (handler, body, uid) => {
  const r = res();
  try { await handler({ method: 'POST', headers: { authorization: bearer(uid) }, query: {}, body, url: '/api/x' }, r); }
  catch (e) { r.c = e.status || 500; r.body = { error: e.message }; }
  return r;
};

const LISTING = { title: 'A flat in Cairo', city: 'Cairo', type: 'apt', price_pi: 10, beds: 1, baths: 1, area: 50, description: 'x' };

test('a limit that guards money or a login answers no when the database cannot answer', async () => {
  const db = withCounters({ profiles: [{ pi_uid: UID, username: UID }] }, { fail: true });
  const { limit } = load(db);
  assert.equal(await limit('login:x', 20, 600, { failClosed: true }), false, 'fail closed');
  assert.equal(await limit('login:y', 20, 600), true, 'a convenience limit keeps its old behaviour');
});

test('a database that cannot answer refuses a listing instead of waving it through', async () => {
  const db = withCounters({ profiles: [{ pi_uid: UID, username: UID }] }, { fail: true });
  const { listings } = load(db);
  const out = await post(listings, LISTING, UID);
  assert.equal(out.c, 429, 'a cap that cannot be counted is a cap that is closed');
  assert.equal(db.tables.listings.length, 0);
});

test('twenty-five concurrent listing creates cannot exceed twenty', async () => {
  const db = withCounters({ profiles: [{ pi_uid: UID, username: UID }] });
  const { listings } = load(db);
  const answers = await Promise.all(Array.from({ length: 25 }, () => post(listings, LISTING, UID)));
  const ok = answers.filter(a => a.c === 201);
  const capped = answers.filter(a => a.c === 429);
  // The cap is what must hold, not a particular split: the counter refuses everything past the twentieth and the
  // row-count backstop can refuse a request that would have been the twentieth. What may never happen is 21.
  assert.ok(ok.length <= 20, `never more than twenty are created, got ${ok.length}`);
  assert.ok(capped.length >= 5, 'and the rest are refused with the daily limit message');
  assert.match(capped[0].body.error, /daily listing limit/);
  assert.equal(db.tables.listings.length, ok.length, 'every row in the table came from a request that was allowed');
  assert.ok(db.tables.listings.length <= 20, 'the table never holds more than twenty');
});

test('twenty-five concurrent reports cannot exceed twenty', async () => {
  const L = '11111111-1111-4111-8111-111111111111';
  const db = withCounters({
    profiles: [{ pi_uid: UID, username: UID, created_at: new Date(Date.now() - 30 * 864e5).toISOString() },
      { pi_uid: 'u-seller', username: 'seller' }],
    listings: [{ id: L, owner_uid: 'u-seller', status: 'active' }]
  });
  const { report } = load(db);
  const answers = await Promise.all(Array.from({ length: 25 }, () => post(report, { listing_id: L, reason: 'spam' }, UID)));
  const accepted = answers.filter(a => a.c === 200).length;
  assert.ok(accepted <= 20, `never more than twenty reports are accepted, got ${accepted}`);
  assert.ok(answers.filter(a => a.c === 429).length >= 5);
  assert.ok(db.tables.reports.length <= 20, 'the table never holds more than twenty');
});
