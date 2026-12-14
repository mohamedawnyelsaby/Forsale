// Search, filters and keyset pagination (SPEC B T5).
//
// api/_search.js is one of the two places allowed to use db.raw, so these tests run it against an in-memory
// stand-in that evaluates the same predicates the SQL does: the point is that a filter, a sort and a cursor
// behave the way the query text says they do, and that nothing from the request ever reaches the SQL text.
const test = require('node:test'), assert = require('node:assert/strict');

const DEMO = ['demo_buyer', 'demo_seller', 'demo_company', 'demo_agent'];
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const F = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

/* ---------- an in-memory stand-in that evaluates the search predicates ---------- */
// LIKE with an escape character, the way `city ilike $1 escape '\'` does: % and _ are wildcards, \x is literal x.
function likeToRegex(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') { out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (ch === '%') { out += '.*'; continue; }
    if (ch === '_') { out += '.'; continue; }
    out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + out + '$', 'is');
}
// the 'simple' text search config: lowercase, split on non-alphanumeric, AND the lexemes. plainto_tsquery ANDs.
const lexemes = text => String(text || '').toLowerCase().split(/[^0-9a-z\u0600-\u06ff]+/).filter(Boolean);
const tsMatch = (row, q) => {
  const doc = new Set(lexemes([row.title, row.city, row.description].join(' ')));
  return lexemes(q).every(t => doc.has(t));
};

function memdb(rows) {
  const calls = [];
  const table = () => rows.map(r => ({ ...r }));
  const cmpFor = order => {
    if (/price_pi asc/.test(order)) return (a, b) => a.price_pi - b.price_pi || String(a.id).localeCompare(String(b.id));
    if (/price_pi desc/.test(order)) return (a, b) => b.price_pi - a.price_pi || String(b.id).localeCompare(String(a.id));
    return (a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id));
  };
  const raw = async (sql, values) => {
    calls.push({ sql: String(sql), values });
    const v = values || [];
    const [status, demo, city, type, min, max, beds, q] = v;
    const limit = Number(v[v.length - 1]);
    const hasCursor = v.length === 11;
    const cursor = hasCursor ? { k: v[8], i: v[9] } : null;
    const order = /order by (.*)\n/.exec(String(sql) + '\n')[1];
    const cmp = cmpFor(order);
    const key = /price_pi/.test(order) ? 'price_pi' : 'created_at';
    let out = table().filter(r =>
      status.includes(r.status) &&
      !demo.includes(String(r.owner_uid)) &&
      (city == null || likeToRegex(city).test(String(r.city))) &&
      (type == null || r.type === type) &&
      (min == null || Number(r.price_pi) >= Number(min)) &&
      (max == null || Number(r.price_pi) <= Number(max)) &&
      (beds == null || Number(r.beds) >= Number(beds)) &&
      (q == null || tsMatch(r, q)));
    out.sort(cmp);
    if (cursor) {
      const c = { [key]: key === 'price_pi' ? Number(cursor.k) : cursor.k, id: cursor.i };
      out = out.filter(r => cmp(r, c) > 0);
    }
    return out.slice(0, limit);
  };
  return { configured: () => true, raw, calls, rows };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  const sPath = require.resolve('../api/_search.js');
  delete require.cache[sPath];
  return require('../api/_search.js');
}

const row = (id, over = {}) => ({
  id, owner_uid: 'seller_1', posted_by: 'seller_1', company_uid: null, status: 'active',
  title: 'Flat', city: 'Cairo', type: 'apt', price_pi: 100, beds: 2, baths: 1, area: 90,
  description: '', amenities: [], photos: [], created_at: '2026-12-01T00:00:00Z', ...over
});

/* ---------- filters ---------- */
test('each filter narrows the list, and an unknown sort falls back to newest', async () => {
  const db = memdb([
    row(A, { city: 'Cairo', type: 'apt', price_pi: 100, beds: 2 }),
    row(B, { city: 'Giza', type: 'villa', title: 'Villa Palm', price_pi: 900, beds: 5 }),
    row(C, { city: 'Cairo', type: 'com', price_pi: 400, beds: 0 })
  ]);
  const { search } = load(db);

  const byCity = await search({ city: 'cairo' });      // case-insensitive, the way the UI types it
  assert.deepEqual(byCity.listings.map(l => l.id).sort(), [A, C]);

  const byType = await search({ type: 'villa' });
  assert.deepEqual(byType.listings.map(l => l.id), [B]);

  const byPrice = await search({ min_price: '200', max_price: '500' });
  assert.deepEqual(byPrice.listings.map(l => l.id), [C]);

  const byBeds = await search({ beds: '2' });
  assert.deepEqual(byBeds.listings.map(l => l.id).sort(), [A, B]);

  const byText = await search({ q: 'villa giza' });
  assert.deepEqual(byText.listings.map(l => l.id), [B], 'both words must match, the way plainto_tsquery ANDs them');

  // a sort name the module does not know is not passed through: it becomes newest
  const bad = await search({ sort: 'price_pi; drop table listings' });
  assert.match(db.calls[db.calls.length - 1].sql, /order by created_at desc, id desc/);
  assert.deepEqual(bad.listings.map(l => l.id), [C, B, A], 'newest first: the three rows share a created_at, so id desc breaks the tie');
});

test('an invalid type, price or beds value is ignored rather than applied as zero', async () => {
  const db = memdb([row(A, { beds: 2 }), row(B, { beds: 0, type: 'land', price_pi: 5 })]);
  const { search } = load(db);
  const out = await search({ type: 'castle', min_price: 'abc', max_price: '-5', beds: 'many' });
  assert.equal(out.listings.length, 2);
  assert.equal(db.calls[0].values[3], null, 'type');
  assert.equal(db.calls[0].values[4], null, 'min');
  assert.equal(db.calls[0].values[5], null, 'max');
  assert.equal(db.calls[0].values[6], null, 'beds');
});

test('the status filter is the parameter, and reserved homes show unless available=1', async () => {
  const db = memdb([row(A), row(B, { status: 'reserved' })]);
  const { search } = load(db);
  const all = await search({});
  assert.deepEqual(all.listings.map(l => l.id).sort(), [A, B]);
  assert.deepEqual(db.calls[0].values[0], ['active', 'reserved']);
  const avail = await search({ available: '1' });
  assert.deepEqual(avail.listings.map(l => l.id), [A]);
  assert.deepEqual(db.calls[1].values[0], ['active']);
});

test('a demo account is excluded in the query, whatever its status', async () => {
  const db = memdb([row(A), row(B, { owner_uid: 'demo_seller' })]);
  const { search } = load(db);
  const out = await search({});
  assert.deepEqual(out.listings.map(l => l.id), [A]);
  assert.deepEqual(db.calls[0].values[1], DEMO);
});

/* ---------- injection ---------- */
test('nothing from the request reaches the SQL text: every value is a parameter', async () => {
  const db = memdb([row(A)]);
  const { search } = load(db);
  const nasty = "x'; drop table listings; --";
  await search({ q: nasty, city: nasty, sort: 'newest', type: nasty, limit: '20' });
  const { sql, values } = db.calls[0];
  assert.ok(!sql.includes('drop table'), 'the query text is built from the module only');
  assert.equal(values[7], nasty, 'the search term travels as a parameter');
  assert.ok(sql.includes('$8::text'), 'and the SQL refers to it by position');
});

test('LIKE metacharacters are escaped, so a search for % searches for a percent sign', async () => {
  const db = memdb([row(A, { city: '100% Cairo' }), row(B, { city: 'Giza' })]);
  const { search } = load(db);
  const out = await search({ city: '%' });
  assert.equal(db.calls[0].values[2], '%\\%%', 'the percent is escaped inside the pattern');
  assert.deepEqual(out.listings.map(l => l.id), [A], 'only the city that really contains a percent sign matches');
  const underscore = await search({ city: '_' });
  assert.equal(db.calls[1].values[2], '%\\_%');
  assert.deepEqual(underscore.listings.map(l => l.id), []);
});

/* ---------- pagination ---------- */
test('paging with a cursor is stable when a listing is inserted between the two pages', async () => {
  const db = memdb([
    row(A, { created_at: '2026-12-01T10:00:00Z' }),
    row(B, { created_at: '2026-12-01T09:00:00Z' }),
    row(C, { created_at: '2026-12-01T08:00:00Z' })
  ]);
  const { search } = load(db);
  const one = await search({ limit: '2' });
  assert.deepEqual(one.listings.map(l => l.id), [A, B]);
  assert.ok(one.next, 'a full page with more behind it hands back a cursor');

  // the newest possible insert: without a keyset tiebreaker this is exactly what makes page two repeat a row
  db.rows.push(row(D, { created_at: '2026-12-02T00:00:00Z' }));
  db.rows.push(row(E, { created_at: '2026-12-01T09:00:00Z' }));   // and one that ties the cursor's timestamp

  const two = await search({ limit: '2', cursor: one.next });
  assert.deepEqual(two.listings.map(l => l.id), [C], 'no row repeats and no row is skipped');
  assert.equal(two.next, null, 'the last page has no cursor');

  const firstAgain = await search({ limit: '2' });
  assert.deepEqual(firstAgain.listings.map(l => l.id), [D, A], 'a fresh first page does see the new rows');
});

test('the cursor is a position, not an offset: a deleted row does not shift the next page', async () => {
  const db = memdb([
    row(A, { created_at: '2026-12-01T10:00:00Z' }),
    row(B, { created_at: '2026-12-01T09:00:00Z' }),
    row(C, { created_at: '2026-12-01T08:00:00Z' })
  ]);
  const { search } = load(db);
  const one = await search({ limit: '1' });
  assert.deepEqual(one.listings.map(l => l.id), [A]);
  db.rows.splice(db.rows.findIndex(r => r.id === B), 1);   // the row page two would have started with is gone
  const two = await search({ limit: '1', cursor: one.next });
  assert.deepEqual(two.listings.map(l => l.id), [C], 'the cursor still points at A, so nothing is skipped twice');
});

test('price sorting pages on (price_pi, id) and keeps equal prices in a stable order', async () => {
  const db = memdb([
    row(A, { price_pi: 100 }), row(B, { price_pi: 100 }), row(C, { price_pi: 100 }), row(D, { price_pi: 50 })
  ]);
  const { search } = load(db);
  const asc1 = await search({ sort: 'price_asc', limit: '2' });
  assert.deepEqual(asc1.listings.map(l => l.id), [D, A]);
  assert.match(db.calls[0].sql, /order by price_pi asc, id asc/);
  const asc2 = await search({ sort: 'price_asc', limit: '2', cursor: asc1.next });
  assert.deepEqual(asc2.listings.map(l => l.id), [B, C], 'the equal prices continue from the id in the cursor, no repeat');

  const desc = await search({ sort: 'price_desc', limit: '10' });
  assert.match(db.calls[2].sql, /order by price_pi desc, id desc/);
  assert.equal(desc.listings.length, 4);
  assert.equal(desc.next, null);
});

test('the page asks for one row more than it returns, and never more than the cap', async () => {
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push(row(`${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, { created_at: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z` }));
  const db = memdb(rows);
  const { search } = load(db);
  const page = await search({ limit: '500' });
  assert.equal(db.calls[0].values[db.calls[0].values.length - 1], 51, 'the cap is 50, plus the one-row probe');
  assert.equal(page.listings.length, 50);
  assert.ok(page.next);
  const big = await search({ limit: '3' });
  assert.equal(db.calls[1].values[db.calls[1].values.length - 1], 4);
  assert.equal(big.listings.length, 3);
});

test('a tampered or foreign cursor is ignored, and no total count is ever asked for', async () => {
  const db = memdb([row(A), row(B)]);
  const { search } = load(db);
  const forged = Buffer.from(JSON.stringify({ s: 'price_asc', k: 5, i: A })).toString('base64url');
  const out = await search({ sort: 'newest', cursor: forged });   // sort does not match the cursor
  assert.equal(db.calls[0].values.length, 9, 'no cursor parameters were added');
  assert.deepEqual(out.listings.map(l => l.id), [B, A], 'the first page comes back instead of a broken one (newest first, id breaks the tie)');

  const garbage = await search({ cursor: 'not-a-cursor' });
  assert.equal(db.calls[1].values.length, 9);
  assert.equal(garbage.listings.length, 2);

  const badId = Buffer.from(JSON.stringify({ s: 'newest', k: '2026-12-01T00:00:00Z', i: "1' or 1=1 --" })).toString('base64url');
  const rejected = await search({ cursor: badId });
  assert.equal(db.calls[2].values.length, 9, 'a cursor whose id is not a uuid is dropped');

  for (const c of db.calls) assert.ok(!/count\s*\(/i.test(c.sql), 'no count query on the hot path');
});
