// The buyer's reservations, and the two decisions a seller makes on one: confirm it, or let it go.
const { httpErr, enc, UUID } = require('./_util');
const { canManage, isMember } = require('./_own');
const { refundDue } = require('./_pay');

// What a buyer sees: the state, when it expires, and whether they are owed Pi back.
async function reservationsView(db, user) {
  const rows = await db.rest('GET', 'reservations', {
    query: `buyer_uid=eq.${enc(user.uid)}&select=id,status,created_at,expires_at,resolved_at,payment_id,listing:listings(id,title,city,price_pi,photos,status)&order=created_at.desc`
  });
  const ids = [...new Set(rows.map(r => r.payment_id).filter(Boolean))];
  let refunds = new Set(), sent = new Map();
  if (ids.length) {
    // refunded_at arrives with a migration: a database without it still shows whether a refund is owed, and the
    // date simply does not appear yet, rather than the buyer's dashboard failing to load.
    const pays = await db.rest('GET', 'payments', { query: `pi_payment_id=in.(${ids.map(enc).join(',')})&select=pi_payment_id,status,refunded_at` })
      .catch(() => db.rest('GET', 'payments', { query: `pi_payment_id=in.(${ids.map(enc).join(',')})&select=pi_payment_id,status` }).catch(() => []));
    refunds = new Set(pays.filter(p => p.status === 'refund_due').map(p => String(p.pi_payment_id)));
    sent = new Map(pays.filter(p => p.status === 'refunded').map(p => [String(p.pi_payment_id), p.refunded_at || null]));
  }
  return {
    reservations: rows.map(r => {
      // The other side of a deletion: the seller left, so the listing is gone but the buyer's record is not. The
      // buyer keeps their reservation row and the thread, and is told in words that the home was withdrawn rather
      // than shown an empty card. Their Pi is still theirs to get back, so the refund flag stays meaningful.
      const removed = !r.listing || String((r.listing || {}).status || '') === 'deleted';
      return {
        ...r,
        listing_removed: removed,
        listing: removed ? null : r.listing,
        refund_pending: Boolean(r.payment_id && refunds.has(String(r.payment_id))),
        // the money went back: the buyer sees that, and the day it happened
        refund_sent_at: r.payment_id && sent.has(String(r.payment_id)) ? sent.get(String(r.payment_id)) : null,
        refund_sent: Boolean(r.payment_id && sent.has(String(r.payment_id)))
      };
    })
  };
}

// The seller (or the company that owns the listing) confirms or releases a paid reservation.
async function reservationAction(db, user, b) {
  const action = String(b.action || '');
  const id = String(b.id || '');
  if (!UUID.test(id)) throw httpErr(400, 'invalid reservation');
  const r = (await db.rest('GET', 'reservations', { query: `id=eq.${id}&select=id,listing_id,buyer_uid,status,payment_id` }))[0];
  if (!r) throw httpErr(404, 'not found');
  const l = (await db.rest('GET', 'listings', { query: `id=eq.${r.listing_id}&select=id,owner_uid,company_uid,status` }))[0];
  if (!l) throw httpErr(404, 'not found');
  const member = l.company_uid ? await isMember(db, l.company_uid, user.uid) : false;
  if (!canManage(user, l, member)) throw httpErr(403, 'not your listing');
  if (r.status !== 'paid') throw httpErr(400, 'this reservation is no longer open');

  const now = new Date().toISOString();
  if (action === 'reservation-confirm') {
    await db.rest('PATCH', 'reservations', { query: `id=eq.${id}&status=eq.paid`, body: { status: 'confirmed', resolved_at: now } });
    await db.rest('PATCH', 'listings', { query: `id=eq.${enc(r.listing_id)}&status=eq.reserved`, body: { status: 'sold', updated_at: now } });
  } else if (action === 'reservation-release') {
    await db.rest('PATCH', 'reservations', { query: `id=eq.${id}&status=eq.paid`, body: { status: 'cancelled', resolved_at: now } });
    await db.rest('PATCH', 'listings', { query: `id=eq.${enc(r.listing_id)}&status=eq.reserved`, body: { status: 'active', updated_at: now } });
    // The buyer paid and is not getting the home: the owner owes them Pi, by hand, and the ledger says so.
    await refundDue(db, { pi_payment_id: r.payment_id }, 'the seller released the reservation', { from: ['completed', 'approved', 'unapplied'] });
  } else {
    throw httpErr(400, 'unknown action');
  }
  return reservationsView(db, user);
}

module.exports = { reservationsView, reservationAction };
