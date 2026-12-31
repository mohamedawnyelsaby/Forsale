// S5 verdict: already handled, and this is the proof.
//
// tests/integration/forsale-money-audit-1-schema-and-pay.test.js:108 asks whether an owner can put a sold home back
// on the market while a confirmed reservation stands on it. It is not a defect: api/listings.js refuses that PATCH
// with 409 before any write (the guard added with the money/reservations audit), and this test drives the real
// handler to show the guard is behaviour, not a comment.
const test = require('node:test')
const statusWrite = require('./helpers/status-write.js');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-sold-relist';
const { issue } = require('../api/_session.js');

const SELLER = 'u-seller', BUYER = 'u-buyer';
const LISTING = '77777777-7777-4777-8777-777777777777';
const RES = '66666666-6666-4666-8666-666666666666';
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });

function fake({ reservationStatus = 'confirmed' } = {}) {
  const tables = {
    profiles: [{ pi_uid: SELLER, username: 'seller', account_role: 'seller' }, { pi_uid: BUYER, username: 'buyer' }],
    listings: [{
      id: LISTING, owner_uid: SELLER, posted_by: SELLER, company_uid: null, title: 'Sold Villa', city: 'Cairo',
      type: 'villa', price_pi: 480, beds: 5, baths: 4, area: 420, description: '', amenities: [], photos: [],
      status: 'sold', created_at: '2026-12-01T00:00:00Z'
    }],
    reservations: reservationStatus
      ? [{ id: RES, listing_id: LISTING, buyer_uid: BUYER, payment_id: 'p1', status: reservationStatus }]
      : [],
    payments: [], company_members: [], messages: [], events: [], reports: []
  };
  const calls = [];
  const filter = (row, qs) => {
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      if (i < 0) continue;
      const op = v.slice(0, i), val = v.slice(i + 1);
      const cell = String(row[k] == null ? '' : row[k]);
      if (op === 'eq' && cell !== val) return false;
      if (op === 'neq' && cell === val) return false;
    }
    return true;
  };
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') { const out = rows.filter(r => filter(r, qs)); const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out; }
    if (method === 'PATCH') { const out = rows.filter(r => filter(r, qs)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined; }
    if (method === 'POST') { rows.push({ ...body }); return rep ? [body] : undefined; }
    return undefined;
  };
  const counts = new Map();
  return { configured: () => true, rest, raw: async (text, values = []) => {
    const guarded = statusWrite(tables)(text, values);
    if (guarded) return guarded;
    // Issue 8: the shared rate-limit counter. A fake that answers [] here reads as "no count", and the closed limits
    // then refuse the request - which is how these tests started failing with 429 after the cap became atomic.
    if (/^delete from rate_hits/i.test(String(text))) return [];
    const k = String(values[0]) + '|' + String(values[1]);
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    return [{ n }];
  }, calls, tables };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/listings.js', '../api/_auth.js', '../api/_own.js', '../api/_fields.js', '../api/_pay.js']) {
    delete require.cache[require.resolve(m)];
  }
  return require('../api/listings.js');
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {}, send(j) { this.body = j; } });
const patch = async (handler, body) => {
  const r = res();
  await handler({ method: 'PATCH', url: '/api/listings', query: { id: LISTING }, body, headers: { authorization: bearer(SELLER) } }, r);
  return r;
};

test('S5: a sold home with a confirmed reservation cannot go back on the market', async () => {
  // The exact case the audit test drives: listing sold, reservation confirmed, owner PATCHes status active.
  const db = fake({ reservationStatus: 'confirmed' });
  const handler = load(db);
  const r = await patch(handler, { status: 'active' });
  assert.equal(r.c, 400, 'the state machine refuses sold -> active: ' + r.c + ' ' + JSON.stringify(r.body));
  assert.match(String(r.body.error), /status change not allowed/);
  assert.equal(db.tables.listings[0].status, 'sold', 'and the home was not advertised again');
  assert.equal(db.calls.some(c => c.method === 'PATCH'), false, 'no write was attempted at all');
});

test('S5: the second line of defence refuses a re-list while a confirmed reservation stands', async () => {
  // api/listings.js:218-223 is a separate guard, for any listing the table WOULD let back on the market. Proving it
  // here is what makes the verdict "already handled" rather than "handled by accident in the transition table".
  const db = fake({ reservationStatus: 'confirmed' });
  db.tables.listings[0].status = 'hidden';
  const handler = load(db);
  const r = await patch(handler, { status: 'active' });
  assert.equal(r.c, 409, 'the re-list is refused: ' + r.c + ' ' + JSON.stringify(r.body));
  assert.match(String(r.body.error), /confirmed reservation/);
  assert.equal(db.tables.listings[0].status, 'hidden', 'and the home stayed off the market');
  assert.equal(db.calls.some(c => c.method === 'PATCH'), false, 'no write was attempted at all');
});

test('S5: once the reservation is released, the same re-list is allowed', async () => {
  // The guard refuses a confirmed sale, not every re-list: without this, "refuse everything" would look the same.
  const db = fake({ reservationStatus: null });
  db.tables.listings[0].status = 'hidden';
  const handler = load(db);
  const r = await patch(handler, { status: 'active' });
  assert.equal(r.c, 200, JSON.stringify(r.body));
  assert.equal(db.tables.listings[0].status, 'active');
});
