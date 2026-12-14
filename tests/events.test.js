// Funnel events (SPEC B T12): counts, not people.
//
// What is proven here: only the allowlisted names are stored, a batch is capped and rate limited, the account is an
// HMAC that cannot be read back to a uid, and the owner's funnel numbers are the counts of what was inserted and
// carry no hash and no listing id.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-events';
const ME = 'u-me';
const LID = '11111111-1111-4111-8111-111111111111';

function fake() {
  const tables = { events: [], rate_hits: [], profiles: [{ pi_uid: ME, role: 'admin' }] };
  const inserted = [];
  const rest = async (method, table, { query = '', body } = {}) => {
    if (method === 'GET') {
      const qs = new URLSearchParams(query || '');
      const since = qs.get('day');
      const rows = tables[table] || [];
      return since ? rows.filter(r => String(r.day) >= String(since).replace('gte.', '')) : rows;
    }
    if (method === 'POST') {
      const rows = Array.isArray(body) ? body : [body];
      (tables[table] = tables[table] || []).push(...rows);
      inserted.push(...rows);
      return rows;
    }
    return [];
  };
  // the shared limiter is exercised in its own tests; here it always allows, and one test flips it to refuse
  const state = { allow: true };
  const raw = async (text, values = []) => {
    // the funnel is one grouped query now: this groups what was stored the way the database would
    if (/from events/.test(String(text))) {
      const since = String((values && values[0]) || '');
      const rows = (tables.events || []).filter(e => !since || String(e.day) >= since);
      const counts = new Map();
      for (const e of rows) { const k = e.day + '\u0000' + e.name; counts.set(k, (counts.get(k) || 0) + 1); }
      return [...counts.entries()].map(([k, n]) => { const [day, name] = k.split('\u0000'); return { day, name, n }; });
    }
    if (!state.allow) return [{ n: 999 }];
    return [{ n: 1 }];
  };
  return { configured: () => true, rest, raw, tables, inserted, state };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  // _limit.js captures the database module when it loads, so it has to be reloaded with the same fake
  for (const m of ['../api/_events.js', '../api/_limit.js']) delete require.cache[require.resolve(m)];
  return require('../api/_events.js');
}
const user = { uid: ME, username: 'me' };

test('only the eight allowlisted names are stored', async () => {
  const db = fake();
  const { record, NAMES } = load(db);
  assert.deepEqual(NAMES.slice().sort(), ['ask_marwan', 'listing_create', 'listing_paid', 'reserve_paid', 'reserve_start', 'search', 'share', 'view']);
  await record(db, user, { events: [{ name: 'view' }, { name: 'search' }] });
  assert.deepEqual(db.inserted.map(r => r.name), ['view', 'search']);

  for (const bad of ['purchase', 'VIEW', '', null, 'view; drop table events']) {
    await assert.rejects(() => record(db, user, { events: [{ name: bad }] }), (e) => e.status === 400, String(bad));
  }
  assert.equal(db.inserted.length, 2, 'a refused batch writes nothing');
});

test('a batch is capped, and an unknown listing id is refused', async () => {
  const db = fake();
  const { record } = load(db);
  const eleven = Array.from({ length: 11 }, () => ({ name: 'view' }));
  await assert.rejects(() => record(db, user, { events: eleven }), (e) => e.status === 400);
  await assert.rejects(() => record(db, user, { events: [{ name: 'view', listing_id: 'not-a-uuid' }] }), (e) => e.status === 400);
  const ok = await record(db, user, { events: [{ name: 'view', listing_id: LID }, { name: 'view', listing_id: null }] });
  assert.equal(ok.stored, 2);
  assert.equal(db.inserted[0].listing_id, LID);
  assert.equal(db.inserted[1].listing_id, null);
});

test('the stored account value is a hash that cannot be read back to the uid', async () => {
  const db = fake();
  const { record, uidHash } = load(db);
  await record(db, user, { events: [{ name: 'view' }] });
  const stored = db.inserted[0].uid_hash;
  assert.match(stored, /^[0-9a-f]{64}$/);
  assert.notEqual(stored, ME);
  assert.equal(stored.includes('u-me'), false);
  assert.equal(stored, uidHash(ME), 'the same person always hashes to the same value, which is the point');
  assert.notEqual(stored, uidHash('u-someone-else'));
  // and it is not a bare sha256 of the uid: the secret is part of it
  const crypto = require('crypto');
  assert.notEqual(stored, crypto.createHash('sha256').update(ME).digest('hex'));
});

test('the rate limit refuses a batch and stores nothing', async () => {
  const db = fake();
  const { record } = load(db);
  db.state.allow = false;
  await assert.rejects(() => record(db, user, { events: [{ name: 'view' }] }), (e) => e.status === 429);
  assert.equal(db.inserted.length, 0);
});

test("the owner's funnel is the counts of what was inserted, and carries no hash or listing id", async () => {
  const db = fake();
  const { record } = load(db);
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  await record(db, user, { events: [{ name: 'view', listing_id: LID }, { name: 'view' }, { name: 'search' }] });
  db.tables.events[0].day = today; db.tables.events[1].day = today; db.tables.events[2].day = yesterday;
  db.tables.events[0].name = 'view'; db.tables.events[1].name = 'view'; db.tables.events[2].name = 'search';

  delete require.cache[require.resolve('../api/_my_admin.js')];
  const { funnel } = require('../api/_my_admin.js');
  const out = await funnel(db, user);
  assert.equal(out.counts[today].view, 2);
  assert.equal(out.counts[yesterday].search, 1);
  assert.equal(out.total, 3);
  assert.deepEqual(out.days, [yesterday, today]);
  const text = JSON.stringify(out);
  assert.equal(/uid_hash|u-me|11111111-1111/.test(text), false, 'no person and no listing leaves the funnel');
});

test('a non-admin gets nothing from the funnel', async () => {
  const db = fake();
  db.tables.profiles = [{ pi_uid: ME, role: 'seller' }];
  delete require.cache[require.resolve('../api/_my_admin.js')];
  const { funnel } = require('../api/_my_admin.js');
  await assert.rejects(() => funnel(db, user), (e) => e.status === 403);
});

test('the page batches events, keeps the send alive, and can only send allowlisted names', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /action:'event'/);
  assert.match(html, /keepalive:true/);
  assert.match(html, /addEventListener\('pagehide',flushEvents\)/);
  assert.match(html, /evq\.length>=10/);
  // every event name the page can send is one of the eight the server accepts
  const sent = [...html.matchAll(/track\('([a-z_]+)'/g)].map(m => m[1]);
  const allow = ['view', 'ask_marwan', 'reserve_start', 'reserve_paid', 'listing_create', 'listing_paid', 'search', 'share'];
  assert.ok(sent.length >= 6, sent.join(','));
  for (const n of sent) assert.ok(allow.includes(n), n);
  for (const n of ['view', 'ask_marwan', 'reserve_start', 'reserve_paid', 'listing_create', 'listing_paid', 'search', 'share']) {
    assert.ok(sent.includes(n), `the page never records ${n}`);
  }
});
