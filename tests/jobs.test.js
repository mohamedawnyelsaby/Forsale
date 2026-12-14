// The daily job: its own credential, bounded work, and nothing private leaving the server.
const test = require('node:test');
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
  const raw = async (sql, params) => { const out = await model(sql, params); return out === undefined ? [] : out; };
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
