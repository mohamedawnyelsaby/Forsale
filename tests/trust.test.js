// The seller's record, said neutrally (T6).
//
// Two facts about whoever is selling: the month they joined, and how many reservations on their listings were
// confirmed against how many were released or expired. No verdict, no score, no "trusted seller" - and below three
// resolved reservations the counts are not shown at all, because two is not a record.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-trust';
const SELLER = 'u-seller', COMPANY = 'u-company', BUYER = 'u-buyer', DEMO = 'demo_seller';
const LISTING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COMPANY_LISTING = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function fake({ resolved = 4, confirmed = 3, released = 1, created = '2026-03-14T10:00:00Z' } = {}) {
  const tables = {
    profiles: [
      { pi_uid: SELLER, username: 'seller', role: 'user', created_at: created },
      { pi_uid: COMPANY, username: 'company', role: 'user', account_role: 'company', created_at: '2025-11-02T00:00:00Z' }
    ],
    listings: [
      { id: LISTING, owner_uid: SELLER, company_uid: null, title: 'Home', city: 'Cairo', type: 'apt', price_pi: 10, beds: 1, baths: 1, area: 50, description: '', amenities: [], photos: [], status: 'active', created_at: '2026-12-01T00:00:00Z' },
      { id: COMPANY_LISTING, owner_uid: SELLER, company_uid: COMPANY, title: 'Company Home', city: 'Cairo', type: 'apt', price_pi: 20, beds: 1, baths: 1, area: 60, description: '', amenities: [], photos: [], status: 'active', created_at: '2026-12-01T00:00:00Z' }
    ]
  };
  const rawCalls = [];
  const rest = async (method, table, { query = '' } = {}) => {
    if (method !== 'GET') return undefined;
    const rows = tables[table] || [];
    const qs = new URLSearchParams(query || '');
    let out = rows.filter(r => {
      for (const [k, v] of qs) {
        if (['select', 'order', 'limit'].includes(k)) continue;
        const i = v.indexOf('.');
        if (i < 0) continue;
        if (v.slice(0, i) === 'eq' && String(r[k]) !== v.slice(i + 1)) return false;
      }
      return true;
    });
    const lim = qs.get('limit');
    return lim ? out.slice(0, Number(lim)) : out;
  };
  const raw = async (text, values = []) => {
    rawCalls.push({ text, values });
    // the one aggregate: resolved / confirmed / released for this seller or company, demo rows excluded
    if (/from reservations r/.test(String(text))) return [{ resolved, confirmed, released }];
    return [];
  };
  return { configured: () => true, rest, raw, rawCalls, tables };
}

const load = db => {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  delete require.cache[require.resolve('../api/listings.js')];
  return require('../api/listings.js');
};

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {}, send(j) { this.body = j; } });
const get = async (handler, query) => { const r = res(); await handler({ method: 'GET', url: '/api/listings', query, headers: {} }, r); return r; };

test('the seller\'s month and two counts, with no uid and no buyer in the payload', async () => {
  const db = fake();
  const api = load(db);
  const r = await get(api, { id: LISTING });
  assert.equal(r.c, 200);
  const t = r.body.seller_trust;
  assert.deepEqual(t, { member_since: '2026-03', confirmed: 3, released: 1 });
  const text = JSON.stringify(r.body);
  assert.equal(/u-seller|u-buyer|owner_uid|buyer/.test(text), false, 'no identifier and no buyer information leaves the server');
  assert.equal(db.rawCalls.length, 1, 'one aggregate, not one query per count');
  assert.match(db.rawCalls[0].text, /group by|filter \(where/, 'counted by the database');
  const demos = db.rawCalls[0].values[1];
  assert.ok(Array.isArray(demos) && demos.length >= 4 && demos.every(u => String(u).startsWith('demo_')), 'demo accounts are excluded: ' + JSON.stringify(demos));
});

test('below three resolved reservations the counts are withheld, and the month is still shown', async () => {
  const db = fake({ resolved: 2, confirmed: 2, released: 0 });
  const r = await get(load(db), { id: LISTING });
  assert.deepEqual(r.body.seller_trust, { member_since: '2026-03', confirmed: null, released: null });
});

test('exactly three is enough: the threshold is three, not four', async () => {
  const db = fake({ resolved: 3, confirmed: 2, released: 1 });
  const r = await get(load(db), { id: LISTING });
  assert.equal(r.body.seller_trust.confirmed, 2);
  assert.equal(r.body.seller_trust.released, 1);
});

test('a company listing reports the company, not the person who posted it', async () => {
  const db = fake();
  const api = load(db);
  const r = await get(api, { id: COMPANY_LISTING });
  assert.equal(r.body.seller_trust.member_since, '2025-11', 'the company\'s own join month');
  assert.match(db.rawCalls[0].text, /company_uid/, 'aggregated over the company\'s listings');
  assert.deepEqual(db.rawCalls[0].values[0], COMPANY);
});

test('the counts are cached for a minute, so a busy listing does not cost a query per visit', async () => {
  const db = fake();
  const api = load(db);
  await get(api, { id: LISTING });
  await get(api, { id: LISTING });
  await get(api, { id: LISTING });
  assert.equal(db.rawCalls.length, 1, 'one aggregate for three visits');
});

test('the search list does not carry the trust block: it is the detail page\'s job', async () => {
  const db = fake();
  const api = load(db);
  db.raw = async (text, values = []) => {
    if (/from reservations r/.test(String(text))) throw new Error('the list must not ask for trust');
    return [{ id: LISTING, owner_uid: SELLER, title: 'Home', city: 'Cairo', type: 'apt', price_pi: 10, beds: 1, baths: 1, area: 50, description: '', amenities: [], photos: [], status: 'active', created_at: '2026-12-01T00:00:00Z' }];
  };
  const r = await get(api, {});
  assert.equal(r.c, 200);
  assert.equal(r.body.listings[0].seller_trust, undefined);
});
