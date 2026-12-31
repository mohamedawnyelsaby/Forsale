// A listing whose photo was already uploaded by another account is saved and flagged for a human, never refused.
// The lookup is server-side: the photo URL is turned into an object key under our own storage prefix.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-photo-flag';
const { issue } = require('../api/_session.js');
const STORAGE = 'https://cdn.test/forsale/';
const U = { seller: 'u-seller', other: 'u-other' };
const bearer = uid => 'Bearer ' + issue({ uid, username: uid.replace('u-', '') });

function fake(photoRows = []) {
  const tables = {
    profiles: [{ pi_uid: U.seller, username: 'seller', account_role: 'seller' }, { pi_uid: U.other, username: 'other', account_role: 'seller' }],
    listings: [], photo_hashes: photoRows, company_members: []
  };
  const posts = [];
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    if (op === 'eq') return String(x) === String(v);
    if (op === 'neq') return String(x) !== String(v);
    if (op === 'in') return v.includes(String(x));
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const neg = v.startsWith('not.'), i = v.indexOf('.', neg ? 4 : 0);
      const op = (neg ? 'not.' : '') + v.slice(neg ? 4 : 0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',').map(decodeURIComponent) : []]); }
      else filters.push([k, op, decodeURIComponent(val)]);
    }
    if (method === 'GET') {
      const lim = qs.get('limit');
      const out = rows.filter(r => match(r, filters));
      return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') { posts.push({ table, body }); const row = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ...body }; rows.push(row); return [row]; }
    return [];
  };
  const counts = new Map();
  return { configured: () => true, rest, raw: async (text, values = []) => {
    // Issue 8: the shared rate-limit counter. A fake that answers [] here reads as "no count", and the closed limits
    // then refuse the request - which is how these tests started failing with 429 after the cap became atomic.
    if (/^delete from rate_hits/i.test(String(text))) return [];
    const k = String(values[0]) + '|' + String(values[1]);
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    return [{ n }];
  }, tables, posts, publicUrl: p => STORAGE + String(p || '') };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/listings.js', '../api/_fields.js']) delete require.cache[require.resolve(m)];
  return require('../api/listings.js');
}
const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, setHeader() {} });
const post = async (handler, body) => {
  const r = res();
  await handler({ method: 'POST', url: '/api/listings', query: {}, body, headers: { authorization: bearer(U.seller) } }, r);
  return r;
};
const listing = { title: 'Riverbank Duplex', city: 'Cairo', type: 'apt', price_pi: 480 };

test('a photo already uploaded by another account flags the listing instead of refusing it', async () => {
  const h = 'a'.repeat(64);
  const key = `${U.seller}/1700000000000-abcdef123456.jpg`;
  // the same image sits under another account: same hash, different owner, a different object key
  const db = fake([{ hash: h, owner_uid: U.seller, path: key }, { hash: h, owner_uid: U.other, path: `${U.other}/1699999999999-fedcba654321.jpg` }]);
  const r = await post(routes(db), { ...listing, photos: [STORAGE + key] });
  assert.equal(r.c, 201, 'the listing is created, not refused');
  const body = db.posts.find(p => p.table === 'listings').body;
  assert.equal(body.needs_review, true, 'and it is flagged for a human');
});

test('a photo this account uploaded itself does not flag anything', async () => {
  const key = `${U.seller}/1700000000000-abcdef123456.jpg`;
  const db = fake([{ hash: 'b'.repeat(64), owner_uid: U.seller, path: key }]);
  const r = await post(routes(db), { ...listing, photos: [STORAGE + key] });
  assert.equal(r.c, 201);
  assert.equal(db.posts.find(p => p.table === 'listings').body.needs_review, undefined, 'nothing is flagged');
});

test('a photo URL from somewhere else is ignored by the lookup, not trusted', async () => {
  const db = fake([{ hash: 'c'.repeat(64), owner_uid: U.other, path: 'u-other/x.jpg' }]);
  const r = await post(routes(db), { ...listing, photos: ['https://elsewhere.test/u-other/x.jpg'] });
  assert.equal(r.c, 400, 'and it is refused as a photo URL by the existing rule');
});

test('a listing with no photos is never flagged', async () => {
  const db = fake([{ hash: 'd'.repeat(64), owner_uid: U.other, path: 'u-other/x.jpg' }]);
  const r = await post(routes(db), { ...listing });
  assert.equal(r.c, 201);
  assert.equal(db.posts.find(p => p.table === 'listings').body.needs_review, undefined);
});

test('a thumbnail is only allowed as the sibling of its own photo', async () => {
  const key = `${U.seller}/1700000000000-abcdef123456`;
  const db = fake([]);
  const ok = await post(routes(db), { ...listing, photos: [STORAGE + key + '.jpg', STORAGE + key + '-t.jpg'] });
  assert.equal(ok.c, 201, 'a photo and its own thumbnail are fine');

  const orphan = await post(routes(fake([])), { ...listing, photos: [STORAGE + key + '-t.jpg'] });
  assert.equal(orphan.c, 400, 'a thumbnail on its own is not a photo');

  const wrong = await post(routes(fake([])), { ...listing, photos: [STORAGE + key + '.jpg', STORAGE + U.seller + '/other-t.jpg'] });
  assert.equal(wrong.c, 400, 'and it must be the thumbnail of one of the listing\'s own photos');
});
