// T2: incidents, against a real PostgreSQL. One row per thing that is wrong, not one row per time it was noticed -
// the unique key is what makes that true, so most of these tests are about the key and the transitions it guards.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  return { c, ...h.app(), incidents: require('../../api/_incidents.js') };
}

test('two raises produce one row with a count of two, not two rows', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    const first = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    assert.equal(first.state, 'open');
    assert.equal(Number(first.raised_count), 1);

    const second = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire', note: 'still overdue' });
    assert.equal(Number(second.raised_count), 2, 'a repeat bumps the counter');

    const rows = await db.raw('select * from incidents');
    assert.equal(rows.length, 1, 'one row, because of the unique key');
    assert.equal(rows[0].note, 'still overdue', 'and the latest note is kept');
  } finally { await c.end(); }
});

test('acknowledging never resolves: the incident is still wrong', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    const acked = await incidents.acknowledge(db, { kind: 'job_overdue', subject: 'expire', by: 'owner' });
    assert.equal(acked.state, 'acknowledged');
    assert.equal(acked.acknowledged_by, 'owner');
    assert.equal(acked.resolved_at, null, 'acknowledging does not set resolved_at');

    const open = await incidents.openIncidents(db);
    // The list is {items, truncated}, not a bare array: a list cut at the limit with no word about it reads as
    // "that is all of them". This shape is asserted here because a real database is where a wrong shape is invisible.
    assert.ok(Array.isArray(open.items), 'openIncidents answers {items, truncated}');
    assert.equal(typeof open.truncated, 'boolean');
    assert.equal(open.items.length, 1, 'it is still on the list of things that are wrong');

    // and a repeat while acknowledged does not quietly resolve it either
    const again = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    assert.equal(again.state, 'acknowledged');
    assert.equal(Number(again.raised_count), 2);
  } finally { await c.end(); }
});

test('only a passing check resolves, and a failing check reopens the row at once - G1', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    const resolved = await incidents.resolve(db, { kind: 'job_overdue', subject: 'expire' });
    assert.equal(resolved.state, 'resolved');
    assert.ok(resolved.resolved_at);
    assert.ok(resolved.rearm_after, 'a re-arm time is set when it resolves');
    assert.equal((await incidents.openIncidents(db)).items.length, 0, 'a resolved incident is not on the list');

    // The sequence the review found: fail, resolve, fail again inside the 6h re-arm window. The check is failing NOW,
    // so the row must be open NOW. It used to stay resolved, which left the bar red with an empty incident list.
    const soon = new Date(Date.now() + 60e3).toISOString();
    const early = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire', now: soon });
    assert.equal(early.state, 'open', 'a currently failing check is open, inside the re-arm window or not');
    assert.equal(early.resolved_at, null);
    assert.equal(Number(early.raised_count), 2);
    const listed = await incidents.openIncidents(db);
    assert.equal(listed.items.length, 1, 'and the console can see it while the bar is red');

    // And it stays open past the window, with the count still bumping: the window is about notification, not truth.
    const later = new Date(Date.now() + 7 * 3600e3).toISOString();
    const reopened = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire', now: later });
    assert.equal(reopened.state, 'open');
    assert.equal(reopened.resolved_at, null);
    assert.equal(Number(reopened.raised_count), 3);
  } finally { await c.end(); }
});

test('two different subjects are two incidents, and the same kind can be open twice', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    await incidents.raise(db, { kind: 'job_overdue', subject: 'reconcile' });
    const open = await incidents.openIncidents(db);
    assert.equal(open.items.length, 2);
    assert.deepEqual(open.items.map(i => i.subject).sort(), ['expire', 'reconcile']);
  } finally { await c.end(); }
});

test('the truncation flag is real: eleven open incidents, a limit of ten, and the list says it is cut', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    for (let i = 0; i < 11; i++) await incidents.raise(db, { kind: 'job_overdue', subject: 'job-' + i });
    const cut = await incidents.openIncidents(db, { limit: 10 });
    assert.equal(cut.items.length, 10);
    assert.equal(cut.truncated, true, 'a list cut at the limit says so');
    const full = await incidents.openIncidents(db, { limit: 50 });
    assert.equal(full.items.length, 11);
    assert.equal(full.truncated, false);
  } finally { await c.end(); }
});

test('a long subject is one incident per distinct string, and an empty subject is refused', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    const head = 'job_overdue:' + 'z'.repeat(300);
    await incidents.raise(db, { kind: 'job_overdue', subject: head + '-a' });
    await incidents.raise(db, { kind: 'job_overdue', subject: head + '-b' });
    const open = await incidents.openIncidents(db);
    assert.equal(open.items.length, 2, 'two problems that share a 300-character prefix are still two rows');
    // the same subject twice is still one row, bumped - the key is stable across raises
    await incidents.raise(db, { kind: 'job_overdue', subject: head + '-a' });
    const again = await incidents.openIncidents(db);
    assert.equal(again.items.length, 2);
    assert.equal(again.items.find(i => i.subject.endsWith(incidents.subjectKey(head + '-a').slice(-17))).raised_count >= 2, true);
    await assert.rejects(() => incidents.raise(db, { kind: 'job_overdue', subject: '   ' }), TypeError);
  } finally { await c.end(); }
});

test('G1 end to end: a check that fails, resolves and fails again is open in the console, not empty', { skip: h.SKIP }, async () => {
  // The exact sequence from the review, against the real sync() and the real openIncidents(): the bar is red, and the
  // console must not say there is no incident - nor blame the beacon for not running when it is running fine.
  const { c, db, incidents } = await fresh();
  try {
    const fail = { available: true, stale: ['expire'], grace: [], never_ran: [], jobs: { expire: { state: 'failed' }, reconcile: { state: 'ok' } } };
    await incidents.sync(db, { staleness: fail });
    assert.equal((await incidents.openIncidents(db)).items.length, 1, 'the first failure is an incident');

    // the check passes: resolved
    await incidents.sync(db, { staleness: { ...fail, stale: [], jobs: { expire: { state: 'ok' }, reconcile: { state: 'ok' } } } });
    assert.equal((await incidents.openIncidents(db)).items.length, 0, 'a passing check closes it');

    // and it fails again five minutes later, well inside the six-hour re-arm window
    await incidents.sync(db, { staleness: fail });
    const open = await incidents.openIncidents(db);
    assert.equal(open.items.length, 1, 'a failing check is open again at once, and the console is not empty');
    assert.equal(open.items[0].state, 'open');
    assert.equal(open.items[0].subject, 'expire');
  } finally { await c.end(); }
});

test('T6: the daily scan records a paid-but-unfulfilled payment as an incident, and repairs nothing', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'buyer-t6b');
    const pid = 't6-pay-0002';
    // A legacy row: completed, and nothing behind it. The payment path cannot produce this any more, which is exactly
    // why the record comes from the scan rather than from a hook in the money path.
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ($1, 'buyer-t6b', 5, 'completed', 'reservation', $2, now())`, [pid, h.UUID(901)]);
    const before = (await c.query('select status, note from payments where pi_payment_id = $1', [pid])).rows[0];

    const inv = await jobs.checkInvariants(db);
    assert.equal(inv.checks.paid_not_fulfilled.count >= 1, true, 'the invariant sees it: ' + JSON.stringify(inv.checks.paid_not_fulfilled));
    // Through the daily run, not the function: the wiring is what must be proved, not just the function.
    // Through the daily run, not the function: the wiring is what must be proved.
    const run = await jobs.runDaily(db);
    assert.equal(run.paid_not_fulfilled.raised >= 1, true, 'the run recorded it: ' + JSON.stringify(run.paid_not_fulfilled)
      + ' inv=' + JSON.stringify(run.invariants && run.invariants.checks && run.invariants.checks.paid_not_fulfilled)
      + ' err=' + JSON.stringify(run.invariants && run.invariants.error));

    const open = await require('../../api/_incidents.js').openIncidents(db);
    const mine = open.items.find(i => i.kind === 'paid_not_fulfilled' && i.subject === pid);
    assert.ok(mine, 'the payment is a named incident: ' + JSON.stringify(open.items));
    assert.equal(mine.state, 'open');

    const after = (await c.query('select status, note from payments where pi_payment_id = $1', [pid])).rows[0];
    assert.deepEqual(after, before, 'and nothing was repaired, refunded or relabelled');
  } finally { await c.end(); }
});

test('T6: an incidents table that cannot be written does not fail the daily scan', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'buyer-t6c');
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('t6-pay-0003', 'buyer-t6c', 5, 'completed', 'reservation', $1, now())`, [h.UUID(902)]);
    const inv = await jobs.checkInvariants(db);
    // the record cannot be written: the invariant still reported it, and the run must not fail because of it
    await c.query('alter table incidents rename to incidents_hidden');
    const out = await jobs.raisePaidNotFulfilled(db, inv);
    assert.equal(out.failed >= 1, true, JSON.stringify(out));
    assert.equal(out.raised, 0);
    const still = (await c.query("select status from payments where pi_payment_id = 't6-pay-0003'")).rows[0];
    assert.equal(still.status, 'completed', 'the money is untouched by a record that could not be written');
  } finally { await c.end(); }
});

test('one payment that backs two live reservations is counted directly, not by accident', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await h.profile(db, 'buyer-11a');
    await h.profile(db, 'seller-11a', { account_role: 'seller' });
    const pay = 't11-pay-0001';
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, created_at)
                   values ($1, 'buyer-11a', 5, 'completed', 'reservation', now())`, [pay]);
    const l1 = h.UUID(1101), l2 = h.UUID(1102);
    await h.listing(db, l1, 'seller-11a', 'reserved');
    await h.listing(db, l2, 'seller-11a', 'reserved');
    const insert = (listing) => c.query(`insert into reservations (listing_id, buyer_uid, payment_id, status, expires_at)
                                          values ($1, 'buyer-11a', $2, 'paid', now() + interval '1 day')`, [listing, pay]);
    await insert(l1);
    const one = await jobs.checkInvariants(db);
    assert.equal(one.checks.payment_backing_more_than_one_live_reservation.count, 0, 'one home, one payment: nothing to report');
    // A second live reservation on the same payment, on a second listing. Every other check accepts this pair: the
    // payment is completed, both listings are reserved, both reservations have a payment. Only this count sees it.
    // The unique index stops it being created here, so it is dropped first: the rows this check exists for are the
    // ones a database predating the index can already hold.
    await c.query('drop index if exists reservations_one_payment');
    await insert(l2);
    const two = await jobs.checkInvariants(db);
    assert.equal(two.checks.payment_backing_more_than_one_live_reservation.count, 1,
      'the double is named: ' + JSON.stringify(two.checks.payment_backing_more_than_one_live_reservation));
    assert.equal(two.ok, false, 'and the run is not green');
  } finally { await c.end(); }
});
