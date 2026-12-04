const db = require('./_db');
const { requireUser } = require('./_auth');
const { wrap, httpErr, enc } = require('./_util');
const { pub } = require('./listings');
const { reconcile } = require('./_pay');
const FIELDS = 'id,owner_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,verified,created_at,owner:profiles(username,verified)';

// The signed-in user's own data: seller dashboard (listings + who reserved) and their reservations.
module.exports = wrap(async (req, res) => {
  if (!db.configured()) throw httpErr(503, 'database not configured');
  if (req.method !== 'GET') throw httpErr(405, 'GET only');
  const user = await requireUser(req);
  res.setHeader('Cache-Control', 'no-store');
  await reconcile(user.uid).catch(() => {}); // finish payments whose confirmation was interrupted
  const what = (req.query && req.query.what) || 'listings';
  if (what === 'listings') {
    const rows = await db.rest('GET', 'listings', { query: `owner_uid=eq.${enc(user.uid)}&status=neq.deleted&select=${FIELDS}&order=created_at.desc` });
    let resv = [];
    if (rows.length) resv = await db.rest('GET', 'reservations', { query: `listing_id=in.(${rows.map(r => r.id).join(',')})&select=id,listing_id,created_at,buyer:profiles(username)` });
    return res.json({ listings: rows.map(r => ({ ...pub(r), reservations: resv.filter(x => x.listing_id === r.id).map(x => ({ id: x.id, buyer: (x.buyer && x.buyer.username) || '', created_at: x.created_at })) })) });
  }
  if (what === 'reservations') {
    const rows = await db.rest('GET', 'reservations', { query: `buyer_uid=eq.${enc(user.uid)}&select=id,status,created_at,listing:listings(id,title,city,price_pi,photos)&order=created_at.desc` });
    return res.json({ reservations: rows });
  }
  throw httpErr(400, 'unknown view');
});
