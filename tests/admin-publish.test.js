// Publishing a listing whose fee never arrived: admin only, one status change, one audit row, and nothing else.
//
// The route exists because a listing that never paid is stuck for ever: the seller paid nothing, so the reconciler
// has nothing to complete, and the public list only ever shows 'active'. What the owner needs is one decision with a
// reason, recorded in the same append-only log every other console decision goes to - and refused wherever the
// decision would contradict money that may already have moved.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-admin-publish';
const { issue } = require('../api/_session');

const ADMIN = 'u-admin', USER = 'u-user', SELLER = 'u-seller', DEMO = 'demo_seller';
const PENDING = '77777777-7777-4777-8777-777777777777';
const LIVE = '88888888-8888-4888-8888-888888888888';
const DEMO_LISTING = '99999999-9999-4999-8999-999999999999';
const OTHER_PENDING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const listing = (id, owner, status, extra = {}) => ({
  id, owner_uid: owner, title: 'A flat in ' + id.slice(0, 4), city: 'Cairo', type: 'apt',
  price_pi: 100, beds: 2, baths: 1, area: 90, description: '', amenities: [], photos: [],
  status, created_at: '2026-12-20T00:00:00Z', ...extra
});

function fake({ failAudit = false, loseRace = false, payments = [] } = {}) {
  const tables = {
    profiles: [
      { pi_uid: ADMIN, username: 'owner', role: 'admin', account_role: 'seller' },
      { pi_uid: USER, username: 'someone', role: 'user', account_role: 'seller' },
      { pi_uid: SELLER, username: 'nile', role: 'user', account_role: 'seller' }
    ],
    listings: [
      listing(PENDING, SELLER, 'pending_payment', { description: 'Two rooms, a balcony, and a view of the sea.', photos: ['https://storage.test/listing-photos/u-seller/home.jpg', 'https://storage.test/listing-photos/u-seller/home-t.jpg', 'https://storage.test/listing-photos/u-seller/kitchen.jpg'] }),
      listing(LIVE, SELLER, 'active'),
      listing(DEMO_LISTING, DEMO, 'pending_payment'),
      listing(OTHER_PENDING, SELLER, 'pending_payment', { created_at: '2026-12-21T00:00:00Z' })
    ],
    payments: payments.slice(),
    admin_audit: []
  };
  const calls = [];
  const match = (row, filters) => filters.every(([col, op, val]) => {
    const v = row[col];
    if (op === 'eq') return String(v) === String(val);
    if (op === 'neq') return String(v) !== String(val);
    if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').map(x => x.trim()).includes(String(v));
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body, prefer });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      filters.push([k, v.slice(0, i), v.slice(i + 1)]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') {
      const out = rows.filter(r => match(r, filters));
      const order = qs.get('order');
      if (order) {
        const [col, dir] = order.split('.');
        out.sort((a, b) => {
          const x = String(a[col] == null ? '' : a[col]), y = String(b[col] == null ? '' : b[col]);
          return dir === 'desc' ? y.localeCompare(x) : x.localeCompare(y);
        });
      }
      const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') {
      if (table === 'admin_audit' && failAudit) throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42P01' });
      rows.push({ ...body }); return rep ? [body] : undefined;
    }
    if (method === 'PATCH') {
      // loseRace is a listing another request changed between this one's read and its write: the filtered update
      // matches nothing, exactly as it would in the database.
      if (loseRace) return rep ? [] : undefined;
      const out = rows.filter(r => match(r, filters)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined;
    }
    throw new Error('unsupported ' + method);
  };
  // The public list is one raw statement over listings (api/_search.js). The fake answers it with the same
  // predicates, so "the listing is visible in GET /api/listings" is a real check of the status the publish wrote.
  const raw = async (text, values = []) => {
    const t = String(text);
    if (/from listings/.test(t) && /order by/.test(t)) {
      const statuses = (values[0] || []).map(String);
      const demo = (values[1] || []).map(String);
      const [city, type, min, max, beds] = [values[2], values[3], values[4], values[5], values[6]];
      const limit = Number(values[values.length - 1]) || 20;
      return tables.listings
        .filter(l => statuses.includes(String(l.status)) && !demo.includes(String(l.owner_uid)))
        .filter(l => !city || String(l.city).toLowerCase().includes(String(city).replace(/%/g, '').toLowerCase()))
        .filter(l => !type || String(l.type) === String(type))
        .filter(l => min == null || Number(l.price_pi) >= Number(min))
        .filter(l => max == null || Number(l.price_pi) <= Number(max))
        .filter(l => beds == null || Number(l.beds) >= Number(beds))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, limit)
        .map(l => ({ ...l, created_cursor: String(l.created_at) }));
    }
    return [];
  };
  const snapshot = () => JSON.parse(JSON.stringify(tables));
  const tx = async fn => {
    const before = snapshot();
    try {
      return await fn({ rest, raw: async () => { throw new Error('this route does not use raw'); } });
    } catch (e) {
      for (const k of Object.keys(tables)) delete tables[k];
      Object.assign(tables, before);
      throw e;
    }
  };
  return { configured: () => true, rest, tx, raw, calls, tables };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/my.js', '../api/_my_admin.js', '../api/listings.js', '../api/_search.js', '../api/_fields.js', '../api/_own.js', '../api/_auth.js']) {
    delete require.cache[require.resolve(m)];
  }
  return { my: require('../api/my.js'), listings: require('../api/listings.js') };
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const call = async (handler, { method = 'POST', uid, query = {}, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/my', query, body, headers: uid ? { authorization: 'Bearer ' + issue({ uid, username: uid }) } : {} }, r);
  return r;
};
const publish = (id, extra = {}) => ({ action: 'admin-listing-publish', id, note: 'no fee was ever paid for this one', ...extra });

/* ---------- the happy path ---------- */

test('an admin publishes a pending listing: it goes live in the public list, with one audit row', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  assert.equal(r.c, 200);
  const row = db.tables.listings.find(l => l.id === PENDING);
  assert.equal(row.status, 'active', 'the listing is published');

  // exactly one audit row, naming the action, the listing and the reason
  assert.equal(db.tables.admin_audit.length, 1);
  const audit = db.tables.admin_audit[0];
  assert.equal(audit.action, 'listing-publish');
  assert.equal(audit.target, PENDING);
  assert.equal(audit.admin_uid, ADMIN);
  assert.match(audit.note, /no fee was ever paid/);

  // and it is visible where a visitor looks, not only in the table
  const list = await call(api.listings, { method: 'GET', query: {} });
  assert.equal(list.c, 200);
  const shown = list.body.listings.find(l => l.id === PENDING);
  assert.ok(shown, 'the published listing is in GET /api/listings');
  assert.equal(shown.status, 'active');
  assert.equal(shown.seller, '', 'the seller is carried by the public shape, empty when no profile is embedded');
});

test('the status change and its audit row are one transaction, and the update is filtered on the status', async () => {
  const db = fake(); const api = routes(db);
  await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  const patch = db.calls.find(c => c.method === 'PATCH' && c.table === 'listings');
  assert.ok(patch, 'the publish is a PATCH of the listing');
  assert.match(patch.query, /status=eq\.pending_payment/, 'the update only matches a listing that is still waiting');
  assert.equal(patch.prefer, 'return=representation', 'and it reports whether it matched a row');
  assert.equal(db.calls.filter(c => c.method === 'POST' && c.table === 'admin_audit').length, 1, 'one audit row, not two');
});

/* ---------- who may do it ---------- */

test('a signed-in account that is not an admin cannot publish, and nothing changes', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { uid: USER, body: publish(PENDING) });
  assert.equal(r.c, 403);
  assert.equal(db.tables.listings.find(l => l.id === PENDING).status, 'pending_payment');
  assert.equal(db.tables.admin_audit.length, 0);
  assert.equal(db.calls.some(c => c.method === 'PATCH'), false, 'no write was even attempted');
});

test('the admin role is read from the database, never from the session', async () => {
  const db = fake();
  db.tables.profiles.find(p => p.pi_uid === USER).role = 'user';
  const api = routes(db);
  // the session token says nothing about a role: only the profile does
  const r = await call(api.my, { uid: USER, body: publish(PENDING) });
  assert.equal(r.c, 403);
  assert.equal(db.tables.admin_audit.length, 0);
});

test('no session at all is refused before anything else', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { uid: null, body: publish(PENDING) });
  assert.equal(r.c, 401);
  assert.equal(db.tables.listings.find(l => l.id === PENDING).status, 'pending_payment');
});

/* ---------- the reason ---------- */

test('a bad note is refused: too short and too long both write nothing', async () => {
  const db = fake(); const api = routes(db);
  for (const note of ['ok', '', 'x'.repeat(501)]) {
    const r = await call(api.my, { uid: ADMIN, body: publish(PENDING, { note }) });
    assert.equal(r.c, 400, 'note ' + JSON.stringify(note.slice(0, 12)) + ' should be refused');
    assert.match(r.body.error, /note must be 5-500/, 'and says what a reason is');
  }
  assert.equal(db.tables.listings.find(l => l.id === PENDING).status, 'pending_payment');
  assert.equal(db.tables.admin_audit.length, 0);
});

/* ---------- what is refused ---------- */

test('a listing that is not waiting for payment is refused', async () => {
  const db = fake(); const api = routes(db);
  for (const id of [LIVE]) {
    const r = await call(api.my, { uid: ADMIN, body: publish(id) });
    assert.equal(r.c, 400, 'an active listing is not waiting for anything');
    assert.match(r.body.error, /waiting for/, 'and says why it refused');
  }
  assert.equal(db.tables.listings.find(l => l.id === LIVE).status, 'active');
  assert.equal(db.tables.admin_audit.length, 0);
});

test('a listing an unknown id names is a 404, and a malformed id is a 400', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api.my, { uid: ADMIN, body: publish('11111111-1111-4111-8111-111111111111') })).c, 404);
  assert.equal((await call(api.my, { uid: ADMIN, body: publish('not-a-uuid') })).c, 400);
  assert.equal(db.tables.admin_audit.length, 0);
});

test('a demo listing is refused', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { uid: ADMIN, body: publish(DEMO_LISTING) });
  assert.equal(r.c, 400);
  assert.match(r.body.error, /demo/, 'and says why it refused');
  assert.equal(db.tables.listings.find(l => l.id === DEMO_LISTING).status, 'pending_payment');
  assert.equal(db.tables.admin_audit.length, 0);
});

test('a listing whose fee is approved or unapplied is refused, because Pi may already hold the money', async () => {
  for (const status of ['approved', 'unapplied']) {
    const db = fake({ payments: [{ pi_payment_id: 'pay-fee-1', uid: SELLER, kind: 'listing_fee', listing_ref: PENDING, amount: 1, status, created_at: '2026-12-20T00:00:00Z' }] });
    const api = routes(db);
    const r = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
    assert.equal(r.c, 409, 'a ' + status + ' fee blocks the free publish');
    assert.equal(db.tables.listings.find(l => l.id === PENDING).status, 'pending_payment');
    assert.equal(db.tables.admin_audit.length, 0);
    assert.equal(db.calls.some(c => c.method === 'PATCH'), false, 'nothing was written');
  }
});

test('a completed fee, or a reservation payment, does not block it: the refusal is about the fee still in flight', async () => {
  const db = fake({ payments: [
    { pi_payment_id: 'pay-res-1', uid: 'u-buyer', kind: 'reservation', listing_ref: PENDING, amount: 5, status: 'approved', created_at: '2026-12-20T00:00:00Z' }
  ] });
  const api = routes(db);
  const r = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  assert.equal(r.c, 200, 'a reservation payment on the listing is not a listing fee');
  assert.equal(db.tables.listings.find(l => l.id === PENDING).status, 'active');
});

/* ---------- nothing changes when something fails ---------- */

test('an audit failure changes nothing: the listing stays where it was', async () => {
  const db = fake({ failAudit: true }); const api = routes(db);
  const before = { ...db.tables.listings.find(l => l.id === PENDING) };
  const r = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  assert.equal(r.c, 503);
  assert.deepEqual(db.tables.listings.find(l => l.id === PENDING), before, 'the listing was published with no record of it');
  assert.equal(db.tables.admin_audit.length, 0);
});

test('a publish that loses the race answers 409 and writes nothing', async () => {
  const db = fake({ loseRace: true }); const api = routes(db);
  const before = { ...db.tables.listings.find(l => l.id === PENDING) };
  const r = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  assert.equal(r.c, 409, 'the filtered update matched nothing');
  assert.deepEqual(db.tables.listings.find(l => l.id === PENDING), before);
  assert.equal(db.tables.admin_audit.length, 0);
});

test('a second publish is refused, and there is still exactly one audit row', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api.my, { uid: ADMIN, body: publish(PENDING) })).c, 200);
  const again = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  assert.equal(again.c, 400, 'a published listing is no longer waiting for payment');
  assert.equal(db.tables.admin_audit.length, 1);
});

/* ---------- the console's list ---------- */

test('the pending list is admin only', async () => {
  const db = fake(); const api = routes(db);
  for (const uid of [USER, SELLER]) {
    const r = await call(api.my, { method: 'GET', uid, query: { what: 'admin-pending' } });
    assert.equal(r.c, 403, uid + ' must not read the queue');
  }
  assert.equal((await call(api.my, { method: 'GET', uid: null, query: { what: 'admin-pending' } })).c, 401);
});

test('the pending list carries what a decision needs, and only pending listings', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { method: 'GET', uid: ADMIN, query: { what: 'admin-pending' } });
  assert.equal(r.c, 200);
  const rows = r.body.listings;
  assert.deepEqual(rows.map(l => l.id).sort(), [PENDING, OTHER_PENDING, DEMO_LISTING].sort(), 'the three pending ones, and no active listing');
  const row = rows.find(l => l.id === PENDING);
  assert.equal(row.title, 'A flat in 7777');
  assert.equal(row.city, 'Cairo');
  assert.equal(row.price_pi, 100);
  assert.equal(row.owner, 'nile', 'the seller is named, not left as a uid');
  assert.equal(row.photos.length, 3, 'with its photos, so a bait listing is obvious at a glance');
  assert.equal(rows.some(r => 'owner_uid' in r), false, 'and never the bare uid where a name is known');
});

test('the pending read is bounded: one request, one limit, no page-through', async () => {
  const db = fake(); const api = routes(db);
  await call(api.my, { method: 'GET', uid: ADMIN, query: { what: 'admin-pending' } });
  const reads = db.calls.filter(c => c.method === 'GET' && c.table === 'listings');
  assert.equal(reads.length, 1, 'one read of the listings table');
  assert.match(reads[0].query, /status=eq\.pending_payment/);
  assert.match(reads[0].query, /limit=100/, 'bounded, so the page costs the same at any size');
});

/* ---------- what the owner needs to see, and who must not be published for ---------- */

test('a suspended owner is refused, with 409: their listings do not go up by a side door', async () => {
  const db = fake();
  db.tables.profiles.find(p => p.pi_uid === SELLER).suspended_at = '2026-12-21T00:00:00Z';
  const api = routes(db);
  const r = await call(api.my, { uid: ADMIN, body: publish(PENDING) });
  assert.equal(r.c, 409, 'a suspended account cannot be published for');
  assert.match(r.body.error, /suspended/);
  assert.equal(db.tables.listings.find(l => l.id === PENDING).status, 'pending_payment', 'nothing was published');
  assert.equal(db.tables.admin_audit.length, 0, 'and nothing was recorded as done');
});

test('the queue carries the description and every photo, so the owner sees what he is publishing', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { method: 'GET', uid: ADMIN, query: { what: 'admin-pending' } });
  assert.equal(r.c, 200);
  const row = r.body.listings.find(l => l.id === PENDING);
  assert.match(row.description, /balcony/, 'the description is in the payload');
  assert.equal(row.photos.length, 3, 'all three photos, not a sample');
  assert.ok(row.photos.includes('https://storage.test/listing-photos/u-seller/kitchen.jpg'));
});

test('the queue is newest first', async () => {
  const db = fake(); const api = routes(db);
  const r = await call(api.my, { method: 'GET', uid: ADMIN, query: { what: 'admin-pending' } });
  assert.equal(r.c, 200);
  const read = db.calls.find(c => c.method === 'GET' && c.table === 'listings');
  assert.match(read.query, /order=created_at\.desc/, 'the query asks the database for newest first');
  assert.equal(r.body.listings[0].id, OTHER_PENDING, 'and the newest listing is at the top');
  const dates = r.body.listings.map(l => String(l.created_at));
  assert.deepEqual(dates.slice().sort().reverse(), dates, 'the rows arrive in descending date order');
});
