// The three blockers from the auth and permissions audit, each as a check that fails on the code before the fix.
//
// These are the ones where a database hiccup or a bad string turned into a wrong answer rather than an error: an
// account that could never be deleted, a second page of the audit log that always answered 500, and a suspension
// check that said "nobody is suspended" whenever the read failed.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

process.env.SESSION_SECRET = 'test-secret-for-audit-auth';

const enc = v => encodeURIComponent(String(v));
const ADMIN = { uid: 'u-admin', username: 'admin' };

function load(modulePath, db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  delete require.cache[require.resolve(modulePath)];
  return require(modulePath);
}

/* ---------- B1: an account deletion that can never run ---------- */
test('B1 the deletion gate reads the seller\'s own live reservations without an embed the translator rejects', async () => {
  const calls = [];
  const db = {
    configured: () => true,
    rest: async (method, table, { query = '' } = {}) => {
      calls.push(table + ' ' + query);
      // the real translator accepts only alias:rel(columns); an !inner embed is rejected outright, which is what made
      // every deletion answer 503
      if (/!inner/.test(query)) throw Object.assign(new Error('unsupported select'), { status: 400 });
      if (table === 'reservations' && /buyer_uid=eq/.test(query)) return [];
      if (table === 'payments') return [];
      if (table === 'listings' && /owner_uid=eq/.test(query)) return [{ id: 'aaaaaaaa-1111-4111-8111-111111111111' }];
      if (table === 'reservations' && /listing_id=in\./.test(query)) return [{ id: 'r-1' }];
      return [];
    }
  };
  const privacy = load('../api/_my_privacy.js', db);
  const out = await privacy.blockers(db, 'u-seller');
  assert.deepEqual(out, { reservation: false, payment: false, selling: true },
    'the seller holds a live reservation on their own listing, so deletion is blocked for that reason');
  assert.ok(calls.every(c => !c.includes('!inner')), 'no query uses an embed the translator cannot parse: ' + calls.join(' | '));
  assert.ok(calls.some(c => /reservations listing_id=in\./.test(c)), 'and the reservation query is scoped to their listings');
});

/* ---------- B2: page two of the audit log ---------- */
test('B2 the audit cursor is an ISO instant, so the second page does not answer 500', async () => {
  const id = 'bbbbbbbb-2222-4222-8222-222222222222';
  const db = {
    configured: () => true,
    rest: async (method, table) => (table === 'profiles' ? [{ pi_uid: ADMIN.uid, role: 'admin' }] : []),
    raw: async (sql, params) => {
      if (!/admin_audit/.test(String(sql))) return [];
      // the second page is the one built from the cursor: one row, no more
      // a cursor call carries five values (action, target, c, i, limit); the first page carries three
      if (params.length >= 5) return [{ id, admin_uid: ADMIN.uid, action: 'payment-retry', target: 'p-1', note: 'x', created_at: new Date('2026-12-16T09:00:00Z') }];
      // a full page plus one, which is how the query asks "is there more"
      const rows = [];
      for (let i = 0; i < 51; i++) {
        rows.push({ id: 'dddddddd-' + String(i).padStart(4, '0') + '-4444-8444-444444444444', admin_uid: ADMIN.uid,
          action: 'user-suspend', target: 'u-' + i, note: 'y', created_at: new Date(Date.parse('2026-12-16T10:00:00Z') - i * 60e3) });
      }
      rows[50] = { id, admin_uid: ADMIN.uid, action: 'payment-retry', target: 'p-1', note: 'x', created_at: new Date('2026-12-16T09:00:00Z') };
      return rows;
    }
  };
  const admin = load('../api/_my_admin.js', db);
  const first = await admin.adminAudit(db, ADMIN, {});
  assert.ok(first.next, 'a full page hands back a cursor');
  const decoded = JSON.parse(Buffer.from(first.next, 'base64url').toString('utf8'));
  assert.match(decoded.c, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, 'the cursor carries an ISO instant, not a JS Date string: ' + decoded.c);
  // the old cursor was String(date) - "Wed Dec 16 2026 09:11:00 GMT+0200 (...)" - which the route accepts and Postgres
  // then rejects, so page two always answered 500. What it carries now is an instant the database can parse.
  assert.equal(new Date(decoded.c).toISOString(), decoded.c.replace(/(\.\d{3})?Z$/, '.000Z').replace(/T(\d{2}:\d{2}:\d{2})$/, 'T$1.000Z'));
  const second = await admin.adminAudit(db, ADMIN, { cursor: first.next });
  assert.ok(Array.isArray(second.rows), 'and the cursor is accepted back');
});

/* ---------- B3: a suspension check that fails open ---------- */
test('B3 a failed profiles read answers 503 instead of "nobody is suspended"', async () => {
  const { issue } = load('../api/_session.js', { configured: () => false, rest: async () => [] });
  const token = 'Bearer ' + issue({ uid: 'u-x', username: 'x' });

  const broken = { configured: () => true, rest: async () => { throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }); } };
  const authBroken = load('../api/_auth.js', broken);
  await assert.rejects(() => authBroken.requireUser({ headers: { authorization: token } }), e => e.status === 503,
    'a read that failed is not an answer about the account');
  await assert.rejects(() => authBroken.isSuspended('u-x'), e => e.status === 503, 'and it is not an answer about suspension either');

  // a column this database does not have yet is a different thing: that is "no suspension here", which is what the
  // code said before the column existed
  const old = { configured: () => true, rest: async () => { throw Object.assign(new Error('column does not exist'), { code: '42703' }); } };
  const authOld = load('../api/_auth.js', old);
  const user = await authOld.requireUser({ headers: { authorization: token } });
  assert.equal(user.suspended, false, 'a missing column reads as not suspended, and the request goes through');
  assert.equal(await authOld.isSuspended('u-x'), false);
});
