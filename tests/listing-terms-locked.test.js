// Issue 2: the terms of a home someone is paying for are frozen.
//
// The finding: PATCH in api/listings.js accepted every field whatever the listing's state, so a seller could raise the
// price, rewrite the description, move the pin or swap the photos after the buyer had paid, and the buyer's terms were
// whatever the listing said when they next looked. These tests drive the real handler: the owner and a member of the
// company that owns the listing are both refused, field by field, and the snapshot the hold stored is untouched.
const test = require('node:test'), assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-terms-locked';
const { makeDb } = require('./helpers/fake-db');
const { issue } = require('../api/_session.js');

const bearer = uid => 'Bearer ' + issue({ uid, username: uid });
const LID = '11111111-1111-4111-8111-111111111111';
const OWNER = 'u-owner', MEMBER = 'u-member', COMPANY = 'u-company';
const SNAP = { price_pi: 10, description: 'nice flat', city: 'Cairo', area: 50, photos: [] };

const listing = (over = {}) => ({
  id: LID, owner_uid: OWNER, company_uid: null, status: 'active', title: 'Flat', city: 'Cairo', type: 'apt',
  price_pi: 10, beds: 1, baths: 1, area: 50, description: 'nice flat', photos: [], amenities: [], ...over
});

function make({ listingOver = {}, reservationStatus = 'held', members = [] } = {}) {
  const db = makeDb({
    profiles: [{ pi_uid: OWNER, username: 'owner' }, { pi_uid: MEMBER, username: 'member' }, { pi_uid: COMPANY, username: 'co' }],
    listings: [listing(listingOver)],
    reservations: reservationStatus ? [{
      id: '22222222-2222-4222-8222-222222222222', listing_id: LID, buyer_uid: 'u-buyer',
      payment_id: 'pay-terms-1', status: reservationStatus, terms_snapshot: { ...SNAP }
    }] : [],
    company_members: members
  });
  // the photo path check asks storage for the prefix; this fake answers one instead of throwing
  db.publicUrl = p => 'https://s3.test/bucket/' + String(p || '');
  return db;
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/listings.js', '../api/_fields.js', '../api/_own.js']) delete require.cache[require.resolve(m)];
  return require('../api/listings.js');
}

const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });
const patch = async (handler, body, uid) => {
  const r = res();
  try { await handler({ method: 'PATCH', headers: { authorization: bearer(uid) }, query: { id: LID }, body, url: '/api/listings' }, r); }
  catch (e) { r.c = e.status || 500; r.body = { error: e.message }; }
  return r;
};

const PHOTO = uid => `https://s3.test/bucket/${uid}/a.jpg`;

const FIELDS = [
  ['price', { price_pi: 99 }],
  ['description', { description: 'a different flat entirely' }],
  ['city', { city: 'Alexandria' }],
  ['point', { lat: 31.2, lng: 29.9 }],
  ['size', { area: 500 }]
];

/* ---------------------------------------------------------------------------------------------------------- */

test('every term is refused for the owner while a buyer holds the home', async () => {
  for (const [name, body] of FIELDS) {
    const db = make();
    const handler = load(db);
    const out = await patch(handler, body, OWNER);
    assert.equal(out.c, 409, `${name} must be refused while the home is claimed`);
    assert.match(out.body.error, /being bought/);
    assert.equal(db.tables.listings[0].price_pi, 10, `${name}: the listing is untouched`);
    assert.deepEqual(db.tables.reservations[0].terms_snapshot, SNAP, `${name}: the snapshot is untouched`);
  }
});

test('photos are refused too, for the owner, while a buyer holds the home', async () => {
  const db = make();
  const handler = load(db);
  const out = await patch(handler, { photos: [PHOTO(OWNER)] }, OWNER);
  assert.equal(out.c, 409);
  assert.deepEqual(db.tables.listings[0].photos, []);
});

test('every term is refused for a company member on a listing the company owns', async () => {
  for (const [name, body] of FIELDS) {
    const db = make({ listingOver: { company_uid: COMPANY }, members: [{ company_uid: COMPANY, member_uid: MEMBER, role: 'member' }] });
    const handler = load(db);
    const out = await patch(handler, body, MEMBER);
    assert.equal(out.c, 409, `${name} must be refused for a company member too`);
    assert.deepEqual(db.tables.reservations[0].terms_snapshot, SNAP);
  }
});

test('a home that is reserved or sold freezes its terms even with no live claim row', async () => {
  for (const status of ['reserved', 'sold']) {
    const db = make({ listingOver: { status }, reservationStatus: null });
    const handler = load(db);
    const out = await patch(handler, { price_pi: 99 }, OWNER);
    assert.equal(out.c, 409, `${status}: the price cannot change`);
  }
});

test('a paid reservation freezes the terms as well as a held one', async () => {
  const db = make({ listingOver: { status: 'reserved' }, reservationStatus: 'paid' });
  const handler = load(db);
  assert.equal((await patch(handler, { area: 12 }, OWNER)).c, 409);
});

test('an ordinary field still changes while the home is claimed', async () => {
  const db = make();
  const handler = load(db);
  const out = await patch(handler, { title: 'A better title' }, OWNER);
  assert.equal(out.c, 200, 'a title is not what the reservation was bought against');
  assert.equal(db.tables.listings[0].title, 'A better title');
  assert.deepEqual(db.tables.reservations[0].terms_snapshot, SNAP, 'and the snapshot still records what was agreed');
});

test('with no claim and an active home, the terms are the seller\'s to change', async () => {
  const db = make({ reservationStatus: null });
  const handler = load(db);
  const out = await patch(handler, { price_pi: 42 }, OWNER);
  assert.equal(out.c, 200);
  assert.equal(db.tables.listings[0].price_pi, 42);
});

test('a stranger still gets "not your listing", not the freeze message', async () => {
  const db = make();
  const handler = load(db);
  const out = await patch(handler, { price_pi: 1 }, 'u-stranger');
  assert.equal(out.c, 403);
});
