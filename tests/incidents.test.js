// Finding 1: the incidents module has to be a mechanism, not a library. A check that fails raises, a check that
// passes resolves, and the console lists what is open - or the table is a diary nobody writes to.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-incidents';

const incidents = require('../api/_incidents.js');
const { issue } = require('../api/_session.js');

const DAY = 24 * 3600e3;

/* ---------- sync: the wiring itself ---------- */
function rec() {
  const calls = [];
  const raw = async (sql, params) => {
    calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
    return [{ kind: (params || [])[0], subject: (params || [])[1], state: 'open', raised_count: 1 }];
  };
  return { calls, raw, rest: async () => [] };
}

test('a failing job raises an incident, a passing job resolves one', async () => {
  const db = rec();
  const out = await incidents.sync(db, {
    staleness: { available: true, jobs: { expire: { state: 'failed' }, reconcile: { state: 'ok' }, settle: { state: 'grace' } } }
  });
  const inserts = db.calls.filter(c => /^insert into incidents/.test(c.sql));
  const updates = db.calls.filter(c => /^update incidents set state = 'resolved'/.test(c.sql));
  assert.deepEqual(out.raised, ['job:expire'], 'the failing job is raised');
  assert.deepEqual(out.resolved, ['job:reconcile'], 'the passing one is resolved');
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0].params.slice(0, 2), ['job', 'expire']);
  // grace is late and known, not a fault yet: it neither raises nor resolves
  assert.ok(!out.raised.includes('job:settle') && !out.resolved.includes('job:settle'));
});

test('an invariant that does not hold is raised by name, and a zero count resolves it', async () => {
  const db = rec();
  const out = await incidents.sync(db, {
    invariants: { ok: false, total: 3, unavailable: 0, checks: { reserved_without_one_paid_reservation: { count: 3, ids: [] }, orphan_payment: { count: 0, ids: [] } } }
  });
  assert.ok(out.raised.includes('invariant:reserved_without_one_paid_reservation'), out.raised.join(','));
  assert.ok(out.resolved.includes('invariant:orphan_payment'));
});

test('an invariant that could not be checked resolves nothing', async () => {
  const db = rec();
  const out = await incidents.sync(db, {
    invariants: { ok: false, total: 0, unavailable: 2, unavailable_checks: ['a', 'b'], checks: { orphan_payment: { count: 0, ids: [] } } }
  });
  assert.ok(out.raised.includes('invariant:unavailable'), 'the inability to check is itself the incident');
  assert.deepEqual(out.resolved, [], 'and it is not evidence that anything got better');
});

test('a missing incidents table does not throw, and does not pretend to have worked', async () => {
  const db = { raw: async () => { throw new Error('relation "incidents" does not exist'); }, rest: async () => [] };
  const out = await incidents.sync(db, { staleness: { available: true, jobs: { expire: { state: 'failed' } } } });
  assert.equal(out.failed, 1);
  assert.deepEqual(out.raised, [], 'nothing was recorded, and it says so');
});

test('the open list says when it is cut short', async () => {
  const many = n => ({ raw: async () => Array.from({ length: n }, (_, i) => ({ kind: 'job', subject: 'j' + i, state: 'open', raised_count: 1 })), rest: async () => [] });
  const full = await incidents.openIncidents(many(5), { limit: 10 });
  assert.equal(full.items.length, 5);
  assert.equal(full.truncated, false);
  const cut = await incidents.openIncidents(many(11), { limit: 10 });
  assert.equal(cut.items.length, 10);
  assert.equal(cut.truncated, true, 'a list cut at the limit with no word about it reads as "that is all of them"');
});

test('every kind of incident is in the registry, with what a human does about it', () => {
  for (const kind of ['job', 'invariant', 'paid_not_fulfilled']) {
    assert.equal(typeof incidents.KINDS[kind], 'string', kind);
    assert.ok(incidents.KINDS[kind].length > 10);
  }
});

/* ---------- the beacon is where it is wired ---------- */
function fakeDb({ rows = [], invariantsBroken = false } = {}) {
  const tables = { profiles: [{ pi_uid: 'u-owner', username: 'owner', role: 'admin' }], listings: [], reservations: [], payments: [] };
  const raw = async (sql) => {
    const q = String(sql).replace(/\s+/g, ' ');
    if (/^\s*(set|reset) /i.test(q)) return [];
    if (/select 1 as ok/.test(q)) return [{ ok: 1 }];
    if (/from job_run_log/.test(q) && /min\(ran_at\)/.test(q)) return [{ first_at: new Date(Date.now() - 30 * DAY).toISOString() }];
    if (/from job_run_log/.test(q)) return rows;
    if (/from job_runs/.test(q)) return [];
    if (/count\(\*\)/.test(q)) return [{ n: invariantsBroken ? 2 : 0, ids: ['x'] }];
    return [];
  };
  // db.ping is the real module's "connection and schema answer" probe: two statements through the runner it is given
  const ping = async (runner = raw) => { await runner('select 1'); await runner('select 1 from "listings" limit 1'); return true; };
  return { configured: () => true, rest: async (m, t) => tables[t] || [], raw, tx: async fn => fn({ raw, rest: async () => [] }), ping, tables };
}

function loadHealth(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/health.js', '../api/_jobs.js']) delete require.cache[require.resolve(m)];
  return require('../api/health.js');
}
const res = () => ({ c: 200, body: null, headers: {}, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; } });

test('the beacon records an incident for the check that failed, through the real handler', async () => {
  // A cron that last ran four days ago, and last succeeded then: the jobs check is red, so an incident must exist.
  const old = new Date(Date.now() - 4 * DAY).toISOString();
  const db = fakeDb({ rows: [{ job: 'expire', source: 'cron', last_at: old, last_ok_at: old, last_was_ok: true, runs: 3 }] });
  const health = loadHealth(db);
  const r = res();
  await health({ method: 'GET', url: '/api/health', query: { beacon: '1', nonce: 'n' }, headers: { authorization: 'Bearer ' + issue({ uid: 'u-owner', username: 'owner' }) } }, r);
  assert.equal(r.body.checks.jobs, 'fail', JSON.stringify(r.body));
  const inserts = db.calls ? [] : null;
  assert.ok(r.body.incidents && r.body.incidents.raised >= 1, 'the failure was recorded: ' + JSON.stringify(r.body.incidents));
});

/* ---------- finding 8: the subject is the identity ---------- */
test('an incident without a subject is refused: the subject is how the same problem is found again', () => {
  for (const bad of [undefined, null, '', '   ']) {
    assert.throws(() => incidents.subjectKey(bad), TypeError, JSON.stringify(bad));
  }
});

test('a subject is never silently cut: two long subjects that share a prefix stay two incidents', () => {
  const head = 'x'.repeat(400);
  const a = head + '-alpha';
  const b = head + '-beta';
  const ka = incidents.subjectKey(a), kb = incidents.subjectKey(b);
  assert.notEqual(ka, kb, 'two different problems must not share one row');
  assert.equal(ka, incidents.subjectKey(a), 'and the key is deterministic');
  assert.ok(ka.length <= 200, 'short enough for the unique index to hold: ' + ka.length);
  assert.match(ka, /#[0-9a-f]{16}$/, 'the hash of the whole subject is what makes it unique');
  // and a short subject is stored exactly as given, not hashed
  assert.equal(incidents.subjectKey(' expire '), 'expire');
});

test('raise, acknowledge and resolve all key the subject the same way', async () => {
  const seen = [];
  const db = { raw: async (sql, params) => { seen.push({ sql: String(sql), params }); return [{ kind: params[0], subject: params[1] }]; }, rest: async () => [] };
  const long = 'y'.repeat(300);
  await incidents.raise(db, { kind: 'job', subject: long });
  await incidents.acknowledge(db, { kind: 'job', subject: long, by: 'owner' });
  await incidents.resolve(db, { kind: 'job', subject: long });
  const keys = seen.map(c => c.params[1]);
  assert.equal(new Set(keys).size, 1, 'one incident, one key, whichever transition touches it');
});

test('a job that never ran is an incident, not a quiet state', async () => {
  // The most likely real failure there is: a cron that was never configured. The console used to show an empty list,
  // "Nothing is wrong right now", next to a red bar.
  const db = rec();
  const out = await incidents.sync(db, { staleness: { available: true, jobs: { expire: { state: 'never' }, alert: { state: 'grace' } } } });
  assert.ok(out.raised.includes('job:expire'), out.raised.join(','));
  assert.ok(!out.raised.some(k => k.includes('alert')), 'grace stays quiet: the cron is running, the turn has not come');
});

test('D7: the unavailable incident closes when every check runs again', async () => {
  // It was raised and nothing ever resolved it, because sync only resolved the eight named checks. The owner repaired
  // the database, the bar went green, and the list kept a permanent open incident.
  const db = rec();
  const broken = await incidents.sync(db, {
    invariants: { ok: false, total: 0, unavailable: 2, unavailable_checks: ['a', 'b'], checks: {} }
  });
  assert.ok(broken.raised.includes('invariant:unavailable'));
  const repaired = await incidents.sync(db, {
    invariants: { ok: true, total: 0, unavailable: 0, unavailable_checks: [], checks: { orphan_payment: { count: 0, ids: [] } } }
  });
  assert.ok(repaired.resolved.includes('invariant:unavailable'), repaired.resolved.join(','));
});

/* ---------- the three rules a mutation sweep found no catcher for ---------- */
test('acknowledge is not resolve: the row stays open and says a human has seen it', async () => {
  const calls = [];
  const db = { raw: async (sql, params) => { calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params }); return [{ kind: params[0], subject: params[1], state: 'acknowledged' }]; }, rest: async () => [] };
  await incidents.acknowledge(db, { kind: 'job', subject: 'expire', by: 'owner' });
  const sql = calls[0].sql;
  assert.match(sql, /set state = 'acknowledged'/, 'the transition sets acknowledged');
  assert.doesNotMatch(sql, /set state = 'resolved'/, 'and never resolved: only a passing check resolves');
  assert.match(sql, /acknowledged_by/, 'and records who looked');
});

test('a resolved incident reopens immediately on the next raise, with no re-arm delay', async () => {
  const calls = [];
  const db = { raw: async (sql, params) => { calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params }); return [{ kind: params[0], subject: params[1], state: 'open' }]; }, rest: async () => [] };
  await incidents.raise(db, { kind: 'job', subject: 'expire' });
  const sql = calls[0].sql;
  assert.match(sql, /state\s+= case when incidents\.state = 'resolved' then 'open'/, 'a resolved row reopens at once');
  assert.doesNotMatch(sql, /rearm_after\s+and/, 'and the reopen is not gated on the re-arm window');
});

test("sync records a fault, not a state: 'unknown' and 'grace' raise nothing", async () => {
  // A mutation sweep found this rule had no catcher: sync was changed to raise on 'unknown' and every test still passed.
  const db = rec();
  const out = await incidents.sync(db, { staleness: { available: true, jobs: { expire: { state: 'unknown' }, reconcile: { state: 'grace' } } } });
  assert.deepEqual(out.raised, [], 'neither is a fault: unknown means the read failed, grace means the turn has not come');
  assert.deepEqual(out.resolved, [], 'and neither resolves anything either');
});

test('R7: a resolve that matches nothing is one statement, not two', async () => {
  // The follow-up select ran for every passing check on every beacon call - twelve statements per page load, all of
  // them matching nothing, on the hot path.
  const calls = [];
  const db = { raw: async (sql, params) => { calls.push(String(sql).replace(/\s+/g, ' ').trim()); return []; }, rest: async () => [] };
  const out = await incidents.resolve(db, { kind: 'job', subject: 'expire' });
  assert.equal(out, null, 'nothing to report, and no error');
  assert.equal(calls.length, 1, 'one statement: ' + calls.join(' | '));
  assert.match(calls[0], /^update incidents/);
});

test('finding 9: acknowledge records the quiet window on the row, so it is visible without reading the code', async () => {
  const calls = [];
  const db = { raw: async (sql, params) => { calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params }); return [{ kind: params[0], subject: params[1], state: 'acknowledged', rearm_after: params[4] }]; }, rest: async () => [] };
  const now = new Date('2026-12-16T10:00:00Z');
  const row = await incidents.acknowledge(db, { kind: 'job', subject: 'expire', by: 'owner', now });
  assert.match(calls[0].sql, /rearm_after = \$5/, 'the window is written on the row');
  assert.equal(new Date(row.rearm_after).getTime() - now.getTime(), require('../api/_beacon_config').CONFIG.rearm_ms,
    'and it is the configured window from the moment of acknowledgement');
});

/* ---------- N5: a report already seen can be seen again ---------- */
test('N5: a second acknowledgement on the same report is recorded, not lost', async () => {
  // The ack matched state='open' only, so the second press - the one that says "yes, I have seen it, and again" -
  // returned null and wrote nothing, while the console showed an acknowledged row that could never be re-acknowledged.
  const rows = [{ kind: 'job', subject: 'expire', state: 'open' }];
  const db = {
    raw: async (sql, params) => {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      if (!/^update incidents set state = 'acknowledged'/.test(q)) return [];
      const row = rows.find(r => r.kind === params[0] && r.subject === params[1]);
      if (!row) return [];
      // the WHERE clause decides which rows match: 'open' only is the bug, anything unresolved is the rule
      if (/state = 'open'/.test(q) && row.state !== 'open') return [];
      if (/state <> 'resolved'/.test(q) && row.state === 'resolved') return [];
      row.state = 'acknowledged';
      return [{ ...row }];
    },
    rest: async () => []
  };
  const first = await incidents.acknowledge(db, { kind: 'job', subject: 'expire', by: 'owner' });
  const second = await incidents.acknowledge(db, { kind: 'job', subject: 'expire', by: 'owner-again' });
  assert.ok(first, 'the first acknowledgement is recorded');
  assert.ok(second, 'the second one is too');
  assert.equal(second.state, 'acknowledged');
});
