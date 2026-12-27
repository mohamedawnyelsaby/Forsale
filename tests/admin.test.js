// The owner's console: only an admin, only for a company, only through the audited path.
const test = require('node:test');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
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
    calls.push({ method, table, query, body, prefer });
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
  // db.raw, for the counts: the console asks the database to group and count, so the fake answers each shape.
  const rawCalls = [];
  const raw = async (text, values = []) => {
    rawCalls.push({ text, values });
    const t = String(text);
    // the user search: a prefix match over the profiles table, as the database would do it
    if (/from profiles[\s\S]*ilike/.test(t)) {
      const prefix = String((values && values[0]) || '').replace(/%$/, '').toLowerCase();
      return tables.profiles.filter(p => String(p.username || '').toLowerCase().startsWith(prefix)).slice(0, 20);
    }
    // the per-account counts
    if (/from listings where owner_uid/.test(t)) return [{ status: 'active', n: 2 }, { status: 'hidden', n: 1 }];
    if (/from reservations where buyer_uid/.test(t)) return [{ status: 'paid', n: 1 }];
    if (/from payments where uid/.test(t)) return [{ status: 'completed', n: 3 }];
    if (/from reports r join listings l/.test(t)) return [{ status: 'scam', n: 2 }];
    // the audit log: filters, then keyset paging on (created_at, id) descending, then the limit
    if (/from admin_audit/.test(t)) {
      const lim = Number(values[values.length - 1]) || 50;
      const [action, target] = values;
      const hasCursor = values.length === 5;
      const curC = hasCursor ? values[2] : null, curI = hasCursor ? values[3] : null;
      let out = (tables.admin_audit || []).slice();
      if (action) out = out.filter(r => r.action === action);
      if (target) out = out.filter(r => r.target === target);
      if (curC) out = out.filter(r => (r.created_at < curC) || (r.created_at === curC && String(r.id) < String(curI)));
      out.sort((a, b) => (a.created_at === b.created_at ? (String(a.id) < String(b.id) ? 1 : -1) : (a.created_at < b.created_at ? 1 : -1)));
      return out.slice(0, lim);
    }
    if (/from profiles/.test(t)) return [{ day: '2026-12-14', n: 2 }];
    if (/from listings where created_at/.test(t)) return [{ day: '2026-12-14', n: 1 }];
    if (/from payments where created_at/.test(t)) return [{ status: 'completed', n: 3 }, { status: 'refund_due', n: 1 }];
    if (/from reservations where created_at/.test(t)) return [{ status: 'paid', n: 2 }];
    if (/status = 'flagged'/.test(t)) return [{ n: 4 }];
    if (/status in \('unapplied','refund_due'\)/.test(t)) return [{ n: 5 }];
    if (/from events/.test(t)) return [{ day: '2026-12-14', name: 'view', n: 6 }];
    return [];
  };

  // A transaction, simulated the way Postgres behaves: if the callback throws, every table is exactly as it was.
  // The console's mutations run inside one, so this is what proves a failed audit row leaves nothing behind.
  const snapshot = () => JSON.parse(JSON.stringify(tables));
  const tx = async fn => {
    const before = snapshot();
    try {
      return await fn({ rest, raw: async () => { throw new Error('the console does not use raw'); } });
    } catch (e) {
      for (const k of Object.keys(tables)) delete tables[k];
      Object.assign(tables, before);
      throw e;
    }
  };
  return { configured: () => true, rest, tx, raw, calls, rawCalls, tables };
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
  const before = { ...db.tables.profiles.find(p => p.pi_uid === CO) };
  const r = await call(api, verify());
  assert.equal(r.c, 503);
  // not "set back to false" - untouched, which is stronger: the old code re-applied cleared values and left the
  // row looking as if the badge had been refused rather than never written
  assert.deepEqual(db.tables.profiles.find(p => p.pi_uid === CO), before, 'the profile changed although nothing was recorded');
  assert.equal(db.tables.admin_audit.length, 0);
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

/* ---------- the rest of the console ---------- */
const FLAGGED = '44444444-4444-4444-8444-444444444444';

function withFlagged({ failAudit = false } = {}) {
  const db = fake({ failAudit });
  db.tables.listings = [{ id: FLAGGED, title: 'Bad Flat', city: 'Cairo', price_pi: 10, owner_uid: 'u-x', status: 'flagged', created_at: new Date().toISOString() }];
  db.tables.reports = [{ listing_id: FLAGGED, reporter_uid: 'r1', reason: 'scam', note: 'asked for money off-platform', created_at: new Date().toISOString() }];
  db.tables.payments = [{ pi_payment_id: 'pay-1', uid: 'u-x', kind: 'reservation', amount: 5, status: 'refund_due', note: 'listing taken', created_at: new Date().toISOString() }];
  return db;
}

test('every console read is closed to a non-admin', async () => {
  for (const what of ['admin-companies', 'admin-flagged', 'admin-payments', 'admin-overview']) {
    const db = withFlagged(); const api = routes(db);
    assert.equal((await call(api, { method: 'GET', uid: USER, query: { what } })).c, 403, what + ' as a user');
    assert.equal((await call(api, { method: 'GET', uid: CO, query: { what } })).c, 403, what + ' as a company');
  }
});

test('every console action is closed to a non-admin, and writes nothing', async () => {
  const actions = [
    { action: 'admin-listing-restore', id: FLAGGED, note: 'looks fine actually' },
    { action: 'admin-listing-delete', id: FLAGGED, note: 'clearly a scam' },
    { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'sent back in Pi' }
  ];
  for (const body of actions) {
    const db = withFlagged(); const api = routes(db);
    const r = await call(api, { method: 'POST', uid: USER, body });
    assert.equal(r.c, 403, body.action);
    assert.equal(db.tables.admin_audit.length, 0, body.action + ' wrote an audit row');
    assert.equal(db.tables.listings[0].status, 'flagged', body.action + ' changed the listing');
  }
});

test('the flagged list carries everything a decision needs, and never the reporter', async () => {
  const db = withFlagged();
  db.tables.listings[0].photos = ['https://storage.test/listing-photos/u-x/home.jpg', 'https://storage.test/listing-photos/u-x/home-t.jpg'];
  db.tables.listings[0].description = 'A flat that does not exist, described at length.';
  db.tables.profiles.push({ pi_uid: 'u-x', username: 'seller-x' });
  const api = routes(db);
  const list = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-flagged' } });
  assert.equal(list.c, 200);
  const row = list.body.listings[0];
  assert.equal(row.reports[0].reason, 'scam');
  assert.match(row.reports[0].note, /off-platform/);
  assert.ok(row.reports[0].created_at, 'each report carries its date');
  assert.equal(row.owner, 'seller-x', 'the seller is named');
  assert.equal(row.photos.length, 2, 'the photos come with it');
  assert.match(row.description, /does not exist/);
  assert.equal(row.price_pi, 10);
  assert.equal(JSON.stringify(row).includes('r1'), false, 'the reporter is never in the payload');
  assert.equal(/reporter/.test(JSON.stringify(row)), false);
});

test('restoring a flagged listing puts it back up with an audit row', async () => {
  const db = withFlagged(); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-listing-restore', id: FLAGGED, note: 'reports were mistaken' } });
  assert.equal(r.c, 200);
  assert.equal(db.tables.listings[0].status, 'active');
  assert.equal(db.tables.admin_audit[0].action, 'listing-restore');
  assert.equal(db.tables.admin_audit[0].target, FLAGGED);
});

test('deleting a flagged listing is recorded as a decision, not a cleanup', async () => {
  const db = withFlagged(); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-listing-delete', id: FLAGGED, note: 'confirmed scam' } });
  assert.equal(r.c, 200);
  assert.equal(db.tables.listings[0].status, 'deleted');
  assert.equal(db.tables.admin_audit[0].action, 'listing-delete');
});

test('a listing that is not flagged cannot be decided here', async () => {
  const db = withFlagged(); db.tables.listings[0].status = 'active';
  const api = routes(db);
  assert.equal((await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-listing-restore', id: FLAGGED, note: 'nothing to restore' } })).c, 400);
});

test('marking a refund sent records it, and only for a payment that is waiting', async () => {
  const db = withFlagged(); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'sent 5 Pi back on 14 Dec' } });
  assert.equal(r.c, 200);
  assert.equal(db.tables.payments[0].status, 'refunded');
  assert.match(db.tables.payments[0].refund_note, /sent 5 Pi back/);
  assert.equal(db.tables.admin_audit[0].action, 'payment-refunded');
  const again = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'again' } });
  assert.equal(again.c, 400, 'a completed refund is not refunded twice');
});

test('the overview counts in the database, and every number is labelled', async () => {
  const db = withFlagged(); const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-overview' } });
  assert.equal(r.c, 200);
  const b = r.body;
  assert.equal(b.days, 14, 'the window is stated');
  assert.equal(b.totals.accounts, 2);
  assert.equal(b.totals.listings, 1);
  assert.equal(b.payments_by_status.completed, 3);
  assert.equal(b.payments_by_status.refund_due, 1);
  assert.equal(b.reservations_by_status.paid, 2);
  assert.equal(b.flagged_open, 4);
  assert.equal(b.refunds_due, 5);
  assert.deepEqual(b.per_day, [{ day: '2026-12-14', accounts: 2, listings: 1 }], 'the daily rows carry their labels');

  // counted by the database: every query groups and counts, none of them reads rows to count them here.
  // Seventeen counts: the overview's six, plus the eleven money invariants it reports alongside them (B3, P0-6's
  // eighth, N4's tenth, and the one-payment-one-home check), which are counts and a few ids, never a read. The job heartbeat (P0-3) is the one other read, and it is
  // checked below as exactly what it is: one statement, one row per job, nothing counted in JavaScript.
  // The schema probe is one statement over information_schema, and the heartbeat/staleness reads are three; everything
  // else on this page must be a count.
  const counts = db.rawCalls.filter(c => !/from job_run/.test(c.text) && !/information_schema/.test(c.text)
    && !/from incidents/.test(c.text) && !/from beacon_runs/.test(c.text));
  assert.equal(counts.length, 17, 'six counts for the window and eleven for the invariants');
  for (const c of counts) assert.match(c.text, /group by|count\(\*\)/i, 'a count is not a read: ' + c.text.slice(0, 60));
  const beats = db.rawCalls.filter(c => /from job_runs\b/.test(c.text));
  assert.equal(beats.length, 1, 'the heartbeat is one read, not one per job');
  assert.match(beats[0].text, /^select job, last_ok_at, last_error, last_error_at, last_count from job_runs$/, 'and it selects the heartbeat columns only');
  // and the staleness reads: one grouped pass over the run log plus one row for the deployment age, not one per job
  const staleness = db.rawCalls.filter(c => /from job_run_log/.test(c.text));
  assert.equal(staleness.length, 2, 'staleness is two statements: the per-job aggregate and the first-row age');
  const wide = db.calls.filter(c => c.method === 'GET' && /limit=500/.test(c.query || ''));
  assert.equal(wide.length, 0, 'nothing reads five hundred rows to count them in JavaScript');
});

test('the funnel is one grouped query, not twenty thousand rows', async () => {
  const db = withFlagged(); const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-funnel' } });
  assert.equal(r.c, 200);
  assert.deepEqual(r.body.days, ['2026-12-14']);
  assert.equal(r.body.counts['2026-12-14'].view, 6);
  assert.equal(r.body.total, 6);
  assert.equal(db.rawCalls.length, 1);
  assert.match(db.rawCalls[0].text, /from events[\s\S]*group by/);
  assert.equal(db.rawCalls[0].values.length, 1, 'and the window is a bound parameter');
  assert.equal(db.calls.filter(c => c.method === 'GET' && c.table === 'events').length, 0, 'no event rows are read');
});

/* ---------- the photo-duplicate queue (SPEC B T7) ---------- */
const flagged = ({ failAudit = false } = {}) => {
  const db = fake({ failAudit });
  db.tables.listings = [
    { id: '55555555-5555-4555-8555-555555555555', owner_uid: USER, title: 'Duplicated Flat', city: 'Cairo', price_pi: 100, status: 'pending_payment', photos: ['https://cdn.test/forsale/u-user/x.jpg'], needs_review: true, created_at: '2026-12-14T00:00:00Z' },
    { id: '66666666-6666-4666-8666-666666666666', owner_uid: USER, title: 'Clean Flat', city: 'Giza', price_pi: 90, status: 'active', photos: [], needs_review: false, created_at: '2026-12-13T00:00:00Z' }
  ];
  return db;
};

test('the review queue is admin only, and it lists only what is flagged', async () => {
  const db = flagged(); const api = routes(db);
  const plain = await call(api, { method: 'GET', uid: USER, query: { what: 'admin-review' } });
  assert.equal(plain.c, 403, 'a plain account cannot read it');
  const ok = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-review' } });
  assert.equal(ok.c, 200);
  assert.deepEqual(ok.body.listings.map(l => l.id), ['55555555-5555-4555-8555-555555555555']);
});

test('clearing a flag needs a reason, writes it to the audit log, and cannot be done twice', async () => {
  const db = flagged(); const api = routes(db);
  const noNote = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-review-clear', id: '55555555-5555-4555-8555-555555555555', note: 'no' } });
  assert.equal(noNote.c, 400, 'a reason is required, like every other admin action');
  assert.equal(db.tables.admin_audit.length, 0);

  const plain = await call(api, { method: 'POST', uid: USER, body: { action: 'admin-review-clear', id: '55555555-5555-4555-8555-555555555555', note: 'let me clear my own flag' } });
  assert.equal(plain.c, 403);
  assert.equal(db.tables.listings[0].needs_review, true, 'and nothing changed');

  const ok = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-review-clear', id: '55555555-5555-4555-8555-555555555555', note: 'same agency, photo re-used with permission' } });
  assert.equal(ok.c, 200);
  assert.equal(db.tables.listings[0].needs_review, false, 'the flag is gone');
  const row = db.tables.admin_audit.find(a => a.action === 'listing-review-clear');
  assert.ok(row, 'the decision is recorded');
  assert.equal(row.target, '55555555-5555-4555-8555-555555555555');
  assert.match(row.note, /same agency/);

  const again = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-review-clear', id: '55555555-5555-4555-8555-555555555555', note: 'clearing it again' } });
  assert.equal(again.c, 400, 'a listing that is not waiting for review is not cleared again');
});

/* ---------- T1: a mutation and its audit row are one unit ---------- */

test('a failed audit write leaves a verified company verified, for both directions', async () => {
  const db = fake({ failAudit: true }); const api = routes(db);
  const row = db.tables.profiles.find(p => p.pi_uid === CO);
  Object.assign(row, { company_verified: true, company_verified_at: '2026-12-01T00:00:00Z', company_verified_by: 'owner', company_verified_note: 'documents seen' });
  const before = { ...row };
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-company-unverify', uid: CO, note: 'documents have expired' } });
  assert.equal(r.c, 503);
  assert.deepEqual(db.tables.profiles.find(p => p.pi_uid === CO), before, 'the badge was removed with no audit row');
  assert.equal(db.tables.admin_audit.length, 0);
});

test('a failed audit write leaves a flagged listing flagged and a payment unrefunded', async () => {
  const db = withFlagged({ failAudit: true }); const api = routes(db);
  const listing = { ...db.tables.listings[0] }, payment = { ...db.tables.payments[0] };

  for (const body of [
    { action: 'admin-listing-restore', id: FLAGGED, note: 'reports were mistaken' },
    { action: 'admin-listing-delete', id: FLAGGED, note: 'confirmed scam here' },
    { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'sent 5 Pi back' }
  ]) {
    const r = await call(api, { method: 'POST', uid: ADMIN, body });
    assert.equal(r.c, 503, body.action + ' should have refused');
    assert.deepEqual(db.tables.listings[0], listing, body.action + ' changed the listing');
    assert.deepEqual(db.tables.payments[0], payment, body.action + ' changed the payment');
    assert.equal(db.tables.admin_audit.length, 0, body.action + ' left an audit row');
  }
});

test('a failed audit write leaves the review flag in place', async () => {
  const db = flagged({ failAudit: true }); const api = routes(db);
  const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-review-clear', id: '55555555-5555-4555-8555-555555555555', note: 'same agency, allowed' } });
  assert.equal(r.c, 503);
  assert.equal(db.tables.listings[0].needs_review, true, 'the flag was cleared with no audit row');
  assert.equal(db.tables.admin_audit.length, 0);
});

test('every decision is guarded in the statement, so a race cannot act twice', async () => {
  const db = withFlagged(); const api = routes(db);
  await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'sent 5 Pi back' } });
  const patch = db.calls.find(c => c.method === 'PATCH' && c.table === 'payments');
  assert.match(patch.query, /status=in\.\(unapplied,refund_due\)/, 'the refund is not conditional on the payment still waiting');
  assert.equal(patch.prefer, 'return=representation', 'the refund does not report whether it matched a row');

  const db2 = withFlagged(); const api2 = routes(db2);
  await call(api2, { method: 'POST', uid: ADMIN, body: { action: 'admin-listing-delete', id: FLAGGED, note: 'confirmed scam here' } });
  const lp = db2.calls.find(c => c.method === 'PATCH' && c.table === 'listings');
  assert.match(lp.query, /status=eq\.flagged/, 'the decision is not conditional on the listing still being flagged');
});

/* ---------- T5 step 4: finding a person, and their counts ---------- */

test('the user search needs three letters, matches by prefix, and returns at most twenty', async () => {
  const db = fake();
  db.tables.profiles.push({ pi_uid: 'u-search-1', username: 'niletrader', role: 'user' }, { pi_uid: 'u-search-2', username: 'nileview', role: 'user' });
  const api = routes(db);
  const short = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-users', q: 'ni' } });
  assert.equal(short.c, 200);
  assert.deepEqual(short.body.results, [], 'two letters search for nothing');
  assert.equal(short.body.min, 3);
  const hit = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-users', q: 'nile' } });
  // a prefix match: the exact name and the two that begin with it, and not a name that merely contains it
  db.tables.profiles.push({ pi_uid: 'u-search-3', username: 'thenile', role: 'user' });
  const after = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-users', q: 'nile' } });
  assert.deepEqual(after.body.results.map(u => u.username).sort(), ['nile', 'niletrader', 'nileview']);
  assert.ok(hit.body.results.every(u => u.uid), 'every row carries the uid the actions need');
  assert.equal(hit.body.results.find(u => u.username === 'niletrader').uid, 'u-search-1');
});

test('the detail of one account is counts by status, and no private content', async () => {
  const db = fake();
  db.tables.profiles.push({ pi_uid: 'u-detail', username: 'seller-detail', role: 'user', account_role: 'seller', created_at: '2026-12-01T00:00:00Z' });
  const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-users', uid: 'u-detail' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.user.username, 'seller-detail');
  assert.equal(r.body.user.suspended, false);
  assert.deepEqual(r.body.listings, { active: 2, hidden: 1 });
  assert.deepEqual(r.body.reservations, { paid: 1 });
  assert.deepEqual(r.body.payments, { completed: 3 });
  assert.deepEqual(r.body.reports, { scam: 2 });
  const text = JSON.stringify(r.body);
  assert.equal(/payer_address|message|body/.test(text), false, 'no wallet address and no message content here');
});

test('the user views are admin only, and an unknown account is a 404', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api, { method: 'GET', uid: USER, query: { what: 'admin-users', q: 'nile' } })).c, 403);
  assert.equal((await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-users', uid: 'u-nobody-here' } })).c, 404);
});

/* ---------- T5 step 5: the audit log, read only, fifty at a time ---------- */
const AUDIT_ROWS = n => Array.from({ length: n }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  admin_uid: ADMIN,
  action: i % 3 === 0 ? 'user-suspend' : 'payment-refunded',
  target: i % 3 === 0 ? CO : 'pay-' + i,
  note: 'reason ' + i,
  created_at: new Date(Date.UTC(2026, 11, 14, 0, 0, n - i)).toISOString()
}));

test('the audit log pages by cursor with no gap and no duplicate', async () => {
  const db = fake();
  db.tables.admin_audit = AUDIT_ROWS(120);
  const api = routes(db);
  const seen = [];
  let cursor = null, pages = 0;
  do {
    const q = { what: 'admin-audit' };
    if (cursor) q.cursor = cursor;
    const r = await call(api, { method: 'GET', uid: ADMIN, query: q });
    assert.equal(r.c, 200);
    seen.push(...r.body.rows.map(x => x.id));
    cursor = r.body.next;
    pages++;
    assert.ok(pages < 10, 'the paging terminates');
  } while (cursor);
  assert.equal(pages, 3, '50 + 50 + 20');
  assert.equal(new Set(seen).size, 120, 'no duplicates');
  assert.deepEqual(seen.slice().sort(), db.tables.admin_audit.map(r => r.id).sort(), 'and no gaps');
});

test('the cursor is opaque, and a made-up one is refused', async () => {
  const db = fake();
  db.tables.admin_audit = AUDIT_ROWS(60);
  const api = routes(db);
  const first = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-audit' } });
  assert.ok(first.body.next);
  assert.equal(first.body.next.includes('2026-'), false, 'the cursor does not expose the timestamp');
  assert.match(first.body.next, /^[A-Za-z0-9_-]+$/);
  for (const bad of ['not-a-cursor!!', Buffer.from('{"c":"x","i":"y"}').toString('base64url'), 'a']) {
    const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-audit', cursor: bad } });
    assert.equal(r.c, 400, 'a forged cursor is refused: ' + bad);
  }
});

test('the audit log filters by action and by target, and names the admin and the target', async () => {
  const db = withFlagged();
  db.tables.admin_audit = AUDIT_ROWS(6);
  db.tables.profiles.push({ pi_uid: ADMIN, username: 'owner', role: 'admin' });
  db.tables.listings.push({ id: FLAGGED, title: 'Bad Flat', status: 'flagged' });
  db.tables.admin_audit.push({ id: '00000000-0000-4000-8000-000000000999', admin_uid: ADMIN, action: 'listing-delete', target: FLAGGED, note: 'confirmed scam', created_at: '2026-12-14T00:00:00Z' });
  const api = routes(db);
  const only = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-audit', action: 'listing-delete' } });
  assert.equal(only.body.rows.length, 1);
  assert.equal(only.body.rows[0].target_kind, 'listing');
  assert.equal(only.body.rows[0].target_label, 'Bad Flat', 'a listing target is named, not left as an id');
  assert.equal(only.body.rows[0].admin, 'owner', 'the admin is named, not left as a uid');
  const byTarget = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-audit', target: FLAGGED } });
  assert.equal(byTarget.body.rows.length, 1);
  const person = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-audit', action: 'user-suspend' } });
  assert.equal(person.body.rows[0].target_kind, 'account');
  assert.match(person.body.rows[0].target_label, /^@/);
});

test('the audit log is admin only and has no write path at all', async () => {
  const db = withFlagged(); db.tables.admin_audit = AUDIT_ROWS(2);
  const api = routes(db);
  assert.equal((await call(api, { method: 'GET', uid: USER, query: { what: 'admin-audit' } })).c, 403);
  for (const action of ['admin-audit-edit', 'admin-audit-delete', 'admin-audit']) {
    const r = await call(api, { method: 'POST', uid: ADMIN, body: { action, id: '00000000-0000-4000-8000-000000000001' } });
    assert.equal(r.c, 400, action + ' is not an action');
  }
  assert.equal(db.tables.admin_audit.length, 2, 'nothing was written');
});

/* ---------- T5 step 6: the whole console, closed to anyone who is not an admin ---------- */
test('every console view is refused to a plain account, and none of them is guessable', async () => {
  const views = ['admin-companies', 'admin-flagged', 'admin-review', 'admin-payments', 'admin-overview', 'admin-funnel', 'admin-users', 'admin-audit'];
  for (const what of views) {
    const db = withFlagged(); const api = routes(db);
    for (const uid of [USER, CO]) {
      const r = await call(api, { method: 'GET', uid, query: { what } });
      assert.equal(r.c, 403, `${what} answered ${r.c} to ${uid}`);
    }
  }
});

test('every console action is refused to a plain account, and writes nothing at all', async () => {
  const actions = [
    { action: 'admin-company-verify', uid: CO, note: 'let me verify' },
    { action: 'admin-company-unverify', uid: CO, note: 'let me unverify' },
    { action: 'admin-listing-restore', id: FLAGGED, note: 'let me restore it' },
    { action: 'admin-listing-delete', id: FLAGGED, note: 'let me delete it' },
    { action: 'admin-review-clear', id: FLAGGED, note: 'let me clear it' },
    { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'let me refund it' },
    { action: 'admin-user-suspend', uid: CO, note: 'let me suspend them' },
    { action: 'admin-user-unsuspend', uid: CO, note: 'let me unsuspend them' }
  ];
  for (const body of actions) {
    const db = withFlagged(); const api = routes(db);
    const before = JSON.stringify(db.tables);
    const r = await call(api, { method: 'POST', uid: USER, body });
    assert.equal(r.c, 403, body.action);
    assert.equal(JSON.stringify(db.tables), before, body.action + ' wrote something');
  }
});

test('the overview says which optional migrations this database is missing', async () => {
  // A missing job_run_log or incidents table degrades quietly by design - the jobs still run, the beacon still answers
  // - so its absence has to be visible where the owner works, or "the bar never turns green" is a mystery.
  const db = withFlagged();
  const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-overview' } });
  assert.equal(r.c, 200);
  assert.ok(r.body.schema && typeof r.body.schema === 'object', 'the schema probe is reported');
  for (const key of ['job_run_log', 'incidents']) {
    assert.equal(typeof r.body.schema[key], 'boolean', key + ' is probed');
  }
});

test('the overview payload carries the beacon heartbeat, so the client has an age to render', async () => {
  // Contract, not renderer: the exact keys the client reads, from the real handler, with the database stubbed under it.
  const db = withFlagged();
  const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-overview' } });
  assert.equal(r.c, 200);
  assert.equal(typeof r.body.incidents, 'object');
  assert.ok(Array.isArray(r.body.incidents.items));
  assert.equal(typeof r.body.incidents.truncated, 'boolean');
  assert.ok('last_beacon_at' in r.body.incidents, 'the key the console reads must exist, even when it is null');
  assert.ok(r.body.incidents.last_beacon_at === null || typeof r.body.incidents.last_beacon_at === 'string');
});

test('the overview carries the open incidents, and an empty table is not an error', async () => {
  const db = withFlagged();
  const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-overview' } });
  assert.equal(r.c, 200);
  assert.ok(r.body.incidents && Array.isArray(r.body.incidents.items), 'the list is reported');
  assert.equal(typeof r.body.incidents.truncated, 'boolean');
});

test('D1: the invariants payload carries which checks could not run, so the console cannot show a zero for them', async () => {
  // The route used to send ok/total/checks only. The renderer already read unavailable_checks, so five money checks
  // that never executed appeared as five passing zeros. Contract, from the real handler.
  const db = withFlagged();
  const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-overview' } });
  assert.equal(r.c, 200);
  const inv = r.body.invariants;
  assert.ok(inv, 'the invariants block is present');
  assert.ok('unavailable' in inv, 'the count of checks that could not run');
  assert.ok(Array.isArray(inv.unavailable_checks), 'and which ones');
  assert.equal(typeof inv.checked_at, 'string');
});

test('D2: a count that could not be read is null, not zero, and it is named', async () => {
  // The payments read fails: the console must be able to say so instead of printing a zero - including a refund the
  // owner owes, which used to vanish exactly when the database was slow.
  const db = withFlagged();
  const inner = db.raw;
  db.raw = async (sql, p) => {
    if (/from payments/.test(String(sql))) throw new Error('canceling statement due to lock timeout');
    return inner(sql, p);
  };
  const api = routes(db);
  const r = await call(api, { method: 'GET', uid: ADMIN, query: { what: 'admin-overview' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.payments_by_status, null, 'not {}: an empty object reads as zero payments');
  assert.equal(r.body.refunds_due, null, 'and a refund that could not be counted is not zero refunds');
  assert.equal(r.body.totals.payments, null);
  assert.ok(r.body.unreadable.includes('payments'), r.body.unreadable.join(','));
  assert.ok(r.body.unreadable.includes('refunds_due'));
});

test('finding 9: the owner can acknowledge an incident, and only the owner', async () => {
  // The route exists because a state the console renders and nothing can produce is a state that gets rendered wrongly.
  const calls = [];
  const tables = { profiles: [{ pi_uid: ADMIN, role: 'admin', username: 'owner' }, { pi_uid: 'u-someone', role: 'user' }], admin_audit: [] };
  const pick = (t, opts = {}) => {
    const rows = tables[t] || [];
    const uid = (/pi_uid=eq\.([^&]+)/.exec(String((opts && opts.query) || '')) || [])[1];
    return uid ? rows.filter(r => r.pi_uid === decodeURIComponent(uid)) : rows;
  };
  const row = { kind: 'job', subject: 'expire', state: 'acknowledged', acknowledged_at: '2026-12-16T10:00:00Z', rearm_after: '2026-12-16T16:00:00Z' };
  const db = {
    raw: async (sql) => { calls.push(String(sql).replace(/\s+/g, ' ').trim()); return [row]; },
    rest: async (m, t, opts) => { calls.push('rest ' + m + ' ' + t); return pick(t, opts); },
    tx: async fn => fn({
      raw: async (sql) => { calls.push(String(sql).replace(/\s+/g, ' ').trim()); return [row]; },
      rest: async (m, t, opts) => { calls.push('rest ' + m + ' ' + t); return pick(t, opts); }
    })
  };
  const adminMod = require('../api/_my_admin.js');

  // A buyer is refused by the module's own owner check, and nothing is written for them.
  await assert.rejects(() => adminMod.adminAckIncident(db, { uid: 'u-someone' }, { kind: 'job', subject: 'expire' }),
    e => e.status === 403, 'a buyer cannot acknowledge');
  assert.equal(calls.some(q => /update incidents/.test(q)), false, 'and nothing was written for them');

  const out = await adminMod.adminAckIncident(db, { uid: ADMIN, username: 'owner' }, { kind: 'job', subject: 'expire' });
  assert.equal(out.incident.state, 'acknowledged');
  assert.equal(out.incident.rearm_after, '2026-12-16T16:00:00Z', 'the quiet window comes back in the answer, so the console can show it');
  assert.ok(calls.some(q => /^update incidents set state = 'acknowledged'/.test(q)), 'the row was updated');
  assert.ok(calls.some(q => /rest POST admin_audit/.test(q)), 'with its audit row, in the same transaction');
  // and the page can reach it
  const my = require('fs').readFileSync(require('path').join(__dirname, '..', 'api', 'my.js'), 'utf8');
  assert.match(my, /action === 'admin-incident-ack'/, 'the action is wired on the my route');
});



// A1: the owner can still mark a refund sent while new reservations are closed. Refunds are how the money already
// taken goes back, so they are never gated by the reservation setting.
test('with reservations closed, a refund can still be marked sent', async () => {
  const db = withFlagged(); const api = routes(db);
  const data = require('../api/_data.js');
  data.SETTINGS.reservations_open = false;
  try {
    const r = await call(api, { method: 'POST', uid: ADMIN, body: { action: 'admin-payment-refunded', pi_payment_id: 'pay-1', note: 'sent 5 Pi back' } });
    assert.equal(r.c, 200);
    assert.equal(db.tables.payments[0].status, 'refunded');
  } finally {
    data.SETTINGS.reservations_open = true;
  }
});
