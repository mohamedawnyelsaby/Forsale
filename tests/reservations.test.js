// The reservation lifecycle: one live reservation per listing, a seller who decides, an expiry that refunds.
const test = require('node:test');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-reservations';
const { issue } = require('../api/_session');

const L = '11111111-1111-4111-8111-111111111111';
const R = '22222222-2222-4222-8222-222222222222';
const SELLER = 'u-seller', BUYER = 'u-buyer', OTHER = 'u-other', CO = 'u-co', MEMBER = 'u-member';

function fake(seed = {}) {
  const tables = {
    profiles: [
      { pi_uid: SELLER, username: 'seller' }, { pi_uid: BUYER, username: 'buyer' },
      { pi_uid: OTHER, username: 'other' }, { pi_uid: CO, username: 'co', account_role: 'company' },
      { pi_uid: MEMBER, username: 'member' }
    ],
    listings: [{ id: L, owner_uid: SELLER, company_uid: null, status: 'active', title: 'Flat', city: 'Cairo', price_pi: 10, photos: [] }],
    reservations: [{ id: R, listing_id: L, buyer_uid: BUYER, payment_id: 'pay-1', status: 'paid', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }],
    payments: [{ pi_payment_id: 'pay-1', uid: BUYER, kind: 'reservation', listing_ref: L, amount: 5, status: 'completed', created_at: new Date().toISOString() }],
    company_members: [],
    ...seed
  };
  const calls = [];
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    if (op === 'eq') return String(x) === String(v);
    if (op === 'neq') return String(x) !== String(v);
    if (op === 'in') return v.includes(String(x));
    if (op === 'lt') return x != null && String(x) < String(v);
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      filters.push([k, v.slice(0, i), v.slice(i + 1)]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') { const out = rows.filter(r => match(r, filters)); const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out; }
    if (method === 'POST') { rows.push({ ...body }); return rep ? [body] : undefined; }
    if (method === 'PATCH') { const out = rows.filter(r => match(r, filters)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined; }
    throw new Error('unsupported ' + method);
  };
  // the public list goes through db.raw (api/_search.js): answer it from the same tables, so a test sees the
  // rows it would see in production rather than an empty list
  const model = require('./helpers/pay-statements')(tables);
  const raw = async (sql, values) => {
    const out = await model(sql, values);
    if (out !== undefined) return out;
    calls.push({ method: 'GET', table: 'listings', query: String(sql), values: values || [] });
    if (!/from listings/.test(String(sql))) return [];
    const [statuses, demoUids] = values;
    const limit = values[values.length - 1];
    return (tables.listings || [])
      .filter(l => statuses.includes(l.status) && !demoUids.map(String).includes(String(l.owner_uid)))
      .slice(0, Number(limit));
  };
  return { configured: () => true, rest, calls, tables, raw };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/my.js', '../api/listings.js', '../api/_pay.js', '../api/_jobs.js', '../api/_my_reservations.js']) delete require.cache[require.resolve(m)];
  return { my: require('../api/my.js'), listings: require('../api/listings.js') };
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const call = async (handler, { method = 'POST', uid, query = {}, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/my', query, body, headers: uid ? { authorization: 'Bearer ' + issue({ uid, username: uid }) } : {} }, r);
  return r;
};

test('the seller confirms a paid reservation and the listing becomes sold', async () => {
  const db = fake();
  db.tables.listings[0].status = 'reserved';   // a paid reservation means the home is held
  const api = routes(db);
  const r = await call(api.my, { uid: SELLER, body: { action: 'reservation-confirm', id: R } });
  assert.equal(r.c, 200);
  assert.equal(db.tables.reservations[0].status, 'confirmed');
  assert.ok(db.tables.reservations[0].resolved_at);
  assert.equal(db.tables.listings[0].status, 'sold');
});

test('release puts the home back and marks the buyer owed Pi', async () => {
  const db = fake();
  db.tables.listings[0].status = 'reserved';
  const api = routes(db);
  const r = await call(api.my, { uid: SELLER, body: { action: 'reservation-release', id: R } });
  assert.equal(r.c, 200);
  assert.equal(db.tables.reservations[0].status, 'cancelled');
  assert.equal(db.tables.listings[0].status, 'active');
  const pay = db.tables.payments[0];
  assert.equal(pay.status, 'refund_due');
  assert.match(pay.refund_note, /released/);
});

test('a buyer cannot confirm their own reservation, and a stranger cannot either', async () => {
  const db = fake(); const api = routes(db);
  for (const uid of [BUYER, OTHER]) {
    const r = await call(api.my, { uid, body: { action: 'reservation-confirm', id: R } });
    assert.equal(r.c, 403, uid + ' must not decide the seller\'s reservation');
  }
  assert.equal(db.tables.reservations[0].status, 'paid');
});

test('a company member may decide, an ex-member may not', async () => {
  const db = fake();
  db.tables.listings[0].company_uid = CO; db.tables.listings[0].status = 'reserved';
  db.tables.company_members = [{ company_uid: CO, member_uid: MEMBER }];
  const api = routes(db);
  assert.equal((await call(api.my, { uid: MEMBER, body: { action: 'reservation-confirm', id: R } })).c, 200);
  db.tables.reservations[0].status = 'paid'; db.tables.listings[0].status = 'reserved';
  db.tables.company_members = [];
  const api2 = routes(db);
  assert.equal((await call(api2.my, { uid: MEMBER, body: { action: 'reservation-confirm', id: R } })).c, 403);
});

test('a reservation that is no longer open cannot be decided twice', async () => {
  const db = fake(); db.tables.reservations[0].status = 'cancelled';
  const api = routes(db);
  assert.equal((await call(api.my, { uid: SELLER, body: { action: 'reservation-confirm', id: R } })).c, 400);
});

test('the expiry job frees the home and owes the buyer Pi, and running it twice changes nothing more', async () => {
  const db = fake();
  db.tables.listings[0].status = 'reserved';
  db.tables.reservations[0].expires_at = new Date(Date.now() - 864e5).toISOString();
  const { expireReservations } = require('../api/_jobs.js');
  const first = await expireReservations(db);
  assert.equal(first.expired, 1);
  assert.equal(first.expired, 1);
  assert.equal(db.tables.reservations[0].status, 'expired');
  assert.equal(db.tables.listings[0].status, 'active');
  assert.equal(db.tables.payments[0].status, 'refund_due');
  const second = await expireReservations(db);
  assert.equal(second.expired, 0, 'an expired reservation is not expired again');
});

test('the public list shows reserved homes, and available=1 leaves them out', async () => {
  const db = fake();
  db.tables.listings.push({ id: '33333333-3333-4333-8333-333333333333', owner_uid: SELLER, company_uid: null, status: 'reserved', title: 'Reserved Flat', city: 'Giza', price_pi: 20, photos: [], created_at: '2026-12-01T00:00:00Z' });
  const api = routes(db);
  const all = await call(api.listings, { method: 'GET' });
  assert.equal(all.c, 200);
  const available = await call(api.listings, { method: 'GET', query: { available: '1' } });
  assert.equal(available.c, 200);
  // the filter now lives in the parameterised search query: the first parameter is the status list
  const seen = db.calls.filter(c => c.table === 'listings' && c.method === 'GET' && /from listings/.test(c.query));
  const statusLists = seen.map(c => (c.values || [])[0]);
  assert.ok(statusLists.some(v => Array.isArray(v) && v.includes('active') && v.includes('reserved')), 'the default list includes reserved');
  assert.ok(statusLists.some(v => Array.isArray(v) && v.length === 1 && v[0] === 'active'), 'available=1 asks only for active');
});

test('a buyer is told their Pi is coming back', async () => {
  const db = fake();
  db.tables.payments[0].status = 'refund_due';
  const api = routes(db);
  const r = await call(api.my, { method: 'GET', uid: BUYER, query: { what: 'reservations' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.reservations[0].refund_pending, true);
  assert.ok(r.body.reservations[0].expires_at, 'the buyer sees when it runs out');
});

/* ---------- the samples can never be paid for ----------
   The six sample cards on the home page are illustrations, not inventory. The page refuses to start a payment for
   one; this is the server half: even a browser that skips the page entirely cannot get a payment approved for a
   sample listing, and no ledger row is written for one. */
function loadApprove(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/_pay.js', '../api/pi/approve.js']) delete require.cache[require.resolve(m)];
  return require('../api/pi/approve.js');
}

test('a sample listing is refused before Pi is asked to approve anything, and no ledger row is written', async () => {
  process.env.PI_NETWORK_API_KEY = 'k';
  const { LISTINGS } = require('../api/_data.js');
  const sampleId = String(LISTINGS[0].id);
  const hits = [];
  global.fetch = async (u, o = {}) => {
    hits.push(String(u) + ' ' + (o.method || 'GET'));
    if (String(u).endsWith('/payments/pay_sample1')) {
      return { ok: true, status: 200, json: async () => ({ amount: 5, user_uid: BUYER, metadata: { type: 'reserve', listingId: sampleId } }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const db = fake();
  const approve = loadApprove(db);
  const r = res();
  await approve({ method: 'POST', body: { paymentId: 'pay_sample1' }, headers: { authorization: 'Bearer ' + issue({ uid: BUYER, username: BUYER }) } }, r);
  assert.equal(r.c, 400);
  assert.match(r.body.error, /sample listing/i);
  assert.ok(!hits.some(h => h.includes('/approve')), 'Pi was never asked to approve anything');
  assert.equal(db.tables.payments.length, 1, 'the ledger was not touched');
});

test('a listing id that is not a real row is refused, and so is a listing that is not on the market', async () => {
  process.env.PI_NETWORK_API_KEY = 'k';
  const hits = [];
  const pay = (lid) => async u => {
    hits.push(String(u));
    if (String(u).includes('/payments/')) return { ok: true, status: 200, json: async () => ({ amount: 5, user_uid: BUYER, metadata: { type: 'reserve', listingId: lid } }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };

  // a well-formed uuid that is not in the database
  global.fetch = pay('99999999-9999-4999-8999-999999999999');
  let db = fake(), approve = loadApprove(db), r = res();
  await approve({ method: 'POST', body: { paymentId: 'pay_missing1' }, headers: { authorization: 'Bearer ' + issue({ uid: BUYER, username: BUYER }) } }, r);
  assert.equal(r.c, 400);
  assert.match(r.body.error, /no longer exists/i);
  assert.equal(db.tables.payments.length, 1);

  // a real row, but hidden: a visitor cannot reserve what is not on the market
  const hidden = '33333333-3333-4333-8333-333333333333';
  global.fetch = pay(hidden);
  db = fake({ listings: [{ id: hidden, owner_uid: SELLER, company_uid: null, status: 'hidden', title: 'Hidden', city: 'Cairo', price_pi: 10, photos: [] }] });
  approve = loadApprove(db); r = res();
  await approve({ method: 'POST', body: { paymentId: 'pay_hidden1' }, headers: { authorization: 'Bearer ' + issue({ uid: BUYER, username: BUYER }) } }, r);
  assert.equal(r.c, 400);
  assert.match(r.body.error, /not available for reservation/i);
  assert.equal(db.tables.payments.length, 1);
  assert.ok(!hits.some(h => h.includes('/approve')), 'Pi was never asked to approve anything in either case');
});

// A1: closing new reservations must not close the ones that already exist. Releasing still frees the home and still
// marks the Pi as owed back, exactly as it does with reservations open.
test('with reservations closed, releasing an existing reservation still frees the home and owes the fee back', async () => {
  const db = fake(); db.tables.listings[0].status = 'reserved'; const api = routes(db);
  const data = require('../api/_data.js');
  data.SETTINGS.reservations_open = false;
  try {
    const r = await call(api.my, { uid: SELLER, body: { action: 'reservation-release', id: R } });
    assert.equal(r.c, 200);
    assert.equal(db.tables.reservations[0].status, 'cancelled');
    assert.equal(db.tables.listings[0].status, 'active');
    assert.equal(db.tables.payments[0].status, 'refund_due');
    assert.match(db.tables.payments[0].refund_note, /released/);
  } finally {
    data.SETTINGS.reservations_open = true;
  }
});

test('with reservations closed, confirming an existing reservation still sells the home', async () => {
  const db = fake(); db.tables.listings[0].status = 'reserved'; const api = routes(db);
  const data = require('../api/_data.js');
  data.SETTINGS.reservations_open = false;
  try {
    const r = await call(api.my, { uid: SELLER, body: { action: 'reservation-confirm', id: R } });
    assert.equal(r.c, 200);
    assert.equal(db.tables.reservations[0].status, 'confirmed');
    assert.equal(db.tables.listings[0].status, 'sold');
  } finally {
    data.SETTINGS.reservations_open = true;
  }
});
