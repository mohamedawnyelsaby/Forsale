const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

test('company deletion waits for reservations on member-posted listings and clears company listing locations', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    await h.rebuild(c);
    const { db } = h.app();
    const { deleteAccount } = require('../../api/_my_privacy');
    await h.profile(db, 'company-delete', { account_role: 'company', company_name: 'Nile Realty' });
    await h.profile(db, 'member-delete', { account_role: 'seller' });
    await h.profile(db, 'buyer-delete');
    const target = h.UUID(801), other = h.UUID(802);
    await h.listing(db, target, 'member-delete', 'reserved', { company_uid: 'company-delete', lat: 30.0123, lng: 31.0456 });
    await h.listing(db, other, 'member-delete', 'active', { lat: 30.0111, lng: 31.0111 });
    await c.query(`insert into payments (pi_payment_id, uid, kind, amount, status) values ('company-reservation', 'buyer-delete', 'reservation', 5, 'completed')`);
    await c.query(`insert into reservations (listing_id,buyer_uid,payment_id,status,expires_at)
      values ($1,'buyer-delete','company-reservation','paid',now()+interval '1 day')`, [target]);
    const user = { uid: 'company-delete' }, body = { confirm: 'company-delete' };
    await assert.rejects(() => deleteAccount(db, user, body), e => e.status === 409);
    const lookup = async id => (await c.query('select status, lat, lng from listings where id=$1', [id])).rows[0];
    assert.equal((await lookup(target)).status, 'reserved');
    await c.query(`update reservations set status='cancelled' where listing_id=$1`, [target]);
    assert.equal((await deleteAccount(db, user, body)).ok, true);
    assert.deepEqual(await lookup(target), { status: 'deleted', lat: null, lng: null });
    assert.equal((await lookup(other)).status, 'active');
    assert.notEqual((await lookup(other)).lat, null);
  } finally { await c.end(); }
});

test('a failed profile write rolls back listing cleanup', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    await h.rebuild(c);
    const { db } = h.app();
    const { deleteAccount } = require('../../api/_my_privacy');
    await h.profile(db, 'rollback-seller', { account_role: 'seller' });
    const listing = h.UUID(803);
    await h.listing(db, listing, 'rollback-seller', 'active', { lat: 30.0123, lng: 31.0456 });
    await c.query(`create function test_refuse_tombstone() returns trigger language plpgsql as $$ begin
      if NEW.deleted_at is not null then raise exception 'test write failure'; end if; return NEW;
    end $$; create trigger test_no_tombstone before update on profiles for each row execute function test_refuse_tombstone()`);
    await assert.rejects(() => deleteAccount(db, { uid: 'rollback-seller' }, { confirm: 'rollback-seller' }));
    const row = (await c.query('select status, title, lat from listings where id=$1', [listing])).rows[0];
    assert.equal(row.status, 'active');
    assert.match(row.title, /A flat/);
    assert.notEqual(row.lat, null);
    assert.equal((await c.query(`select deleted_at from profiles where pi_uid='rollback-seller'`)).rows[0].deleted_at, null);
  } finally { await c.end(); }
});
