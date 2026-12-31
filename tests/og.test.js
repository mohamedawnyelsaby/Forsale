// Shareable listing pages (SPEC B T6): /listing/<uuid> serves the real page with that listing's own preview in the
// head, and nothing at all for a listing a visitor could not open.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHELL = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const STORAGE = 'https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/forsale/';
const ID = '11111111-1111-4111-8111-111111111111';

const base = (over = {}) => ({
  id: ID, owner_uid: 'u-seller', status: 'active', title: 'Riverbank Duplex', city: 'Cairo', type: 'apt',
  price_pi: 480, description: 'Three bedrooms over the river.', photos: [STORAGE + 'u-seller/one.jpg'], ...over
});

function loadOg(db = { publicUrl: p => STORAGE + String(p || ''), configured: () => true }) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  const ogPath = require.resolve('../api/_og.js');
  delete require.cache[ogPath];
  return require('../api/_og.js');
}

const req = (host = 'forsale-homes.vercel.app') => ({ headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': host } });
const meta = (html, prop) => {
  const m = new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(html);
  return m ? m[1] : null;
};

test('a public listing gets its own title, description, absolute image and url', () => {
  const og = loadOg();
  const html = og.page(req(), base());
  assert.match(html, /<title>Riverbank Duplex · Cairo — Forsale<\/title>|<title>Riverbank Duplex · Cairo/);
  assert.equal(meta(html, 'og:title'), 'Riverbank Duplex · Cairo');
  assert.equal(meta(html, 'og:description'), 'Three bedrooms over the river.');
  assert.equal(meta(html, 'og:url'), `https://forsale-homes.vercel.app/listing/${ID}`);
  assert.equal(meta(html, 'og:image'), STORAGE + 'u-seller/one.jpg', 'the image is our own storage, absolute');
  assert.equal(meta(html, 'og:image:alt'), 'Riverbank Duplex');
  assert.equal(meta(html, 'twitter:card'), 'summary_large_image');
  assert.equal(meta(html, 'description'), 'Three bedrooms over the river.');
  // exactly one of each: two og:title tags is how a scraper picks the wrong one
  assert.equal((html.match(/property="og:title"/g) || []).length, 1);
  assert.equal((html.match(/<title>/g) || []).length, 1);
  // and it is still the app: the body is untouched
  assert.ok(html.includes('<div class="grid" id="grid"></div>'));
});

test('a hostile title and description are escaped, and never become markup or a second attribute', () => {
  const og = loadOg();
  const hostile = `"><script>alert(1)</script><meta property="og:title" content="pwned`;
  const html = og.page(req(), base({ title: hostile, description: `</head><script>alert(2)</script>` }));
  assert.ok(!html.includes('<script>alert(1)</script>'), 'the title never lands as a script tag');
  assert.ok(!html.includes('<script>alert(2)</script>'), 'nor does the description');
  assert.ok(!html.includes('content="pwned'), 'and cannot open a second meta tag');
  const t = meta(html, 'og:title');
  assert.ok(t.startsWith('&quot;&gt;&lt;script&gt;'), 'escaped for an attribute: ' + t.slice(0, 40));
  assert.ok(!/["<>]/.test(t), 'the extracted value holds no raw quote or angle bracket');
  assert.equal((html.match(/property="og:title"/g) || []).length, 1);
});

test('a listing nobody can open advertises nothing: the plain shell, byte for byte', () => {
  const og = loadOg();
  for (const row of [
    base({ status: 'hidden' }), base({ status: 'sold' }), base({ status: 'deleted' }),
    base({ status: 'pending_payment' }), base({ status: 'reserved' }),
    base({ owner_uid: 'demo_seller' }), base({ owner_uid: 'demo_company', status: 'active' }),
    null, undefined
  ]) {
    const html = og.page(req(), row);
    assert.equal(html, SHELL, 'no listing data in the page at all');
    assert.ok(!html.includes('Riverbank Duplex'), 'not even the title');
    assert.ok(!html.includes(STORAGE), 'and no image url that would outlive the listing');
    assert.ok(!/<meta property="og:url"/.test(html), 'and no url pointing at a listing page');
  }
});

test('an image that is not ours is left out, and the card falls back to a plain summary', () => {
  const og = loadOg();
  const foreign = og.page(req(), base({ photos: ['https://evil.test/house.jpg'] }));
  assert.equal(meta(foreign, 'og:image'), null, 'a stranger url never becomes our preview');
  assert.equal(meta(foreign, 'twitter:card'), 'summary');

  const noPhoto = og.page(req(), base({ photos: [], description: '' }));
  assert.equal(meta(noPhoto, 'og:image'), null);
  assert.equal(meta(noPhoto, 'twitter:card'), 'summary');
  // a description that is empty falls back to the facts we hold, not to nothing
  assert.equal(meta(noPhoto, 'og:description'), 'Apartment · Cairo · 480 π');
});

test('every injected value is clipped, so a long title cannot push the preview off the card', () => {
  const og = loadOg();
  const long = 'A'.repeat(400);
  const html = og.page(req(), base({ title: long, description: 'B'.repeat(900), city: long }));
  const t = meta(html, 'og:title');
  assert.ok(t.length <= 70, 'title is ' + t.length);
  assert.ok(t.endsWith('…'));
  assert.ok(meta(html, 'og:description').length <= 200);
  assert.ok(meta(html, 'og:image:alt').length <= 100);
});

test('the url and image are absolute whatever host the request arrived on', () => {
  const og = loadOg();
  const html = og.page(req('preview-abc.vercel.app'), base());
  assert.equal(meta(html, 'og:url'), `https://preview-abc.vercel.app/listing/${ID}`);
  assert.match(meta(html, 'og:image'), /^https:\/\//);
});

/* ---------- the route itself ---------- */
function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/listings.js', '../api/_og.js', '../api/_fields.js']) delete require.cache[require.resolve(m)];
  return require('../api/listings.js');
}
const fake = rows => ({
  configured: () => true,
  publicUrl: p => STORAGE + String(p || ''),
  rest: async (method, table, { query = '' } = {}) => {
    if (table !== 'listings') return [];
    const id = /id=eq\.([^&]+)/.exec(query);
    return rows.filter(r => !id || String(r.id) === id[1]);
  }
});
const res = () => {
  const r = { c: 200, body: null, headers: {}, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, send(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; } };
  return r;
};

test('GET /api/listings?id=…&format=html serves the page with the listing in the head', async () => {
  const handler = routes(fake([base()]));
  const r = res();
  await handler({ method: 'GET', url: '/api/listings', query: { id: ID, format: 'html' }, headers: {} }, r);
  assert.equal(r.c, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.match(r.headers['cache-control'], /s-maxage=60/);
  assert.match(r.body, /property="og:title"/);
  // 'Nile View Residence' is a sample listing that lives in the page's script, which issue 6 moved to public/app.js,
  // so it is no longer in the served HTML. What the assertion was checking - "the body is still the app" - is checked
  // by the app script tag and the grid container instead.
  assert.match(r.body, /<script src="\/app\.js"><\/script>/);
  assert.match(r.body, /<div class="grid" id="grid"><\/div>/);
});

test('an unknown id, a malformed id and a non-public listing all serve the shell', async () => {
  const handler = routes(fake([base({ id: '22222222-2222-4222-8222-222222222222', status: 'hidden' })]));
  for (const q of [
    { id: '33333333-3333-4333-8333-333333333333', format: 'html' },
    { id: 'not-a-uuid', format: 'html' },
    { id: '22222222-2222-4222-8222-222222222222', format: 'html' },
    { format: 'html' }
  ]) {
    const r = res();
    await handler({ method: 'GET', url: '/api/listings', query: q, headers: {} }, r);
    assert.equal(r.c, 200, JSON.stringify(q));
    assert.equal(r.body, SHELL, 'the plain page, nothing about the listing: ' + JSON.stringify(q));
  }
});
