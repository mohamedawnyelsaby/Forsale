// /api/health: open when there is no key and no production, closed in production without one, and the stuck
// payment count only for a caller who has the key.
const test = require('node:test');
const assert = require('node:assert');

const PAYMENTS = [
  { pi_payment_id: 'p1', status: 'unapplied', created_at: '2026-12-10T00:00:00Z' },
  { pi_payment_id: 'p2', status: 'unapplied', created_at: '2026-12-12T00:00:00Z' },
  { pi_payment_id: 'p3', status: 'applied', created_at: '2026-12-13T00:00:00Z' }
];

function fakeDb(payments = PAYMENTS) {
  return {
    configured: () => true,
    rest: async (method, table, { query = '' } = {}) => {
      if (table !== 'payments') return [];
      if (!/status=eq\.unapplied/.test(query)) return payments;
      const out = payments.filter(p => p.status === 'unapplied')
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      const lim = /limit=(\d+)/.exec(query);
      return lim ? out.slice(0, Number(lim[1])) : out;
    },
    ping: async () => true,
    bucketExists: async () => true
  };
}

function health(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/health.js')];
  return require('../api/health.js');
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const get = async (handler, query = {}) => { const r = res(); await handler({ method: 'GET', url: '/api/health', query, headers: {} }, r); return r; };

const clear = () => { delete process.env.HEALTH_KEY; delete process.env.VERCEL_ENV; };

test('in production with no HEALTH_KEY the endpoint answers 404 and says nothing', async () => {
  clear(); process.env.VERCEL_ENV = 'production';
  const r = await get(health(fakeDb()));
  assert.equal(r.c, 404);
  assert.equal(r.body.ai_ready, undefined, 'no configuration is disclosed');
  clear();
});

test('in production with HEALTH_KEY, a missing or wrong key is refused and the right one answers', async () => {
  clear(); process.env.VERCEL_ENV = 'production'; process.env.HEALTH_KEY = 'k-123456';
  const h = health(fakeDb());
  assert.equal((await get(h)).c, 401);
  assert.equal((await get(h, { key: 'wrong' })).c, 401);
  assert.equal((await get(h, { key: 'k-123456x' })).c, 401, 'a longer key is not a prefix match');
  const ok = await get(h, { key: 'k-123456' });
  assert.equal(ok.c, 200);
  assert.equal(ok.body.database, true);
  clear();
});

test('the stuck-payment count is there for the key holder, with the oldest first', async () => {
  clear(); process.env.VERCEL_ENV = 'production'; process.env.HEALTH_KEY = 'k-123456';
  const r = await get(health(fakeDb()), { key: 'k-123456' });
  assert.deepEqual(r.body.payments_unapplied, { count: 2, oldest: '2026-12-10T00:00:00Z', truncated: false });
  clear();
});

test('outside production it stays open when no key is set, and is protected when one is', async () => {
  clear();
  const open = await get(health(fakeDb()));
  assert.equal(open.c, 200);
  assert.equal(open.body.payments_unapplied.count, 2);
  process.env.HEALTH_KEY = 'k-123456';
  assert.equal((await get(health(fakeDb()))).c, 401, 'a configured key protects every environment');
  clear();
});
