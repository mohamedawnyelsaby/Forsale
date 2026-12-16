// My own harness for the money/reservations audit. Each test asserts the CORRECT behaviour, so a failure
// is a reproduced defect. Real PostgreSQL 16, the repo's own modules, nothing faked except Pi's HTTP API.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const h = require('./helpers');
const R = h.UUID;
const ADDR = 'G' + 'A'.repeat(55);

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  return { c, ...h.app() };
}

/* ---------- S1: db/schema.sql must be re-runnable on a database that holds money owed ---------- */
test('S1 re-applying db/schema.sql succeeds on a database holding a refund_due payment', { skip: h.SKIP }, async () => {
  const { c } = await fresh();
  try {
    await c.query(`insert into payments (pi_payment_id, uid, kind, listing_ref, amount, status)
                   values ('s1-pay', 's1-buyer', 'reservation', $1, 5, 'refund_due')`, [R(1)]);
    // exactly what scripts/db-migrate.js sends: the whole file as ONE server-parsed statement
    await c.query(h.schemaSql());
    const def = (await c.query(`select pg_get_constraintdef(oid) as d from pg_constraint
                                 where conname = 'payments_status_check'`)).rows[0].d;
    assert.match(def, /refund_due/, 'the status check still allows the states the money code writes');
  } finally { await c.end(); }
});

/* ---------- S2: the duplicate-live-reservation clean-up must run before the index it unblocks ---------- */
test('S2 db/schema.sql repairs a legacy database that has two live reservations for one listing', { skip: h.SKIP }, async () => {
  const { c } = await fresh();
  try {
    // a database that predates reservations_one_live_per_listing
    await c.query('drop index if exists reservations_one_live_per_listing');
    await c.query(`insert into profiles (pi_uid) values ('s2-seller'), ('s2-b1'), ('s2-b2')`);
    await c.query(`insert into listings (id, owner_uid, title, city, type, price_pi, status)
                   values ($1, 's2-seller', 'legacy flat', 'Cairo', 'apt', 100, 'reserved')`, [R(2)]);
    await c.query(`insert into payments (pi_payment_id, uid, kind, listing_ref, amount, status)
                   values ('s2-p1','s2-b1','reservation',$1,5,'completed'), ('s2-p2','s2-b2','reservation',$1,5,'completed')`, [R(2)]);
    await c.query(`insert into reservations (listing_id, buyer_uid, payment_id, status, expires_at)
                   values ($1,'s2-b1','s2-p1','paid', now() + interval '1 day'),
                          ($1,'s2-b2','s2-p2','paid', now() + interval '1 day')`, [R(2)]);
    // the migration must repair it, as its own comment promises
    await c.query(h.schemaSql());
    const live = (await c.query(`select count(*)::int n from reservations where listing_id = $1 and status in ('paid','confirmed')`, [R(2)])).rows[0].n;
    assert.equal(live, 1, 'one live reservation survives');
  } finally { await c.end(); }
});

/* ---------- S3: a payment the daily reconciler applies must keep the payer address a refund needs ---------- */
test('S3 reconcileAll records the payer address of a payment it completes', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 's3-seller');
    await h.profile(db, 's3-buyer');
    await h.listing(db, R(3), 's3-seller', 'active');
    await h.payment(db, 's3-pay', 's3-buyer', 'reservation', R(3), 'approved', { created_at: h.iso(-11 * 60e3) });
    await jobs.reconcileAll(db, {
      piPaymentFn: async () => ({ status: { developer_completed: true }, from_address: ADDR, transaction: { txid: 'tx-s3' } })
    });
    const p = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.s3-pay&select=status,payer_address' }))[0];
    assert.equal(p.status, 'completed', 'the reconciler applied the effect');
    assert.equal(p.payer_address, ADDR, 'and kept the address Pi recorded, so a later refund has somewhere to go');
  } finally { await c.end(); }
});

/* ---------- S4: reconcile must never relabel a payment another request already completed ---------- */
test('S4 a completion that lands during reconcile is not overwritten with cancelled', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 's4-seller');
    await h.profile(db, 's4-buyer');
    await h.listing(db, R(4), 's4-seller', 'active');
    await h.payment(db, 's4-pay', 's4-buyer', 'reservation', R(4), 'approved', { created_at: h.iso(-2 * 60e3) });

    // Pi's record for this payment says the user cancelled; reconcile has just read the ledger row as 'approved'.
    // Between that read and its write, the buyer's own /complete lands and applies the effect.
    const mock = await require('../helpers/pi-mock').start({
      key: 's4-key', payments: [{ identifier: 's4-pay', user_uid: 's4-buyer', amount: 5, status: { cancelled: true } }]
    });
    process.env.PI_API_KEY = 's4-key';
    process.env.PI_API_BASE = mock.url;
    for (const k of Object.keys(require.cache)) if (/\/api\/[^/]+\.js$/.test(k)) delete require.cache[k];
    const pay2 = require('../../api/_pay.js');
    const db2 = require('../../api/_db.js');
    const led = (await db2.rest('GET', 'payments', { query: 'pi_payment_id=eq.s4-pay&select=*' }))[0];

    const realRest = db2.rest;
    db2.rest = async (method, table, opts = {}) => {
      if (method === 'PATCH' && table === 'payments' && opts.body && opts.body.status === 'cancelled') {
        await pay2.applyEffects(led, 'tx-s4');           // the buyer's completion, landing first
      }
      return realRest(method, table, opts);
    };
    await pay2.reconcile('s4-buyer');
    db2.rest = realRest;
    await mock.close();

    const p = (await db2.rest('GET', 'payments', { query: 'pi_payment_id=eq.s4-pay&select=status' }))[0];
    assert.equal(p.status, 'completed', 'the completed payment is left alone');
    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.ok, true, 'and the money is in a state the beacon recognises: ' + JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

/* ---------- S5: a sold home with a confirmed reservation must not go back on the market ---------- */
test('S5 the owner cannot re-list a sold home while a confirmed reservation stands on it', { skip: h.SKIP }, async () => {
  const { c, db, pay, reservations } = await fresh();
  try {
    process.env.SESSION_SECRET = 's5-secret';
    process.env.PI_API_KEY = 's5-key';
    await h.profile(db, 's5-seller');
    await h.profile(db, 's5-buyer');
    await h.listing(db, R(5), 's5-seller', 'active');
    await h.payment(db, 's5-pay', 's5-buyer', 'reservation', R(5));
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.s5-pay&select=*' }))[0];
    await pay.applyEffects(led, 'tx-s5');
    const res = (await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(5)}&select=id` }))[0];
    await reservations.reservationAction(db, { uid: 's5-seller', role: 'seller' }, { action: 'reservation-confirm', id: res.id });
    assert.equal((await db.rest('GET', 'listings', { query: `id=eq.${R(5)}&select=status` }))[0].status, 'sold');

    const { issue } = require('../../api/_session');
    const token = issue({ uid: 's5-seller', username: 's5-seller' });
    const handler = require('../../api/listings.js');
    let out = null;
    const req = { method: 'PATCH', query: { id: R(5) }, headers: { authorization: `Bearer ${token}` }, body: { status: 'active' }, url: '/api/listings' };
    const res2 = { statusCode: 200, setHeader() {}, status(n) { this.statusCode = n; return this; }, json(b) { out = b; return this; }, send(b) { out = b; return this; } };
    await handler(req, res2);

    const l = (await db.rest('GET', 'listings', { query: `id=eq.${R(5)}&select=status` }))[0];
    assert.notEqual(l.status, 'active', 'a home whose sale is confirmed is not advertised as available again (handler answered '
      + res2.statusCode + ' ' + JSON.stringify(out).slice(0, 120) + ')');
  } finally { await c.end(); }
});
