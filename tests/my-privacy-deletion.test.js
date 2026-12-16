// Account deletion, end to end, with a storage endpoint that records every DELETE it is sent.
//
// The reviewer's harness proves the rows and the counts; this proves the object keys. The person's photos are two
// objects each (the normalised image and its thumbnail), and the promise on the privacy page is that they are removed
// from storage - so the exact keys that left, and the exact keys that must not, are asserted here.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-deletion';
process.env.OBJECT_STORAGE_URL = 'https://br-example-abc.neon.tech/';
process.env.OBJECT_STORAGE_BUCKET = 'listing-photos';
process.env.OBJECT_STORAGE_REGION = 'us-east-1';
process.env.OBJECT_STORAGE_ACCESS_KEY_ID = 'AKIATESTKEY';
process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY = 'test-secret';

const { issue } = require('../api/_session.js');

// The bucket records what it was asked to delete, and nothing else is touched.
const deletes = [];
global.fetch = async (url, o) => {
  if ((o && o.method) === 'DELETE') { deletes.push(String(url)); return { ok: true, status: 204 }; }
  return { ok: true, status: 200, json: async () => ({}) };
};

const UID = 'u-seller-1';
const BASE = 'https://br-example-abc.neon.tech/listing-photos/';
const PHOTOS = [BASE + 'u-seller-1/a.jpg', BASE + 'u-seller-1/b.jpg', BASE + 'different-owner/c.jpg'];

function fakeDb() {
  const state = {
    profiles: [{ pi_uid: UID, username: 'ali', company_name: null, deleted_at: null }],
    listings: [{ id: '11111111-1111-4111-8111-111111111111', owner_uid: UID, title: 'Riverbank Duplex', description: 'call 0100 000 0000', status: 'active', photos: PHOTOS.slice() }],
    reservations: [], payments: [], messages: [], company_members: [], saved_searches: [], reservation_reads: [], photo_hashes: []
  };
  const dbPath = require.resolve('../api/_db.js');
  const real = require('../api/_db.js');
  const rest = async (method, table, { query = '', body } = {}) => {
    const rows = state[table] || (state[table] = []);
    // every filter in this file is one column = one value, so one parse is enough
    const m = /([a-z_]+)=eq\.([^&]+)/.exec(query);
    const col = m ? m[1] : null, val = m ? decodeURIComponent(m[2]) : null;
    const hit = r => {
      if (!col) return true;
      if (col === 'pi_uid') return r.pi_uid === val;
      if (col === 'owner_uid') return r.owner_uid === val;
      if (col === 'uid') return r.uid === val;
      if (col === 'member_uid') return r.member_uid === val;
      if (col === 'company_uid') return r.company_uid === val;
      if (col === 'id') return r.id === val;
      return false;
    };
    if (method === 'GET') return rows.filter(hit);
    if (method === 'PATCH') { const h = rows.filter(hit); h.forEach(r => Object.assign(r, body)); return h; }
    if (method === 'DELETE') { for (let i = rows.length - 1; i >= 0; i--) if (hit(rows[i])) rows.splice(i, 1); return []; }
    return [];
  };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { ...real, rest, raw: async () => [], async tx(f) { return f(this); }, publicUrl: real.publicUrl, remove: real.remove } };
  return state;
}

test('deleting an account removes the exact photo objects, anonymises the row, and says so', async () => {
  deletes.length = 0;
  const state = fakeDb();
  for (const m of ['../api/_my_privacy.js', '../api/_my_account.js']) delete require.cache[require.resolve(m)];
  const { deleteAccount } = require('../api/_my_privacy.js');

  const out = await deleteAccount(require('../api/_db.js'), { uid: UID }, { confirm: 'ali' });

  assert.deepEqual(out, { ok: true, photos_removed: 4, listings: 1 }, 'two photos, each with its thumbnail, and one listing');
  // the objects: the image and its -t.jpg thumbnail, for each photo, and nothing else
  assert.deepEqual(deletes.sort(), [
    BASE + 'u-seller-1/a-t.jpg', BASE + 'u-seller-1/a.jpg',
    BASE + 'u-seller-1/b-t.jpg', BASE + 'u-seller-1/b.jpg'
  ].sort(), 'the keys that left the bucket');

  const row = state.listings[0];
  assert.equal(row.status, 'deleted', 'the listing is not advertised');
  assert.deepEqual(row.photos, [], 'and holds no photo urls');
  assert.equal(row.title, '[deleted]', 'the title is a tombstone');
  assert.equal(row.description, '', 'and the description - where a phone number lives - is gone');
  assert.equal(state.profiles[0].username, null, 'the profile carries no name');
  assert.ok(state.profiles[0].deleted_at, 'and is marked deleted');
});
