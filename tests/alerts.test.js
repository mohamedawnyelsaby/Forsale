// Saved searches and alerts (SPEC B T11).
//
// The rules worth proving: a person can keep at most ten, only their own can be deleted, the count is of live
// listings created after they last looked and is capped at 99, and a filter the search would silently drop is
// refused rather than saved as something else.
const test = require('node:test');
const assert = require('node:assert');

const ME = 'u-me', OTHER = 'u-other';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function fake(seed = {}) {
  const tables = { saved_searches: [], ...seed };
  const calls = [];
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    // jsonb equality, the way PostgREST compares a jsonb column: the object, not its String() form
    if (op === 'eq') return x && typeof x === 'object' ? JSON.stringify(x) === v : String(x) === String(v);
    if (op === 'in') return v.includes(String(x));
    return true;
  });
  let seq = 0;
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      const op = v.slice(0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',').map(decodeURIComponent) : []]); }
      else filters.push([k, op, decodeURIComponent(val)]);
    }
    const hit = () => rows.filter(r => match(r, filters));
    if (method === 'GET') {
      const lim = Number(qs.get('limit') || 0);
      const out = hit();
      return lim ? out.slice(0, lim) : out;
    }
    if (method === 'POST') {
      const row = { id: (seq++ ? B : A), last_seen_at: '2026-12-14T00:00:00Z', created_at: '2026-12-14T00:00:00Z', ...body };
      rows.push(row);
      return [row];
    }
    if (method === 'PATCH') { const h = hit(); h.forEach(r => Object.assign(r, body)); return h; }
    if (method === 'DELETE') { const h = hit(); h.forEach(r => rows.splice(rows.indexOf(r), 1)); return h; }
    return [];
  };
  return { configured: () => true, rest, calls, tables, raw: async () => [{ n: 0 }], publicUrl: p => 'https://cdn.test/forsale/' + String(p || '') };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/_search.js')];
  delete require.cache[require.resolve('../api/_my_alerts.js')];
  return require('../api/_my_alerts.js');
}
const user = uid => ({ uid, username: uid.replace('u-', '') });

test('a saved search keeps the filters the search page can express, and nothing else', async () => {
  const db = fake();
  const { saveSearch } = load(db);
  const out = await saveSearch(db, user(ME), { filters: { city: 'cairo', type: 'villa', min_price: '200', max_price: '900', sort: 'price_asc' } });
  assert.equal(out.saved, true);
  assert.deepEqual(db.tables.saved_searches[0].filters, { city: 'cairo', type: 'villa', min_price: 200, max_price: 900, sort: 'price_asc' });
  assert.equal(db.tables.saved_searches[0].uid, ME);
  // the default sort is not stored: a search that sorts newest is the same search with or without the word
  const plain = await saveSearch(db, user(ME), { filters: { city: 'giza', sort: 'newest' } });
  assert.deepEqual(db.tables.saved_searches[1].filters, { city: 'giza' });
  assert.equal(plain.saved, true);
});

test('an invalid filter is refused rather than saved as something else', async () => {
  const db = fake();
  const { saveSearch } = load(db);
  const bad = [
    { filters: { type: 'castle' } },
    { filters: { min_price: 'cheap' } },
    { filters: { beds: 'many' } },
    { filters: { sort: 'price_pi; drop table listings' } },
    { filters: { bbox: '31,30,31.5' } },
    { filters: { uid: 'u-other' } },
    { filters: { city: 'cairo', min_price: '900', max_price: '200' } },
    { filters: [] },
    { filters: 'cairo' },
    { filters: {} }
  ];
  for (const b of bad) {
    await assert.rejects(() => saveSearch(db, user(ME), b), (e) => e.status === 400, JSON.stringify(b));
  }
  assert.equal(db.tables.saved_searches.length, 0, 'nothing was written by a refused save');
});

test('the same search twice is one saved search, and the eleventh is refused', async () => {
  const db = fake();
  const { saveSearch } = load(db);
  const first = await saveSearch(db, user(ME), { filters: { city: 'cairo' } });
  const again = await saveSearch(db, user(ME), { filters: { city: 'cairo' } });
  assert.equal(again.saved, false);
  assert.equal(again.id, first.id);
  assert.equal(db.tables.saved_searches.length, 1);

  for (let i = 2; i <= 10; i++) await saveSearch(db, user(ME), { filters: { city: 'city' + i } });
  assert.equal(db.tables.saved_searches.length, 10);
  await assert.rejects(() => saveSearch(db, user(ME), { filters: { city: 'one-too-many' } }), (e) => e.status === 409);
  // another person's limit is their own
  const theirs = await saveSearch(db, user(OTHER), { filters: { city: 'cairo' } });
  assert.equal(theirs.saved, true);
});

test('only the owner can delete a saved search', async () => {
  const db = fake({ saved_searches: [{ id: A, uid: ME, filters: { city: 'cairo' }, label: null, last_seen_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' }] });
  const { deleteSearch } = load(db);
  await assert.rejects(() => deleteSearch(db, user(OTHER), { id: A }), (e) => e.status === 404);
  assert.equal(db.tables.saved_searches.length, 1, 'someone else asked and nothing was deleted');
  const ok = await deleteSearch(db, user(ME), { id: A });
  assert.equal(ok.ok, true);
  assert.equal(db.tables.saved_searches.length, 0);
  await assert.rejects(() => deleteSearch(db, user(ME), { id: 'not-a-uuid' }), (e) => e.status === 400);
});

test('an alert counts live listings created after the person last looked, capped at 99', async () => {
  const db = fake({
    saved_searches: [
      { id: A, uid: ME, filters: { city: 'cairo' }, label: null, last_seen_at: '2026-12-10T00:00:00Z', created_at: '2026-12-01T00:00:00Z' },
      { id: B, uid: ME, filters: { city: 'giza' }, label: 'Giza villas', last_seen_at: '2026-12-12T00:00:00Z', created_at: '2026-12-02T00:00:00Z' }
    ]
  });
  const seen = [];
  db.raw = async (sql, values) => {
    seen.push({ sql: String(sql), values });
    // the first search has 4 new listings, the second is capped
    return [{ n: values.includes('2026-12-10T00:00:00Z') ? 4 : 99 }];
  };
  const { alerts } = load(db);
  const out = await alerts(db, user(ME));
  assert.equal(out.alerts.length, 2);
  assert.equal(out.alerts[0].id, A);
  assert.equal(out.alerts[0].count, 4);
  assert.equal(out.alerts[1].count, 99);
  assert.equal(out.total, 99, 'the panel total is capped too');
  assert.equal(out.max, 10);
  // the count is of live listings since the moment the person last looked, and never of reserved or sold ones
  assert.match(seen[0].sql, /status = any\(\$1::text\[\]\)/);
  assert.match(seen[0].sql, /created_at > \$\d+::timestamptz/);
  assert.deepEqual(seen[0].values[0], ['active']);
  assert.ok(seen[0].values.includes('2026-12-10T00:00:00Z'), 'the moment that search was last seen');
});

test('a count that fails is a zero for that row, not a failed panel', async () => {
  const db = fake({ saved_searches: [{ id: A, uid: ME, filters: { city: 'cairo' }, label: null, last_seen_at: '2026-12-10T00:00:00Z', created_at: '2026-12-01T00:00:00Z' }] });
  db.raw = async () => { throw new Error('boom'); };
  const { alerts } = load(db);
  const out = await alerts(db, user(ME));
  assert.equal(out.alerts[0].count, 0);
  assert.equal(out.total, 0);
});

test('marking seen moves the moment, for one search or for all of them, and only my own', async () => {
  const db = fake({
    saved_searches: [
      { id: A, uid: ME, filters: { city: 'cairo' }, label: null, last_seen_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' },
      { id: B, uid: OTHER, filters: { city: 'giza' }, label: null, last_seen_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' }
    ]
  });
  const { seen } = load(db);
  const one = await seen(db, user(ME), { id: A });
  assert.equal(one.ok, true);
  assert.notEqual(db.tables.saved_searches[0].last_seen_at, '2026-12-01T00:00:00Z');
  assert.equal(db.tables.saved_searches[1].last_seen_at, '2026-12-01T00:00:00Z', 'the other person row is untouched');
  await assert.rejects(() => seen(db, user(ME), { id: B }), (e) => e.status === 404);

  await seen(db, user(ME), {});
  assert.notEqual(db.tables.saved_searches[0].last_seen_at, '2026-12-01T00:00:00Z');
  assert.equal(db.tables.saved_searches[1].last_seen_at, '2026-12-01T00:00:00Z');
});

/* ---------- the page is wired to the endpoints it needs ---------- */
test('the page saves, opens and deletes a saved search, and shows the count it was given', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /action:'search-save'/);
  assert.match(html, /action:'search-seen'/);
  assert.match(html, /action:'search-delete'/);
  assert.match(html, /\/api\/my\?what=alerts/);
  assert.match(html, /id="saveSearch"/);
  assert.match(html, /id="aAlerts"/);
  assert.match(html, /id="alertsd"/);
  // the count shown is the server's number, not a count the page worked out for itself
  assert.match(html, /alertData=\{alerts:\(d&&d\.alerts\)\|\|\[\],total:\(d&&d\.total\)\|\|0\}/);
});

test('the Arabic label of a max-price filter cannot say the opposite of the filter', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const at = html.indexOf('function describeFilters');
  assert.notEqual(at, -1);
  const body = html.slice(at, html.indexOf('\n}', at) + 2);
  // U+2264 and U+2265 are bidi-mirrored: in an RTL run "less than or equal" draws as "greater than or equal", so
  // the Arabic arm must use neither sign. Exactly one comparator may exist in the function, in the English arm.
  assert.equal((body.match(/[\u2264\u2265]/g) || []).length, 1, body);
  const arArm = body.slice(body.indexOf("lang==='ar'?"), body.indexOf("'\u2264 "));
  assert.equal(/[\u2264\u2265]/.test(arArm), false, 'the Arabic arm carries a mirrored comparator');
  assert.ok(arArm.includes('\u062d\u062a\u0649'), 'Arabic says it in words');
});

test('a city in a legacy saved search reads as a proper noun without modifying the stored value', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const m = /const titleCase=(v=>[^\n]+);/.exec(html);
  assert.ok(m, 'titleCase is defined in the page');
  const titleCase = new Function('return (' + m[1] + ')')();
  assert.equal(titleCase('cairo'), 'Cairo');
  assert.equal(titleCase('giza'), 'Giza');
  assert.equal(titleCase('new york'), 'New York');
  assert.equal(titleCase('\u0627\u0644\u0642\u0627\u0647\u0631\u0629'), '\u0627\u0644\u0642\u0627\u0647\u0631\u0629', 'Arabic is untouched');
  // displayed titled, stored as typed
  assert.match(html, /if\(f\.city\)parts\.push\(titleCase\(f\.city\)\)/);
  assert.match(html, /f\.city\?\{city:f\.city\}:/, 'reopening a legacy filter preserves its original city text');
});

test('a write that failed is not reported as a missing search', async () => {
  // 404 says "that search does not exist", which is a different fact from "the delete did not go through". A person
  // whose delete failed was being told the search was already gone - and it was still there.
  const db = fake({ saved_searches: [{ id: A, uid: ME, filters: { city: 'cairo' }, created_at: '2026-12-14T00:00:00Z' }] });
  const down = { ...db, rest: async (method, table, opts) => {
    if (method === 'DELETE' || method === 'PATCH') throw new Error('the database is not answering');
    return db.rest(method, table, opts);
  } };
  const { deleteSearch, seen } = load(down);

  await assert.rejects(() => deleteSearch(down, user(ME), { id: A }), e => e.status === 503, 'a failed delete is a 503');
  await assert.rejects(() => seen(down, user(ME), { id: A }), e => e.status === 503, 'a failed mark-as-seen is a 503');
  assert.equal(db.tables.saved_searches.length, 1, 'and the search is still there, as it really was');

  // the healthy path still answers 404 for a search that really is not there
  const ok = load(fake());
  await assert.rejects(() => ok.deleteSearch(db, user(ME), { id: B }), e => e.status === 404);
});
