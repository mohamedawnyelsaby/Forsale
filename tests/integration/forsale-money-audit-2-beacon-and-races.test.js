const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');
const R = h.UUID;
async function fresh() { const c = await h.client(); await h.rebuild(c); return { c, ...h.app() }; }

/* P1: check 5 measures the payment's AGE, not how long the refund has been owed. An ordinary expiry
   (a 7-day hold running out) makes the beacon red at once. */
test('P1 refund_due_older_than_7d does not fire for a refund that became due a minute ago', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'p1-seller'); await h.profile(db, 'p1-buyer');
    await h.listing(db, R(1), 'p1-seller', 'active');
    // the ordinary life of a reservation: paid 7 days ago, hold expiring now
    await h.payment(db, 'p1-pay', 'p1-buyer', 'reservation', R(1), 'approved', { created_at: h.iso(-7 * 864e5 - 60e3) });
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.p1-pay&select=*' }))[0];
    await pay.applyEffects(led, 'tx-p1');
    await db.rest('PATCH', 'reservations', { query: `listing_id=eq.${R(1)}`, body: { expires_at: h.iso(-60e3) } });
    assert.equal((await jobs.expireReservations(db)).expired, 1);
    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.checks.refund_due_older_than_7d.count, 0,
      'the refund is 60 seconds old, so nothing has "sat for a week"');
  } finally { await c.end(); }
});

/* P2: check 10 has the same defect: a payment approved days ago that only NOW failed to apply reads as an hour old. */
test('P2 unapplied_older_than_1h does not fire for a payment that became unapplied a minute ago', { skip: h.SKIP }, async () => {
  const { c, db, jobs, pay } = await fresh();
  try {
    await h.profile(db, 'p2-buyer');
    // a listing fee approved three days ago; the completion only arrives now, and the listing is already live
    await h.listing(db, R(2), 'p2-buyer', 'active');
    await h.payment(db, 'p2-pay', 'p2-buyer', 'listing_fee', R(2), 'approved', { created_at: h.iso(-3 * 864e5) });
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.p2-pay&select=*' }))[0];
    const out = await pay.applyEffects(led, 'tx-p2');
    assert.equal((await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.p2-pay&select=status' }))[0].status, 'unapplied');
    assert.equal(out.applied, false, 'the effect could not land');
    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.checks.unapplied_older_than_1h.count, 0, 'it became unapplied a moment ago: ' + JSON.stringify(inv.checks.unapplied_older_than_1h));
  } finally { await c.end(); }
});

/* P3: two buyers completing at the same time on one home - one holds it, the other is owed Pi. */
test('P3 two simultaneous completions on one listing leave one holder and one refund', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'p3-seller'); await h.profile(db, 'p3-a'); await h.profile(db, 'p3-b');
    await h.listing(db, R(3), 'p3-seller', 'active');
    await h.payment(db, 'p3-pa', 'p3-a', 'reservation', R(3));
    await h.payment(db, 'p3-pb', 'p3-b', 'reservation', R(3));
    const a = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.p3-pa&select=*' }))[0];
    const b = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.p3-pb&select=*' }))[0];
    const out = await Promise.all([pay.applyEffects(a, 'tx-a'), pay.applyEffects(b, 'tx-b')]);
    const live = (await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(3)}&status=in.(paid,confirmed)&select=buyer_uid` }));
    assert.equal(live.length, 1, 'one holder: ' + JSON.stringify(out));
    const pays = (await db.rest('GET', 'payments', { query: `pi_payment_id=in.(p3-pa,p3-pb)&select=pi_payment_id,status` })).map(p => p.status).sort();
    assert.deepEqual(pays, ['completed', 'refund_due'], 'one paid, one owed back: ' + JSON.stringify(pays));
    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.ok, true, JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

/* P4: applyEffects' effect CTE is not guarded by the payment still being payable. Seed a payment that
   is already refunded against a listing still waiting for payment. */
test('P4 applyEffects does not publish a listing whose payment is no longer payable', { skip: h.SKIP }, async () => {
  const { c, db, pay } = await fresh();
  try {
    await h.profile(db, 'p4-seller');
    await h.listing(db, R(4), 'p4-seller', 'pending_payment');
    await h.payment(db, 'p4-pay', 'p4-seller', 'listing_fee', R(4), 'refunded');
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.p4-pay&select=*' }))[0];
    const out = await pay.applyEffects(led, 'tx-p4');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${R(4)}&select=status` }))[0];
    assert.equal(out.applied, false);
    assert.equal(l.status, 'pending_payment', 'a listing is never published by a payment that was already given back');
  } finally { await c.end(); }
});
