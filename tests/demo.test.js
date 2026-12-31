// The preview-only demo entry: it must work on a preview deployment and be absent everywhere else.
const test = require('node:test'), assert = require('node:assert/strict');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
process.env.SESSION_SECRET = 'test-secret-for-demo';

const { verify } = require('../api/_session.js');

function fakeDb(tables = {}) {
  const calls = [];
  const rows = t => (tables[t] = tables[t] || []);
  const rest = async (method, table, { body, query = '' } = {}) => {
    calls.push({ method, table, query, body });
    if (method === 'POST') {
      const key = table === 'payments' ? 'pi_payment_id' : table === 'company_members' ? 'company_uid' : table === 'listings' || table === 'reservations' ? 'id' : 'pi_uid';
      const ex = rows(table).find(r => String(r[key]) === String(body[key]));
      if (ex) { Object.assign(ex, body); return [ex]; }
      rows(table).push({ ...body });
      return [body];
    }
    return [];
  };
  // Issue 8: the login rate limit is the shared atomic counter and it fails closed, so this fake answers it with a
  // count of 1 - a fake that throws here turns every login test into a 429, which is what CI caught.
  const raw = async () => [{ n: 1 }];
  return { configured: () => true, rest, raw, calls, tables };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/login.js')];
  delete require.cache[require.resolve('../api/config.js')];
  return { login: require('../api/login.js'), config: require('../api/config.js') };
}

const res = () => { const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} }; return r; };
const post = async (handler, body) => { const r = res(); await handler({ method: 'POST', url: '/api/login', body, headers: {} }, r); return r; };
const get = (handler) => { const r = res(); handler({ method: 'GET', url: '/api/config', headers: {} }, r); return r; };

test('production refuses the demo entry outright', async () => {
  process.env.VERCEL_ENV = 'production';
  const { login } = load(fakeDb());
  for (const role of ['buyer', 'seller', 'company', 'nonsense']) {
    const r = await post(login, { demo: role });
    assert.equal(r.c, 404, role);
    assert.equal(r.body.sessionToken, undefined, 'no session is ever issued in production');
  }
});

test('no VERCEL_ENV at all is treated as not-preview, so a laptop or a test refuses too', async () => {
  delete process.env.VERCEL_ENV;
  const { login } = load(fakeDb());
  const r = await post(login, { demo: 'buyer' });
  assert.equal(r.c, 404);
  assert.equal(r.body.sessionToken, undefined);
});

test('a preview deployment hands out the fixture session and seeds what the dashboards show', async () => {
  process.env.VERCEL_ENV = 'preview';
  const db = fakeDb();
  const { login } = load(db);
  const r = await post(login, { demo: 'company' });
  assert.equal(r.c, 200);
  assert.equal(r.body.demo, true);
  assert.deepEqual(r.body.user, { uid: 'demo_company', username: 'demo_company' });
  const session = verify(r.body.sessionToken);
  assert.equal(session.uid, 'demo_company', 'the session is a real one, signed by the server');

  const profiles = db.tables.profiles.map(p => p.pi_uid);
  for (const uid of ['demo_buyer', 'demo_seller', 'demo_company', 'demo_agent']) assert.ok(profiles.includes(uid), uid);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === 'demo_company').account_role, 'company');
  assert.equal(db.tables.listings.length, 4);
  assert.ok(db.tables.listings.some(l => l.company_uid === 'demo_company'));
  assert.equal(db.tables.company_members.length, 1);
  assert.equal(db.tables.reservations.length, 1);
});

test('the demo entry still needs a real Pi token when it is not a demo call', async () => {
  process.env.VERCEL_ENV = 'preview';
  const { login } = load(fakeDb());
  const r = await post(login, { accessToken: 'x' });      // far too short to be a token
  assert.equal(r.c, 400);
  const empty = await post(login, {});
  assert.equal(empty.c, 400);
});

test('/api/config tells the page whether the demo entry exists', () => {
  process.env.VERCEL_ENV = 'preview';
  let { config } = load(fakeDb());
  assert.equal(get(config).body.demo, true);
  process.env.VERCEL_ENV = 'production';
  ({ config } = load(fakeDb()));
  assert.equal(get(config).body.demo, false);
  delete process.env.VERCEL_ENV;
  ({ config } = load(fakeDb()));
  assert.equal(get(config).body.demo, false);
});

/* ---------- the stand-in payment: preview only, and the real path untouched ---------- */
function loadPay(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/_pay.js', '../api/pi/approve.js', '../api/pi/complete.js']) delete require.cache[require.resolve(m)];
  return { pay: require('../api/_pay.js'), approve: require('../api/pi/approve.js'), complete: require('../api/pi/complete.js') };
}
const bearer = uid => ({ authorization: 'Bearer ' + require('../api/_session.js').issue({ uid, username: uid }) });

test('the demo payment is fenced: preview only, demo account only, demo id only', () => {
  process.env.VERCEL_ENV = 'production';
  let { pay } = loadPay(fakeDb());
  assert.equal(pay.isDemoPayment('demo_abcd1234', { uid: 'demo_buyer' }), false, 'production refuses');
  process.env.VERCEL_ENV = 'preview';
  ({ pay } = loadPay(fakeDb()));
  assert.equal(pay.isDemoPayment('demo_abcd1234', { uid: 'demo_buyer' }), true);
  assert.equal(pay.isDemoPayment('demo_abcd1234', { uid: 'a_real_user' }), false, 'a real account cannot use it');
  assert.equal(pay.isDemoPayment('pi_real_payment', { uid: 'demo_buyer' }), false, 'a real id is never treated as a demo');
  delete process.env.VERCEL_ENV;
  ({ pay } = loadPay(fakeDb()));
  assert.equal(pay.isDemoPayment('demo_abcd1234', { uid: 'demo_buyer' }), false, 'no VERCEL_ENV is not preview');
});

test('in production a demo payment id is refused before Pi or the database is asked for anything', async () => {
  process.env.VERCEL_ENV = 'production';
  process.env.PI_API_KEY = 'k';
  let piCalls = 0;
  global.fetch = async () => { piCalls++; return { ok: true, status: 200, json: async () => ({}) }; };
  const { approve } = loadPay(fakeDb());
  const r = res();
  await approve({ method: 'POST', url: '/api/pi/approve', body: { paymentId: 'demo_abcd1234', amount: 1, metadata: { type: 'listing' } }, headers: bearer('demo_buyer') }, r);
  assert.ok(r.c >= 400, 'refused');
  assert.equal(piCalls, 0, 'Pi was never called');
});

test('demo mode refuses to run against the production database when the fingerprint says so', async () => {
  process.env.VERCEL_ENV = 'preview';
  process.env.DATABASE_URL = 'postgresql://u:p@ep-prod-123.eu-central-1.aws.neon.tech/neondb';
  process.env.PROD_DATABASE_URL_FINGERPRINT = 'ep-prod-123';
  const { login } = load(fakeDb());
  const r = await post(login, { demo: 'seller' });
  assert.equal(r.c, 404, 'a preview pointed at the production database offers no demo entry');
  assert.equal(login.demoEnabled(), false);
  assert.equal(login.pointsAtProduction(), true);
  // and with a separate database the demo works again
  process.env.DATABASE_URL = 'postgresql://u:p@ep-preview-456.eu-central-1.aws.neon.tech/neondb';
  const r2 = await post(load(fakeDb()).login, { demo: 'seller' });
  assert.equal(r2.c, 200);
  delete process.env.PROD_DATABASE_URL_FINGERPRINT;
  delete process.env.DATABASE_URL;
});
