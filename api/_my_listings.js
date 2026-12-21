// The seller dashboard: my listings and who reserved each. A shared module, not a route.
const { enc } = require('./_util');
const { pub } = require('./listings');
const F = require('./_fields');

async function listingsView(db, user) {
  const mine = await db.rest('GET', 'company_members', { query: `member_uid=eq.${enc(user.uid)}&select=company_uid` });
  const memberships = new Set(mine.map(m => String(m.company_uid)));
  const rows = (await F.rows(db, `owner_uid=eq.${enc(user.uid)}&status=neq.deleted&order=created_at.desc`))
    // A company listing I posted while on the team is no longer mine once I leave: the dashboard shows what I
    // still control, so an ex-member does not keep a listing on their screen that they can no longer edit.
    .filter(r => !r.company_uid || String(r.company_uid) === String(user.uid) || memberships.has(String(r.company_uid)));
  let resv = [];
  if (rows.length) resv = await db.rest('GET', 'reservations', { query: `listing_id=in.(${rows.map(r => r.id).join(',')})&select=id,listing_id,created_at,status,expires_at,buyer:profiles(username)` });
  return {
    // `status` is not decoration: the dashboard draws Confirm and Release only on a reservation that is 'paid', so a
    // reservation handed over without its state is a reservation the seller can never act on.
    listings: rows.map(r => ({ ...pub(r, true), reservations: resv.filter(x => x.listing_id === r.id).map(x => ({ id: x.id, status: x.status, buyer: (x.buyer && x.buyer.username) || '', created_at: x.created_at })) }))
  };
}

module.exports = { listingsView };
