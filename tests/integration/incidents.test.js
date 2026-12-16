// T2: incidents, against a real PostgreSQL. One row per thing that is wrong, not one row per time it was noticed -
// the unique key is what makes that true, so most of these tests are about the key and the transitions it guards.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

async function fresh() {
  const c = await h.client();
  await h.reset(c);
  await h.applySchema(c);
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
    assert.equal(open.length, 1, 'it is still on the list of things that are wrong');

    // and a repeat while acknowledged does not quietly resolve it either
    const again = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    assert.equal(again.state, 'acknowledged');
    assert.equal(Number(again.raised_count), 2);
  } finally { await c.end(); }
});

test('only a passing check resolves, and a resolved incident reopens after the re-arm window', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    const resolved = await incidents.resolve(db, { kind: 'job_overdue', subject: 'expire' });
    assert.equal(resolved.state, 'resolved');
    assert.ok(resolved.resolved_at);
    assert.ok(resolved.rearm_after, 'a re-arm time is set when it resolves');
    assert.equal((await incidents.openIncidents(db)).length, 0, 'a resolved incident is not on the list');

    // Before the re-arm window: a repeat bumps the count but stays resolved, so a flapping check does not flicker.
    const soon = new Date(Date.now() + 60e3).toISOString();
    const early = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire', now: soon });
    assert.equal(early.state, 'resolved', 'still inside the re-arm window');
    assert.equal(Number(early.raised_count), 2);

    // After it: the same raise opens it again, with no acknowledgement left over from the last time.
    const later = new Date(Date.now() + 7 * 3600e3).toISOString();
    const reopened = await incidents.raise(db, { kind: 'job_overdue', subject: 'expire', now: later });
    assert.equal(reopened.state, 'open', 'past the re-arm window it is a live incident again');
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
    assert.equal(open.length, 2);
    assert.deepEqual(open.map(i => i.subject).sort(), ['expire', 'reconcile']);
  } finally { await c.end(); }
});
