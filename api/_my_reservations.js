// The buyer's reservations, and the two decisions a seller makes on one: confirm it, or let it go.
const { httpErr, enc, UUID } = require('./_util');
const log = require('./_log');
const { canManage, isMember } = require('./_own');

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
      // The first query asks for refunded_at, which arrives with a migration; the fallback is expected, so it is a
      // debug line, while a real failure of the fallback is a warning.
      .catch(e => { log.debug('read_failed', { where: '_my_reservations', why: 'refunded_at not there yet', error: String((e && e.message) || e).slice(0, 120) });
        return db.rest('GET', 'payments', { query: `pi_payment_id=in.(${ids.map(enc).join(',')})&select=pi_payment_id,status` })
          .catch(e2 => { log.warn('read_failed', { where: '_my_reservations', error: String((e2 && e2.message) || e2).slice(0, 120) }); return []; }); });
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
  // Each decision is ONE statement: the reservation's status change, the listing's status change and - when the
  // home is given back - the refund the owner now owes, all written together or not at all. Before this, three
  // separate writes could stop halfway and leave a reservation cancelled on a home still marked reserved, or a
  // buyer owed Pi with nothing recording it.
  let out;
  try {
    if (action === 'reservation-confirm') {
      out = await db.raw(
        `with done as (
           update reservations set status = 'confirmed', resolved_at = $2
            where id = $1 and status = 'paid'
              and exists (select 1 from listings where id = $3 and status = 'reserved')
            returning id
         ), sold as (
           update listings set status = 'sold', updated_at = $2
            where id = $3 and status = 'reserved' and exists (select 1 from done)
            returning id
         )
         select (select id from done) as reservation_id, (select id from sold) as listing_id`,
        [id, now, r.listing_id]
      );
      if (!out.length || !out[0].reservation_id) throw httpErr(409, 'this reservation or its listing is no longer open');
    } else if (action === 'reservation-release') {
      out = await db.raw(
        `with released as (
           update reservations set status = 'cancelled', resolved_at = $2
            where id = $1 and status = 'paid'
              and exists (select 1 from listings where id = $3 and status = 'reserved')
            returning id
         ), freed as (
           update listings set status = 'active', updated_at = $2
            where id = $3 and status = 'reserved' and exists (select 1 from released)
            returning id
         ), owed as (
           update payments set status = 'refund_due', note = $4, refund_note = $4, status_at = $2
            where pi_payment_id = $5 and status in ('completed','approved','unapplied')
              and exists (select 1 from freed)
            returning pi_payment_id
         )
         select (select id from released) as reservation_id, (select id from freed) as listing_id,
                (select pi_payment_id from owed) as payment_id`,
        [id, now, r.listing_id, 'the seller released the reservation', r.payment_id || null]
      );
      if (!out.length || !out[0].reservation_id) throw httpErr(409, 'this reservation or its listing is no longer open');
      // The home went back and the buyer is owed Pi: if the ledger could not be marked, that is a real problem and
      // it is said out loud here, with the reservation id and nothing else.
      if (r.payment_id && !out[0].payment_id) log.error('reservation', { reservation_id: id, action, reason: 'the refund could not be recorded' });
    } else {
      throw httpErr(400, 'unknown action');
    }
  } catch (e) {
    if (!e.status) log.error('reservation', { reservation_id: id, action, error: String(e.message || e).slice(0, 160) });
    throw e;
  }
  return reservationsView(db, user);
}

module.exports = { reservationsView, reservationAction };
