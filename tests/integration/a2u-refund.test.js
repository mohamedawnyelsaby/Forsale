// App-to-user refunds against a real PostgreSQL: the rules the database has to hold, not just the code.
//
// tests/a2u-refund.test.js proves the decisions; this proves the SQL behind them. Three of the five safety rules are
// only worth anything if the database enforces them - one refund per payment, an amount that cannot exceed the
// payment, and a destination that cannot change once Pi knows the payment - so each is exercised here as a direct
// write that must be refused, alongside the whole refund flow through the real modules.
const test = require('node:test');
const assert = require('node:assert');

process.env.PI_API_KEY = 'test-pi-key';
process.env.PI_SANDBOX = 'true';
process.env.PI_WALLET_PRIVATE_SEED = 'S' + 'A'.repeat(55);

const h = require('./helpers');

const R = h.UUID;
const ADMIN = 'u-admin';
const BUYER = 'u-buyer-0123456789';
const ADDRESS = 'G' + 'B'.repeat(55);
const OTHER = 'G' + 'C'.repeat(55);
const TXID = 'a'.repeat(64);

// Pi's SDK, stood in for: submitPayment signs a blockchain transaction, which no test can do without the network.
// Everything else in the flow - the claim, the checks, the ledger - is the real code against the real database.
function stubSdk({ dto = {}, errors = {}, create = 'pi-a2u-1' } = {}) {
  const calls = [];
  const api = {
    createPayment: async args => { calls.push({ op: 'create', args }); if (errors.create) throw errors.create; return create; },
    getPayment: async id => {
      calls.push({ op: 'get', id });
      const asked = (calls.filter(c => c.op === 'create').pop() || { args: {} }).args || {};
      return { identifier: id, user_uid: BUYER, amount: asked.amount, direction: 'app_to_user', to_address: ADDRESS, network: 'Pi Testnet', ...dto };
    },
    submitPayment: async id => { calls.push({ op: 'submit', id }); if (errors.submit) throw errors.submit; return TXID; },
    completePayment: async (id, txid) => { calls.push({ op: 'complete', id, txid }); return { identifier: id }; },
    cancelPayment: async id => { calls.push({ op: 'cancel', id }); return {}; },
    getIncompleteServerPayments: async () => []
  };
  function PiNetwork() { return api; }
  const p = require.resolve('pi-backend');
  require.cache[p] = { id: p, filename: p, loaded: true, children: [], paths: [], exports: { __esModule: true, default: PiNetwork } };
  return calls;
}

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  const app = h.app();
  return { c, ...app };
}

// The console's own door: the admin action, with the admin authorization it does itself.
const app_refund = (a, body) => a.admin.paymentRefundA2U(a.db, { uid: ADMIN, username: 'owner' }, body);

test('the refund tables and their guards exist', { skip: h.SKIP }, async () => {
  const { c } = await fresh();
  try {
    const one = async (text, values = []) => (await c.query(text, values)).rows;
    const cols = await one(`select column_name from information_schema.columns
                             where table_schema = current_schema() and table_name = 'payment_refunds' order by 1`);
    assert.deepEqual(cols.map(r => r.column_name),
      ['admin_uid', 'amount', 'completed_at', 'created_at', 'destination', 'error', 'note', 'payment_id', 'pi_payment_id', 'status', 'txid', 'updated_at']);
    const pk = await one(`select pg_get_constraintdef(oid) as def from pg_constraint
                           where conrelid = 'payment_refunds'::regclass and contype = 'p'`);
    assert.equal(pk.length, 1);
    assert.match(pk[0].def, /primary key \(payment_id\)/i, 'one refund per payment is the primary key');
  } finally { await c.end(); }
});

test('a second refund row for the same payment is refused by the database', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-1', BUYER, 'reservation', R(1), 'refund_due', { amount: 5, payer_address: ADDRESS });
    const insert = `insert into payment_refunds (payment_id, amount, destination) values ($1, $2, $3)`;
    await c.query(insert, ['pay-1', 1, ADDRESS]);
    await assert.rejects(c.query(insert, ['pay-1', 1, ADDRESS]), /duplicate key|unique/i);
  } finally { await c.end(); }
});

test('a refund cannot be more than the payment took, and the refunds together cannot either', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-2', BUYER, 'reservation', R(2), 'refund_due', { amount: 5, payer_address: ADDRESS });
    const insert = `insert into payment_refunds (payment_id, amount, destination) values ($1, $2, $3)`;

    await assert.rejects(c.query(insert, ['pay-2', 6, ADDRESS]), /more than the 5/, 'one refund larger than the payment');

    // The sum rule only has work to do if a payment could ever have two refund rows, and the primary key says it
    // cannot. Dropping it inside this test - rolled back with the connection - is the only way to exercise that
    // branch, and it proves the trigger is what would still hold the line if the key were ever relaxed.
    await c.query('alter table payment_refunds drop constraint payment_refunds_pkey');
    await c.query(insert, ['pay-2', 3, ADDRESS]);
    await assert.rejects(c.query(insert, ['pay-2', 3, ADDRESS]), /more than the 5/, 'two refunds that add up to more than the payment');
    await c.query(insert, ['pay-2', 2, ADDRESS]);   // 3 + 2 is exactly what the payment took
    await assert.rejects(c.query(insert, ['pay-2', 0.5, ADDRESS]), /more than the 5/, 'and a third row is refused as well');
    const total = (await c.query(`select sum(amount)::text as n from payment_refunds where payment_id = 'pay-2'`)).rows[0].n;
    assert.equal(Number(total), 5);
  } finally { await c.end(); }
});

test('once Pi knows the payment, neither the amount nor the destination can change', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-3', BUYER, 'reservation', R(3), 'refund_due', { amount: 5, payer_address: ADDRESS });
    await c.query(`insert into payment_refunds (payment_id, amount, destination, status) values ('pay-3', 5, $1, 'created')`, [ADDRESS]);
    await assert.rejects(
      c.query(`update payment_refunds set destination = $1 where payment_id = 'pay-3'`, [OTHER]),
      /fixed once Pi knows the payment/
    );
    await assert.rejects(
      c.query(`update payment_refunds set amount = 4 where payment_id = 'pay-3'`),
      /fixed once Pi knows the payment/
    );
    // The status may still move, and the row's own timestamp follows it.
    await c.query(`update payment_refunds set status = 'failed' where payment_id = 'pay-3'`);
    const row = (await c.query(`select status, destination from payment_refunds where payment_id = 'pay-3'`)).rows[0];
    assert.equal(row.status, 'failed');
    assert.equal(row.destination, ADDRESS);
  } finally { await c.end(); }
});

test('a whole refund through the real modules: the claim, the checks, the ledger and the audit row', { skip: h.SKIP }, async () => {
  const { c, db, admin, jobs } = await fresh();
  try {
    const calls = stubSdk();
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-4', BUYER, 'reservation', R(4), 'refund_due', { amount: 5, payer_address: ADDRESS });

    const out = await app_refund({ db, admin }, { pi_payment_id: 'pay-4', note: 'the seller released the reservation' });
    assert.equal(out.payment.status, 'refunded');
    assert.equal(out.refund.txid, TXID);

    const row = (await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-4&select=*' }))[0];
    assert.equal(row.status, 'completed');
    assert.equal(Number(row.amount), 5);
    assert.equal(row.destination, ADDRESS, 'the destination came out of the payment row');
    assert.equal(row.txid, TXID);
    assert.equal(row.admin_uid, ADMIN);

    const pay = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-4&select=*' }))[0];
    assert.equal(pay.status, 'refunded');
    assert.equal(pay.refund_txid, TXID);
    assert.ok(pay.refunded_at);
    assert.match(pay.refund_note, /released the reservation/);

    const audit = (await db.rest('GET', 'admin_audit', { query: 'target=eq.pay-4&select=*' }))[0];
    assert.equal(audit.action, 'payment-refund-a2u');
    assert.equal(audit.admin_uid, ADMIN);

    // A second attempt is refused, and Pi is not asked again.
    await assert.rejects(app_refund({ db, admin }, { pi_payment_id: 'pay-4', note: 'again' }), e => e.status === 409);
    assert.equal(calls.filter(x => x.op === 'create').length, 1);
    assert.equal((await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-4&select=payment_id' })).length, 1);

    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.unavailable, 0, JSON.stringify(inv.unavailable_checks));
    assert.equal(inv.ok, true, JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('two admins refunding the same payment at the same moment: one row, one Pi payment', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    const calls = stubSdk();
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-5', BUYER, 'reservation', R(5), 'refund_due', { amount: 5, payer_address: ADDRESS });

    const results = await Promise.allSettled([
      app_refund({ db, admin }, { pi_payment_id: 'pay-5', note: 'the seller released the reservation' }),
      app_refund({ db, admin }, { pi_payment_id: 'pay-5', note: 'the seller released the reservation' })
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, JSON.stringify(results.map(r => String(r.reason || 'ok'))));
    assert.equal((await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-5&select=payment_id' })).length, 1);
    assert.equal(calls.filter(x => x.op === 'create').length, 1);
  } finally { await c.end(); }
});

test('the daily cap counts what was sent today, against the database', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  const saved = process.env.A2U_DAILY_CAP_PI;
  process.env.A2U_DAILY_CAP_PI = '6';
  try {
    const calls = stubSdk();
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-6', BUYER, 'reservation', R(6), 'refund_due', { amount: 5, payer_address: ADDRESS });
    await h.payment(db, 'pay-7', BUYER, 'reservation', R(7), 'refund_due', { amount: 5, payer_address: ADDRESS });

    await app_refund({ db, admin }, { pi_payment_id: 'pay-6', note: 'the seller released the reservation' });
    await assert.rejects(
      app_refund({ db, admin }, { pi_payment_id: 'pay-7', note: 'the seller released the reservation' }),
      e => e.status === 409 && /daily app-to-user cap/.test(e.message)
    );
    assert.equal(calls.filter(x => x.op === 'create').length, 1, 'the refund over the cap never reached Pi');
    assert.equal((await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-7&select=payment_id' })).length, 0);
  } finally {
    if (saved === undefined) delete process.env.A2U_DAILY_CAP_PI; else process.env.A2U_DAILY_CAP_PI = saved;
    await c.end();
  }
});

test('a payment that already has an app-to-user refund cannot also be marked refunded by hand', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    stubSdk();
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-8', BUYER, 'reservation', R(8), 'refund_due', { amount: 5, payer_address: ADDRESS });
    await app_refund({ db, admin }, { pi_payment_id: 'pay-8', note: 'the seller released the reservation' });

    // The payment is already refunded, so the manual path refuses it on its own status first; the point of this test
    // is the second attempt at the same payment through the other door, which must not be able to record a second
    // refund of money that already went back.
    await assert.rejects(
      admin.paymentRefunded(db, { uid: ADMIN, username: 'owner' }, { pi_payment_id: 'pay-8', note: 'sent by hand' }),
      e => e.status === 400 || e.status === 409
    );
    const pay = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-8&select=status,refund_txid' }))[0];
    assert.equal(pay.status, 'refunded');
    assert.equal(pay.refund_txid, TXID);
  } finally { await c.end(); }
});

// ---------- the states around a refund that fails the first time ----------
// Every one of these was a real defect found by review on the first version of this PR, and every one of them only
// shows up against a real database: a fake that models the intent rather than the trigger cannot fail this way.

test('a failed attempt at the full amount can be retried on its own row', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    stubSdk({ errors: { create: new Error('Payment service unavailable') } });
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-9', BUYER, 'reservation', R(9), 'refund_due', { amount: 5, payer_address: ADDRESS });

    await assert.rejects(app_refund({ db, admin }, { pi_payment_id: 'pay-9', note: 'the seller released the reservation' }),
      e => e.status === 502);
    let row = (await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-9&select=*' }))[0];
    assert.equal(row.status, 'failed');

    // The guard trigger used to count the failed row against the payment, so this retry raised 23514 and the payment
    // could never be refunded through the app again.
    const calls = stubSdk();
    const out = await app_refund({ db, admin }, { pi_payment_id: 'pay-9', note: 'the seller released the reservation' });
    assert.equal(out.payment.status, 'refunded');
    assert.equal(calls.filter(x => x.op === 'create').length, 1);
    row = (await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-9&select=*' }))[0];
    assert.equal(row.status, 'completed');
    assert.equal((await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-9&select=payment_id' })).length, 1);
  } finally { await c.end(); }
});

test('a claim that crashed before reaching Pi can be taken over after fifteen minutes, and only then', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    const calls = stubSdk();
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-10', BUYER, 'reservation', R(10), 'refund_due', { amount: 5, payer_address: ADDRESS });

    // A claim written by a process that died before it created the Pi payment: no pi_payment_id, and old. The guard
    // trigger stamps updated_at with now() on every write - which is right, and is why the row has to be aged with
    // the trigger off. Real time does this by itself: a crashed claim is fifteen minutes old fifteen minutes later.
    await c.query('alter table payment_refunds disable trigger payment_refunds_guard');
    await c.query(`insert into payment_refunds (payment_id, amount, destination, status, admin_uid, note, created_at, updated_at)
                   values ('pay-10', 5, $1, 'claimed', $2, 'crashed', now() - interval '1 hour', now() - interval '1 hour')`, [ADDRESS, ADMIN]);
    await c.query('alter table payment_refunds enable trigger payment_refunds_guard');

    const out = await app_refund({ db, admin }, { pi_payment_id: 'pay-10', note: 'the seller released the reservation' });
    assert.equal(out.payment.status, 'refunded');
    assert.equal(calls.filter(x => x.op === 'create').length, 1);
    assert.equal((await db.rest('GET', 'payment_refunds', { query: 'payment_id=eq.pay-10&select=payment_id' })).length, 1);
  } finally { await c.end(); }
});

test('a fresh claim is not taken over: another refund may be in flight right now', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    const calls = stubSdk();
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-11', BUYER, 'reservation', R(11), 'refund_due', { amount: 5, payer_address: ADDRESS });
    await c.query(`insert into payment_refunds (payment_id, amount, destination, status, admin_uid, note)
                   values ('pay-11', 5, $1, 'claimed', $2, 'in flight')`, [ADDRESS, ADMIN]);
    await assert.rejects(app_refund({ db, admin }, { pi_payment_id: 'pay-11', note: 'the seller released the reservation' }),
      e => e.status === 409);
    assert.equal(calls.filter(x => x.op === 'create').length, 0);
  } finally { await c.end(); }
});

test('after a failed attempt the manual refund still works, and after a sent one it does not', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    stubSdk({ errors: { create: new Error('Payment service unavailable') } });
    await h.profile(db, ADMIN, { role: 'admin' });
    await h.profile(db, BUYER);
    await h.payment(db, 'pay-12', BUYER, 'reservation', R(12), 'refund_due', { amount: 5, payer_address: ADDRESS });
    await assert.rejects(app_refund({ db, admin }, { pi_payment_id: 'pay-12', note: 'the seller released the reservation' }),
      e => e.status === 502);

    // The app sent nothing, so the operator must still be able to send it by hand - this used to be refused.
    const manual = await admin.paymentRefunded(db, { uid: ADMIN, username: 'owner' },
      { pi_payment_id: 'pay-12', note: 'sent from the wallet app', refund_txid: TXID });
    assert.equal(manual.payment.status, 'refunded');

    // And once the app has actually sent one, the manual path refuses.
    await h.payment(db, 'pay-13', BUYER, 'reservation', R(13), 'refund_due', { amount: 5, payer_address: ADDRESS });
    stubSdk();
    await app_refund({ db, admin }, { pi_payment_id: 'pay-13', note: 'the seller released the reservation' });
    await assert.rejects(
      admin.paymentRefunded(db, { uid: ADMIN, username: 'owner' }, { pi_payment_id: 'pay-13', note: 'sent from the wallet app' }),
      e => e.status === 400 || e.status === 409
    );
  } finally { await c.end(); }
});
