// The six money invariants: counted, reported, never repaired.
//
// checkInvariants is the answer to "is the money in a state a human would recognise?" - it reads, counts, and hands
// back a few ids. It must never write, and it must be right about each of the six ways a marketplace's money can
// come apart. This file seeds each one and checks the count, the ids, and that nothing was changed.
const test = require('node:test'), assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-invariants';

const L = '11111111-1111-4111-8111-111111111111';
const L2 = '22222222-2222-4222-8222-222222222222';
const R = '33333333-3333-4333-8333-333333333333';
const ADMIN = 'u-admin';

function fake({ tables = {}, rawOverride = null } = {}) {
  const t = {
    profiles: [{ pi_uid: ADMIN, username: 'owner', role: 'admin' }],
    listings: [], reservations: [], payments: [],
    ...tables
  };
  const writes = [];
  const hit = (row, filters) => filters.every(([c, op, v]) => op === 'eq' ? String(row[c]) === String(v) : true);
  const rest = async (method, table, { query = '', body } = {}) => {
    if (method !== 'GET') { writes.push({ method, table }); return []; }
    const rows = t[table] || [];
    const filters = [];
    for (const [k, v] of new URLSearchParams(query || '')) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      const i = v.indexOf('.'); filters.push([k, v.slice(0, i), decodeURIComponent(v.slice(i + 1))]);
    }
    return rows.filter(r => hit(r, filters)).map(r => ({ ...r }));
  };
  // The six statements, answered from the tables: a small stand-in for the database's own counting.
  const raw = async (sql, params = []) => {
    if (rawOverride) return rawOverride(sql, params, t);
    const q = String(sql);
    const ids = a => a.slice(0, 10);
    if (/from listings l\s+where l\.status = 'reserved'/.test(q)) {
      const bad = t.listings.filter(l => l.status === 'reserved'
        && t.reservations.filter(r => r.listing_id === l.id && r.status === 'paid').length !== 1);
      return [{ n: bad.length, ids: ids(bad.map(l => l.id)) }];
    }
    if (/from reservations r\s+left join payments p/.test(q)) {
      const bad = t.reservations.filter(r => ['paid', 'confirmed'].includes(r.status)
        && !t.payments.some(p => p.pi_payment_id === r.payment_id && p.status === 'completed'));
      return [{ n: bad.length, ids: ids(bad.map(r => r.id)) }];
    }
    if (/not exists \(select 1 from reservations r where r\.payment_id/.test(q)) {
      const bad = t.payments.filter(p => p.status === 'completed' && p.kind === 'reservation'
        && !t.reservations.some(r => r.payment_id === p.pi_payment_id));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/join listings l on l\.id::text = p\.listing_ref/.test(q)) {
      const bad = t.payments.filter(p => p.status === 'completed' && p.kind === 'listing_fee'
        && t.listings.some(l => l.id === p.listing_ref && l.status === 'pending_payment'));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/status = 'refund_due' and coalesce\(status_at, created_at\) </.test(q)) {
      const bad = t.payments.filter(p => p.status === 'refund_due' && String(p.status_at || p.created_at) < String(params[0]));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/from profiles p\s+where p\.suspended_at is not null/.test(q)) {
      const bad = t.profiles.filter(p => p.suspended_at
        && t.listings.some(l => l.owner_uid === p.pi_uid && ['active', 'reserved'].includes(l.status)));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_uid)) }];
    }
    if (/from reservations r\s+join listings l on l\.id = r\.listing_id/.test(q)) {
      // the statement excludes demo buyers, so the fake does too - by uid, never by state
      const demo = new Set((params && params[0]) || []);
      const bad = t.reservations.filter(r => r.status === 'paid' && !demo.has(r.buyer_uid)
        && !t.listings.some(l => l.id === r.listing_id && l.status === 'reserved'));
      return [{ n: bad.length, ids: ids(bad.map(r => r.id)) }];
    }
    if (/status = 'unapplied' and coalesce\(status_at, created_at\) </.test(q)) {
      const bad = t.payments.filter(p => p.status === 'unapplied' && String(p.status_at || p.created_at) < String(params[0]));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/status = 'approved' and created_at </.test(q)) {
      const bad = t.payments.filter(p => p.status === 'approved' && String(p.created_at) < String(params[0]));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    return [];
  };
  return { configured: () => true, rest, raw, tables: t, writes };
}

const loadJobs = db => {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_jobs.js']) delete require.cache[require.resolve(m)];
  return require('../api/_jobs.js');
};

const old = ms => new Date(Date.now() - ms).toISOString();

test('a clean marketplace has no violations', async () => {
  const db = fake({ tables: {
    listings: [{ id: L, status: 'reserved' }],
    reservations: [{ id: R, listing_id: L, payment_id: 'pay-1', status: 'paid' }],
    payments: [{ pi_payment_id: 'pay-1', kind: 'reservation', status: 'completed', listing_ref: L, created_at: old(864e5) }]
  } });
  const jobs = loadJobs(db);
  const out = await jobs.checkInvariants(db);

  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
  for (const [name, c] of Object.entries(out.checks)) assert.equal(c.count, 0, name + ' is clean');
});

test('each of the six violations is counted and named', async () => {
  const db = fake({ tables: {
    listings: [
      { id: L, status: 'reserved' },                                        // 1: reserved, no paid reservation
      { id: L2, status: 'pending_payment' }                                 // 4: completed fee, still pending
    ],
    reservations: [
      { id: R, listing_id: L2, payment_id: 'pay-open', status: 'paid' },    // 2: paid, payment not completed
      { id: 'r-old', listing_id: 'gone', payment_id: 'pay-gone', status: 'paid' }
    ],
    payments: [
      { pi_payment_id: 'pay-open', kind: 'reservation', status: 'approved', listing_ref: L2, created_at: old(3 * 864e5) },   // 6 too
      { pi_payment_id: 'pay-norow', kind: 'reservation', status: 'completed', listing_ref: L, created_at: old(864e5) },       // 3
      { pi_payment_id: 'pay-pending', kind: 'listing_fee', status: 'completed', listing_ref: L2, created_at: old(864e5) },    // 4
      { pi_payment_id: 'pay-owed', kind: 'reservation', status: 'refund_due', listing_ref: L, created_at: old(9 * 864e5) },   // 5
      { pi_payment_id: 'pay-gone', kind: 'reservation', status: 'approved', listing_ref: L, created_at: old(7200e3) }         // 6
    ]
  } });
  const jobs = loadJobs(db);
  const out = await jobs.checkInvariants(db);

  assert.equal(out.ok, false);
  assert.ok(out.total >= 6, 'every seeded violation is counted');
  assert.deepEqual(out.checks.reserved_without_one_paid_reservation.ids, [L]);
  assert.ok(out.checks.open_reservation_payment_not_completed.count >= 1, 'a live reservation on a non-completed payment');
  assert.deepEqual(out.checks.completed_reservation_without_reservation.ids, ['pay-norow']);
  assert.deepEqual(out.checks.completed_listing_fee_still_pending.ids, ['pay-pending']);
  assert.deepEqual(out.checks.refund_due_older_than_7d.ids, ['pay-owed']);
  assert.ok(out.checks.approved_older_than_1h.ids.includes('pay-gone'), 'an approved payment an hour old is a violation');
});

test('it reports at most ten ids per check, so the answer stays small', async () => {
  const payments = [];
  for (let i = 0; i < 14; i++) payments.push({ pi_payment_id: 'p' + i, kind: 'reservation', status: 'refund_due', listing_ref: L, created_at: old(9 * 864e5) });
  const db = fake({ tables: { payments } });
  const jobs = loadJobs(db);
  const out = await jobs.checkInvariants(db);

  assert.equal(out.checks.refund_due_older_than_7d.count, 14, 'the count is everything');
  assert.equal(out.checks.refund_due_older_than_7d.ids.length, 10, 'the sample is ten');
});

test('it repairs nothing: not one write, ever', async () => {
  const db = fake({ tables: {
    listings: [{ id: L, status: 'reserved' }],
    reservations: [],
    payments: [{ pi_payment_id: 'pay-x', kind: 'reservation', status: 'completed', listing_ref: L, created_at: old(9 * 864e5) }]
  } });
  const jobs = loadJobs(db);
  const before = JSON.stringify(db.tables);
  await jobs.checkInvariants(db);

  assert.deepEqual(db.writes, [], 'no write of any kind');
  assert.equal(JSON.stringify(db.tables), before, 'the database is exactly as it was');
});

test('the daily run carries the counts, and the alert says there are violations', async () => {
  process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.invalid/forsale';
  const db = fake({ tables: {
    payments: [{ pi_payment_id: 'pay-owed', kind: 'reservation', status: 'refund_due', listing_ref: L, created_at: old(9 * 864e5) }]
  } });
  const jobs = loadJobs(db);
  let sent = null;
  const alert = await jobs.alertUnapplied(db, { invariants: await jobs.checkInvariants(db), fetchFn: async (url, opts) => { sent = opts.body; return { ok: true, status: 200 }; } });

  assert.ok(alert.violations >= 1, 'the summary carries the violation count');
  assert.ok(sent.includes('violations'), 'and it is in what goes out');
  delete process.env.ALERT_WEBHOOK_URL;
});

test('the admin Overview carries the same counts, next to the numbers he already reads', async () => {
  const db = fake({ tables: {
    payments: [{ pi_payment_id: 'pay-owed', kind: 'reservation', status: 'refund_due', listing_ref: L, created_at: old(9 * 864e5) }]
  } });
  const jobs = loadJobs(db);   // installs the fake as ../api/_db.js
  delete require.cache[require.resolve('../api/_my_admin.js')];
  const admin = require('../api/_my_admin.js');
  const out = await admin.adminOverview(db, { uid: ADMIN, username: 'owner' });

  assert.ok(out.invariants, 'the overview carries them');
  assert.equal(out.invariants.ok, false);
  assert.equal(out.invariants.checks.refund_due_older_than_7d.count, 1);
  assert.deepEqual(out.invariants.checks.refund_due_older_than_7d.ids, ['pay-owed']);
  assert.equal(out.days, 14, 'and the existing overview is unchanged beside it');
});

test('a suspended account that is still advertising homes is a violation', async () => {
  const db = fake({ tables: {
    profiles: [
      { pi_uid: ADMIN, role: 'admin' },
      { pi_uid: 'u-suspended', suspended_at: '2026-12-15T00:00:00Z' },
      { pi_uid: 'u-suspended-quiet', suspended_at: '2026-12-15T00:00:00Z' }
    ],
    listings: [
      { id: L, owner_uid: 'u-suspended', status: 'active' },
      { id: L2, owner_uid: 'u-suspended-quiet', status: 'hidden' }
    ]
  } });
  const jobs = loadJobs(db);
  const out = await jobs.checkInvariants(db);

  assert.equal(out.checks.suspended_user_with_active_listings.count, 1, 'only the one still advertising');
  assert.deepEqual(out.checks.suspended_user_with_active_listings.ids, ['u-suspended']);
  assert.equal(out.ok, false);
});

test('a paid reservation on a home that is not reserved is the eighth violation', async () => {
  // The mirror of the first check: that one finds a held home with no live reservation, this one finds a live
  // reservation on a home that is not held - the state a half-finished release leaves, where the buyer believes the
  // home is theirs and anyone can reserve it.
  const db = fake({ tables: {
    listings: [{ id: L, status: 'active' }],
    reservations: [{ id: R, listing_id: L, payment_id: 'pay-1', status: 'paid' }],
    payments: [{ pi_payment_id: 'pay-1', kind: 'reservation', status: 'completed', listing_ref: L, created_at: old(864e5) }]
  } });
  const jobs = loadJobs(db);
  const out = await jobs.checkInvariants(db);

  assert.equal(out.checks.paid_reservation_on_unreserved_listing.count, 1);
  assert.deepEqual(out.checks.paid_reservation_on_unreserved_listing.ids, [R]);
  assert.equal(out.ok, false);
  assert.equal(out.total, 1, 'and it is the only violation');
});

test('a demo fixture never makes check 8 red, and a real row in the same state still does', async () => {
  // The rule from the owner: a seeded fixture must never be able to make a real check red, and a real row must never
  // be able to hide behind that exclusion. Production proved the need for the first half: the demo seed leaves a paid
  // reservation on a hidden listing, which made check 8 red for ever.
  const demo = fake({ tables: {
    profiles: [{ pi_uid: 'demo_buyer', username: 'demo_buyer' }],
    listings: [{ id: L, status: 'hidden' }],
    reservations: [{ id: R, listing_id: L, payment_id: 'pay-demo', buyer_uid: 'demo_buyer', status: 'paid' }],
    payments: [{ pi_payment_id: 'pay-demo', kind: 'reservation', status: 'completed', listing_ref: L, created_at: old(864e5) }]
  } });
  const clean = await loadJobs(demo).checkInvariants(demo);
  assert.equal(clean.checks.paid_reservation_on_unreserved_listing.count, 0, 'the fixture does not raise it');
  assert.equal(clean.ok, true, 'so the marketplace is clean: ' + JSON.stringify(clean.checks));

  // the same state on a real account
  const real = fake({ tables: {
    profiles: [{ pi_uid: 'u-real', username: 'real' }],
    listings: [{ id: L, status: 'hidden' }],
    reservations: [{ id: R, listing_id: L, payment_id: 'pay-real', buyer_uid: 'u-real', status: 'paid' }],
    payments: [{ pi_payment_id: 'pay-real', kind: 'reservation', status: 'completed', listing_ref: L, created_at: old(864e5) }]
  } });
  const caught = await loadJobs(real).checkInvariants(real);
  assert.equal(caught.checks.paid_reservation_on_unreserved_listing.count, 1, 'a real row is still caught');
  assert.deepEqual(caught.checks.paid_reservation_on_unreserved_listing.ids, [R]);
});
