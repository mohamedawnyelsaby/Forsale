// The cross-surface contract: for each database state, the beacon's answer and the console's payload must tell the same
// story. D1, D2, D5 and D7 were all this one test failing - two surfaces computing the same fact from different sources,
// each free to drift.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-cross-surface';

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  return { c, ...h.app() };
}

function res() {
  return { c: 200, body: null, headers: {}, status(code) { this.c = code; return this; }, json(j) { this.body = j; return this; }, setHeader(k, v) { this.headers[k] = v; } };
}
async function beacon() {
  const { issue } = require('../../api/_session.js');
  const health = require('../../api/health.js');
  const r = res();
  await health({ method: 'GET', url: '/api/health', query: { beacon: '1', nonce: 'x' }, headers: { authorization: 'Bearer ' + issue({ uid: 'u-owner', username: 'owner' }) } }, r);
  return r;
}

test('a healthy database: both surfaces say the money is checked', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    await h.profile(db, 'u-owner', { role: 'admin' });
    // A healthy database has a cron that has run: without a cron row every job is 'never' and the bar is rightly red,
    // so a test that expects green has to write the evidence a real deployment would have.
    for (const job of ['expire', 'reconcile', 'invariants', 'alert']) {
      await c.query("insert into job_run_log (job, ran_at, source, ok, count) values ($1, now(), 'cron', true, 1)", [job]);
    }
    const b = await beacon();
    const a = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.equal(b.body.checks.invariants, 'ok', JSON.stringify(b.body.checks));
    assert.equal(a.invariants.unavailable, 0);
    assert.deepEqual(a.unreadable, [], 'nothing was unreadable');
    assert.equal(b.body.ok, true);
    // The money itself, not just the verdict: every one of the eleven checks ran and every count is zero. "ok: true with
    // every count at zero" looked exactly like "the checks are fine" once before, when a check had never executed.
    assert.equal(a.invariants.total, 0, JSON.stringify(a.invariants.checks));
    assert.equal(Object.keys(a.invariants.checks).length, 11, 'all eleven checks are reported, none dropped');
    for (const [name, chk] of Object.entries(a.invariants.checks)) assert.equal(chk.count, 0, name + ' is clean');
    // And the job dates: the console names the instant the run log holds, and its state is the one the bar reads.
    for (const name of Object.keys(a.jobs.jobs)) {
      assert.equal(a.jobs.jobs[name].state, 'ok', name + ': ' + JSON.stringify(a.jobs.jobs[name]));
      assert.ok(a.jobs.jobs[name].last_cron_at, name + ' names when it last ran, from the log and not from job_runs');
    }
    assert.equal(b.body.checks.jobs, 'ok');
  } finally { await c.end(); }
});

test('the money table cannot be read: both surfaces refuse to claim it is fine', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    await h.profile(db, 'u-owner', { role: 'admin' });
    // the owner's rule: a check that cannot run must never count as passing
    await c.query('alter table payments rename to payments_hidden');
    const b = await beacon();
    const a = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.equal(b.body.checks.invariants, 'unknown', 'the bar does not claim the money is fine: ' + JSON.stringify(b.body.checks));
    assert.ok(a.invariants.unavailable > 0, 'the console knows checks did not run: ' + JSON.stringify(a.invariants));
    assert.ok(a.invariants.unavailable_checks.length > 0, 'and which ones');
    assert.equal(a.payments_by_status, null, 'a count that could not be read is not zero');
    assert.ok(a.unreadable.includes('payments'));
    assert.equal(b.body.ok, false);
  } finally { await c.end(); }
});

test('the run log cannot be read: both surfaces say the job state is unknown', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    await h.profile(db, 'u-owner', { role: 'admin' });
    await c.query('drop table job_run_log');
    const b = await beacon();
    const a = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.equal(b.body.checks.jobs, 'unknown', JSON.stringify(b.body.checks));
    assert.equal(b.body.jobs_reason, 'unreadable');
    assert.equal(a.jobs.staleness_available, false, 'the console knows the computation did not happen');
    for (const name of Object.keys(a.jobs.jobs)) assert.notEqual(a.jobs.jobs[name].state, 'ok', name + ' is not ok');
    assert.equal(b.body.ok, false);
  } finally { await c.end(); }
});

test('the beacon heartbeat: no beacon has ever run is said plainly, and after one runs both name the same instant', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    await h.profile(db, 'u-owner', { role: 'admin' });
    for (const job of ['expire', 'reconcile', 'invariants', 'alert']) {
      await c.query("insert into job_run_log (job, ran_at, source, ok, count) values ($1, now(), 'cron', true, 1)", [job]);
    }
    // Before any beacon call: nothing has ever run. The console must say nothing, not "just now" - an empty incident
    // list with a fresh timestamp reads as "all quiet a moment ago", which is the opposite of what is true.
    const before = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.equal(before.incidents.last_beacon_at, null, 'no beacon has run, so there is no instant to show: ' + JSON.stringify(before.incidents));

    const b = await beacon();
    assert.equal(b.c, 200, JSON.stringify(b.body));

    const after = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.ok(after.incidents.last_beacon_at, 'the beacon recorded its run and the console reads it');
    const drift = Math.abs(new Date(after.incidents.last_beacon_at).getTime() - new Date(b.body.checked_at).getTime());
    assert.ok(drift < 10000, 'both surfaces name the same run, not two different clocks: ' + drift + 'ms apart');
  } finally { await c.end(); }
});

test('a failing check is one incident on both surfaces, and it closes on both when the money is right again', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    await h.profile(db, 'u-owner', { role: 'admin' });
    await h.profile(db, 'buyer-cs');
    for (const job of ['expire', 'reconcile', 'invariants', 'alert']) {
      await c.query("insert into job_run_log (job, ran_at, source, ok, count) values ($1, now(), 'cron', true, 1)", [job]);
    }
    // A completed reservation payment with no reservation: the money is gone and the home was never held.
    await h.listing(db, h.UUID(980), 'buyer-cs', 'active');
    await c.query(`insert into payments (pi_payment_id, uid, amount, status, kind, listing_ref, created_at)
                   values ('cs-pay', 'buyer-cs', 5, 'completed', 'reservation', $1, now())`, [h.UUID(980)]);

    const b = await beacon();
    assert.equal(b.body.checks.invariants, 'fail', JSON.stringify(b.body.checks));
    assert.ok(b.body.incidents && b.body.incidents.raised >= 1, 'the beacon records what it found: ' + JSON.stringify(b.body.incidents));
    const a = await admin.adminOverview(db, { uid: 'u-owner' });
    const listed = a.incidents.items.find(i => i.kind === 'invariant' && i.subject === 'paid_not_fulfilled');
    assert.ok(listed, 'the console lists the same incident the beacon raised: ' + JSON.stringify(a.incidents.items));

    // The money is put right by hand, the way a human would: the reservation row the payment should have landed.
    await c.query("update listings set status = 'reserved' where id = $1", [h.UUID(980)]);
    await c.query(`insert into reservations (listing_id, buyer_uid, payment_id, status, expires_at)
                   values ($1, 'buyer-cs', 'cs-pay', 'paid', now() + interval '1 day')`, [h.UUID(980)]);

    const b2 = await beacon();
    assert.equal(b2.body.checks.invariants, 'ok', JSON.stringify(b2.body.checks));
    assert.ok(b2.body.incidents && b2.body.incidents.resolved >= 1, 'the beacon closes what it can no longer find: ' + JSON.stringify(b2.body.incidents));
    const a2 = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.equal(a2.incidents.items.some(i => i.subject === 'paid_not_fulfilled'), false, 'and the console list closes with it');
  } finally { await c.end(); }
});

test('a late job: both surfaces call it late, and the console names the date the log holds', { skip: h.SKIP }, async () => {
  const { c, db, admin } = await fresh();
  try {
    await h.profile(db, 'u-owner', { role: 'admin' });
    const ran = (await c.query("insert into job_run_log (job, ran_at, source, ok, count) values ('expire', now() - interval '40 hours', 'cron', true, 1) returning ran_at")).rows[0].ran_at;
    for (const job of ['reconcile', 'invariants', 'alert']) {
      await c.query("insert into job_run_log (job, ran_at, source, ok, count) values ($1, now(), 'cron', true, 1)", [job]);
    }
    const b = await beacon();
    assert.equal(b.body.checks.jobs, 'fail', JSON.stringify(b.body.checks));
    const a = await admin.adminOverview(db, { uid: 'u-owner' });
    assert.equal(a.jobs.jobs.expire.state, 'overdue', JSON.stringify(a.jobs.jobs.expire));
    assert.ok(a.jobs.stale.includes('expire'), 'and it is named as stale');
    assert.equal(new Date(a.jobs.jobs.expire.last_cron_at).getTime(), new Date(ran).getTime(), 'the date is the one the log holds, not the time of the read');
  } finally { await c.end(); }
});
