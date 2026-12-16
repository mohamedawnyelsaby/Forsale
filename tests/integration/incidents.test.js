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

test('only a passing check resolves, and a resolved incident reopens after the re-arm window', { skip: h.SKIP }, async () => {
  const { c, db, incidents } = await fresh();
  try {
    await incidents.raise(db, { kind: 'job_overdue', subject: 'expire' });
    const resolved = await incidents.resolve(db, { kind: 'job_overdue', subject: 'expire' });
    assert.equal(resolved.state, 'resolved');
    assert.ok(resolved.resolved_at);
    assert.ok(resolved.rearm_after, 'a re-arm time is set when it resolves');
    assert.equal((await incidents.openIncidents(db)).items.length, 0, 'a resolved incident is not on the list');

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
