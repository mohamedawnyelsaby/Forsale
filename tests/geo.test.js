// The point on the map (SPEC B T10).
//
// Four rules are checked here. A point is both numbers or neither, inside the world, and the database says so too.
// A visitor gets it rounded to about 100 m, the person who placed it gets it exactly. A search can be narrowed to a
// box, and a listing with no point is not in any box. And nothing about the rounding leaks: the public shape is the
// only shape a visitor ever receives.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-geo';
const { issue } = require('../api/_session.js');
const LID = '11111111-1111-4111-8111-111111111111';
const OWNER = 'u-owner', OTHER = 'u-other';
const bearer = uid => 'Bearer ' + issue({ uid, username: uid.replace('u-', '') });

function fake(extra = {}) {
  const tables = {
    profiles: [{ pi_uid: OWNER, username: 'owner', account_role: 'seller' }, { pi_uid: OTHER, username: 'other', account_role: 'seller' }],
    listings: [], company_members: [], ...extra
  };
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    if (op === 'eq') return String(x) === String(v);
    if (op === 'neq') return String(x) !== String(v);
    if (op === 'in') return v.includes(String(x));
    return true;
  });
  const rest = async (method, table, { query = '', body } = {}) => {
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
    if (method === 'GET') return rows.filter(r => match(r, filters));
    if (method === 'POST') { const row = { id: LID, ...body }; rows.push(row); return [row]; }
    if (method === 'PATCH') { const hit = rows.filter(r => match(r, filters)); hit.forEach(r => Object.assign(r, body)); return hit; }
    return [];
  };
  return { configured: () => true, rest, raw: async () => [], tables, publicUrl: p => 'https://cdn.test/forsale/' + String(p || '') };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/listings.js', '../api/_fields.js', '../api/_own.js']) delete require.cache[require.resolve(m)];
  return require('../api/listings.js');
}
const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, setHeader() {} });
const get = async (handler, headers) => {
  const r = res();
  await handler({ method: 'GET', url: '/api/listings', query: { id: LID }, headers }, r);
  return r;
};

const listing = (over = {}) => ({
  id: LID, owner_uid: OWNER, posted_by: OWNER, company_uid: null, title: 'Riverbank Duplex', city: 'Cairo',
  type: 'apt', price_pi: 480, beds: 2, baths: 1, area: 90, description: '', amenities: [], photos: [],
  status: 'active', created_at: '2026-12-01T00:00:00Z', lat: 30.0443879, lng: 31.2357257, owner: { username: 'owner' }, ...over
});

/* ---------- a point is both numbers or neither, and it is inside the world ---------- */
test('a point must be two numbers inside the world, and half a point is refused', () => {
  const { clean } = routes(fake());
  const base = { title: 'Riverbank Duplex', city: 'Cairo', type: 'apt', price_pi: 480 };

  assert.throws(() => clean({ ...base, lat: 30.04 }, OWNER, false), /go together/);
  assert.throws(() => clean({ ...base, lng: 31.23 }, OWNER, false), /go together/);
  assert.throws(() => clean({ ...base, lat: 91, lng: 31 }, OWNER, false), /lat is out of range/);
  assert.throws(() => clean({ ...base, lat: -91, lng: 31 }, OWNER, false), /lat is out of range/);
  assert.throws(() => clean({ ...base, lat: 30, lng: 181 }, OWNER, false), /lng is out of range/);
  assert.throws(() => clean({ ...base, lat: 30, lng: -181 }, OWNER, false), /lng is out of range/);
  assert.throws(() => clean({ ...base, lat: 'north', lng: 31 }, OWNER, false), /must both be numbers/);
  assert.throws(() => clean({ ...base, lat: 30, lng: null }, OWNER, false), /must both be numbers/);

  // the edges of the world are inside it
  const edge = clean({ ...base, lat: 90, lng: 180 }, OWNER, false);
  assert.equal(edge.lat, 90);
  assert.equal(edge.lng, 180);
  const south = clean({ ...base, lat: -90, lng: -180 }, OWNER, false);
  assert.equal(south.lat, -90);
  assert.equal(south.lng, -180);
});

test('the stored point keeps its precision, and clearing is two explicit nulls', () => {
  const { clean } = routes(fake());
  const base = { title: 'Riverbank Duplex', city: 'Cairo', type: 'apt', price_pi: 480 };
  const o = clean({ ...base, lat: 30.04438791234, lng: 31.23572579999 }, OWNER, false);
  assert.equal(o.lat, 30.044388, 'stored to about 10 cm');
  assert.equal(o.lng, 31.235726);

  const cleared = clean({ lat: null, lng: null }, OWNER, true);
  assert.deepEqual(cleared, { lat: null, lng: null });

  // a partial update that says nothing about the point does not touch it
  assert.deepEqual(clean({ title: 'New title here' }, OWNER, true), { title: 'New title here' });
});

/* ---------- the public shape rounds, the owner's does not ---------- */
test('a visitor gets the point rounded to three decimals, the owner gets it exactly', async () => {
  const db = fake({ listings: [listing()] });
  const handler = routes(db);

  const asVisitor = await get(handler, {});
  assert.equal(asVisitor.c, 200);
  assert.equal(asVisitor.body.lat, 30.044, 'about 100 m, not the door');
  assert.equal(asVisitor.body.lng, 31.236);

  const asOwner = await get(handler, { authorization: bearer(OWNER) });
  assert.equal(asOwner.c, 200);
  assert.equal(asOwner.body.lat, 30.0443879);
  assert.equal(asOwner.body.lng, 31.2357257);

  const asStranger = await get(handler, { authorization: bearer(OTHER) });
  assert.equal(asStranger.body.lat, 30.044, 'someone else signed in is still a visitor');
});

test('a listing that is not live stays invisible to a visitor and precise for its owner', async () => {
  const db = fake({ listings: [listing({ status: 'hidden' })] });
  const handler = routes(db);
  const visitor = await get(handler, {});
  assert.equal(visitor.c, 404);
  const owner = await get(handler, { authorization: bearer(OWNER) });
  assert.equal(owner.c, 200);
  assert.equal(owner.body.lat, 30.0443879);
});

test('a listing with no point reports null, not zero', async () => {
  const db = fake({ listings: [listing({ lat: null, lng: null })] });
  const handler = routes(db);
  const out = await get(handler, {});
  assert.equal(out.body.lat, null);
  assert.equal(out.body.lng, null);
});

/* ---------- the bounding box ---------- */
function searchDb(rows) {
  const calls = [];
  const { publicPoint } = require('../api/_geo');
  const raw = async (sql, values) => {
    calls.push({ sql: String(sql), values: values || [] });
    // read the four box parameters out of the SQL the module actually built, then apply them to the rows
    const m = /round\(lat::numeric, 3\) between \$(\d+)::numeric and \$(\d+)::numeric and round\(lng::numeric, 3\) between \$(\d+)::numeric and \$(\d+)::numeric/.exec(String(sql));
    const v = values || [];
    const demo = v[1] || [];
    const status = v[0] || [];
    return rows.filter(r => status.includes(r.status) && !demo.includes(String(r.owner_uid)))
      .filter(r => !m || (r.lat != null && publicPoint(r.lat) >= Number(v[m[1] - 1]) && publicPoint(r.lat) <= Number(v[m[2] - 1])
        && publicPoint(r.lng) >= Number(v[m[3] - 1]) && publicPoint(r.lng) <= Number(v[m[4] - 1])));
  };
  return { configured: () => true, raw, calls };
}
function searchModule(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/_search.js')];
  return require('../api/_search.js');
}
const row = (id, lat, lng) => ({
  id, owner_uid: 'seller_1', posted_by: 'seller_1', company_uid: null, status: 'active', title: 'Flat', city: 'Cairo',
  type: 'apt', price_pi: 100, beds: 2, baths: 1, area: 90, description: '', amenities: [], photos: [],
  created_at: '2026-12-01T00:00:00Z', lat, lng
});

test('a box keeps the listings inside it and drops the ones with no point', async () => {
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const db = searchDb([
    row(A, 30.05, 31.24),   // Cairo, inside
    row(B, 51.50, -0.12),   // London, outside
    row(C, null, null)      // no point at all
  ]);
  const { search } = searchModule(db);

  const box = await search({ bbox: '31.0,30.0,31.5,30.5' });   // west,south,east,north around Cairo
  assert.deepEqual(box.listings.map(l => l.id), [A]);

  const all = await search({});
  assert.deepEqual(all.listings.map(l => l.id).sort(), [A, B, C], 'no box means no filter');
  assert.match(db.calls[db.calls.length - 1].sql, /select[^]*lat, lng/);
});

test('a box that is not four numbers inside the world is dropped, not applied as nothing', async () => {
  const { parseBbox } = searchModule(searchDb([]));
  assert.deepEqual(parseBbox('31.0,30.0,31.5,30.5'), { w: 31, s: 30, e: 31.5, n: 30.5 });
  for (const bad of ['', null, undefined, '31,30,31.5', '31,30,31.5,30.5,9', 'east,north,west,south',
    '31,30,31.5,91', '181,30,182,31', '31.5,30,31,30.5', '31,30.5,31.5,30']) {
    assert.equal(parseBbox(bad), null, `accepted ${bad}`);
  }

  const db = searchDb([row('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 30.05, 31.24)]);
  const { search } = searchModule(db);
  const out = await search({ bbox: '31.5,30,31,30.5' });
  assert.equal(out.listings.length, 1, 'an inverted box filters nothing rather than everything');
  assert.equal(/round\(lat::numeric, 3\) between/.test(db.calls[db.calls.length - 1].sql), false);
});

// A map whose tiles never arrive used to leave a blank rectangle: Leaflet loads fine, the tile requests fail, and
// nothing says so. The proof that the message now appears is a screenshot with the network blocked; this is the
// guard that the wiring stays in place, because a silent removal would look like nothing at all.
test('the tile layer reports a failure, and the picker says so instead of showing a blank box', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(src, /function tiles\(map,onFail\)/, 'tiles() must accept a failure callback');
  assert.match(src, /lyr\.on\('tileerror'/, 'the tile layer must listen for tileerror');
  assert.match(src, /tiles\(pmap,\(\)=>\{[^}]*geoFail/, 'the picker must pass a callback that shows geoFail');
});

// The tap-target rule that makes .ncb 44px on a phone also gave it `display:inline-flex`, which beat the user
// agent's [hidden] rule and made the "remove the pin" button visible before a pin existed. This is the guard.
test('a hidden .ncb stays hidden on touch widths', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(src, /@media \(pointer:coarse\),\(max-width:600px\)\{\.ncb\{[^}]*display:inline-flex[^}]*\}/);
  assert.match(src, /\.ncb\[hidden\]\{display:none\}/, 'the display rule must not resurrect a hidden button');
  assert.match(src, /id="sGeoClear"[^>]*hidden/, 'the pin-clearing button starts hidden');
});

// The detail page's map had the same fault the picker had: when Leaflet could not load, the box was removed and the
// Location section simply ended, and when the tiles failed it stayed a blank rectangle. Both now say the map could
// not load, in both languages, and the box is never silently removed.
test('a detail map that cannot load says so instead of leaving an empty box', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(src, /const say=\(\)=>\{[^}]*T\('mapFail'\)/, 'drawDetailMap must have a failure notice');
  assert.match(src, /tiles\(m,say\)/, 'the detail map must report a tile failure to that notice');
  assert.equal(/catch\(e\)\{box\.remove\(\);return\}/.test(src), false, 'the box must not be silently removed');
  assert.ok(src.includes("mapFail:'The map could not load.'"), 'the English sentence exists');
  assert.ok(src.includes("mapFail:'تعذّر تحميل الخريطة.'"), 'the Arabic sentence exists');
  // The notice is part of the page, not a grey box dropped onto it: the surface and the text are the theme's own,
  // which measures 18.16:1 in light and 13.97:1 in dark. A muted colour on the section background measured 6.10:1
  // in light and put light grey on a dark card in dark mode.
  // The selector is .geomap.geomapfail on purpose: Leaflet puts .leaflet-container on this same element and its
  // stylesheet is injected after ours, so a one-class rule lost to its grey #ddd and the sentence sat on it.
  assert.match(src, /\.geomap\.geomapfail\{[^}]*background:var\(--surf\)[^}]*color:var\(--ink\)/, 'the notice uses the theme surface and text tokens, and outranks leaflet.css');
});

test('every row of a public list is rounded, not just the first', () => {
  // map passes (row, index, array), so `map(pub)` fed each row's index into pub's `precise` argument: row 0 was rounded
  // for the visitor and every row after it was served with the seller's exact door, on a public endpoint cached for 20s.
  // The handler is driven over three rows in the reviewer's harness; this is the guard that keeps the call shape from
  // coming back, because the shape is the whole defect.
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'api', 'listings.js'), 'utf8');
  assert.doesNotMatch(src, /listings\.map\(pub\)/, 'pub is never handed to map directly');
  assert.match(src, /listings\.map\(r => pub\(r\)\)/, 'each row is rounded for the visitor');
});
