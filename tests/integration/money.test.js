// The money paths against a real PostgreSQL 16, through the real modules - no fake database anywhere in this file.
//
// The fake database proves the logic; this proves the SQL. Every scenario ends by asking checkInvariants, so a test
// that "passed" while leaving the money in a state a human would not recognise fails instead.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

const R = h.UUID;

// Every invariant check must actually execute against a real database. One of them never did - the fourth joins
// listings.id (uuid) to payments.listing_ref (text), which PostgreSQL refuses to plan - and "ok:true with every count
// at zero" looked exactly like "the checks are fine". So a test that only asserts ok is not enough: it asserts that
// each check RAN.
function expectAllChecksRan(inv, where) {
  assert.equal(inv.unavailable, 0, `${where}: checks that could not run: ${JSON.stringify(inv.unavailable_checks)}`);
  assert.equal(Object.keys(inv.checks || {}).length, 11, `${where}: all eleven checks are reported`);
}

// Each test starts from an empty schema and the app's own modules pointed at the test database.
async function fresh() {
  const c = await h.client();
  // Nothing, then the current schema: create table if not exists makes a schema edit invisible on an existing
  // database, so a test that must see the schema as written has to start from nothing.
  await h.rebuild(c);
  return { c, ...h.app() };
}

test('a listing fee publishes the listing and completes the payment, and a second completion changes nothing', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.listing(db, R(1), 'seller', 'pending_payment');
    await h.payment(db, 'pay-fee', 'seller', 'listing_fee', R(1));

    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-fee&select=*' }))[0];
    assert.deepEqual(await pay.applyEffects(led, 'tx-1'), { applied: true });

    const l = (await db.rest('GET', 'listings', { query: `id=eq.${R(1)}&select=status` }))[0];
    assert.equal(l.status, 'active', 'the listing is published');
    const p = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-fee&select=status,txid' }))[0];
    assert.equal(p.status, 'completed');
    assert.equal(p.txid, 'tx-1');

    // The same completion again: still applied (it is idempotent), and the row is unchanged.
    assert.equal((await pay.applyEffects(led, 'tx-1')).applied, true);
    const after = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-fee&select=status,txid,completed_at' }))[0];
    assert.equal(after.status, p.status, 'the second completion left the status as it was');
    assert.equal(after.txid, p.txid, 'and the txid');

    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'after a listing fee');
    assert.equal(inv.ok, true, 'invariants after a listing fee: ' + JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('a reservation holds the listing, and a second buyer on it is owed a refund while the first keeps it', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer-1');
    await h.profile(db, 'buyer-2');
    await h.listing(db, R(2), 'seller', 'active');
    await h.payment(db, 'pay-1', 'buyer-1', 'reservation', R(2));

    const led1 = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-1&select=*' }))[0];
    assert.deepEqual(await pay.applyEffects(led1, 'tx-a'), { applied: true });

    let l = (await db.rest('GET', 'listings', { query: `id=eq.${R(2)}&select=status` }))[0];
    assert.equal(l.status, 'reserved');
    let res = await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(2)}&select=id,buyer_uid,status,expires_at` });
    assert.equal(res.length, 1);
    assert.equal(res[0].buyer_uid, 'buyer-1');
    assert.equal(res[0].status, 'paid');
    assert.ok(new Date(res[0].expires_at) > new Date(), 'the hold runs to a date in the future');

    // The second buyer paid for a home that is no longer available: the money must not be kept.
    await h.payment(db, 'pay-2', 'buyer-2', 'reservation', R(2));
    const led2 = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-2&select=*' }))[0];
    const out2 = await pay.applyEffects(led2, 'tx-b');
    assert.equal(out2.applied, false);
    assert.equal(out2.refund_due, true, 'the second buyer is owed a refund: ' + JSON.stringify(out2));
    const p2 = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-2&select=status,note' }))[0];
    assert.equal(p2.status, 'refund_due');

    // The first buyer's hold is untouched.
    res = await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(2)}&select=buyer_uid,status` });
    assert.deepEqual(res.map(r => [r.buyer_uid, r.status]), [['buyer-1', 'paid']]);
    l = (await db.rest('GET', 'listings', { query: `id=eq.${R(2)}&select=status` }))[0];
    assert.equal(l.status, 'reserved');

    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'after a second buyer was owed a refund');
    assert.equal(inv.ok, true, 'a fresh refund_due payment is owed money, not a violation: ' + JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('two concurrent completions of one reservation produce one reservation and one completed payment', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer');
    await h.listing(db, R(3), 'seller', 'active');
    await h.payment(db, 'pay-race', 'buyer', 'reservation', R(3));
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-race&select=*' }))[0];

    const [a, b] = await Promise.all([pay.applyEffects(led, 'tx-race'), pay.applyEffects(led, 'tx-race')]);
    assert.ok(a.applied && b.applied, 'both callers see the effect as applied, and only one wrote it');

    const res = await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(3)}&select=id` });
    assert.equal(res.length, 1, 'one reservation, not two');
    const p = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-race&select=status' }))[0];
    assert.equal(p.status, 'completed');
    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'after two concurrent completions');
    assert.equal(inv.ok, true, JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('an expired reservation gives the home back and marks the payment refund_due with its note', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer');
    await h.listing(db, R(4), 'seller', 'active');
    await h.payment(db, 'pay-x', 'buyer', 'reservation', R(4));
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-x&select=*' }))[0];
    await pay.applyEffects(led, 'tx-x');

    // The week is up: the real column, moved into the past.
    await db.rest('PATCH', 'reservations', { query: `listing_id=eq.${R(4)}`, body: { expires_at: h.iso(-864e5) } });

    const out = await jobs.expireReservations(db);
    assert.equal(out.expired, 1, JSON.stringify(out));
    assert.equal(out.ok, true);

    const l = (await db.rest('GET', 'listings', { query: `id=eq.${R(4)}&select=status` }))[0];
    assert.equal(l.status, 'active', 'the home is back on the market');
    const p = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-x&select=status,note' }))[0];
    assert.equal(p.status, 'refund_due');
    assert.match(p.note, /expired/, 'the note says why the money is owed');
    const r = (await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(4)}&select=status,resolved_at` }))[0];
    assert.equal(r.status, 'expired');
    assert.ok(r.resolved_at);

    // And a second run has nothing to do: the job is safe to repeat.
    assert.equal((await jobs.expireReservations(db)).expired, 0);

    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'after an expiry');
    assert.equal(inv.ok, true, JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('reconcileAll finishes an approved payment Pi already reports as completed', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer');
    await h.listing(db, R(5), 'seller', 'active');
    // approved eleven minutes ago: past the reconciler's ten-minute cutoff
    await h.payment(db, 'pay-old', 'buyer', 'reservation', R(5), 'approved', { created_at: h.iso(-11 * 60e3) });

    const asked = [];
    const out = await jobs.reconcileAll(db, {
      piPaymentFn: async id => { asked.push(id); return { status: { developer_completed: true }, transaction: { txid: 'tx-r' } }; }
    });
    assert.deepEqual(asked, ['pay-old'], 'the reconciler asked Pi about the old approved payment');
    assert.equal(out.applied, 1, JSON.stringify(out));
    assert.equal(out.ok, true);

    const p = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-old&select=status,txid' }))[0];
    assert.equal(p.status, 'completed');
    assert.equal(p.txid, 'tx-r');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${R(5)}&select=status` }))[0];
    assert.equal(l.status, 'reserved', 'the effect landed, so the home is held');
  } finally { await c.end(); }
});

test('the owner can confirm or release a reservation, and each decision is one atomic step', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs, reservations } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer');
    await h.listing(db, R(6), 'seller', 'active');
    await h.payment(db, 'pay-c', 'buyer', 'reservation', R(6));
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-c&select=*' }))[0];
    await pay.applyEffects(led, 'tx-c');
    const res = (await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(6)}&select=id` }))[0];

    const owner = { uid: 'seller', role: 'seller' };
    await reservations.reservationAction(db, owner, { action: 'reservation-confirm', id: res.id });

    assert.equal((await db.rest('GET', 'reservations', { query: `id=eq.${res.id}&select=status` }))[0].status, 'confirmed');
    assert.equal((await db.rest('GET', 'listings', { query: `id=eq.${R(6)}&select=status` }))[0].status, 'sold');

    // A confirmed reservation is closed: a second decision is refused rather than applied again.
    await assert.rejects(
      reservations.reservationAction(db, owner, { action: 'reservation-release', id: res.id }),
      /no longer open/
    );

    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'after a confirm');
    assert.equal(inv.ok, true, JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('the release path gives the home back and owes the buyer a refund', { skip: h.SKIP }, async () => {
  const { c, db, pay, jobs, reservations } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer');
    await h.listing(db, R(7), 'seller', 'active');
    await h.payment(db, 'pay-rel', 'buyer', 'reservation', R(7));
    const led = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-rel&select=*' }))[0];
    await pay.applyEffects(led, 'tx-rel');
    const res = (await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(7)}&select=id` }))[0];

    await reservations.reservationAction(db, { uid: 'seller', role: 'seller' }, { action: 'reservation-release', id: res.id });

    assert.equal((await db.rest('GET', 'reservations', { query: `id=eq.${res.id}&select=status` }))[0].status, 'cancelled');
    assert.equal((await db.rest('GET', 'listings', { query: `id=eq.${R(7)}&select=status` }))[0].status, 'active');
    const p = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-rel&select=status,note' }))[0];
    assert.equal(p.status, 'refund_due');
    assert.ok(p.note, 'the console says why');
  } finally { await c.end(); }
});

test('the admin stuck-payments read works: lt on a real timestamp column (the P0-1 call site)', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.listing(db, R(8), 'seller', 'active');
    await h.payment(db, 'pay-stuck', 'seller', 'reservation', R(8), 'approved', { created_at: h.iso(-2 * 3600e3) });
    await h.payment(db, 'pay-fresh', 'seller', 'reservation', R(8), 'approved', { created_at: h.iso(-60e3) });

    const cutoff = h.iso(-3600e3);
    const rows = await db.rest('GET', 'payments', {
      query: `status=eq.approved&created_at=lt.${encodeURIComponent(cutoff)}&select=pi_payment_id&order=created_at.asc`
    });
    assert.deepEqual(rows.map(r => r.pi_payment_id), ['pay-stuck'], 'only the payment older than the cutoff');
  } finally { await c.end(); }
});

test('a suspended seller\'s listings are not on offer in search', { skip: h.SKIP }, async () => {
  const { c, db, search } = await fresh();
  try {
    await h.profile(db, 'seller-ok');
    await h.profile(db, 'seller-suspended', {
      suspended_at: new Date().toISOString(), suspended_by: 'admin', suspended_note: 'suspended for the test'
    });
    await h.listing(db, R(9), 'seller-ok', 'active');
    await h.listing(db, R(10), 'seller-suspended', 'active');

    const out = JSON.stringify(await search.search({}));
    assert.ok(out.includes(R(9)), 'the ordinary listing is in the results');
    assert.ok(!out.includes(R(10)), 'the suspended seller\'s listing is not');
  } finally { await c.end(); }
});

test('all eleven invariant checks run against a real database, not just report zero', { skip: h.SKIP }, async () => {
  // The test that would have caught the fourth check: it joins listings.id (uuid) to payments.listing_ref (text), so
  // PostgreSQL refuses to plan it and the check had never run - silently a zero before P0-2, an anonymous
  // "unavailable: 1" after. Naming the checks is what makes this assertable.
  const { c, db, jobs } = await fresh();
  try {
    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'an empty database');
    assert.equal(inv.ok, true);
    assert.deepEqual(Object.keys(inv.checks).sort(), [
      'approved_older_than_1h',
      'completed_listing_fee_still_pending',
      'completed_reservation_without_reservation',
      'open_reservation_payment_not_completed',
      'paid_not_fulfilled',
      'paid_reservation_on_unreserved_listing',
      'payment_backing_more_than_one_live_reservation',
      'refund_due_older_than_7d',
      'reserved_without_one_paid_reservation',
      'suspended_user_with_active_listings',
      'unapplied_older_than_1h'
    ]);
  } finally { await c.end(); }
});

test('the same buyer can reserve the same home again after their hold expired', { skip: h.SKIP }, async () => {
  // P0-5. Before this, a table-level unique (listing_id, buyer_uid) meant a buyer whose hold expired could never
  // reserve that home again - and if applyEffects ever got such a payment it marked the listing reserved while the
  // insert conflicted, leaving a home held with no live reservation. reservations_one_live_per_listing is the guard
  // that stays.
  const { c, db, pay, jobs } = await fresh();
  try {
    await h.profile(db, 'seller');
    await h.profile(db, 'buyer');
    await h.listing(db, R(11), 'seller', 'active');
    await h.payment(db, 'pay-first', 'buyer', 'reservation', R(11));
    const first = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-first&select=*' }))[0];
    assert.deepEqual(await pay.applyEffects(first, 'tx-1'), { applied: true });

    // the week is up, and the job gives the home back
    await db.rest('PATCH', 'reservations', { query: `listing_id=eq.${R(11)}`, body: { expires_at: h.iso(-864e5) } });
    assert.equal((await jobs.expireReservations(db)).expired, 1);

    // the same buyer reserves the same home again
    await h.payment(db, 'pay-second', 'buyer', 'reservation', R(11));
    const second = (await db.rest('GET', 'payments', { query: 'pi_payment_id=eq.pay-second&select=*' }))[0];
    const out = await pay.applyEffects(second, 'tx-2');
    assert.equal(out.applied, true, 'the second reservation landed: ' + JSON.stringify(out));

    const live = await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(11)}&status=in.(paid,confirmed)&select=id,buyer_uid` });
    assert.equal(live.length, 1, 'exactly one live reservation');
    assert.equal(live[0].buyer_uid, 'buyer');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${R(11)}&select=status` }))[0];
    assert.equal(l.status, 'reserved', 'and the home is held by that one reservation');

    const all = await db.rest('GET', 'reservations', { query: `listing_id=eq.${R(11)}&select=status&order=created_at.asc` });
    assert.deepEqual(all.map(r => r.status).sort(), ['expired', 'paid'], 'the expired hold stays as history');

    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'after a re-reservation');
    assert.equal(inv.ok, true, 'no invariant is violated: ' + JSON.stringify(inv.checks));
  } finally { await c.end(); }
});

test('job staleness is computed from the run log on a real database', { skip: h.SKIP }, async () => {
  // The table and the two statements have only ever run against the fake. This is where they meet PostgreSQL: a
  // bigserial, a filtered aggregate, and a timestamptz comparison.
  const { c, db, jobs } = await fresh();
  try {
    const before = await jobs.jobStaleness(db);
    assert.equal(before.available, true, 'the job_run_log table exists and the query runs');
    assert.equal(before.jobs.expire.state, 'never', 'nothing has run yet, and the log is empty');

    await jobs.recordRun(db, 'expire', { ok: true, count: 2, source: 'cron' });
    const after = await jobs.jobStaleness(db);
    assert.equal(after.jobs.expire.state, 'ok', JSON.stringify(after.jobs.expire));
    assert.equal(after.jobs.expire.cron_runs, 1);
    assert.ok(!after.stale.includes('expire'));

    // An opportunistic run is recorded but must not make the cron look alive.
    const later = await jobs.jobStaleness(db, { now: Date.now() + 40 * 3600e3 });
    assert.equal(later.jobs.expire.state, 'overdue', '40 hours after the last cron run, expiry is overdue');
    await jobs.recordRun(db, 'expire', { ok: true, count: 0, source: 'lazy' });
    const stillOverdue = await jobs.jobStaleness(db, { now: Date.now() + 40 * 3600e3 });
    assert.equal(stillOverdue.jobs.expire.state, 'overdue', 'and a page-load run does not reset it');
  } finally { await c.end(); }
});

test('T6: a payment recorded as paid that bought nothing is detected, and nothing is repaired', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    // A completed payment with no reservation and no published listing: the money is gone and nothing came of it.
    await h.profile(db, 'buyer-t6');
    const pid = 't6-pay-0001';
    await c.query(
      `insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
       values ($1, 'buyer-t6', 5, 'completed', 'reservation', $2, now())`,
      [pid, h.UUID(900)]
    );
    const before = (await c.query('select status, note from payments where pi_payment_id = $1', [pid])).rows[0];

    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.checks.paid_not_fulfilled.count >= 1, true, JSON.stringify(inv.checks.paid_not_fulfilled));
    assert.ok(inv.checks.paid_not_fulfilled.ids.includes(pid), 'and it names the payment');

    // Detection only: the row is exactly as it was, and no reservation appeared.
    const after = (await c.query('select status, note from payments where pi_payment_id = $1', [pid])).rows[0];
    assert.deepEqual(after, before, 'the check did not repair, refund or relabel anything');
    const res = await c.query('select count(*)::int as n from reservations where payment_id = $1', [pid]);
    assert.equal(res.rows[0].n, 0, 'and it did not invent the missing half');
  } finally { await c.end(); }
});

test('N4: an unapplied payment older than an hour is counted by its own check, a fresh one is not, and the incident is raised', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'buyer-n4');
    // Pi completed the payment and this server could not apply it: money taken, nothing given, a human owes a decision.
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('n4-old', 'buyer-n4', 5, 'unapplied', 'reservation', $1, now() - interval '2 hours')`, [h.UUID(970)]);
    // Seconds old: this may still be the retry in progress, so the check does not call it a fault yet.
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('n4-fresh', 'buyer-n4', 5, 'unapplied', 'reservation', $1, now())`, [h.UUID(971)]);

    const inv = await jobs.checkInvariants(db);
    expectAllChecksRan(inv, 'N4');
    assert.equal(inv.checks.unapplied_older_than_1h.count, 1, JSON.stringify(inv.checks.unapplied_older_than_1h));
    assert.ok(inv.checks.unapplied_older_than_1h.ids.includes('n4-old'), 'the payment sitting there is named');
    assert.equal(inv.checks.unapplied_older_than_1h.ids.includes('n4-fresh'), false, 'the one just written is not');

    // And the wiring: a failing check raises an incident, which is how the owner ever sees it.
    const incidents = require('../../api/_incidents');
    const sync = await incidents.sync(db, { invariants: inv });
    assert.ok(sync.raised.includes('invariant:unapplied_older_than_1h'), JSON.stringify(sync));
    const open = await incidents.openIncidents(db);
    const row = open.items.find(i => i.kind === 'invariant' && i.subject === 'unapplied_older_than_1h');
    assert.ok(row, 'the incident is on the list the console reads');

    // Detection only: the row is exactly as it was.
    const after = (await c.query('select status from payments where pi_payment_id = $1', ['n4-old'])).rows[0];
    assert.equal(after.status, 'unapplied', 'the check did not retry, refund or relabel it');
  } finally { await c.end(); }
});

test('N2/N3: listing fee on active, reserved, sold, hidden, flagged, deleted - 6 fees, 6 listings, 0 unfulfilled', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'seller-n2');
    for (const [i, status] of ['active', 'reserved', 'sold', 'hidden', 'flagged', 'deleted'].entries()) {
      const lid = h.UUID(920 + i);
      await h.listing(db, lid, 'seller-n2', 'active');
      await c.query('update listings set status = $2 where id = $1', [lid, status]);
      await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                     values ($1, 'seller-n2', 1, 'completed', 'listing_fee', $2, now())`, ['n2-' + status, lid]);
    }
    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.checks.paid_not_fulfilled.count, 0, 'six listings exist, so six fees bought something: '
      + JSON.stringify(inv.checks.paid_not_fulfilled));
  } finally { await c.end(); }
});

test('N2/N3: listing fee on a pending_payment listing - 1 named by the pending check, 0 unfulfilled', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'seller-n3');
    const lid = h.UUID(930);
    await h.listing(db, lid, 'seller-n3', 'pending_payment');
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('n3-pending', 'seller-n3', 1, 'completed', 'listing_fee', $1, now())`, [lid]);
    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.checks.completed_listing_fee_still_pending.count, 1, 'the check that owns this state names it');
    assert.equal(inv.checks.paid_not_fulfilled.count, 0, 'and it is not also "paid for nothing"');
  } finally { await c.end(); }
});

test('N2/N3: reservation paid 0, confirmed 0, expired 1, cancelled 1, missing 1, plus a missing listing 1 = 4 unfulfilled', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'buyer-n3');
    // a fee whose listing does not exist: the money bought nothing
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('n3-missing', 'buyer-n3', 1, 'completed', 'listing_fee', $1, now())`, [h.UUID(940)]);
    // reservation payments: paid and confirmed stand, expired and cancelled do not, a missing row does not
    for (const [i, st] of ['paid', 'confirmed', 'expired', 'cancelled'].entries()) {
      const lid = h.UUID(950 + i);
      await h.listing(db, lid, 'buyer-n3', 'active');
      const pid = 'n3-res-' + st;
      await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                     values ($1, 'buyer-n3', 5, 'completed', 'reservation', $2, now())`, [pid, lid]);
      await c.query(`insert into reservations (listing_id, buyer_uid, payment_id, status, expires_at)
                     values ($1, 'buyer-n3', $2, $3, now() + interval '1 day')`, [lid, pid, st]);
    }
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('n3-res-none', 'buyer-n3', 5, 'completed', 'reservation', $1, now())`, [h.UUID(960)]);

    const inv = await jobs.checkInvariants(db);
    // n3-missing, n3-res-expired, n3-res-cancelled, n3-res-none = 4
    if (inv.checks.paid_not_fulfilled.count !== 4) {
      // Self-diagnosing: when this disagrees between machines, the message says exactly what the database holds.
      const rows = (await c.query(`select p.pi_payment_id, p.kind, p.status, r.status as res_status
                                     from payments p left join reservations r on r.payment_id = p.pi_payment_id
                                    where p.uid = 'buyer-n3' order by 1`)).rows;
      assert.equal(inv.checks.paid_not_fulfilled.count, 4, JSON.stringify(inv.checks.paid_not_fulfilled) + ' rows=' + JSON.stringify(rows));
    }
    for (const id of ['n3-missing', 'n3-res-expired', 'n3-res-cancelled', 'n3-res-none']) {
      assert.ok(inv.checks.paid_not_fulfilled.ids.includes(id), id + ' is named');
    }
    for (const id of ['n3-res-paid', 'n3-res-confirmed']) {
      assert.equal(inv.checks.paid_not_fulfilled.ids.includes(id), false, id + ' bought a live reservation');
    }
  } finally { await c.end(); }
});
