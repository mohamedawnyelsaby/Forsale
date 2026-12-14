// The buyer dashboard: my reservations. A shared module, not a route.
const { enc } = require('./_util');

async function reservationsView(db, user) {
  const rows = await db.rest('GET', 'reservations', { query: `buyer_uid=eq.${enc(user.uid)}&select=id,status,created_at,listing:listings(id,title,city,price_pi,photos)&order=created_at.desc` });
  return { reservations: rows };
}

module.exports = { reservationsView };
