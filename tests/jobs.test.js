// The daily job: its own credential, bounded work, and nothing private leaving the server.
const test = require('node:test');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-jobs';

function fake(seed = {}) {
  const tables = {
    payments: [], reservations: [], listings: [], profiles: [], company_members: [], ...seed
  };
  const calls = [];
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    if (op === 'eq') return String(x) === String(v);
    if (op === 'in') return v.includes(String(x));
    if (op === 'lt') return x != null && String(x) < String(v);
    if (op === 'neq') return String(x) !== String(v);
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      const op = v.slice(0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',') : []]); }
      else filters.push([k, op, val]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') { const out = rows.filter(r => match(r, filters)); const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out; }
    if (method === 'PATCH') { const out = rows.filter(r => match(r, filters)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined; }
    if (method === 'POST') { rows.push({ ...body }); return rep ? [body] : undefined; }
    return undefined;
  };
  // reconcileAll drives the real applyEffects, which writes one statement through db.raw
  const model = require('./helpers/pay-statements')(tables);
  // job_runs is modelled here too, as an upsert on `job`: the heartbeat is one row per job that the job itself writes.
  const raw = async (sql, params = []) => {
    const q = String(sql).trim();
    if (/job_run_log/.test(q)) {
      const log = tables.job_run_log || (tables.job_run_log = []);
      if (/^insert into job_run_log/i.test(q)) {
        log.push({ job: params[0], ran_at: params[1], source: params[2], ok: params[3], count: params[4], error: params[5] });
        return [];
      }
      if (/min\(ran_at\) as first_at/i.test(q)) {
        // Faithful to the filter: only a cron row can open the grace window. A lazy run is written by a page load, so
        // if the query stops excluding it, a visitor buys four jobs a day of "late, not broken".
        const cronOnly = /where source = 'cron'/i.test(q);
        const src = cronOnly ? log.filter(r => r.source === 'cron') : log;
        const first = src.map(r => r.ran_at).sort()[0] || null;
        return [{ first_at: first }];
      }
      // The fake is faithful about the statement, not just about the shape: staleness must be computed from the run
      // timestamps in this table, so a query that reads something else (a stored last_ok, say) is a failing test
      // rather than a quietly different answer.
      if (!/max\(ran_at\) as last_at/.test(q) || !/max\(ran_at\) filter \(where ok\)/.test(q) || !/group by job, source/.test(q)) {
        throw new Error('the staleness query is not the one this fake models: ' + q.slice(0, 140));
      }
      const groups = {};
      for (const r of log) {
        const g = groups[r.job + '|' + r.source] || (groups[r.job + '|' + r.source] = { job: r.job, source: r.source, last_at: null, last_ok_at: null, last_was_ok: null, runs: 0 });
        g.runs++;
        if (!g.last_at || String(r.ran_at) > String(g.last_at)) { g.last_at = r.ran_at; g.last_was_ok = r.ok === true; }
        if (r.ok && (!g.last_ok_at || String(r.ran_at) > String(g.last_ok_at))) g.last_ok_at = r.ran_at;
      }
      return Object.values(groups);
    }
    if (/beacon_runs/.test(q)) {
      const rows = tables.beacon_runs || (tables.beacon_runs = []);
      if (/^insert into beacon_runs/i.test(q)) {
        // The fake models the statement, so it also refuses a different one: the window guard lives in the SQL (one
        // statement, no read), and a version without it would be a write on every page load - R7's exact complaint.
        if (!/where not exists \(select 1 from beacon_runs where ran_at >/.test(q)) {
          throw new Error('the heartbeat insert is not the one this fake models: ' + q.slice(0, 140));
        }
        const [at, since] = params;
        if (!rows.some(r => String(r.ran_at) > String(since))) rows.push({ ran_at: at });
        return [];
      }
      if (/max\(ran_at\)/.test(q)) {
        const last = rows.map(r => r.ran_at).sort().pop() || null;
        return [{ last_at: last }];
      }
      throw new Error('the beacon query is not the one this fake models: ' + q.slice(0, 140));
    }
    if (/job_runs/.test(q)) {
      const runs = tables.job_runs || (tables.job_runs = []);
      if (/^insert into job_runs/i.test(q)) {
        const [job, last_ok_at, last_error, last_error_at, last_count] = params;
        let row = runs.find(r => String(r.job) === String(job));
        if (!row) { row = { job, last_ok_at: null, last_error: null, last_error_at: null, last_count: null }; runs.push(row); }
        if (last_ok_at) row.last_ok_at = last_ok_at;
        row.last_error = last_error; row.last_error_at = last_error_at;
        if (last_count != null) row.last_count = last_count;
        return [];
      }
      if (/^select .* from job_runs/i.test(q)) return runs.map(r => ({ ...r }));
    }
    const out = await model(sql, params);
    return out === undefined ? [] : out;
  };
  return { configured: () => true, rest, calls, tables, raw };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/health.js', '../api/_jobs.js', '../api/_pay.js']) delete require.cache[require.resolve(m)];
  return { health: require('../api/health.js'), jobs: require('../api/_jobs.js') };
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const get = async (handler, query = {}, headers = {}) => { const r = res(); await handler({ method: 'GET', url: '/api/health', query, headers }, r); return r; };
const clear = () => { delete process.env.CRON_SECRET; delete process.env.HEALTH_KEY; delete process.env.VERCEL_ENV; delete process.env.ALERT_WEBHOOK_URL; };

test('with no CRON_SECRET the job route does not exist', async () => {
  clear();
  const { health } = load(fake());
  const r = await get(health, { job: 'daily' });
  assert.equal(r.c, 404);
});

test('the job needs its own bearer token, not the health key', async () => {
  clear(); process.env.CRON_SECRET = 'cron-123456'; process.env.HEALTH_KEY = 'health-999';
  const { health } = load(fake());
  assert.equal((await get(health, { job: 'daily' })).c, 401);
  assert.equal((await get(health, { job: 'daily' }, { authorization: 'Bearer wrong' })).c, 401);
  assert.equal((await get(health, { job: 'daily' }, { authorization: 'Bearer health-999' })).c, 401, 'the health key is not the job key');
  const ok = await get(health, { job: 'daily' }, { authorization: 'Bearer cron-123456' });
  assert.equal(ok.c, 200);
  assert.equal(ok.body.ok, true);
  assert.ok(ok.body.expired && ok.body.reconciled && ok.body.alert, 'the three jobs ran');
  clear();
});

test('reconcileAll is bounded and only touches payments older than the cutoff', async () => {
  clear();
  const old = new Date(Date.now() - 3600e3).toISOString();
  const db = fake({ payments: [
    { pi_payment_id: 'p1', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'approved', created_at: old },
    { pi_payment_id: 'p2', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'approved', created_at: old },
    { pi_payment_id: 'p3', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'approved', created_at: new Date().toISOString() }
  ] });
  const { jobs } = load(db);
  const seen = [];
  const out = await jobs.reconcileAll(db, { limit: 1, piPaymentFn: async id => { seen.push(id); return { status: { developer_completed: false } }; } });
  assert.equal(seen.length, 1, 'the batch size is respected');
  assert.equal(out.checked, 1);
  assert.ok(!seen.includes('p3'), 'a payment younger than the cutoff is left alone');
});

test('a cancelled payment is closed, and a completed one is applied', async () => {
  clear();
  const old = new Date(Date.now() - 3600e3).toISOString();
  const db = fake({
    payments: [
      { pi_payment_id: 'p1', uid: 'u1', kind: 'listing_fee', listing_ref: 'L1', status: 'approved', created_at: old },
      { pi_payment_id: 'p2', uid: 'u1', kind: 'reservation', listing_ref: 'L2', status: 'approved', created_at: old }
    ],
    listings: [{ id: 'L1', owner_uid: 'u1', status: 'pending_payment' }]
  });
  const { jobs } = load(db);
  const out = await jobs.reconcileAll(db, {
    piPaymentFn: async id => id === 'p1'
      ? { status: { developer_completed: true }, transaction: { txid: 'tx-1' } }
      : { status: { cancelled: true } }
  });
  assert.equal(out.applied, 1);
  assert.equal(out.cancelled, 1);
  assert.equal(db.tables.listings.find(l => l.id === 'L1').status, 'active', 'the listing fee published the listing');
  assert.equal(db.tables.payments.find(p => p.pi_payment_id === 'p2').status, 'cancelled');
});

test('the alert body carries counts only, never a uid, a key or a txid', async () => {
  clear(); process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.invalid/forsale';
  const db = fake({ payments: [
    { pi_payment_id: 'pay-secret-id', uid: 'u-should-not-appear', status: 'unapplied', created_at: new Date(Date.now() - 7200e3).toISOString(), txid: 'tx-secret' },
    { pi_payment_id: 'pay-2', uid: 'u2', status: 'refund_due', created_at: new Date().toISOString() }
  ] });
  const { jobs } = load(db);
  let sent = null;
  const out = await jobs.alertUnapplied(db, { fetchFn: async (url, opts) => { sent = opts.body; return { ok: true, status: 200 }; } });
  assert.equal(out.unapplied, 1);
  assert.equal(out.refund_due, 1);
  assert.ok(sent, 'something was sent');
  const body = JSON.parse(sent);
  assert.deepEqual(Object.keys(body).sort(), ['oldest_minutes', 'refund_due', 'source', 'unapplied']);
  assert.ok(!sent.includes('u-should-not-appear') && !sent.includes('pay-secret-id') && !sent.includes('tx-secret'));
  clear();
});

test('with no webhook it logs instead of failing', async () => {
  clear();
  const db = fake({ payments: [{ pi_payment_id: 'p', uid: 'u', status: 'unapplied', created_at: new Date().toISOString() }] });
  const { jobs } = load(db);
  const out = await jobs.alertUnapplied(db);
  assert.equal(out.alerted, false);
  assert.equal(out.logged, true);
});

test('the daily run twice changes nothing the second time', async () => {
  clear();
  const db = fake({
    payments: [{ pi_payment_id: 'p1', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'completed', created_at: new Date().toISOString() }],
    reservations: [{ id: 'r1', listing_id: 'L1', buyer_uid: 'u1', payment_id: 'p1', status: 'paid', expires_at: new Date(Date.now() - 864e5).toISOString() }],
    listings: [{ id: 'L1', owner_uid: 'u1', status: 'reserved' }]
  });
  const { jobs } = load(db);
  const first = await jobs.runDaily(db);
  assert.equal(first.expired.expired, 1);
  const second = await jobs.runDaily(db);
  assert.equal(second.expired.expired, 0, 'nothing expires twice');
});

test('a wrong token cannot be guessed at speed: the route rate-limits the caller first', async () => {
  clear(); process.env.CRON_SECRET = 'cron-123456';
  const db = fake();
  const { health } = load(db);
  // the limiter counts through the data layer; eleven wrong attempts from one address must hit the ceiling
  let last = null;
  for (let i = 0; i < 11; i++) last = await get(health, { job: 'daily' }, { authorization: 'Bearer nope', 'x-forwarded-for': '10.0.0.9' });
  assert.ok([401, 429].includes(last.c));
  assert.equal(last.c, 429, 'the eleventh attempt is refused before the token is even compared');
  clear();
});

test('a job that cannot read reports a failure, not a quiet zero', async () => {
  // The bug this exists for: expireReservations and reconcileAll ended in .catch(() => []), so a database that
  // refused the query looked exactly like a day with nothing to do - and three broken queries hid behind it for a
  // day. A failed read is now failed:1 and ok:false, with a log line.
  const db = fake();
  const down = { ...db, rest: async (method, table, opts) => {
    if (method === 'GET') throw new Error('the database is not answering');
    return db.rest(method, table, opts);
  } };
  const { jobs } = load(db);

  const expired = await jobs.expireReservations(down);
  assert.deepEqual(expired, { expired: 0, failed: 1, ok: false });

  const reconciled = await jobs.reconcileAll(down);
  assert.equal(reconciled.failed, 1);
  assert.equal(reconciled.ok, false);
  assert.equal(reconciled.checked, 0, 'nothing was checked, and the result says so');
});

test('a payment Pi cannot be asked about counts as a failure, and the rest still run', async () => {
  clear();
  const old = new Date(Date.now() - 3600e3).toISOString();
  const db = fake({ payments: [
    { pi_payment_id: 'p1', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'approved', created_at: old },
    { pi_payment_id: 'p2', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'approved', created_at: old }
  ] });
  const { jobs } = load(db);
  const out = await jobs.reconcileAll(db, { piPaymentFn: async id => { if (id === 'p1') throw new Error('Pi is down'); return { status: {} }; } });

  assert.equal(out.checked, 2);
  assert.equal(out.failed, 1);
  assert.equal(out.ok, false);
});

test('invariants say unavailable rather than "all clear" when a check cannot run', async () => {
  const db = fake();
  const broken = { ...db, raw: async () => { throw new Error('the database is not answering'); } };
  const { jobs } = load(db);
  const out = await jobs.checkInvariants(broken);

  assert.equal(out.ok, false, 'we could not ask is not the money is fine');
  assert.ok(out.unavailable >= 1);
  assert.equal(out.total, 0);
});

test('each job leaves a heartbeat, and a job that never ran says so', async () => {
  clear();
  const db = fake();
  const { jobs } = load(db);

  const before = await jobs.jobHealth(db);
  assert.equal(before.available, true);
  assert.deepEqual(before.never_ran, ['expire', 'reconcile', 'invariants', 'alert'], 'a job with no row has never run, and that is said rather than implied');
  assert.deepEqual(before.stale, ['expire', 'reconcile', 'invariants', 'alert'], 'never having run is stale too');

  await jobs.runDaily(db);

  const after = await jobs.jobHealth(db);
  assert.deepEqual(after.never_ran, []);
  assert.deepEqual(after.stale, [], 'all four ran just now');
  for (const name of ['expire', 'reconcile', 'invariants', 'alert']) {
    assert.ok(after.jobs[name].last_ok_at, name + ' recorded when it last finished');
    assert.equal(after.jobs[name].last_error, null, name + ' has no error to report');
  }
});

test('a heartbeat older than 36 hours is stale, because the cron is daily', async () => {
  clear();
  const old = new Date(Date.now() - 40 * 3600e3).toISOString();
  const db = fake({ job_runs: [{ job: 'expire', last_ok_at: old, last_error: null, last_error_at: null, last_count: 3 }] });
  const { jobs } = load(db);
  const out = await jobs.jobHealth(db);

  assert.equal(out.jobs.expire.last_count, 3, 'the count from that run is shown');
  assert.equal(out.jobs.expire.stale, true);
  assert.ok(out.stale.includes('expire'));
  assert.ok(out.stale.includes('reconcile'), 'and a job with no row at all is stale by definition');
  assert.equal(out.jobs.reconcile.never_ran, true);
});

test('a failed run is recorded as an error, not as a success', async () => {
  clear();
  const db = fake();
  const { jobs } = load(db);
  const down = { ...db, rest: async (method, table, opts) => {
    if (method === 'GET') throw new Error('the database is not answering');
    return db.rest(method, table, opts);
  } };
  await jobs.runDaily(down);

  const out = await jobs.jobHealth(db);
  assert.ok(out.jobs.expire.last_error, 'the failure is on the row');
  assert.equal(out.jobs.expire.last_ok_at, null, 'and it is not counted as a clean run');
  assert.equal(out.jobs.expire.stale, true);
});

test('without the job_runs table the jobs still run and the heartbeat says unavailable', async () => {
  clear();
  const db = fake();
  const noTable = { ...db, raw: async (sql, params) => {
    if (/job_runs/.test(String(sql))) throw new Error('relation "job_runs" does not exist');
    return db.raw(sql, params);
  } };
  const { jobs } = load(db);

  const beat = await jobs.jobHealth(noTable);
  assert.equal(beat.available, false, 'the heartbeat is unavailable, not all clear');
  assert.deepEqual(beat.jobs, {});

  const out = await jobs.runDaily(noTable);
  assert.equal(out.heartbeats.expire.recorded, false);
  assert.equal(out.heartbeats.expire.reason, 'job_runs not writable');
  assert.ok(out.invariants, 'the run itself still happened');
});

test('the key-protected health output carries the heartbeat', async () => {
  clear(); process.env.HEALTH_KEY = 'health-key-1234';
  const db = fake();
  const { health } = load(db);
  const r = await get(health, { key: 'health-key-1234' });
  assert.equal(r.c, 200);
  assert.ok(r.body.jobs, 'jobs is reported');
  assert.equal(r.body.jobs.available, true);
  clear();
});

test('a run where every job fails raises an alert and the daily endpoint does not report ok', async () => {
  // The bug this exists for: runDaily's ok:false flags stopped at the job's return value. health.js answered
  // {"ok":true,...} on a total outage, and the alert summed only unapplied + refund_due + failedReservations +
  // violations, so a refused payments read and seven failed invariant statements raised nothing at all.
  clear();
  const sent = [];
  process.env.ALERT_WEBHOOK_URL = 'https://alerts.test/hook';
  const db = fake();
  const down = { ...db,
    rest: async (method, table, opts) => {
      if (method === 'GET' && table === 'payments') throw new Error('the database is not answering');
      return db.rest(method, table, opts);
    },
    raw: async () => { throw new Error('the database is not answering'); }
  };
  const { jobs } = load(down);

  const run = await jobs.runDaily(down);
  assert.equal(run.ok, false, 'the run says it failed');
  assert.equal(run.reconciled.ok, false);
  assert.ok(run.invariants.unavailable >= 1, 'every invariant check that could not run is counted');

  const alerted = await jobs.alertUnapplied(down, {
    fetchFn: async (url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true, status: 200 }; },
    failedReservations: run.expired.failed || 0,
    failedPayments: run.reconciled.failed || 0,
    unavailableChecks: run.invariants.unavailable || 0,
    invariants: run.invariants
  });
  assert.equal(alerted.alerted, true, 'the alert went out: ' + JSON.stringify(alerted));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].failed_payments, 1, 'the payment the reconciler could not check is in the alert');
  assert.ok(sent[0].unavailable_checks >= 1, 'and so are the checks that could not run');
  clear();
});

test('the daily route answers 503, not 200 ok:true, when the run could not work', async () => {
  clear(); process.env.CRON_SECRET = 'cron-secret-99';
  const db = fake();
  const down = { ...db, rest: async () => { throw new Error('the database is not answering'); }, raw: async () => { throw new Error('down'); } };
  const { health } = load(down);
  const r = await get(health, { job: 'daily' }, { authorization: 'Bearer cron-secret-99' });

  assert.equal(r.c, 503, 'a run that failed is not reported as success: ' + JSON.stringify(r.body));
  assert.notEqual(r.body.ok, true);
  clear();
});

test('a check that cannot run is named, not just counted', async () => {
  // The bug this exists for: the fourth invariant joins listings.id (uuid) to payments.listing_ref (text), which
  // PostgreSQL refuses to plan - "operator does not exist: uuid = text". Before P0-2 that was a quiet zero, after it
  // it was an anonymous "unavailable: 1". A count that does not say which check failed is a bug report nobody can act
  // on, so each failure is named now.
  const db = fake();
  const oneBroken = { ...db, raw: async (sql, params) => {
    // the fourth check only: two checks read listing_ref now, so the marker has to be something only this one uses
    if (/l\.status = 'pending_payment'/.test(String(sql))) throw new Error('operator does not exist: uuid = text');
    return db.raw(sql, params);
  } };
  const { jobs } = load(db);
  const out = await jobs.checkInvariants(oneBroken);

  assert.equal(out.ok, false, 'a check that could not run is not all clear');
  assert.equal(out.unavailable, 1);
  assert.deepEqual(out.unavailable_checks, ['completed_listing_fee_still_pending'], 'the failing check is named');
});

/* ---------- T1: staleness computed at read time ---------- */
const iso = ms => new Date(Date.now() + ms).toISOString();
const HOUR = 3600e3;

test('a job that never ran is red once the grace period is over', async () => {
  const db = fake({ job_run_log: [
    { job: 'reconcile', ran_at: iso(-72 * HOUR), source: 'cron', ok: true, count: 0, error: null }
  ] });
  const { jobs } = load(db);
  const out = await jobs.jobStaleness(db);

  assert.equal(out.available, true);
  assert.equal(out.jobs.expire.state, 'never');
  assert.ok(out.stale.includes('expire'), 'a job with no cron run is red: ' + JSON.stringify(out.stale));
  assert.ok(out.never_ran.includes('expire'));
});

test('a job twice overdue is red, and one on schedule is not', async () => {
  const db = fake({ job_run_log: [
    { job: 'expire', ran_at: iso(-3 * 24 * HOUR), source: 'cron', ok: true, count: 1, error: null },
    { job: 'reconcile', ran_at: iso(-2 * HOUR), source: 'cron', ok: true, count: 0, error: null },
    { job: 'reconcile', ran_at: iso(-60 * 24 * HOUR), source: 'cron', ok: true, count: 0, error: null }
  ] });
  const { jobs } = load(db);
  const out = await jobs.jobStaleness(db);

  assert.equal(out.jobs.expire.state, 'overdue');
  assert.ok(out.jobs.expire.overdue_ms > 0);
  assert.equal(out.jobs.reconcile.state, 'ok');
  assert.ok(!out.stale.includes('reconcile'));
});

test('the grace period covers a first day and cannot hide a dead job afterwards', async () => {
  // The first row in the log is an hour old: the system is new, so "never run" is not yet an alarm.
  const young = fake({ job_run_log: [{ job: 'alert', ran_at: iso(-HOUR), source: 'cron', ok: true, count: 0, error: null }] });
  const first = await load(young).jobs.jobStaleness(young);
  assert.equal(first.jobs.expire.state, 'grace');
  assert.ok(!first.stale.includes('expire'), 'day one is not a false alarm');
  assert.ok(first.grace.includes('expire'), 'but it is reported as grace, not as ok');

  // Three days later, with nothing else in the log, the same absence is red: the grace period expired with the clock,
  // not with the job running.
  const later = await load(young).jobs.jobStaleness(young, { now: Date.now() + 72 * HOUR });
  assert.equal(later.jobs.expire.state, 'never');
  assert.ok(later.stale.includes('expire'));
});

test('an opportunistic run does not reset a dead cron', async () => {
  // This is the bug the append-only log exists for: runLazy fires on a page load and used to overwrite the one
  // heartbeat row, so a cron that had not run for days looked alive because someone opened the app.
  const db = fake({ job_run_log: [
    { job: 'expire', ran_at: iso(-4 * 24 * HOUR), source: 'cron', ok: true, count: 2, error: null },
    { job: 'expire', ran_at: iso(-60e3), source: 'lazy', ok: true, count: 0, error: null }
  ] });
  const { jobs } = load(db);
  const out = await jobs.jobStaleness(db);

  assert.equal(out.jobs.expire.state, 'overdue', 'the lazy run is not evidence that the cron is alive');
  assert.ok(out.stale.includes('expire'));
});

test('a job whose cron runs have all failed is red, not merely quiet', async () => {
  const db = fake({ job_run_log: [
    { job: 'reconcile', ran_at: iso(-2 * HOUR), source: 'cron', ok: false, count: 0, error: 'the database is not answering' }
  ] });
  const { jobs } = load(db);
  const out = await jobs.jobStaleness(db);

  assert.equal(out.jobs.reconcile.state, 'failed');
  assert.ok(out.stale.includes('reconcile'));
});

/* ---------- the review's findings on T1 ---------- */
test('a run without a source is refused, because a forgotten argument must not become cron evidence', async () => {
  const db = fake();
  const { jobs } = load(db);

  const noSource = await jobs.recordRun(db, 'expire', { ok: true, count: 1 });
  assert.equal(noSource.recorded, false);
  assert.equal(noSource.reason, 'source must be cron or lazy');
  assert.equal((db.tables.job_run_log || []).length, 0, 'and nothing was written');

  const wrong = await jobs.recordRun(db, 'expire', { ok: true, source: 'cron-ish' });
  assert.equal(wrong.recorded, false, 'anything that is not cron or lazy is refused');

  const lazy = await jobs.recordRun(db, 'expire', { ok: true, count: 1, source: 'lazy' });
  assert.equal(lazy.recorded, true);
  const after = await jobs.jobStaleness(db, { now: Date.now() + 60e3 });
  // This assertion used to read 'grace', which contradicted the sentence above it: if a lazy run proves nothing about
  // the cron, it cannot buy the cron's jobs a grace window either. It leaves the job exactly where it was.
  assert.equal(after.jobs.expire.state, 'never', 'a lazy run is not a cron run, so it proves nothing about the cron');
  assert.ok(after.stale.includes('expire'));
});

test('the latest cron run decides: a clean run an hour ago and a failed one since reads failed', async () => {
  const db = fake({ job_run_log: [
    { job: 'expire', ran_at: iso(-2 * HOUR), source: 'cron', ok: true, count: 1, error: null },
    { job: 'expire', ran_at: iso(-1 * HOUR), source: 'cron', ok: false, count: 0, error: 'the database is not answering' }
  ] });
  const out = await load(db).jobs.jobStaleness(db);
  assert.equal(out.jobs.expire.state, 'failed', 'twenty failures after one clean run is not ok');
  assert.ok(out.stale.includes('expire'));
});

test('a run dated in the future is not evidence of health, and cannot buy the system a grace period', async () => {
  const future = fake({ job_run_log: [
    { job: 'expire', ran_at: iso(5 * HOUR), source: 'cron', ok: true, count: 0, error: null },
    { job: 'reconcile', ran_at: iso(5 * HOUR), source: 'cron', ok: true, count: 0, error: null }
  ] });
  const out = await load(future).jobs.jobStaleness(future);
  // 'unknown', not 'failed': a row we cannot date is not evidence of a dead cron either. What it must never be is
  // evidence of a healthy one.
  assert.equal(out.jobs.expire.state, 'future', 'a future timestamp is its own state: a broken clock, not a healthy job');
  assert.ok(out.stale.includes('expire'));
  // and the never-run jobs are NOT quietly promoted to grace by a future min(ran_at)
  assert.equal(out.jobs.alert.state, 'never', 'a future first row does not buy grace');
  assert.ok(out.stale.includes('alert'));
});

test('grace is visible as grace, not as all clear', async () => {
  const db = fake({ job_run_log: [{ job: 'alert', ran_at: iso(-HOUR), source: 'cron', ok: true, count: 0, error: null }] });
  const { jobs } = load(db);
  const staleness = await jobs.jobStaleness(db);
  assert.deepEqual(staleness.grace.sort(), ['expire', 'invariants', 'reconcile'], 'the three that never ran are grace');
  assert.ok(!staleness.stale.includes('expire'), 'and are not alarms on day one');

  // the console must not paint grace as a tick: the per-job state is carried through, and it is not ok
  const health = await jobs.jobHealth(db);
  assert.equal(health.jobs.expire.state, 'grace');
  assert.equal(health.jobs.expire.stale, false);
});

test('jobHealth takes each job state from the staleness result, not from the stored heartbeat', async () => {
  // The review found a mutation that reverted this wiring and passed all 503 tests: the console would then paint a
  // green tick over a job whose cron had been dead for days. This pins the wiring.
  const db = fake({ job_run_log: [
    { job: 'expire', ran_at: iso(-4 * 24 * HOUR), source: 'cron', ok: true, count: 1, error: null }
  ] });
  const { jobs } = load(db);
  const staleness = await jobs.jobStaleness(db);
  const health = await jobs.jobHealth(db);

  assert.equal(staleness.jobs.expire.state, 'overdue');
  assert.equal(health.jobs.expire.state, staleness.jobs.expire.state, 'the console shows the computed state');
  assert.ok(health.stale.includes('expire'), 'and the job is in the stale list the console reads');
  assert.equal(health.jobs.expire.stale, true);
});

test('a lazy run cannot open the grace window: with no cron row, a job that never ran is not merely late', async () => {
  // The reviewer's production case: CRON_SECRET unset, no scheduler, and a page load writes the only row in the log.
  const db = fake({ job_run_log: [{ job: 'expire', ran_at: iso(-HOUR), source: 'lazy', ok: true, count: 0, error: null }] });
  const st = await load(db).jobs.jobStaleness(db);
  assert.equal(st.jobs.expire.state, 'never', 'a lazy row is not evidence that the cron runs at all');
  assert.deepEqual(st.grace, [], 'no grace for anyone');
  assert.ok(st.stale.includes('expire') && st.stale.includes('alert'), 'all four are stale: ' + st.stale.join(','));
});

test('when the run log cannot be read, a job is unknown - never a tick from the stored heartbeat', async () => {
  // The reviewer's case: job_runs says expire ran clean two hours ago, and the run log is gone (or a statement timeout
  // cut the query). The old code fell back to the stored heartbeat and painted a green tick over evidence it never read.
  const db = fake({ job_runs: [{ job: 'expire', last_ok_at: iso(-2 * HOUR), last_error: null, last_error_at: null, last_count: 4 }] });
  const jobs = load(db).jobs;
  const broken = { ...db, raw: async (sql, p) => {
    if (/job_run_log/.test(String(sql))) throw new Error('canceling statement due to statement timeout');
    return db.raw(sql, p);
  } };
  const h = await jobs.jobHealth(broken);
  assert.equal(h.jobs.expire.state, 'unknown', JSON.stringify(h.jobs.expire));
  assert.notEqual(h.jobs.expire.state, 'ok');
  assert.equal(h.staleness_available, false, 'and it says the computation did not happen');
  assert.ok(h.stale.includes('expire'), 'unknown is not a clean job');
});

test('a run without an outcome is refused: a forgotten ok argument must not become a clean run', async () => {
  const db = fake();
  const { jobs } = load(db);
  for (const missing of [{ source: 'cron' }, { source: 'cron', ok: 'true' }, { source: 'cron', ok: null }]) {
    const r = await jobs.recordRun(db, 'expire', missing);
    assert.equal(r.recorded, false, JSON.stringify(missing));
    assert.equal(r.reason, 'ok must be true or false');
  }
  assert.equal((db.tables.job_run_log || []).length, 0, 'and nothing was written');
  const good = await jobs.recordRun(db, 'expire', { ok: false, source: 'cron' });
  assert.equal(good.recorded, true);
});

test('a clean run dated slightly in the future is not evidence either', async () => {
  // 30 seconds of skew: inside the tolerance used for deciding whether the log is young, and outside what may be read
  // as a completed, clean run.
  const db = fake({ job_run_log: [{ job: 'expire', ran_at: iso(30e3), source: 'cron', ok: true, count: 0, error: null }] });
  const out = await load(db).jobs.jobStaleness(db);
  assert.equal(out.jobs.expire.state, 'future', JSON.stringify(out.jobs.expire));
  assert.ok(out.stale.includes('expire'), 'and it is not counted as clean');
});

test('the beacon heartbeat writes at most once per window, and a beacon row is not a job run', async () => {
  const db = fake();
  const { jobs } = load(db);
  const t0 = new Date('2026-12-16T10:00:00Z');
  await jobs.recordBeacon(db, { now: t0 });
  await jobs.recordBeacon(db, { now: new Date(t0.getTime() + 60e3) });
  await jobs.recordBeacon(db, { now: new Date(t0.getTime() + 4 * 60e3) });
  assert.equal((db.tables.beacon_runs || []).length, 1, 'three page loads in five minutes are one heartbeat');
  await jobs.recordBeacon(db, { now: new Date(t0.getTime() + 6 * 60e3) });
  assert.equal((db.tables.beacon_runs || []).length, 2, 'past the window it records again');
  assert.equal(await jobs.lastBeaconAt(db), new Date(t0.getTime() + 6 * 60e3).toISOString());

  // and it cannot be mistaken for a job: staleness is computed from job_run_log only
  const st = await jobs.jobStaleness(db);
  assert.equal(st.jobs.expire.state, 'never', 'a beacon heartbeat is not a cron run');
  assert.equal((db.tables.job_run_log || []).length, 0, 'nothing was written to the job log');
});

test('D6: the date beside the state comes from the log, not from the row a lazy run can write', async () => {
  // job_runs says expire ran clean two hours ago (written by a page load); the log says the last CRON run was 40h ago.
  // The state is computed from the log and correctly reads overdue - and the date next to it used to say "two hours
  // ago", which is the stored flag this design exists to distrust.
  const db = fake({
    job_run_log: [{ job: 'expire', ran_at: iso(-40 * HOUR), source: 'cron', ok: true, count: 0, error: null },
                  { job: 'expire', ran_at: iso(-2 * HOUR), source: 'lazy', ok: true, count: 0, error: null }],
    job_runs: [{ job: 'expire', last_ok_at: iso(-2 * HOUR), last_error: null, last_error_at: null, last_count: 3 }]
  });
  const h = await load(db).jobs.jobHealth(db);
  assert.equal(h.jobs.expire.state, 'overdue');
  // compared as instants: iso() is computed from the clock at call time, so two calls are milliseconds apart
  const ageH = (Date.now() - Date.parse(h.jobs.expire.last_ok_at)) / 3600e3;
  assert.ok(Math.abs(ageH - 40) < 0.01, 'the date is the last clean CRON run, 40h old: ' + h.jobs.expire.last_ok_at + ' (' + ageH.toFixed(2) + 'h)');
  assert.ok(Math.abs(ageH - 2) > 1, 'not the row the lazy run wrote');
});

test('D5: a future-dated row is a named incident, not a silent red', async () => {
  // The bar was red and the incident list was empty, and the console said the run log did not answer when it had.
  const db = { calls: [], raw: async (sql, params) => { db.calls.push({ sql: String(sql).replace(/\s+/g, ' '), params }); return [{ kind: params[0], subject: params[1] }]; }, rest: async () => [] };
  const out = await require('../api/_incidents.js').sync(db, { staleness: { available: true, jobs: { expire: { state: 'future' } } } });
  assert.ok(out.raised.includes('job:expire'), out.raised.join(','));
  const insert = db.calls.find(c => /^insert into incidents/.test(c.sql));
  assert.equal(insert.params[3], 'future', 'and the note says what happened');
});

/* ---------- D7: a backlog above one batch must drain, with a cap ---------- */
function backlog(n, { listingStatus = () => 'reserved' } = {}) {
  const at = new Date(Date.now() - 3600e3).toISOString();
  return {
    reservations: Array.from({ length: n }, (_, i) => ({ id: 'r' + i, listing_id: 'L' + i, buyer_uid: 'u' + i, payment_id: 'p' + i, status: 'paid', expires_at: at })),
    listings: Array.from({ length: n }, (_, i) => ({ id: 'L' + i, owner_uid: 'u' + i, status: listingStatus(i) })),
    payments: Array.from({ length: n }, (_, i) => ({ pi_payment_id: 'p' + i, uid: 'u' + i, kind: 'reservation', listing_ref: 'L' + i, amount: 5, status: 'completed' }))
  };
}

test('D7: 250 expired holds are all released, not only the first batch of 200', async () => {
  clear();
  const db = fake(backlog(250));
  const { jobs } = load(db);
  const out = await jobs.expireReservations(db);
  assert.equal(out.expired, 250, 'a backlog above the batch size is drained in the same run');
  assert.equal(db.tables.reservations.filter(r => r.status === 'expired').length, 250);
  assert.equal(db.tables.listings.filter(l => l.status === 'active').length, 250, 'every home went back on the market');
  assert.equal(db.tables.payments.filter(p => p.status === 'refund_due').length, 250, 'and every buyer is owed a refund');
});

test('D7: the drain has a safety cap, and says when it stopped there', async () => {
  clear();
  const db = fake(backlog(250));
  const { jobs } = load(db);
  const lines = [];
  const realLog = console.log, realErr = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  let out;
  try { out = await jobs.expireReservations(db, { maxBatches: 1 }); } finally { console.log = realLog; console.error = realErr; }
  assert.equal(out.expired, 200, 'one batch was done');
  assert.equal(out.capped, true, 'and the run says it stopped at the cap');
  const warn = lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } })
    .filter(Boolean).find(l => l.level === 'warn' && l.job === 'expire' && /cap/.test(String(l.reason || '')));
  assert.ok(warn, 'the cap is logged with the count: ' + lines.join(' | '));
  assert.equal(warn.batches, 1);
});

test('D7: a hold that can never expire does not spin the loop for ever', async () => {
  clear();
  // the home is not reserved, so the statement matches nothing and the row stays 'paid' in every batch
  const db = fake(backlog(3, { listingStatus: () => 'active' }));
  const { jobs } = load(db);
  const out = await jobs.expireReservations(db, { limit: 2 });
  assert.equal(out.expired, 0);
  assert.equal(out.ok, true);
  assert.ok(out.batches <= 2, 'it stops when a batch brings nothing new: batches=' + out.batches);
});

test('N1: the alert with no webhook is a structured line, not a raw console line', async () => {
  clear();
  const db = fake({ payments: [{ pi_payment_id: 'p', uid: 'u', status: 'unapplied', created_at: new Date().toISOString() }] });
  const { jobs } = load(db);
  const lines = [];
  const realLog = console.log, realErr = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  let out;
  try { out = await jobs.alertUnapplied(db); } finally { console.log = realLog; console.error = realErr; }
  assert.equal(out.logged, true);
  assert.equal(lines.some(l => l.includes('[jobs] payments needing attention')), false, 'the raw line is gone: ' + lines.join(' | '));
  const ev = lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean).filter(l => l.event === 'payments_attention');
  assert.equal(ev.length, 1, 'exactly one structured line');
  assert.equal(ev[0].unapplied, 1);
});

// A1: an expired reservation still expires and still owes its fee back while new reservations are closed.
test('with reservations closed, an expired reservation still expires and still owes its fee back', async () => {
  clear();
  const db = fake({
    payments: [{ pi_payment_id: 'p1', uid: 'u1', kind: 'reservation', listing_ref: 'L1', status: 'completed', created_at: new Date().toISOString() }],
    reservations: [{ id: 'r1', listing_id: 'L1', buyer_uid: 'u1', payment_id: 'p1', status: 'paid', expires_at: new Date(Date.now() - 864e5).toISOString() }],
    listings: [{ id: 'L1', owner_uid: 'u2', status: 'reserved' }]
  });
  const { jobs } = load(db);
  const data = require('../api/_data.js');
  data.SETTINGS.reservations_open = false;
  try {
    const out = await jobs.expireReservations(db);
    assert.equal(out.expired, 1);
    assert.equal(db.tables.reservations[0].status, 'expired');
    assert.equal(db.tables.listings[0].status, 'active');
    assert.equal(db.tables.payments[0].status, 'refund_due');
  } finally {
    data.SETTINGS.reservations_open = true;
  }
});
