// Account suspension (T4): one helper, every write path, and money that is never stranded.
//
// The rules this file holds: a suspended account can read everything and write nothing, except the things that
// finish money already in flight; a payment that lands for a suspended buyer becomes a refund the owner can see; a
// suspended seller's listings are not offered to anyone, whatever their status says; and the decision itself is
// audited with what it changed.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-suspension';
process.env.PI_API_KEY = 'test-pi-key';
const { issue } = require('../api/_session.js');

const ADMIN = 'u-admin', SUSPENDED = 'u-suspended', ACTIVE = 'u-active', DEMO = 'demo_seller';
const LISTING = '88888888-8888-4888-8888-888888888888';
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });

function fake({ failAudit = false } = {}) {
  const tables = {
    profiles: [
      { pi_uid: ADMIN, username: 'owner', role: 'admin', account_role: 'seller' },
      { pi_uid: SUSPENDED, username: 'banned', role: 'user', account_role: 'seller', suspended_at: '2026-12-14T00:00:00Z', suspended_by: ADMIN, suspended_note: 'repeated fake listings' },
      { pi_uid: ACTIVE, username: 'fine', role: 'user', account_role: 'seller', suspended_at: null },
      { pi_uid: DEMO, username: 'demo_seller', role: 'user', account_role: 'seller' }
    ],
    listings: [
      { id: LISTING, owner_uid: SUSPENDED, title: 'Hidden Home', city: 'Cairo', type: 'apt', price_pi: 100, status: 'active', photos: [], created_at: '2026-12-14T00:00:00Z' }
    ],
    reservations: [], payments: [], messages: [], company_members: [], saved_searches: [], admin_audit: [], events: [], reports: []
  };
  const calls = [];
  const filter = (row, qs) => {
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      if (i < 0) continue;
      const op = v.slice(0, i), val = v.slice(i + 1);
      const cell = String(row[k] == null ? '' : row[k]);
      if (op === 'eq' && cell !== val) return false;
      if (op === 'neq' && cell === val) return false;
      if (op === 'in') { const list = val.replace(/^\(|\)$/g, '').split(',').map(decodeURIComponent); if (!list.includes(cell)) return false; }
    }
    return true;
  };
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') { const out = rows.filter(r => filter(r, qs)); const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out; }
    if (method === 'POST') {
      if (table === 'admin_audit' && failAudit) throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42P01' });
      rows.push({ ...body });
      return rep ? [body] : undefined;
    }
    if (method === 'PATCH') { const out = rows.filter(r => filter(r, qs)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined; }
    if (method === 'DELETE') { const out = rows.filter(r => filter(r, qs)); out.forEach(r => { const i = rows.indexOf(r); if (i >= 0) rows.splice(i, 1); }); return undefined; }
    throw new Error('unsupported ' + method);
  };
  const tx = async fn => {
    const before = JSON.parse(JSON.stringify(tables));
    try { return await fn({ rest, raw: async () => [] }); }
    catch (e) { for (const k of Object.keys(tables)) delete tables[k]; Object.assign(tables, before); throw e; }
  };
  return { configured: () => true, rest, tx, calls, tables };
}

const load = db => {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/my.js', '../api/_my_admin.js', '../api/listings.js', '../api/report.js', '../api/_pay.js', '../api/_auth.js', '../api/_my_account.js']) {
    delete require.cache[require.resolve(m)];
  }
  return {
    my: require('../api/my.js'),
    admin: require('../api/_my_admin.js'),
    listings: require('../api/listings.js'),
    report: require('../api/report.js'),
    pay: require('../api/_pay.js'),
    auth: require('../api/_auth.js'),
    account: require('../api/_my_account.js')
  };
};

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {}, send(j) { this.body = j; } });
const call = async (handler, { method = 'POST', uid, query = {}, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/x', query, body, headers: uid ? { authorization: bearer(uid) } : {} }, r);
  return r;
};

test('the helper is the only place that decides, and it says so in words', async () => {
  const db = fake(); const m = load(db);
  assert.equal(m.auth.requireActive({ uid: ACTIVE, suspended: false }).uid, ACTIVE);
  assert.doesNotThrow(() => m.auth.requireActive({ uid: ACTIVE }), 'no flag at all is not suspended');
  assert.throws(() => m.auth.requireActive({ uid: SUSPENDED, suspended: true }), e => e.status === 403 && /suspended/.test(e.message));
  assert.equal(await m.auth.isSuspended(SUSPENDED), true);
  assert.equal(await m.auth.isSuspended(ACTIVE), false);
  assert.equal(await m.auth.isSuspended('nobody'), false, 'an unknown account is not suspended');
});

test('every write a suspended account may not make is refused, and nothing is written', async () => {
  const db = fake(); const m = load(db);
  const blocked = [
    { action: 'message-send', reservation_id: '99999999-9999-4999-8999-999999999999', body: 'hello' },
    { action: 'team-add', uid: 'u-new', role: 'member' },
    { action: 'team-remove', uid: 'u-new' },
    { action: 'role', role: 'company', company_name: 'Fake Realty' },
    { action: 'search-save', filters: { city: 'Cairo' } }
  ];
  for (const body of blocked) {
    const before = JSON.stringify(db.tables);
    const r = await call(m.my, { uid: SUSPENDED, body });
    assert.equal(r.c, 403, body.action + ' was not refused');
    assert.match(JSON.stringify(r.body), /suspended/);
    assert.equal(JSON.stringify(db.tables), before, body.action + ' wrote something');
  }
});

test('the same writes still work for an account that is not suspended', async () => {
  const db = fake(); const m = load(db);
  const r = await call(m.my, { uid: ACTIVE, body: { action: 'search-save', filters: { city: 'Cairo' } } });
  assert.notEqual(r.c, 403, 'an ordinary account is not refused');
});

test('a suspended account can still read, and can still clean up after itself', async () => {
  const db = fake(); const m = load(db);
  const me = await call(m.my, { method: 'GET', uid: SUSPENDED, query: { what: 'me' } });
  assert.equal(me.c, 200, 'reading is allowed: otherwise the person cannot see why');
  assert.equal(me.body.suspended, true, 'and the account is told, as a boolean and nothing more');
  const plain = await call(m.my, { method: 'GET', uid: ACTIVE, query: { what: 'me' } });
  assert.equal(plain.body.suspended, false);
  for (const body of [{ action: 'search-delete', id: 'x' }, { action: 'messages-seen', reservation_id: '99999999-9999-4999-8999-999999999999' }]) {
    const r = await call(m.my, { uid: SUSPENDED, body });
    assert.notEqual(r.c, 403, body.action + ' should still be allowed');
  }
});

test('a suspended seller cannot publish, edit or delete a listing, but can still read one', async () => {
  const db = fake(); const m = load(db);
  const create = await call(m.listings, { method: 'POST', uid: SUSPENDED, body: { title: 'New Home', city: 'Cairo', type: 'apt', price_pi: 10 } });
  assert.equal(create.c, 403);
  const edit = await call(m.listings, { method: 'PATCH', uid: SUSPENDED, query: { id: LISTING }, body: { title: 'Renamed home' } });
  assert.equal(edit.c, 403);
  const del = await call(m.listings, { method: 'DELETE', uid: SUSPENDED, query: { id: LISTING } });
  assert.equal(del.c, 403);
  assert.equal(db.tables.listings[0].title, 'Hidden Home', 'nothing was renamed');
  assert.equal(db.tables.listings[0].status, 'active', 'and nothing was deleted');
});

test('a suspended account cannot report anyone', async () => {
  const db = fake(); const m = load(db);
  const r = await call(m.report, { uid: SUSPENDED, body: { listing_id: LISTING, reason: 'spam', note: 'reporting my own listing' } });
  assert.equal(r.c, 403);
  assert.equal(db.tables.reports.length, 0);
});

test('a suspended seller\'s listing is not shown to a visitor, whatever its status says', async () => {
  const db = fake(); const m = load(db);
  const r = await call(m.listings, { method: 'GET', uid: null, query: { id: LISTING } });
  assert.equal(r.c, 404, 'the listing still says active, and is still not offered');
});

test('a suspended buyer\'s reservation never lands: the payment becomes a refund to settle', async () => {
  const db = fake();
  db.tables.payments.push({ pi_payment_id: 'pay-sus', uid: SUSPENDED, kind: 'reservation', listing_ref: LISTING, amount: 5, status: 'approved' });
  const m = load(db);
  const out = await m.pay.applyEffects({ pi_payment_id: 'pay-sus', uid: SUSPENDED, kind: 'reservation', listing_ref: LISTING }, 'c'.repeat(64));
  assert.equal(out.applied, false);
  assert.equal(out.reason, 'account suspended');
  const row = db.tables.payments.find(p => p.pi_payment_id === 'pay-sus');
  assert.equal(row.status, 'unapplied');
  assert.equal(row.note, 'account suspended');
  assert.equal(db.tables.reservations.length, 0, 'no reservation was created');
});

test('the public search carries the suspension clause, and the filter is the database\'s', async () => {
  const search = require('../api/_search.js');
  const { where } = search.filterWhere(search.parse({}));
  assert.ok(where.some(w => /not exists \(select 1 from profiles/.test(w)), 'the search does not exclude a suspended owner');
  assert.ok(where.some(w => /suspended_at is not null/.test(w)));
});

/* ---------- the decision itself ---------- */
const suspend = (db, body) => load(db).admin.suspendUser(db, { uid: ADMIN, username: 'owner' }, body);
const unsuspend = (db, body) => load(db).admin.unsuspendUser(db, { uid: ADMIN, username: 'owner' }, body);

test('suspending hides the account\'s active listings and records the count in the audit note', async () => {
  const db = fake();
  const out = await suspend(db, { uid: ACTIVE, note: 'three fake listings reported' });
  assert.equal(out.suspended, true);
  assert.equal(out.hidden, 0, 'this account had no active listings');
  const row = db.tables.profiles.find(p => p.pi_uid === ACTIVE);
  assert.ok(row.suspended_at);
  assert.equal(row.suspended_by, ADMIN);
  assert.equal(row.suspended_note, 'three fake listings reported');
  const audit = db.tables.admin_audit.find(a => a.action === 'user-suspend');
  assert.equal(audit.target, ACTIVE);
  assert.match(audit.note, /three fake listings reported/);

  const db2 = fake();
  db2.tables.listings.push({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner_uid: ACTIVE, title: 'Real Home', city: 'Cairo', status: 'active' });
  const out2 = await suspend(db2, { uid: ACTIVE, note: 'reported by three people' });
  assert.equal(out2.hidden, 1);
  assert.equal(db2.tables.listings.find(l => l.owner_uid === ACTIVE).status, 'hidden', 'the listing is hidden');
  assert.match(db2.tables.admin_audit.find(a => a.action === 'user-suspend').note, /1 active listing/);
});

test('the refusals: self, an admin, a demo account, an unknown uid, and a double decision', async () => {
  const db = fake();
  const cases = [
    [{ uid: ADMIN, note: 'suspending myself' }, 400],
    [{ uid: DEMO, note: 'a demo account here' }, 400],
    [{ uid: 'u-does-not-exist', note: 'who is this person' }, 404],
    [{ uid: SUSPENDED, note: 'already suspended now' }, 409],
    [{ uid: ACTIVE, note: 'no' }, 400]
  ];
  for (const [body, status] of cases) {
    await assert.rejects(() => suspend(db, body), e => e.status === status, JSON.stringify(body) + ' should be ' + status);
  }
  assert.equal(db.tables.admin_audit.length, 0, 'a refused decision records nothing');
});

test('unsuspending restores the ability to write, and leaves the hidden listings hidden', async () => {
  const db = fake();
  db.tables.listings.push({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner_uid: ACTIVE, title: 'Real Home', city: 'Cairo', status: 'active' });
  await suspend(db, { uid: ACTIVE, note: 'reported by three people' });
  const out = await unsuspend(db, { uid: ACTIVE, note: 'the reports were mistaken' });
  assert.equal(out.suspended, false);
  const row = db.tables.profiles.find(p => p.pi_uid === ACTIVE);
  assert.equal(row.suspended_at, null);
  assert.equal(row.suspended_by, null);
  assert.equal(row.suspended_note, null);
  assert.equal(db.tables.listings.find(l => l.owner_uid === ACTIVE).status, 'hidden', 'the owner shows it again, not the admin');
  assert.equal(db.tables.admin_audit.filter(a => /user-/.test(a.action)).length, 2, 'both decisions are recorded');
});

test('a suspension whose audit row fails leaves the account exactly as it was', async () => {
  const db = fake({ failAudit: true });
  db.tables.listings.push({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner_uid: ACTIVE, title: 'Real Home', city: 'Cairo', status: 'active' });
  const before = JSON.stringify(db.tables.profiles.find(p => p.pi_uid === ACTIVE));
  await assert.rejects(() => suspend(db, { uid: ACTIVE, note: 'reported by three people' }), e => e.status === 503);
  assert.equal(JSON.stringify(db.tables.profiles.find(p => p.pi_uid === ACTIVE)), before, 'the account is untouched');
  assert.equal(db.tables.listings.find(l => l.owner_uid === ACTIVE).status, 'active', 'and so is its listing');
  assert.equal(db.tables.admin_audit.length, 0);
});

test('only an admin can suspend anyone', async () => {
  const db = fake(); const m = load(db);
  const r = await call(m.my, { uid: ACTIVE, body: { action: 'admin-user-suspend', uid: SUSPENDED, note: 'let me suspend them' } });
  assert.equal(r.c, 403);
  assert.equal(db.tables.admin_audit.length, 0);
  const viaRoute = await call(m.my, { uid: ADMIN, body: { action: 'admin-user-suspend', uid: ACTIVE, note: 'three fake listings reported' } });
  assert.equal(viaRoute.c, 200);
  assert.equal(viaRoute.body.suspended, true);
});
