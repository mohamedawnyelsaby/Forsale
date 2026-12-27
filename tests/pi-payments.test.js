// The three real payment routes, driven end to end: /api/pi/approve, /api/pi/complete and /api/pi/cancel.
//
// Nothing here stubs a handler. The modules loaded below are the ones Vercel deploys, called with a request and a
// response exactly as the platform calls them. Only three things are replaced, because a test cannot own them:
// Pi's HTTP API (../_pi), the database client (../_db), and the two payment helpers that reach them. Those two,
// piPayment and applyEffects, are wrapped rather than replaced: the real function still runs, and the test counts
// the calls. A handler that "works" because its whole body was mocked would prove nothing.
//
// The cases come from the incident on 14 December: complete.js read Pi's payment record outside the branch that
// declared it, so every real completion threw a ReferenceError and answered 500 after Pi had taken the money. The
// first test below is that exact path, and it is the one that fails on the code before ef10254.
const test = require('node:test'), assert = require('node:assert/strict');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed

process.env.SESSION_SECRET = 'test-secret-for-pi-payments';
process.env.PI_API_KEY = 'test-pi-key';

const LID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const BUYER = 'u-buyer', SELLER = 'u-seller', OTHER = 'u-other';
const TXID = 'tx_9f2c1d4b8a';
const ADDRESS = 'G' + 'A'.repeat(55);          // a well-shaped Pi/Stellar address
const BAD_ADDRESS = 'not-an-address';

/* ---------- a database small enough to reason about ----------
   Four tables and the subset of PostgREST the routes actually send. It is deliberately literal: if a route starts
   sending a filter this does not understand, the test fails instead of quietly matching everything. */
const tables = { payments: [], listings: [], reservations: [], profiles: [] };
const model = require('./helpers/pay-statements')(tables);

const parseQuery = q => {
  const out = { filters: [], limit: null };
  for (const part of String(q || '').split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = part.slice(0, eq), val = part.slice(eq + 1);
    if (key === 'select' || key === 'order') continue;
    if (key === 'limit') { out.limit = Number(val); continue; }
    if (val.startsWith('in.(')) { out.filters.push([key, 'in', val.slice(4, -1).split(',').map(decodeURIComponent)]); continue; }
    if (val.startsWith('eq.')) { out.filters.push([key, 'eq', decodeURIComponent(val.slice(3))]); continue; }
    if (val.startsWith('is.')) { out.filters.push([key, 'is', val.slice(3)]); continue; }
    throw new Error('the fake database does not understand this filter: ' + part);
  }
  return out;
};
const match = (row, filters) => filters.every(([k, op, v]) =>
  op === 'eq' ? String(row[k]) === String(v)
    : op === 'is' ? (v === 'null' ? row[k] == null : row[k] != null)
      : v.includes(String(row[k])));

const dbPath = require.resolve('../api/_db.js');
const db = {
  configured: () => true,
  rest: async (method, table, { query = '', body, prefer = '' } = {}) => {
    const rows = tables[table];
    if (!rows) throw new Error('unknown table ' + table);
    const { filters, limit } = parseQuery(query);
    if (method === 'GET') {
      let out = rows.filter(r => match(r, filters));
      if (limit) out = out.slice(0, limit);
      return out.map(r => ({ ...r }));
    }
    if (method === 'POST') {
      const made = [];
      for (const item of (Array.isArray(body) ? body : [body])) {
        const dup = /ignore-duplicates/.test(prefer) && rows.find(r =>
          (table === 'payments' && r.pi_payment_id === item.pi_payment_id) ||
          (table === 'profiles' && r.pi_uid === item.pi_uid));
        if (dup) continue;
        const row = { id: `${table}-${rows.length + 1}`, ...item };
        rows.push(row); made.push({ ...row });
      }
      return made;
    }
    if (method === 'PATCH') {
      const hit = rows.filter(r => match(r, filters));
      hit.forEach(r => Object.assign(r, body || {}));
      return /return=representation/.test(prefer) ? hit.map(r => ({ ...r })) : [];
    }
    throw new Error('unsupported method ' + method);
  },
  // The effect and the payment's completion are one statement; the helper models that statement on these tables.
  raw: async (sql, params) => {
    const out = await model(sql, params);
    if (out !== undefined) return out;
    throw new Error('unexpected raw statement: ' + String(sql).slice(0, 60));
  }
};
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };

/* ---------- Pi, and what it says about a payment ---------- */
const piCalls = [];
const piState = { payment: null, complete: { ok: true, status: 200, body: {} }, approve: { ok: true, status: 200, body: { approved: true } } };
const piPath = require.resolve('../api/_pi.js');
const pi = {
  validId: id => /^[A-Za-z0-9_-]{6,128}$/.test(String(id)),
  piKey: () => 'test-pi-key',
  piFetch: async (path, init = {}) => {
    const method = init.method || 'GET';
    piCalls.push({ path, method, body: init.body });
    if (method === 'POST' && /\/complete$/.test(path)) {
      if (piState.complete.ok) return { ok: true, status: 200, json: async () => piState.complete.body };
      // Pi's /complete can fail while its own record already says the payment went through, which is the case
      // complete.js is written to survive.
      if (piState.complete.thenCompleted) piState.payment = { ...piState.payment, status: { developer_approved: true, developer_completed: true } };
      return { ok: false, status: piState.complete.status, json: async () => piState.complete.body, text: async () => JSON.stringify(piState.complete.body) };
    }
    if (method === 'POST' && /\/approve$/.test(path)) return { ok: piState.approve.ok, status: piState.approve.status, json: async () => piState.approve.body };
    if (method === 'POST' && /\/cancel$/.test(path)) return { ok: true, status: 200, json: async () => ({ cancelled: true }) };
    if (!piState.payment) return { ok: false, status: 404, json: async () => ({ error: 'no such payment' }), text: async () => 'no such payment' };
    return { ok: true, status: 200, json: async () => piState.payment };
  }
};
require.cache[piPath] = { id: piPath, filename: piPath, loaded: true, children: [], paths: [], exports: pi };

/* ---------- the two helpers, real but counted ---------- */
const payPath = require.resolve('../api/_pay.js');
const realPay = require('../api/_pay.js');
const counts = { applyEffects: 0, piPayment: 0 };
require.cache[payPath] = {
  id: payPath, filename: payPath, loaded: true, children: [], paths: [],
  exports: {
    ...realPay,
    piPayment: async id => { counts.piPayment++; return realPay.piPayment(id); },
    applyEffects: async (led, txid) => { counts.applyEffects++; return realPay.applyEffects(led, txid); }
  }
};

const { issue } = require('../api/_session.js');
const approve = require('../api/pi/approve.js');
const complete = require('../api/pi/complete.js');
const cancel = require('../api/pi/cancel.js');

const bearer = uid => 'Bearer ' + issue({ uid, username: uid });
const res = () => ({
  statusCode: 200, headersSent: false, c: 200, body: null,
  status(c) { this.c = this.statusCode = c; return this; },
  json(j) { this.body = j; this.headersSent = true; return this; },
  setHeader() {}
});
const call = async (handler, body, token) => {
  const r = res();
  await handler({ method: 'POST', headers: token ? { authorization: token } : {}, body, query: {}, url: '/api/pi/x' }, r);
  return r;
};
const callComplete = (body, token) => call(complete, body, token);
const callApprove = (body, token) => call(approve, body, token);
const callCancel = (body, token) => call(cancel, body, token);

const posts = re => piCalls.filter(c => c.method === 'POST' && re.test(c.path));

const reset = () => {
  for (const k of Object.keys(tables)) tables[k] = [];
  piCalls.length = 0;
  counts.applyEffects = 0;
  counts.piPayment = 0;
  piState.payment = null;
  piState.complete = { ok: true, status: 200, body: {} };
  piState.approve = { ok: true, status: 200, body: { approved: true } };
};

// A paid reservation waiting to be completed: the buyer signed, Pi holds the money, the ledger says 'approved'.
const seedReservation = ({ status = 'approved' } = {}) => {
  tables.listings.push({ id: LID, owner_uid: SELLER, status: 'active' });
  tables.payments.push({ pi_payment_id: 'pay-real-1', uid: BUYER, kind: 'reservation', listing_ref: LID, amount: 5, status, created_at: new Date().toISOString() });
  piState.payment = {
    amount: 5, user_uid: BUYER, status: { developer_approved: true },
    metadata: { type: 'reserve', listingId: LID }, from_address: ADDRESS
  };
};

/* =====================================================================================
   complete - the real path
   ===================================================================================== */

test('complete: the real path completes at Pi and applies the effect exactly once', async () => {
  reset(); seedReservation();
  const r = await callComplete({ paymentId: 'pay-real-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 200);
  assert.deepEqual(r.body, { ok: true });
  const done = posts(/\/payments\/pay-real-1\/complete$/);
  assert.equal(done.length, 1, 'Pi /complete was called once');
  assert.deepEqual(JSON.parse(done[0].body), { txid: TXID }, 'with the txid the buyer signed');
  assert.equal(counts.applyEffects, 1, 'the effect was applied once');

  assert.equal(tables.payments[0].status, 'completed');
  assert.equal(tables.payments[0].txid, TXID);
  assert.equal(tables.reservations.length, 1, 'the reservation exists');
  assert.equal(tables.listings[0].status, 'reserved', 'the listing left the market');
  assert.equal(tables.payments[0].payer_address, ADDRESS, 'the address came from Pi, not from the request');
});

test("complete: a payment that belongs to someone else is refused with 400", async () => {
  reset(); seedReservation();
  piState.payment = { ...piState.payment, user_uid: OTHER };
  const r = await callComplete({ paymentId: 'pay-real-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /does not belong/);
  assert.equal(posts(/\/complete$/).length, 0, 'Pi was never asked to complete it');
  assert.equal(counts.applyEffects, 0);
  assert.equal(tables.payments[0].status, 'approved');
});

test('complete: a payment Pi has not approved is refused with 400', async () => {
  reset(); seedReservation();
  piState.payment = { ...piState.payment, status: {} };
  const r = await callComplete({ paymentId: 'pay-real-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /not approved/);
  assert.equal(posts(/\/complete$/).length, 0);
  assert.equal(tables.payments[0].status, 'approved');
});

test('complete: a payment with no ledger row is refused with 400', async () => {
  reset();
  tables.listings.push({ id: LID, owner_uid: SELLER, status: 'active' });
  piState.payment = { amount: 5, user_uid: BUYER, status: { developer_approved: true }, metadata: { type: 'reserve', listingId: LID } };
  const r = await callComplete({ paymentId: 'pay-nothing-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /unknown payment/);
  assert.equal(posts(/\/complete$/).length, 0, 'nothing was completed at Pi');
  assert.equal(tables.listings[0].status, 'active', 'nothing was published or reserved');
});

test('complete: a ledger row already completed answers already:true and never calls Pi again', async () => {
  reset(); seedReservation({ status: 'completed' });
  const r = await callComplete({ paymentId: 'pay-real-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 200);
  assert.deepEqual(r.body, { ok: true, already: true });
  assert.equal(posts(/\/complete$/).length, 0, 'Pi /complete was not called a second time');
  assert.equal(counts.applyEffects, 0, 'the effect was not applied twice');
  assert.equal(tables.reservations.length, 0);
});

test('complete: when Pi /complete fails but its record says completed, the effect is applied anyway', async () => {
  reset(); seedReservation();
  piState.complete = { ok: false, status: 500, body: { error: 'already completed' }, thenCompleted: true };
  const r = await callComplete({ paymentId: 'pay-real-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 200, 'the buyer is not told the payment failed when Pi has it');
  assert.deepEqual(r.body, { ok: true });
  assert.equal(counts.applyEffects, 1);
  assert.equal(tables.payments[0].status, 'completed');
  assert.equal(tables.reservations.length, 1);
});

test('complete: when Pi /complete fails and its record does not, the failure is passed on and nothing is applied', async () => {
  reset(); seedReservation();
  piState.complete = { ok: false, status: 502, body: { error: 'payment could not be completed' } };
  const r = await callComplete({ paymentId: 'pay-real-1', txid: TXID }, bearer(BUYER));

  assert.equal(r.c, 502);
  assert.match(r.body.error, /could not be completed/);
  assert.equal(counts.applyEffects, 0);
  assert.equal(tables.payments[0].status, 'approved', 'the ledger is left for the reconciler, not marked done');
  assert.equal(tables.reservations.length, 0);
});

/* =====================================================================================
   approve - the real path
   ===================================================================================== */

const seedFee = ({ owner = BUYER, status = 'pending_payment', amount = 1 } = {}) => {
  reset();
  tables.listings.push({ id: LID, owner_uid: owner, status });
  piState.payment = { amount, user_uid: BUYER, status: { developer_approved: true }, metadata: { type: 'listing', listingId: LID } };
};
const seedReserve = ({ owner = SELLER, status = 'active', amount = 5, buyer = BUYER } = {}) => {
  reset();
  tables.listings.push({ id: LID, owner_uid: owner, status });
  piState.payment = { amount, user_uid: buyer, status: { developer_approved: true }, metadata: { type: 'reserve', listingId: LID } };
};

test('approve: a listing fee at the exact amount is approved and written to the ledger', async () => {
  seedFee();
  const r = await callApprove({ paymentId: 'pay-fee-1' }, bearer(BUYER));

  assert.equal(r.c, 200);
  assert.deepEqual(r.body, { approved: true });
  assert.equal(posts(/\/payments\/pay-fee-1\/approve$/).length, 1, 'Pi was asked to approve once');
  const led = tables.payments.find(p => p.pi_payment_id === 'pay-fee-1');
  assert.ok(led, 'the ledger row was written');
  assert.equal(led.kind, 'listing_fee');
  assert.equal(led.listing_ref, LID);
  assert.equal(led.uid, BUYER);
  assert.equal(led.status, 'approved');
});

test('approve: a wrong amount is refused before Pi is called', async () => {
  seedFee({ amount: 2 });
  const r = await callApprove({ paymentId: 'pay-fee-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /amount does not match/);
  assert.equal(posts(/\/approve$/).length, 0, 'no Pi approve call, so no Pi moves');
  assert.equal(tables.payments.length, 0, 'nothing was written to the ledger');
});

test("approve: a listing that belongs to someone else is refused", async () => {
  seedFee({ owner: OTHER });
  const r = await callApprove({ paymentId: 'pay-fee-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /belongs to another user/);
  assert.equal(posts(/\/approve$/).length, 0);
  assert.equal(tables.payments.length, 0);
});

test('approve: a listing that is not waiting for payment is refused', async () => {
  seedFee({ status: 'active' });
  const r = await callApprove({ paymentId: 'pay-fee-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /not waiting for payment/);
  assert.equal(posts(/\/approve$/).length, 0);
});

test('approve: a reservation on an active listing is approved', async () => {
  seedReserve();
  const r = await callApprove({ paymentId: 'pay-res-1' }, bearer(BUYER));

  assert.equal(r.c, 200);
  assert.deepEqual(r.body, { approved: true });
  assert.equal(posts(/\/payments\/pay-res-1\/approve$/).length, 1);
  const led = tables.payments.find(p => p.pi_payment_id === 'pay-res-1');
  assert.ok(led);
  assert.equal(led.kind, 'reservation');
  assert.equal(led.listing_ref, LID);
  assert.equal(led.amount, 5);
});

test('approve: a listing that is not active cannot be reserved', async () => {
  seedReserve({ status: 'reserved' });
  const r = await callApprove({ paymentId: 'pay-res-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /not available for reservation/);
  assert.equal(posts(/\/approve$/).length, 0);
});

test('approve: a seller cannot reserve their own listing', async () => {
  seedReserve({ owner: BUYER });
  const r = await callApprove({ paymentId: 'pay-res-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /cannot reserve your own listing/);
  assert.equal(posts(/\/approve$/).length, 0);
});

test('approve: a buyer who already reserved this listing is refused', async () => {
  seedReserve();
  tables.reservations.push({ id: 'reservations-1', listing_id: LID, buyer_uid: BUYER, status: 'paid' });
  const r = await callApprove({ paymentId: 'pay-res-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /already reserved this listing/);
  assert.equal(posts(/\/approve$/).length, 0);
});

test('approve: a listing someone else already holds is refused', async () => {
  seedReserve();
  tables.reservations.push({ id: 'reservations-1', listing_id: LID, buyer_uid: OTHER, status: 'paid' });
  const r = await callApprove({ paymentId: 'pay-res-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /already reserved by someone else/);
  assert.equal(posts(/\/approve$/).length, 0);
});

test('approve: a sample listing can never be paid for', async () => {
  reset();
  piState.payment = { amount: 5, user_uid: BUYER, status: { developer_approved: true }, metadata: { type: 'reserve', listingId: '3' } };
  const r = await callApprove({ paymentId: 'pay-sample-1' }, bearer(BUYER));

  assert.equal(r.c, 400);
  assert.match(r.body.error, /sample listing/);
  assert.equal(posts(/\/approve$/).length, 0);
  assert.equal(tables.payments.length, 0);
});

/* =====================================================================================
   cancel - the real path
   ===================================================================================== */

const seedCancel = () => {
  reset();
  tables.payments.push({ pi_payment_id: 'pay-owner-1', uid: BUYER, amount: 5, status: 'approved' });
  piState.payment = { amount: 5, user_uid: BUYER, status: { developer_approved: true } };
};

test('cancel: the owner can cancel, and the ledger row follows', async () => {
  seedCancel();
  const r = await callCancel({ paymentId: 'pay-owner-1' }, bearer(BUYER));

  assert.equal(r.c, 200);
  assert.equal(posts(/\/payments\/pay-owner-1\/cancel$/).length, 1, 'Pi cancel was called once');
  assert.equal(tables.payments[0].status, 'cancelled');
});

test("cancel: someone else's payment is refused with 403 and is not cancelled", async () => {
  seedCancel();
  const r = await callCancel({ paymentId: 'pay-owner-1' }, bearer(OTHER));

  assert.equal(r.c, 403);
  assert.match(r.body.error, /not your payment/);
  assert.equal(posts(/\/cancel$/).length, 0);
  assert.equal(tables.payments[0].status, 'approved');
});

test('cancel: no session is refused with 401 and never reaches Pi', async () => {
  seedCancel();
  const r = await callCancel({ paymentId: 'pay-owner-1' });

  assert.equal(r.c, 401);
  assert.equal(piCalls.length, 0, 'Pi was not called at all');
  assert.equal(tables.payments[0].status, 'approved');
});

test('cancel: a payment with no ledger row is cancelled when Pi attributes it to the caller', async () => {
  reset();
  piState.payment = { amount: 5, user_uid: BUYER, status: { developer_approved: true } };
  const r = await callCancel({ paymentId: 'pay-unknown-9' }, bearer(BUYER));

  assert.equal(r.c, 200);
  assert.equal(posts(/\/payments\/pay-unknown-9\/cancel$/).length, 1);
});

test('cancel: a payment with no ledger row that Pi attributes to someone else is refused', async () => {
  reset();
  piState.payment = { amount: 5, user_uid: OTHER, status: { developer_approved: true } };
  const r = await callCancel({ paymentId: 'pay-unknown-9' }, bearer(BUYER));

  assert.equal(r.c, 403);
  assert.equal(posts(/\/cancel$/).length, 0);
});

test('a listing fee refused for ownership logs the shapes of the two ids, never the ids', async () => {
  seedFee({ owner: OTHER });
  const lines = [];
  const realError = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    const r = await callApprove({ paymentId: 'pay-fee-1' }, bearer(BUYER));
    assert.equal(r.c, 400);
  } finally { console.error = realError; }

  const line = lines.find(l => l.includes('uid_mismatch_suspect'));
  assert.ok(line, 'the mismatch is recorded');
  const entry = JSON.parse(line);
  assert.equal(entry.event, 'uid_mismatch_suspect');
  assert.equal(entry.payer_uid_len, BUYER.length);
  assert.equal(entry.owner_uid_len, OTHER.length);
  assert.equal(entry.payer_uid_class, 'other', 'a uid with a dash in it is not plain alphanumeric');
  assert.ok(!line.includes(BUYER) && !line.includes(OTHER), 'never the ids themselves');
  assert.equal(entry.listing_id, LID, 'the listing is named, so the log can be acted on');
});
