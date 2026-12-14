// The one-statement writes api/_pay.js sends through db.raw, modelled on a plain object of tables.
//
// applyEffects is a single data-modifying CTE per kind, so a fake database that answers db.raw with [] (or with
// nothing at all) is not a simplification of the real thing - it is a different behaviour, and every test that
// drove a completion through such a fake was proving the old two-write sequence. This models the statements as
// they are written: the effect and the payment's completion land together, guarded on the payment being payable.
//
// Returns `undefined` for any SQL that is not one of these statements, so a caller can keep its own raw handling.
const payable = s => s === 'approved' || s === 'unapplied';

module.exports = function payStatements(tables) {
  const rows = t => tables[t] || (tables[t] = []);
  const pay = id => rows('payments').find(p => String(p.pi_payment_id) === String(id));
  const complete = (p, txid, now) => Object.assign(p, {
    status: 'completed', txid: txid || p.txid || null, completed_at: now, note: null
  });

  return async (sql, params = []) => {
    const q = String(sql);

    // confirm / release / expire: the reservation, the listing and (when the home goes back) the refund owed,
    // written by one statement
    const decision = /update reservations set status = '(confirmed|cancelled|expired)'/.exec(q);
    if (decision) {
      const status = decision[1];
      const [id, now, listingId, note, paymentId] = params;
      const r = rows('reservations').find(x => String(x.id) === String(id) && x.status === 'paid');
      const l = rows('listings').find(x => String(x.id) === String(listingId) && x.status === 'reserved');
      if (!r || !l) return [{ reservation_id: null, listing_id: null, payment_id: null }];
      r.status = status; r.resolved_at = now;
      l.status = status === 'confirmed' ? 'sold' : 'active'; l.updated_at = now;
      let marked = null;
      if (status !== 'confirmed' && paymentId) {
        const p = pay(paymentId);
        if (p && ['completed', 'approved', 'unapplied'].includes(p.status)) {
          Object.assign(p, { status: 'refund_due', note, refund_note: note });
          marked = p.pi_payment_id;
        }
      }
      return [{ reservation_id: r.id, listing_id: l.id, payment_id: marked }];
    }

    // listing fee: publish the listing and complete the payment, or neither
    if (/update listings set status = 'active'/.test(q)) {
      const [id, txid, now, listingId, uid] = params;
      const l = rows('listings').find(x => String(x.id) === String(listingId) && String(x.owner_uid) === String(uid) && x.status === 'pending_payment');
      const p = pay(id);
      if (!l || !p || !payable(p.status)) return [];
      l.status = 'active'; l.updated_at = now;
      complete(p, txid, now);
      return [{ pi_payment_id: p.pi_payment_id }];
    }

    // reservation: lock the listing, insert the reservation, complete the payment, or none of it
    if (/insert into reservations/.test(q)) {
      const [id, txid, now, listingId, uid, expires] = params;
      const l = rows('listings').find(x => String(x.id) === String(listingId) && x.status === 'active');
      const p = pay(id);
      if (!l || !p || !payable(p.status)) return [];
      l.status = 'reserved'; l.updated_at = now;
      // a UUID-shaped id, because the routes validate it as one before they look the row up
      const row = { id: '99999999-9999-4999-8999-' + String(rows('reservations').length + 1).padStart(12, '0'), listing_id: listingId, buyer_uid: uid, payment_id: id, status: 'paid', expires_at: expires };
      rows('reservations').push(row);
      complete(p, txid, now);
      return [{ pi_payment_id: p.pi_payment_id, reservation_id: row.id }];
    }

    // the repair path: the effect landed earlier, finish the row
    if (/update payments set status = 'completed'/.test(q)) {
      const [id, txid, now] = params;
      const p = pay(id);
      if (!p || !payable(p.status)) return [];
      complete(p, txid, now);
      return [{ pi_payment_id: p.pi_payment_id }];
    }

    return undefined;
  };
};
