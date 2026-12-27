// The admin publish, against a real PostgreSQL: the status change, the append-only audit row and the public list.
//
// tests/admin-publish.test.js proves the decisions; this proves the SQL behind them. Three things here can only be
// true in a database: that the update and its audit row commit together, that admin_audit refuses to be edited, and
// that a listing published this way is the same row the public search returns.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');
const { sql, reset, invoke } = require('./my-area-lib');

const ADMIN = 'u-admin', SELLER = 'u-seller';
const PENDING = h.UUID(101), OTHER = h.UUID(102);

async function fresh() {
  const c = await h.client();
  try { await h.rebuild(c); } finally { await c.end(); }
  await reset();
  await sql(`insert into profiles (pi_uid, username, role) values ($1,'owner','admin'), ($2,'nile','user')`, [ADMIN, SELLER]);
}

test('an admin publishes a pending listing: live in GET /api/listings, one audit row, and no second publish', { skip: h.SKIP }, async () => {
  await fresh();
  await sql(`insert into listings (id, owner_uid, title, city, type, price_pi, status)
             values ($1,$2,'A flat in Cairo','Cairo','apt',100,'pending_payment')`, [PENDING, SELLER]);
  const my = require('../../api/my');
  const listings = require('../../api/listings');
  const post = body => invoke(my, { method: 'POST', as: ADMIN, body });

  const before = await invoke(listings, { method: 'GET', query: {} });
  assert.equal(before.body.listings.some(l => l.id === PENDING), false, 'a listing that never paid is not on the public list');

  const r = await post({ action: 'admin-listing-publish', id: PENDING, note: 'no fee was ever paid for this one' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const rows = await sql(`select status from listings where id = $1`, [PENDING]);
  assert.equal(rows[0].status, 'active', 'the listing is published');

  const audit = await sql(`select admin_uid, action, target, note from admin_audit`);
  assert.equal(audit.length, 1, 'exactly one audit row');
  assert.equal(audit[0].action, 'listing-publish');
  assert.equal(audit[0].target, PENDING);
  assert.equal(audit[0].admin_uid, ADMIN);

  const after = await invoke(listings, { method: 'GET', query: {} });
  assert.equal(after.status, 200);
  assert.equal(after.body.listings.some(l => l.id === PENDING && l.status === 'active'), true, 'and it is on the public list');

  const again = await post({ action: 'admin-listing-publish', id: PENDING, note: 'publishing it a second time' });
  assert.equal(again.status, 400, 'a published listing is not waiting for payment');
  assert.equal((await sql(`select count(*)::int as n from admin_audit`))[0].n, 1, 'and the second attempt wrote nothing');
});

test('a listing with a listing fee still in flight is refused, and the fee is left alone', { skip: h.SKIP }, async () => {
  await fresh();
  await sql(`insert into listings (id, owner_uid, title, city, type, price_pi, status)
             values ($1,$2,'A flat in Giza','Giza','apt',90,'pending_payment')`, [OTHER, SELLER]);
  await sql(`insert into payments (pi_payment_id, uid, kind, listing_ref, amount, status)
             values ('pay-fee-1',$1,'listing_fee',$2,1,'approved')`, [SELLER, OTHER]);
  const my = require('../../api/my');

  const r = await invoke(my, { method: 'POST', as: ADMIN, body: { action: 'admin-listing-publish', id: OTHER, note: 'publishing it without its fee' } });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal((await sql(`select status from listings where id = $1`, [OTHER]))[0].status, 'pending_payment');
  assert.equal((await sql(`select status from payments where pi_payment_id = 'pay-fee-1'`))[0].status, 'approved', 'the payment is untouched');
  assert.equal((await sql(`select count(*)::int as n from admin_audit`))[0].n, 0, 'and nothing was recorded as done');
});

test('the audit row cannot be taken back, so the publish cannot either', { skip: h.SKIP }, async () => {
  await fresh();
  await sql(`insert into listings (id, owner_uid, title, city, type, price_pi, status)
             values ($1,$2,'A flat in Cairo','Cairo','apt',100,'pending_payment')`, [PENDING, SELLER]);
  const my = require('../../api/my');
  assert.equal((await invoke(my, { method: 'POST', as: ADMIN, body: { action: 'admin-listing-publish', id: PENDING, note: 'publishing it without its fee' } })).status, 200);
  await assert.rejects(sql(`update admin_audit set note = 'rewritten'`), /append-only/);
  await assert.rejects(sql(`delete from admin_audit`), /append-only/);
});
