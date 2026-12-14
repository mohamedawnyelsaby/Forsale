// The seller dashboard: my listings and who reserved each. A shared module, not a route.
const { enc } = require('./_util');
const { pub } = require('./listings');
const { FIELDS } = require('./_my_account');

async function listingsView(db, user) {
  const mine = await db.rest('GET', 'company_members', { query: `member_uid=eq.${enc(user.uid)}&select=company_uid` });
  const memberships = new Set(mine.map(m => String(m.company_uid)));
  const rows = (await db.rest('GET', 'listings', { query: `owner_uid=eq.${enc(user.uid)}&status=neq.deleted&select=${FIELDS}&order=created_at.desc` }))
    // A company listing I posted while on the team is no longer mine once I leave: the dashboard shows what I
    // still control, so an ex-member does not keep a listing on their screen that they can no longer edit.
    .filter(r => !r.company_uid || String(r.company_uid) === String(user.uid) || memberships.has(String(r.company_uid)));
  let resv = [];
  if (rows.length) resv = await db.rest('GET', 'reservations', { query: `listing_id=in.(${rows.map(r => r.id).join(',')})&select=id,listing_id,created_at,buyer:profiles(username)` });
  return {
    listings: rows.map(r => ({ ...pub(r), reservations: resv.filter(x => x.listing_id === r.id).map(x => ({ id: x.id, buyer: (x.buyer && x.buyer.username) || '', created_at: x.created_at })) }))
  };
}

module.exports = { listingsView };
