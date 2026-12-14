// The owner's console: only an admin, only for a company, only through the audited path.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-admin';
const { issue } = require('../api/_session');

const ADMIN = 'u-admin', USER = 'u-user', CO = 'u-co', DEMO = 'demo_company';

function fake({ failAudit = false, noBadgeColumns = false } = {}) {
  const tables = {
    profiles: [
      { pi_uid: ADMIN, username: 'owner', role: 'admin', account_role: 'seller' },
      { pi_uid: USER, username: 'someone', role: 'user', account_role: 'company', company_name: 'Someone Co' },
      { pi_uid: CO, username: 'nile', role: 'user', account_role: 'company', company_name: 'Nile Realty' },
      { pi_uid: DEMO, username: 'demo_company', role: 'user', account_role: 'company', company_name: 'Demo Realty' }
    ],
    admin_audit: []
  };
  const calls = [];
  const match = (row, filters) => filters.every(([col, op, val]) => {
    const v = row[col];
    if (op === 'eq') return String(v) === String(val);
    if (op === 'neq') return String(v) !== String(val);
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    if (table === 'profiles' && /select=[^&]*company_verified/.test(query) && noBadgeColumns) {
      throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42703' });
    }
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      filters.push([k, v.slice(0, i), v.slice(i + 1)]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') { const out = rows.filter(r => match(r, filters)); const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out; }
    if (method === 'POST') {
      if (table === 'admin_audit' && failAudit) throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42P01' });
      rows.push({ ...body }); return rep ? [body] : undefined;
    }
    if (method === 'PATCH') { const out = rows.filter(r => match(r, filters)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined; }
    throw new Error('unsupported ' + method);
  };
  return { configured: () => true, rest, calls, tables };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/my.js', '../api/_my_admin.js']) delete require.cache[require.resolve(m)];
  return require('../api/my.js');
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const call = async (handler, { method = 'POST', uid, query = {}, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/my', query, body, headers: uid ? { authorization: 'Bearer ' + issue({ uid, username: uid }) } : {} }, r);
  return r;
};

const verify = (uid, extra = {}) => ({ method: 'POST', uid: ADMIN, body: { action: 'admin-company-verify', uid: CO, note: 'documents reviewed today', ...extra } });

test('a signed-in user who is not an admin cannot verify anything', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: USER, body: { action: 'admin-company-verify', uid: CO, note: 'let me in please' } });
  assert.equal(r.c, 403);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === CO).company_verified, undefined);
});

test('the admin role is read from the database, not from the session', async () => {
  const db = fake();
  // the session claims admin for a uid whose profile is a plain user
  const api = routes(db);
  const r = await call(api, { method: 'POST', uid: USER, body: { action: 'admin-company-verify', uid: CO, note: 'session says I am admin' } });
  assert.equal(r.c, 403);
  assert.equal(db.tables.admin_audit.length, 0);
});

test('an admin verifies a company: badge set, audit row written', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api, verify());
  assert.equal(r.c, 200);
  const p = db.tables.profiles.find(x => x.pi_uid === CO);
  assert.equal(p.company_verified, true);
  assert.ok(p.company_verified_at);
  assert.equal(p.company_verified_by, ADMIN);
  assert.equal(p.company_verified_note, 'documents reviewed today');
  assert.equal(db.tables.admin_audit.length, 1);
  assert.equal(db.tables.admin_audit[0].action, 'company-verify');
  assert.equal(db.tables.admin_audit[0].target, CO);
});

test('a demo account can never be verified', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api, verify(DEMO, { uid: DEMO }));
  assert.equal(r.c, 400);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === DEMO).company_verified, undefined);
});

test('a personal account cannot carry the badge', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-company-verify', uid: ADMIN, note: 'verifying myself' } });
  assert.equal(r.c, 400, 'an admin is not a company');
});

test('the note has to be a real sentence', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api, verify(CO, { note: 'ok' }))).c, 400);
  assert.equal((await call(api, verify(CO, { note: 'x'.repeat(501) }))).c, 400);
  assert.equal(db.tables.admin_audit.length, 0);
});

test('unverify takes it back and records that too', async () => {
  const db = fake(); const api = routes(db);
  await call(api, verify());
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-company-unverify', uid: CO, note: 'documents no longer valid' } });
  assert.equal(r.c, 200);
  const p = db.tables.profiles.find(x => x.pi_uid === CO);
  assert.equal(p.company_verified, false);
  assert.equal(p.company_verified_at, null);
  assert.equal(p.company_verified_by, null);
  assert.equal(db.tables.admin_audit.length, 2);
  assert.equal(db.tables.admin_audit[1].action, 'company-unverify');
});

test('if the audit cannot be written, nothing is granted', async () => {
  const db = fake({ failAudit: true }); const api = routes(db);
  const r = await call(api, verify());
  assert.equal(r.c, 503);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === CO).company_verified, false, 'the badge was rolled back');
});

test('what=admin-companies is the owner console and nobody else', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api, { method: 'GET', uid: USER, query: { what: 'admin-companies' } })).c, 403);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-companies' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.migrated, true);
  assert.deepEqual(r.body.companies.map(c => c.name).sort(), ['Demo Realty', 'Nile Realty', 'Someone Co']);
  assert.equal(r.body.companies.every(c => c.verified === false), true);
});

test('with the badge migration missing, the console still lists companies and says so', async () => {
  const db = fake({ noBadgeColumns: true }); const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-companies' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.migrated, false);
  assert.equal(r.body.companies.length, 3);
});

test('an admin action with no session at all is refused before anything else', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: null, body: { action: 'admin-company-verify', uid: CO, note: 'no session here' } });
  assert.equal(r.c, 401);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === CO).company_verified, undefined);
});

test('a non-admin cannot reach the owner console by asking for it directly', async () => {
  const db = fake(); const api = routes(db);
  for (const uid of [USER, CO]) {
    const r = await call(api, { method: 'GET', uid, query: { what: 'admin-companies' } });
    assert.equal(r.c, 403, uid + ' must not read the console');
  }
  assert.equal(db.tables.admin_audit.length, 0);
});
