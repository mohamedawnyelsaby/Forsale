// Confirm, release and expire: one statement each, and a failure leaves nothing half-done.
//
// Each of these used to be two or three separate writes - the reservation, then the listing, then the refund - with
// .catch(() => {}) on the later ones. A failure in the middle left a reservation cancelled on a home still marked
// reserved, or a buyer owed Pi with no row saying so, and the error went nowhere. This file drives the real
// reservationAction and the real expiry job against a database that models the statements and can be made to fail.
const test = require('node:test'), assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-reservation-atomic';

const L = '11111111-1111-4111-8111-111111111111';
const R = '22222222-2222-4222-8222-222222222222';
const SELLER = 'u-seller', BUYER = 'u-buyer';

function makeDb({ failRawFor = null } = {}) {
  const tables = {
    profiles: [{ pi_uid: SELLER, username: 'seller' }, { pi_uid: BUYER, username: 'buyer' }],
    listings: [{ id: L, owner_uid: SELLER, company_uid: null, status: 'reserved', title: 'Flat', city: 'Cairo', price_pi: 10, photos: [] }],
    reservations: [{ id: R, listing_id: L, buyer_uid: BUYER, payment_id: 'pay-1', status: 'paid', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 864e5).toISOString() }],
    payments: [{ pi_payment_id: 'pay-1', uid: BUYER, kind: 'reservation', listing_ref: L, amount: 5, status: 'completed', created_at: new Date().toISOString() }],
    company_members: []
  };
  const model = require('./helpers/pay-statements')(tables);
  const state = { rawCalls: [] };
  const hit = (row, filters) => filters.every(([c, op, v]) => op === 'eq' ? String(row[c]) === String(v)
    : op === 'in' ? v.includes(String(row[c])) : op === 'lt' ? row[c] != null && String(row[c]) < String(v) : true);

  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    const rows = tables[table] || (tables[table] = []);
    const filters = [];
    let limit = null;
    for (const [k, v] of new URLSearchParams(query || '')) {
      if (k === 'select' || k === 'order') continue;
      if (k === 'limit') { limit = Number(v); continue; }
      const i = v.indexOf('.');
      const op = v.slice(0, i), val = v.slice(i + 1);
      if (op === 'in') filters.push([k, 'in', val.replace(/^\(|\)$/g, '').split(',').map(decodeURIComponent)]);
      else filters.push([k, op, decodeURIComponent(val)]);
    }
    if (method === 'GET') { let out = rows.filter(r => hit(r, filters)); if (limit) out = out.slice(0, limit); return out.map(r => ({ ...r })); }
    if (method === 'PATCH') { const out = rows.filter(r => hit(r, filters)); out.forEach(r => Object.assign(r, body)); return /return=representation/.test(prefer) ? out : undefined; }
    if (method === 'POST') { rows.push({ ...body }); return undefined; }
    throw new Error('unsupported ' + method);
  };

  const raw = async (sql, params = []) => {
    state.rawCalls.push(String(sql));
    if (failRawFor && String(params[0]) === failRawFor) throw new Error('injected database failure inside the statement');
    const out = await model(sql, params);
    if (out === undefined) throw new Error('unexpected raw statement: ' + String(sql).slice(0, 60));
    return out;
  };
  return { configured: () => true, rest, raw, tables, state };
}

const load = db => {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_my_reservations.js', '../api/_jobs.js']) delete require.cache[require.resolve(m)];
  return { reservations: require('../api/_my_reservations.js'), jobs: require('../api/_jobs.js') };
};

const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });
const act = async (mod, db, action, user = SELLER) => {
  try { return { ok: true, out: await mod.reservations.reservationAction(db, { uid: user, username: user }, { action, id: R }) }; }
  catch (e) { return { ok: false, status: e.status, message: e.message }; }
};
const reservation = db => db.tables.reservations.find(r => r.id === R);
const listing = db => db.tables.listings.find(l => l.id === L);
const payment = db => db.tables.payments.find(p => p.pi_payment_id === 'pay-1');

/* ===================================================================================== */

test('confirm is one statement: the reservation and the listing move together', async () => {
  const db = makeDb(); const mod = load(db);
  const out = await act(mod, db, 'reservation-confirm');

  assert.equal(out.ok, true);
  assert.equal(db.state.rawCalls.length, 1, 'one round trip, not two');
  assert.match(db.state.rawCalls[0], /update reservations set status = 'confirmed'/);
  assert.match(db.state.rawCalls[0], /update listings set status = 'sold'/);
  assert.equal(reservation(db).status, 'confirmed');
  assert.ok(reservation(db).resolved_at);
  assert.equal(listing(db).status, 'sold');
});

test('a failure inside confirm leaves the reservation and the home exactly as they were', async () => {
  const db = makeDb({ failRawFor: R }); const mod = load(db);
  const out = await act(mod, db, 'reservation-confirm');

  assert.equal(out.ok, false);
  assert.equal(out.status, undefined, 'a database failure is a 500, not a business answer');
  assert.equal(reservation(db).status, 'paid');
  assert.equal(listing(db).status, 'reserved');
});

test('confirm is refused when the home is no longer reserved, and nothing changes', async () => {
  const db = makeDb(); listing(db).status = 'active';
  const mod = load(db);
  const out = await act(mod, db, 'reservation-confirm');

  assert.equal(out.ok, false);
  assert.equal(out.status, 409);
  assert.equal(reservation(db).status, 'paid');
  assert.equal(listing(db).status, 'active');
});

test('release is one statement: the home goes back, the reservation closes and the refund is recorded', async () => {
  const db = makeDb(); const mod = load(db);
  const out = await act(mod, db, 'reservation-release');

  assert.equal(out.ok, true);
  assert.equal(db.state.rawCalls.length, 1, 'one round trip for all three writes');
  assert.equal(reservation(db).status, 'cancelled');
  assert.equal(listing(db).status, 'active');
  assert.equal(payment(db).status, 'refund_due');
  assert.match(payment(db).refund_note, /released/);
});

test('a failure inside release leaves nothing half-written: no refund owed, home still reserved', async () => {
  const db = makeDb({ failRawFor: R }); const mod = load(db);
  const out = await act(mod, db, 'reservation-release');

  assert.equal(out.ok, false);
  assert.equal(reservation(db).status, 'paid');
  assert.equal(listing(db).status, 'reserved');
  assert.equal(payment(db).status, 'completed', 'the buyer is not marked owed by a release that did not happen');
});

test('a release the ledger cannot be marked on still frees the home, and says so', async () => {
  const db = makeDb(); payment(db).status = 'refunded';   // already settled elsewhere
  const mod = load(db);
  const out = await act(mod, db, 'reservation-release');

  assert.equal(out.ok, true, 'the home is freed regardless');
  assert.equal(reservation(db).status, 'cancelled');
  assert.equal(listing(db).status, 'active');
  assert.equal(payment(db).status, 'refunded', 'and a settled payment is never relabelled');
});

test('releasing twice changes nothing the second time', async () => {
  const db = makeDb(); const mod = load(db);
  assert.equal((await act(mod, db, 'reservation-release')).ok, true);
  const again = await act(mod, db, 'reservation-release');

  assert.equal(again.ok, false);
  assert.equal(again.status, 400, 'the reservation is no longer open');
  assert.equal(reservation(db).status, 'cancelled');
  assert.equal(listing(db).status, 'active');
});

test('expiry is one statement per reservation, and a failure is counted, not swallowed', async () => {
  const db = makeDb();
  // a second, older reservation on its own home, whose statement will fail
  const L2 = '33333333-3333-4333-8333-333333333333', R2 = '44444444-4444-4444-8444-444444444444';
  db.tables.listings.push({ id: L2, owner_uid: SELLER, status: 'reserved' });
  db.tables.reservations.push({ id: R2, listing_id: L2, buyer_uid: BUYER, payment_id: 'pay-2', status: 'paid', expires_at: new Date(Date.now() - 864e5).toISOString() });
  db.tables.payments.push({ pi_payment_id: 'pay-2', uid: BUYER, kind: 'reservation', listing_ref: L2, amount: 5, status: 'completed' });
  reservation(db).expires_at = new Date(Date.now() - 864e5).toISOString();
  // R2's statement fails; R's must still go through
  db.raw = (sql => async (sql2, params = []) => {
    if (String(params[0]) === R2) throw new Error('injected database failure inside the statement');
    return sql(sql2, params);
  })(db.raw);

  const mod = load(db);
  const out = await mod.jobs.expireReservations(db);

  assert.equal(out.expired, 1, 'the healthy reservation expired');
  assert.equal(out.failed, 1, 'the failing one is counted, not hidden');
  assert.equal(reservation(db).status, 'expired');
  assert.equal(listing(db).status, 'active');
  assert.equal(payment(db).status, 'refund_due');
  assert.equal(db.tables.reservations.find(r => r.id === R2).status, 'paid', 'the failed one is untouched');
  assert.equal(db.tables.listings.find(l => l.id === L2).status, 'reserved', 'and its home is still reserved');
});

test('the alert carries the reservation failures alongside the money counts', async () => {
  process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.invalid/forsale';
  const db = makeDb(); const mod = load(db);
  let sent = null;
  const out = await mod.jobs.alertUnapplied(db, {
    failedReservations: 2,
    fetchFn: async (url, opts) => { sent = opts.body; return { ok: true, status: 200 }; }
  });

  assert.equal(out.failed_reservations, 2);
  assert.ok(sent, 'an alert went out because failures are worth a human seeing');
  const body = JSON.parse(sent);
  assert.equal(body.failed_reservations, 2);
  assert.ok(!sent.includes(SELLER) && !sent.includes(BUYER), 'counts only, never a uid');
  delete process.env.ALERT_WEBHOOK_URL;
});

test('the daily run reports the failure count it saw', async () => {
  const db = makeDb();
  reservation(db).expires_at = new Date(Date.now() - 864e5).toISOString();
  db.raw = async () => { throw new Error('injected database failure inside the statement'); };
  const mod = load(db);
  const out = await mod.jobs.runDaily(db);

  assert.equal(out.expired.failed, 1);
  assert.equal(out.expired.expired, 0);
  assert.equal(reservation(db).status, 'paid', 'nothing half-written by a run that failed');
});
