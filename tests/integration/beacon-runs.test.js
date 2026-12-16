// The beacon's heartbeat: an empty incident list has to have an age, and the heartbeat must never be mistaken for a job.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  return { c, ...h.app() };
}

test('the heartbeat writes once per window and reports when a page last got an answer', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    const t0 = new Date('2026-12-16T10:00:00Z');
    for (const m of [0, 1, 4]) await jobs.recordBeacon(db, { now: new Date(t0.getTime() + m * 60e3) });
    const rows = (await c.query('select count(*)::int as n from beacon_runs')).rows[0].n;
    assert.equal(rows, 1, 'three answers inside five minutes are one heartbeat');
    assert.equal(new Date(await jobs.lastBeaconAt(db)).toISOString(), t0.toISOString());

    await jobs.recordBeacon(db, { now: new Date(t0.getTime() + 6 * 60e3) });
    assert.equal((await c.query('select count(*)::int as n from beacon_runs')).rows[0].n, 2, 'past the window it records again');
  } finally { await c.end(); }
});

test('a heartbeat cannot be mistaken for a job run', { skip: h.SKIP }, async () => {
  const { c, db, jobs } = await fresh();
  try {
    await jobs.recordBeacon(db, { now: new Date() });
    const st = await jobs.jobStaleness(db);
    for (const name of jobs.JOBS) assert.equal(st.jobs[name].state, 'never', name + ' reads as never run: a beacon is not a cron');
    assert.equal((await c.query('select count(*)::int as n from job_run_log')).rows[0].n, 0, 'and nothing reached the job log');
  } finally { await c.end(); }
});
