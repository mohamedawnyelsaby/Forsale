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
