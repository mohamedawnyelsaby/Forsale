// The payment flows, end to end, against a local stand-in for Pi's platform API.
//
// Every other payment test stubs piFetch. This one does not: it starts tests/helpers/pi-mock.js, points api/_pi.js at
// it with PI_API_BASE, and drives the real /api/pi/approve, /api/pi/complete, /api/pi/cancel and the real reconcile
// over real HTTP. The database is the in-memory one, so a flow is: request in, HTTP to Pi, statement to the database,
// answer out.
const test = require('node:test'), assert = require('node:assert/strict');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
const piMock = require('./helpers/pi-mock');
const { makeDb } = require('./helpers/fake-db');

process.env.SESSION_SECRET = 'test-secret-for-pi-flows';
process.env.PI_API_KEY = 'test-pi-key';
const { issue } = require('../api/_session.js');
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });

const LID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const BUYER = 'u-buyer', SELLER = 'u-seller', OTHER = 'u-other';
const TXID = 'tx_flows_1';

const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });
const call = async (handler, body, token) => {
  const r = res();
  await handler({ method: 'POST', headers: token ? { authorization: token } : {}, body, query: {}, url: '/api/pi/x' }, r);
  return r;
};

// Pi's base url is read when api/_pi.js loads, so every flow reloads the modules with the mock's url in place.
function load(db, base) {
  process.env.PI_API_BASE = base;
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_pi.js', '../api/_pay.js', '../api/_jobs.js', '../api/pi/approve.js', '../api/pi/complete.js', '../api/pi/cancel.js']) {
    delete require.cache[require.resolve(m)];
  }
  return {
    approve: require('../api/pi/approve.js'),
    complete: require('../api/pi/complete.js'),
    cancel: require('../api/pi/cancel.js'),
    jobs: require('../api/_jobs.js'),
    pay: require('../api/_pay.js')
  };
}

// A reservation, not a hold: since issue 1 an approval writes a hold row, and a hold is a claim on a home, never a
// reservation. Tests that assert "nothing was reserved" ask this, so they keep saying exactly that.
const booked = db => db.tables.reservations.filter(r => r.status !== 'held');

const listing = (over = {}) => ({ id: LID, owner_uid: SELLER, status: 'active', title: 'Flat', city: 'Cairo', price_pi: 10, photos: [], ...over });
const feePayment = over => ({ identifier: 'pay-fee-1', user_uid: BUYER, amount: 1, metadata: { type: 'listing', listingId: LID }, ...over });
const reservePayment = over => ({ identifier: 'pay-res-1', user_uid: BUYER, amount: 5, metadata: { type: 'reserve', listingId: LID }, from_address: 'G' + 'A'.repeat(55), ...over });

test('a listing fee: approve, complete, and the home goes live', async () => {
  const mock = await piMock.start({ payments: [feePayment()] });
  const db = makeDb({ listings: [listing({ status: 'pending_payment', owner_uid: BUYER })] });
  const api = load(db, mock.url);

  const a = await call(api.approve, { paymentId: 'pay-fee-1' }, bearer(BUYER));
  assert.equal(a.c, 200);
  assert.equal(db.tables.payments.find(p => p.pi_payment_id === 'pay-fee-1').status, 'approved');

  const c = await call(api.complete, { paymentId: 'pay-fee-1', txid: TXID }, bearer(BUYER));
  assert.equal(c.c, 200);
  assert.deepEqual(c.body, { ok: true });
  assert.equal(db.tables.listings[0].status, 'active', 'the listing is published');
  assert.equal(db.tables.payments[0].status, 'completed');
  assert.equal(mock.get('pay-fee-1').status.developer_completed, true, 'Pi saw the completion');
  await mock.close();
});

test('a reservation: approve, complete, and the home is held for the buyer', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  assert.equal((await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER))).c, 200);
  assert.equal((await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER))).c, 200);
  assert.equal(db.tables.listings[0].status, 'reserved');
  assert.equal(db.tables.reservations.length, 1);
  assert.equal(db.tables.reservations[0].payment_id, 'pay-res-1');
  assert.equal(db.tables.payments[0].payer_address, 'G' + 'A'.repeat(55), 'the address came from Pi over HTTP');
  await mock.close();
});

test('a payment Pi completed that our server never heard about is reconciled later', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  assert.equal((await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER))).c, 200);
  // the buyer signed, Pi took it, and the callback never arrived: exactly what Pi's own record would show
  mock.get('pay-res-1').status.developer_completed = true;
  mock.get('pay-res-1').transaction = { txid: TXID, verified: true };
  db.tables.payments[0].created_at = new Date(Date.now() - 30 * 60e3).toISOString();

  const out = await api.jobs.reconcileAll(db);
  assert.equal(out.applied, 1);
  assert.equal(db.tables.reservations.length, 1);
  assert.equal(db.tables.payments[0].status, 'completed');
  await mock.close();
});

test('completing twice asks Pi once and reserves the home once', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  const first = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));
  const second = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));
  assert.equal(first.c, 200);
  assert.deepEqual(second.body, { ok: true, already: true });
  assert.equal(db.tables.reservations.length, 1);
  assert.equal(mock.calls().filter(c => /\/complete$/.test(c.path)).length, 1, 'Pi /complete was called once');
  await mock.close();
});

test('cancelling at the sheet closes the payment at Pi and in the ledger', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  const c = await call(api.cancel, { paymentId: 'pay-res-1' }, bearer(BUYER));
  assert.equal(c.c, 200);
  assert.equal(db.tables.payments[0].status, 'cancelled');
  assert.equal(mock.get('pay-res-1').status.cancelled, true);
  await mock.close();
});

test('a Pi 5xx on approval is passed on, and the ledger row it left is a row a human can see', async () => {
  const mock = await piMock.start({ payments: [feePayment()] });
  const db = makeDb({ listings: [listing({ status: 'pending_payment', owner_uid: BUYER })] });
  const api = load(db, mock.url);
  mock.fault({ path: '/approve', status: 503 });

  const a = await call(api.approve, { paymentId: 'pay-fee-1' }, bearer(BUYER));
  assert.equal(a.c, 503, 'the failure reaches the page, so the buyer knows nothing was approved');
  // The row is written BEFORE the call to Pi, on purpose: a payment that cannot be recorded must never be approved.
  // The cost is this row - 'approved' in our ledger while Pi never approved it. It is not silent: it never completes,
  // so checkInvariants reports it as an approved payment older than an hour and the console shows it.
  const row = db.tables.payments.find(p => p.pi_payment_id === 'pay-fee-1');
  assert.equal(row.status, 'approved');
  assert.equal(mock.get('pay-fee-1').status.developer_approved, false, 'Pi did not approve it');
  await mock.close();
});

test('a Pi 5xx on completion leaves the payment payable for the reconciler', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  mock.fault({ path: '/complete', status: 500, times: 2 });
  const c = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));

  assert.ok(c.c >= 500, 'the failure reaches the page');
  assert.equal(db.tables.payments[0].status, 'approved', 'and the ledger stays payable');
  assert.equal(booked(db).length, 0, 'and no reservation was created (the hold taken at approve time is not one)');
  await mock.close();
});

test('a connection that cannot be made is a failure, not a silent success', async () => {
  const mock = await piMock.start({ payments: [feePayment()] });
  const db = makeDb({ listings: [listing({ status: 'pending_payment', owner_uid: BUYER })] });
  const api = load(db, mock.url);
  await mock.close();   // nothing is listening any more: this is what a timeout or a dead host looks like here

  const a = await call(api.approve, { paymentId: 'pay-fee-1' }, bearer(BUYER));
  assert.ok(a.c >= 500, 'a payment we cannot read from Pi is not approved: the page gets a failure, not a success');
  assert.equal(db.tables.payments.length, 0, 'and nothing was recorded, because Pi was never read');
});

test('an amount that does not match is refused before Pi is asked to approve', async () => {
  const mock = await piMock.start({ payments: [feePayment({ amount: 2 })] });
  const db = makeDb({ listings: [listing({ status: 'pending_payment', owner_uid: BUYER })] });
  const api = load(db, mock.url);

  const a = await call(api.approve, { paymentId: 'pay-fee-1' }, bearer(BUYER));
  assert.equal(a.c, 400);
  assert.match(a.body.error, /amount does not match/);
  assert.equal(mock.calls().filter(c => /approve$/.test(c.path)).length, 0, 'Pi was never asked to approve it');
  await mock.close();
});

test("another user's payment is refused: a payment id is not a permission", async () => {
  // The hole this closes: complete() checked that the ledger row and Pi's record named the same user, but never
  // checked who was asking, so a signed-in stranger who knew a payment id could finish someone else's payment.
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  const before = JSON.stringify(db.tables);
  const c = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(OTHER));

  assert.equal(c.c, 403);
  assert.match(c.body.error, /not yours/);
  assert.equal(JSON.stringify(db.tables), before, 'nothing was written: no ledger change, no reservation, no listing change');
  assert.equal(mock.get('pay-res-1').status.developer_completed, false, 'and Pi was never asked to complete it');
  await mock.close();
});

test('the payer still completes their own payment, and no session is refused outright', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  const anon = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, null);
  assert.equal(anon.c, 401, 'no session, no completion');
  assert.equal(booked(db).length, 0, 'and no reservation was created');

  const mine = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));
  assert.equal(mine.c, 200);
  assert.equal(db.tables.reservations.length, 1);
  assert.equal(db.tables.reservations[0].buyer_uid, BUYER);
  await mock.close();
});

test('the reconciler has no session and is unaffected: it applies what Pi says from Pi\'s own record', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  mock.get('pay-res-1').status.developer_completed = true;
  mock.get('pay-res-1').transaction = { txid: TXID, verified: true };
  db.tables.payments[0].created_at = new Date(Date.now() - 30 * 60e3).toISOString();

  const out = await api.jobs.reconcileAll(db);
  assert.equal(out.applied, 1, 'the job finishes a payment nobody is signed in for');
  assert.equal(db.tables.reservations.length, 1);
  await mock.close();
});

test('a payment whose ledger row names a different user than Pi is refused', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  db.tables.payments[0].uid = OTHER;   // the ledger disagrees with Pi's own record
  const c = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));
  assert.equal(c.c, 400);
  assert.match(c.body.error, /does not belong/);
  assert.equal(booked(db).length, 0, 'and no reservation was created');
  await mock.close();
});

test('a home taken while the buyer was paying becomes a refund, not a reservation', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  const db = makeDb({ listings: [listing()] });
  const api = load(db, mock.url);

  await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
  // someone else gets there first
  db.tables.listings[0].status = 'reserved';
  db.tables.reservations.push({ id: 'res-other', listing_id: LID, buyer_uid: OTHER, payment_id: 'pay-other', status: 'paid' });

  const c = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));
  assert.equal(c.c, 409, 'the page is told it did not get the home');
  assert.equal(db.tables.payments[0].status, 'refund_due', 'and the owner owes this buyer Pi');
  await mock.close();
});

// A1. Closing new paid reservations is a code setting, and it is refused where the money is decided: in approve(),
// before Pi's approve call and before the ledger row. Nothing here is about existing reservations - those keep
// working, which is the next test.
test('with reservations closed, a new reservation is refused and Pi is never asked to approve it', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  try {
    const db = makeDb({ listings: [listing()] });
    const api = load(db, mock.url);
    const data = require('../api/_data.js');

    assert.equal(typeof data.SETTINGS, 'object', 'api/_data.js holds the code setting that closes reservations');
    data.SETTINGS.reservations_open = false;
    try {
      assert.equal(data.cfg().reservations_open, false, 'the public config carries the setting, so the page can stop offering one');

      const a = await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));

      assert.equal(a.c, 409, 'a new reservation is refused while reservations are closed');
      assert.match(a.body.error, /reservations are closed/);
      assert.equal(mock.calls().filter(c => /\/approve$/.test(c.path)).length, 0, 'Pi was never asked to approve it');
      assert.equal(db.tables.payments.length, 0, 'and no ledger row was written');
      assert.equal(db.tables.reservations.length, 0, 'and nothing was held');
    } finally {
      data.SETTINGS.reservations_open = true;
    }
  } finally {
    await mock.close();
  }
});

test('with reservations closed, a reservation paid before the close still completes and holds the home', async () => {
  const mock = await piMock.start({ payments: [reservePayment()] });
  try {
    const db = makeDb({ listings: [listing()] });
    const api = load(db, mock.url);
    const data = require('../api/_data.js');

    // approved while reservations were open: the buyer is looking at the sheet, the close lands, then they sign
    assert.equal((await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER))).c, 200);
    data.SETTINGS.reservations_open = false;
    try {
      const c = await call(api.complete, { paymentId: 'pay-res-1', txid: TXID }, bearer(BUYER));
      assert.equal(c.c, 200, 'completing is untouched by the close');
      assert.equal(db.tables.listings[0].status, 'reserved');
      assert.equal(db.tables.reservations.length, 1);
      assert.equal(db.tables.payments[0].status, 'completed');
    } finally {
      data.SETTINGS.reservations_open = true;
    }
  } finally {
    await mock.close();
  }
});
