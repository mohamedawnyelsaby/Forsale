// R4: a beacon call must not change the connection it borrowed.
//
// The bug was two pool.query calls - `set statement_timeout = 2000` and a later `reset` - so with two overlapping
// invocations the set and the reset landed on different connections and one connection kept 2s for the rest of its
// life. The next thing to run on it was cut: an invariant check, runDaily, or the console overview.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-for-the-beacon';

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  const app = h.app();
  // The beacon answers only the owner now, so a test that calls it has to be the owner: the profile is what the route
  // checks, not the session alone.
  await h.profile(app.db, 'u-owner', { role: 'admin' });
  return { c, ...app };
}
const res = () => ({
  c: 200, body: null, headers: {},
  status(code) { this.c = code; return this; },
  json(j) { this.body = j; return this; },
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; }
});
function beacon() {
  const { issue } = require('../../api/_session.js');
  const health = require('../../api/health.js');
  const r = res();
  const req = { method: 'GET', url: '/api/health', query: { beacon: '1', nonce: 'n-int' }, headers: { authorization: 'Bearer ' + issue({ uid: 'u-owner', username: 'owner' }) } };
  return health(req, r).then(() => r);
}

test('a beacon call leaves every pooled connection with its own statement timeout', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    // Three at once: this is what makes the set and the reset land on different connections in the old code.
    const answers = await Promise.all([beacon(), beacon(), beacon()]);
    for (const r of answers) assert.equal(r.body && r.body.checks && r.body.checks.db, 'ok', JSON.stringify(r.body));

    const seen = [];
    for (let i = 0; i < 3; i++) {
      const row = (await db.raw('show statement_timeout'))[0];
      seen.push(String(row.statement_timeout || Object.values(row)[0]));
    }
    assert.equal(seen.every(v => v !== '2s' && v !== '2000ms'), true, 'no connection was left holding the beacon timeout: ' + seen.join(', '));
  } finally { await c.end(); }
});

test('a slow query in flight is not cut short by a beacon call', { skip: h.SKIP }, async () => {
  const { c, db } = await fresh();
  try {
    // Longer than the beacon's own 2s timeout, on the same pool.
    const slow = db.raw('select pg_sleep(3) as ok');
    await new Promise(r => setTimeout(r, 200));
    const r = await beacon();
    assert.equal(r.body.checks.db, 'ok', JSON.stringify(r.body));
    const done = await slow;   // must resolve: a 57014 here is the bug
    assert.ok(done && done.length === 1, 'the unrelated query completed');
  } finally { await c.end(); }
});
