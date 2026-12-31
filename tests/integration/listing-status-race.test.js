// Issue 3, against a real PostgreSQL: an edit cannot overwrite a reservation.
//
// The finding: the status was read at the top of the PATCH/DELETE branch and written at the bottom, with nothing
// holding the two together. A reservation landing in that gap was overwritten - the home marked hidden or deleted
// while a buyer's payment was in flight - and the reservation then pointed at a home that was no longer for sale.
//
// The interleave is real here: the hold is written by the database between the handler's read and its write, by a
// wrapper around db.rest, so the test is not "a claim already existed when the request arrived" but "a claim arrived
// while the request was being decided".
const test = require('node:test');
const assert = require('node:assert');

const h = require('./helpers');

process.env.SESSION_SECRET = 'test-secret-for-status-race';
const { issue } = require('../../api/_session.js');
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });

const LID = h.UUID(1);
const OWNER = 'u-owner', BUYER = 'u-buyer';

const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });

async function fresh() {
  const c = await h.client();
  await h.rebuild(c);
  const app = h.app();
  for (const m of ['../../api/listings.js', '../../api/_fields.js']) delete require.cache[require.resolve(m)];
  return { c, ...app, handler: require('../../api/listings.js') };
}

// Run one request, with `during` executed between the handler's read of the listing and its write.
async function request(handler, method, body, uid, during) {
  const r = res();
  const db = require('../../api/_db.js');
  const original = db.rest;
  let fired = false;
  db.rest = async (m, t, o = {}) => {
    const out = await original(m, t, o);
    if (!fired && m === 'GET' && t === 'listings' && /select=id,owner_uid,company_uid,status/.test(o.query || '')) {
      fired = true;
      await during();
    }
    return out;
  };
  try {
    await handler({ method, headers: { authorization: bearer(uid) }, query: { id: LID }, body, url: '/api/listings' }, r);
  } catch (e) {
    r.c = e.status || 500; r.body = { error: e.message };
  } finally {
    db.rest = original;
  }
  return r;
}

const holdArrives = async (c, db) => {
  await h.payment(db, 'pay-race-1', BUYER, 'reservation', LID);
  await c.query(`insert into reservations (listing_id, buyer_uid, payment_id, status, hold_expires_at)
                 values ($1, $2, 'pay-race-1', 'held', now() + interval '10 minutes')`, [LID, BUYER]);
};

test('a hide cannot overwrite a hold that lands while the request is being decided', { skip: h.SKIP }, async () => {
  const { c, db, handler } = await fresh();
  try {
    await h.profile(db, OWNER);
    await h.profile(db, BUYER);
    await h.listing(db, LID, OWNER, 'active');

    const out = await request(handler, 'PATCH', { status: 'hidden' }, OWNER, () => holdArrives(c, db));

    assert.equal(out.c, 409, 'the seller is told nothing was saved, not that the home was hidden');
    assert.match(out.body.error, /changed while you were editing/);
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${LID}&select=status` }))[0];
    assert.equal(l.status, 'active', 'the home is still for sale, and the buyer\'s claim on it still stands');
    const held = await db.rest('GET', 'reservations', { query: `listing_id=eq.${LID}&status=eq.held&select=id` });
    assert.equal(held.length, 1);
  } finally {
    await c.end();
  }
});

test('a delete cannot overwrite a reservation that lands while the request is being decided', { skip: h.SKIP }, async () => {
  const { c, db, handler } = await fresh();
  try {
    await h.profile(db, OWNER);
    await h.profile(db, BUYER);
    await h.listing(db, LID, OWNER, 'active');

    const out = await request(handler, 'DELETE', {}, OWNER, () => holdArrives(c, db));
    assert.equal(out.c, 409);
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${LID}&select=status` }))[0];
    assert.notEqual(l.status, 'deleted', 'a home someone is paying for is not deleted underneath them');
  } finally {
    await c.end();
  }
});

test('an edit cannot overwrite a status change that lands while the request is being decided', { skip: h.SKIP }, async () => {
  const { c, db, handler } = await fresh();
  try {
    await h.profile(db, OWNER);
    await h.listing(db, LID, OWNER, 'active');

    const out = await request(handler, 'PATCH', { title: 'A new title' }, OWNER, async () => {
      await c.query(`update listings set status = 'hidden' where id = $1`, [LID]);
    });
    assert.equal(out.c, 409, 'the write is refused because the row is no longer what was read');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${LID}&select=title,status` }))[0];
    assert.equal(l.title, 'A flat in ' + LID, 'and the title was not written over the newer state');
    assert.equal(l.status, 'hidden');
  } finally {
    await c.end();
  }
});

test('the ordinary case still works: an edit with nothing racing it is saved', { skip: h.SKIP }, async () => {
  const { c, db, handler } = await fresh();
  try {
    await h.profile(db, OWNER);
    await h.listing(db, LID, OWNER, 'active');
    const out = await request(handler, 'PATCH', { title: 'A better title' }, OWNER, async () => {});
    assert.equal(out.c, 200);
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${LID}&select=title` }))[0];
    assert.equal(l.title, 'A better title');
  } finally {
    await c.end();
  }
});
