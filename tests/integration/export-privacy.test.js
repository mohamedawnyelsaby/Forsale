const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

test('account export includes the caller data, excludes internal and buyer identifiers, and reports caps', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    await h.rebuild(c);
    const { db } = h.app();
    const { exportData } = require('../../api/_my_privacy');
    await h.profile(db, 'company-export', { account_role: 'company', company_name: 'Nile Realty' });
    await h.profile(db, 'teammate-export', { account_role: 'seller' });
    await h.profile(db, 'buyer-export');
    await c.query(`update profiles set company_verified=true, company_verified_at=now(), company_verified_by='internal-reviewer',
      company_verified_note='internal note', suspended_at=now(), suspended_by='internal-moderator', suspended_note='internal decision'
      where pi_uid='company-export'`);
    const listing = h.UUID(701);
    await h.listing(db, listing, 'teammate-export', 'reserved', { company_uid: 'company-export' });
    await c.query(`insert into payments (pi_payment_id, uid, kind, amount, status) values ('buyer-payment', 'buyer-export', 'reservation', 5, 'completed')`);
    await c.query(`insert into reservations (listing_id,buyer_uid,payment_id,status,expires_at)
      values ($1,'buyer-export','buyer-payment','paid',now()+interval '1 day')`, [listing]);
    await c.query(`insert into saved_searches (uid,filters) values ('company-export','{"city":"Cairo"}'),('buyer-export','{"city":"Giza"}')`);
    await c.query(`insert into listings (owner_uid,title,city,type,price_pi,status)
      select 'company-export', 'Export listing ' || i, 'Cairo', 'apt', 100, 'active' from generate_series(1,501) i`);
    const out = await exportData(db, { uid: 'company-export' });
    assert.equal(out.account.company_name, 'Nile Realty');
    for (const field of ['company_verified_by','company_verified_note','suspended_by','suspended_note']) {
      assert.ok(!Object.hasOwn(out.account, field), `internal field ${field} must not be exported`);
    }
    assert.deepEqual(out.saved_searches.map(r => r.filters), [{city:'Cairo'}]);
    assert.deepEqual(out.seller_reservations.map(r => r.listing_id), [listing]);
    assert.ok(!Object.hasOwn(out.seller_reservations[0], 'buyer_uid'));
    assert.ok(!Object.hasOwn(out.seller_reservations[0], 'payment_id'));
    assert.equal(out.listings.length, 500);
    assert.equal(out.complete, false);
    assert.deepEqual(out.truncated, ['listings']);
  } finally { await c.end(); }
});
