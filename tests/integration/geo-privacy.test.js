const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

test('map search and saved-search counts share the published map point', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    await h.rebuild(c);
    const { db, search } = h.app();
    const { pub } = require('../../api/listings');
    const ids = [h.UUID(401), h.UUID(402)];
    await h.profile(db, 'map-seller');
    await h.listing(db, ids[0], 'map-seller', 'active', { lat: -12.345500, lng: 45.678400 });
    await h.listing(db, ids[1], 'map-seller', 'active', { lat: -12.346400, lng: 45.677600 });
    // Adjacent map views share an inclusive boundary at the displayed latitude. A pin on that boundary
    // belongs to both views, regardless of the more precise coordinate stored for the listing owner.
    for (const bbox of ['45.67,-12.36,45.69,-12.346', '45.67,-12.346,45.69,-12.33']) {
      const out = await search.search({ bbox });
      assert.deepEqual(out.listings.map(r => r.id).sort(), ids);
      assert.ok(out.listings.every(r => pub(r).lat === -12.346 && pub(r).lng === 45.678));
      assert.equal(await search.countSince({ bbox }, '2020-01-01T00:00:00Z'), 2);
    }
  } finally { await c.end(); }
});
