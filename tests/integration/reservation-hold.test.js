// Issue 1, against a real PostgreSQL: two buyers cannot pay for one home.
//
// The finding: api/pi/approve.js looked for a reservation that was already paid or confirmed, and wrote nothing. The
// buyer then signs in the Pi Browser, which takes minutes. Two buyers inside that window were both approved, and the
// second only learned it when their payment completed into a refund.
//
// The proof has to be concurrent and it has to be real: an in-memory fake cannot show that Postgres refuses the
// second claim, and the partial unique index in db/schema.sql is the thing doing the refusing. So every test here
// drives the real handlers over real HTTP to a stand-in for Pi, against a disposable database, with the real schema
// applied by db/schema.sql.
const test = require('node:test');
const assert = require('node:assert');

const h = require('./helpers');
const piMock = require('../helpers/pi-mock');

process.env.SESSION_SECRET = 'test-secret-for-reservation-hold';
process.env.PI_API_KEY = 'test-pi-key';

const { issue } = require('../../api/_session.js');
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });

const LID = h.UUID(1);
const SELLER = 'u-seller';

const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });
const call = async (handler, body, token) => {
  const r = res();
  await handler({ method: 'POST', headers: token ? { authorization: token } : {}, body, query: {}, url: '/api/pi/x' }, r);
  return r;
};

// Pi's base url is read when api/_pi.js loads, so every test reloads the payment modules with the mock's url in place.
// api/_db.js is left alone: it owns the pool the rest of the app is already using.
function load(db, base) {
  process.env.PI_API_BASE = base;
  for (const m of ['../../api/_pi.js', '../../api/_pay.js', '../../api/_hold.js', '../../api/_data.js',
    '../../api/pi/approve.js', '../../api/pi/complete.js', '../../api/pi/cancel.js', '../../api/_jobs.js']) {
    delete require.cache[require.resolve(m)];
  }
  const data = require('../../api/_data.js');
  data.SETTINGS.reservations_open = true;   // this file is about the hold; the shipped default is closed
  return {
    approve: require('../../api/pi/approve.js'),
    complete: require('../../api/pi/complete.js'),
    cancel: require('../../api/pi/cancel.js'),
    data
  };
}

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  const app = h.app();
  return { c, ...app };
}

const reservationPayment = (id, buyer) => ({
  identifier: id, user_uid: buyer, amount: 5, metadata: { type: 'reserve', listingId: LID }
});

const holds = async db => db.rest('GET', 'reservations', { query: `listing_id=eq.${LID}&status=eq.held&select=id,payment_id,buyer_uid,terms_snapshot` });
const booked = async db => db.rest('GET', 'reservations', { query: `listing_id=eq.${LID}&status=in.(paid,confirmed,cancelled,expired,refunded)&select=id,payment_id,buyer_uid,status` });
const ledger = async (db, id) => (await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${id}&select=*` }))[0];

/* ---------------------------------------------------------------------------------------------------------- */

test('100 concurrent approvals for one home: exactly one buyer is approved, and Pi is asked once', { skip: h.SKIP }, async () => {
  const buyers = Array.from({ length: 100 }, (_, i) => `u-buyer-${i + 1}`);
  const mock = await piMock.start({ payments: buyers.map((b, i) => reservationPayment(`pay-c${i + 1}`, b)) });
  const { c, db } = await fresh();
  const api = load(db, mock.url);
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    for (const b of buyers) await h.profile(db, b);

    const answers = await Promise.all(buyers.map((b, i) => call(api.approve, { paymentId: `pay-c${i + 1}` }, bearer(b))));
    const approved = answers.filter(a => a.c === 200);
    const refused = answers.filter(a => a.c === 409);

    assert.equal(approved.length, 1, `exactly one approval, got ${approved.length} (statuses ${JSON.stringify(answers.map(a => a.c))})`);
    assert.equal(refused.length, 99, 'every other buyer is refused while their payment sheet is still open');
    assert.match(refused[0].body.error, /another buyer is paying/);

    const approveCalls = mock.calls().filter(x => /\/approve$/.test(x.path)).length;
    assert.equal(approveCalls, 1, 'Pi was asked to approve one payment, not a hundred');

    const held = await holds(db);
    assert.equal(held.length, 1, 'one hold row for the home, enforced by the unique index and not by the code');
    assert.equal(held[0].terms_snapshot.price_pi, '100', 'the hold carries the terms the buyer is paying against');

    // the winner completes: the hold becomes the reservation, in the same statement that completes the payment
    const winner = buyers[answers.findIndex(a => a.c === 200)];
    const winId = `pay-c${buyers.indexOf(winner) + 1}`;
    const done = await call(api.complete, { paymentId: winId, txid: 'tx-hold-1' }, bearer(winner));
    assert.equal(done.c, 200);
    const live = await booked(db);
    assert.equal(live.length, 1);
    assert.equal(live[0].status, 'paid');
    assert.equal(live[0].buyer_uid, winner);
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${LID}&select=status` }))[0];
    assert.equal(l.status, 'reserved', 'the home is held by the buyer whose claim landed');
    assert.equal((await ledger(db, winId)).status, 'completed');
    assert.equal((await holds(db)).length, 0, 'the hold was converted, not left behind');
  } finally {
    await mock.close();
  }
});

test('a retried approval is idempotent: one hold, one payment, and the buyer keeps their place', { skip: h.SKIP }, async () => {
  const mock = await piMock.start({ payments: [reservationPayment('pay-retry', 'u-buyer')] });
  const { db } = await fresh();
  const api = load(db, mock.url);
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    await h.profile(db, 'u-buyer');

    const first = await call(api.approve, { paymentId: 'pay-retry' }, bearer('u-buyer'));
    const second = await call(api.approve, { paymentId: 'pay-retry' }, bearer('u-buyer'));
    assert.equal(first.c, 200);
    assert.equal(second.c, 200, 'a retry is not a second buyer');
    assert.equal((await holds(db)).length, 1, 'one hold, not two');
    assert.equal((await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-retry&select=pi_payment_id' })).length, 1, 'one ledger row');
  } finally {
    await mock.close();
  }
});

test('an abandoned hold expires and the next buyer can take the home', { skip: h.SKIP }, async () => {
  const mock = await piMock.start({ payments: [reservationPayment('pay-alpha', 'u-a'), reservationPayment('pay-bravo', 'u-b')] });
  const { c, db } = await fresh();
  const api = load(db, mock.url);
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    await h.profile(db, 'u-a');
    await h.profile(db, 'u-b');

    assert.equal((await call(api.approve, { paymentId: 'pay-alpha' }, bearer('u-a'))).c, 200);
    assert.equal((await call(api.approve, { paymentId: 'pay-bravo' }, bearer('u-b'))).c, 409, 'while the hold is live the home is taken');

    // the buyer walked away: the hold is now older than its window
    await c.query(`update reservations set hold_expires_at = now() - interval '1 minute' where status = 'held'`);

    assert.equal((await call(api.approve, { paymentId: 'pay-bravo' }, bearer('u-b'))).c, 200, 'an expired hold does not block the home');
    const held = await holds(db);
    assert.equal(held.length, 1, 'the stale hold was cleared, not stacked');
    assert.equal(held[0].buyer_uid, 'u-b', 'and the home is the new buyer\'s claim');
  } finally {
    await mock.close();
  }
});

test('a payment that lands after its hold expired becomes a refund, never a second reservation', { skip: h.SKIP }, async () => {
  const mock = await piMock.start({ payments: [reservationPayment('pay-late', 'u-late'), reservationPayment('pay-fast', 'u-fast')] });
  const { c, db } = await fresh();
  const api = load(db, mock.url);
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    await h.profile(db, 'u-late');
    await h.profile(db, 'u-fast');

    assert.equal((await call(api.approve, { paymentId: 'pay-late' }, bearer('u-late'))).c, 200);
    await c.query(`update reservations set hold_expires_at = now() - interval '1 minute' where status = 'held'`);

    assert.equal((await call(api.approve, { paymentId: 'pay-fast' }, bearer('u-fast'))).c, 200);
    assert.equal((await call(api.complete, { paymentId: 'pay-fast', txid: 'tx-fast' }, bearer('u-fast'))).c, 200);

    // the first buyer signs minutes later, and Pi has their money
    const late = await call(api.complete, { paymentId: 'pay-late', txid: 'tx-late' }, bearer('u-late'));
    assert.equal(late.c, 409, 'the page is told they did not get the home');
    assert.match(late.body.error, /no longer available/);

    const live = await booked(db);
    assert.equal(live.length, 1, 'one reservation, not two');
    assert.equal(live[0].buyer_uid, 'u-fast');
    assert.equal((await ledger(db, 'pay-late')).status, 'refund_due', 'the money is recorded as owed back, not lost');
    assert.equal((await ledger(db, 'pay-fast')).status, 'completed');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${LID}&select=status` }))[0];
    assert.equal(l.status, 'reserved');
    assert.equal((await holds(db)).length, 0, 'the losing hold is released with the refund, not left to sit');
  } finally {
    await mock.close();
  }
});

test('cancelling at the sheet releases the hold immediately', { skip: h.SKIP }, async () => {
  const mock = await piMock.start({ payments: [reservationPayment('pay-cancel', 'u-a'), reservationPayment('pay-next', 'u-b')] });
  const { db } = await fresh();
  const api = load(db, mock.url);
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    await h.profile(db, 'u-a');
    await h.profile(db, 'u-b');

    assert.equal((await call(api.approve, { paymentId: 'pay-cancel' }, bearer('u-a'))).c, 200);
    assert.equal((await call(api.cancel, { paymentId: 'pay-cancel' }, bearer('u-a'))).c, 200);
    assert.equal((await holds(db)).length, 0, 'the home went back the moment the buyer cancelled');
    assert.equal((await call(api.approve, { paymentId: 'pay-next' }, bearer('u-b'))).c, 200);
  } finally {
    await mock.close();
  }
});

test('a refused Pi approval releases the hold too, so a Pi outage does not lock the home', { skip: h.SKIP }, async () => {
  const mock = await piMock.start({ payments: [reservationPayment('pay-fail', 'u-a'), reservationPayment('pay-okay', 'u-b')] });
  const { db } = await fresh();
  const api = load(db, mock.url);
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    await h.profile(db, 'u-a');
    await h.profile(db, 'u-b');

    mock.fault({ path: '/approve', status: 500, times: 1 });
    const failed = await call(api.approve, { paymentId: 'pay-fail' }, bearer('u-a'));
    assert.ok(failed.c >= 500, 'the failure reaches the page');
    assert.equal((await holds(db)).length, 0, 'and the home is not held by a payment that was never approved');
    assert.equal((await call(api.approve, { paymentId: 'pay-okay' }, bearer('u-b'))).c, 200);
  } finally {
    await mock.close();
  }
});

test('the database refuses a hold with no expiry, so a home cannot be blocked for ever', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    await h.profile(db, SELLER);
    await h.listing(db, LID, SELLER, 'active');
    await h.profile(db, 'u-buyer');
    await h.payment(db, 'pay-noexp', 'u-buyer', 'reservation', LID);
    await assert.rejects(
      () => c.query(`insert into reservations (listing_id, buyer_uid, payment_id, status) values ($1, 'u-buyer', 'pay-noexp', 'held')`, [LID]),
      /reservations_held_has_expiry/
    );
  } finally {
    await c.end();
  }
});
