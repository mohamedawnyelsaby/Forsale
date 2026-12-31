// Shared payment helpers: reading a payment from Pi, and applying its effects exactly once (idempotent).
const { piFetch, piKey } = require('./_pi');
const db = require('./_db');
const { enc } = require('./_util');
const { isSuspended } = require('./_auth');
const log = require('./_log');

// A paid reservation locks the listing for this many days (SPEC B T1). One number, named, in one place.
const RESERVATION_DAYS = Number(process.env.RESERVATION_DAYS) > 0 ? Number(process.env.RESERVATION_DAYS) : 7;

/* The preview stand-in for a payment. It exists so the demo can be watched end to end without Pi, and it is
   fenced three ways: Vercel must report the preview environment, the caller's session must be one of the demo
   accounts, and the payment id must carry the demo prefix. Anywhere else - production, a laptop, a test - the
   request falls through to the real Pi path exactly as before. Nothing here invents an amount: the amount and
   metadata the browser sends are validated by the same checks that validate a real payment. */
const { DEMO_UIDS } = require('./_own');
const demoMode = () => process.env.VERCEL_ENV === 'preview';
const isDemoPayment = (id, user) => Boolean(demoMode() && user && DEMO_UIDS.includes(String(user.uid)) && /^demo_[\w-]{4,60}$/.test(String(id)));

async function piPayment(id) {
  const r = await piFetch(`/payments/${id}`);
  if (!r.ok) throw Object.assign(new Error(`could not read payment from Pi (${r.status}) ${(await r.text().catch(() => '')).slice(0, 160)}`), { status: 502 });
  return r.json();
}

// A payment whose money Pi has already taken but whose effect could not be recorded. It is never 'completed':
// 'unapplied' with a note is a state a human (or a later retry) can act on, and reconcile leaves it alone
// instead of retrying it forever.
// The only statuses a payment can be moved out of by this module. Every write below carries it, so a payment that
// is already completed, refunded, or owed back can never be overwritten by a late retry.
const PAYABLE_SQL = "('approved','unapplied')";     // for the SQL in db.raw
const PAYABLE_FILTER = '(approved,unapplied)';       // for the same guard sent through PostgREST

async function unapplied(led, reason) {
  // The guard is the point: a payment that is already completed, refunded or owed back is never relabelled by a
  // late or repeated call. Only a row that is still payable can become 'unapplied'.
  await db.rest('PATCH', 'payments', {
    query: `pi_payment_id=eq.${enc(led.pi_payment_id)}&status=in.${PAYABLE_FILTER}`,
    body: { status: 'unapplied', note: String(reason).slice(0, 300), status_at: new Date().toISOString() }
  }).catch(e => log.warn('pay', { payment_id: led.pi_payment_id, what: 'unapplied status not written', error: String(e.message || e).slice(0, 120) }));
  console.error('[pay] payment needs attention:', led.pi_payment_id, reason);   // never keys, never the txid
  return { applied: false, reason };
}

/* The address that paid, kept so a refund can be sent by hand.
   It comes from Pi's own record of the payment (PaymentDTO.from_address), read by this server after the payment was
   verified - never from the browser, which could claim any address it liked. Only a user-to-app payment has one to
   keep: an app-to-user payment is money going the other way, and this app does not make those.
   A payment with no address is not a failed payment. The field is null, the payment carries on, and the console
   shows the row with nothing to copy: taking money and then refusing to record it because a field was missing
   would be far worse than a refund the owner has to ask the payer for. */
const PAYER_ADDRESS = /^G[A-Z2-7]{55}$/;
const payerOf = pay => {
  const address = String((pay && pay.from_address) || '').trim();
  const direction = String((pay && pay.direction) || '');
  if (!PAYER_ADDRESS.test(address)) return null;
  if (/app_to_user|a2u/i.test(direction)) return null;
  return address;
};
async function storePayer(paymentId, pay) {
  const address = payerOf(pay);
  await db.rest('PATCH', 'payments', {
    query: `pi_payment_id=eq.${enc(paymentId)}`,
    body: { payer_address: address }
  }).catch(e => log.warn('pay', { payment_id: paymentId, what: 'payer address not stored', error: String(e.message || e).slice(0, 120) }));
  return address;
}

// Money Pi has taken for something this server could not deliver, and which needs the owner to send Pi back by
// hand. Not 'unapplied': that state means "try again later", and this one means "a human owes this person Pi".
// Only a payment that never had its effect applied can become 'refund_due' here. The release and expiry paths do not
// call this function - they write refund_due in their own statement, because there the effect DID land and the home is
// being given back. (The `from` option this used to take had one caller, and that caller used the default.)
async function refundDue(dbi, led, reason) {
  await dbi.rest('PATCH', 'payments', {
    query: `pi_payment_id=eq.${enc(led.pi_payment_id)}&status=in.${PAYABLE_FILTER}`,
    body: { status: 'refund_due', note: String(reason).slice(0, 300), refund_note: String(reason).slice(0, 300), status_at: new Date().toISOString() }
  }).catch(e => log.error('pay', { payment_id: led.pi_payment_id, what: 'refund_due not written, a human owes this', error: String(e.message || e).slice(0, 120) }));
  console.error('[pay] refund due:', led.pi_payment_id, reason);   // never keys, never the txid
  return { applied: false, reason, refund_due: true };
}

// A completed payment becomes: a published listing (listing fee) or a reservation row - and the payment is marked
// completed in the SAME statement.
//
// It used to be two writes in sequence: the effect, then the status. A crash, a timeout or two callers racing left
// the state this run exists to remove - the listing activated or the reservation inserted while the payment still
// said 'approved', so the next reader could not tell whether the money had bought anything. Each kind is now one
// data-modifying CTE, guarded on the payment still being payable, so the effect and the completion land together or
// not at all. The guard sits inside each CTE as well as on the outer update: a data-modifying CTE runs whether or not
// the outer statement matches, so without it a payment already refunded or cancelled could publish the listing or take
// the home while the payment row itself was left alone - the product given and the money not taken.
async function applyEffects(led, txid, dbi = db) {
  const now = new Date().toISOString();
  if (!led || !led.pi_payment_id) return { applied: false, reason: 'there is no payment to apply' };
  if (!['listing_fee', 'reservation'].includes(String(led.kind))) return unapplied(led, 'unknown payment kind');
  if (!led.listing_ref) return unapplied(led, 'this payment has no listing attached to it');

  let rows;
  if (led.kind === 'listing_fee') {
    rows = await dbi.raw(
      `with published as (
         update listings set status = 'active', updated_at = $3
          where id = $4 and owner_uid = $5 and status = 'pending_payment'
            and exists (select 1 from payments where pi_payment_id = $1 and status in ${PAYABLE_SQL})
          returning id
       )
       update payments set status = 'completed', txid = coalesce($2, txid), completed_at = $3, note = null
        where pi_payment_id = $1 and status in ${PAYABLE_SQL}
          and exists (select 1 from published)
       returning pi_payment_id`,
      [led.pi_payment_id, txid || null, now, led.listing_ref, led.uid]
    );
  } else {
    if (String(led.listing_ref).startsWith('sample:')) return unapplied(led, 'sample listings are not real properties, so no reservation can exist for this payment');
    // A suspended buyer's reservation does not land. Pi has the money, so the payment is left 'unapplied' with the
    // reason: it appears in the console next to the refunds owed, which is where a human settles it.
    if (await isSuspended(led.uid)) return unapplied(led, 'account suspended');
    await dbi.rest('POST', 'profiles', { body: { pi_uid: led.uid }, prefer: 'resolution=ignore-duplicates' });
    const expires = new Date(Date.now() + RESERVATION_DAYS * 864e5).toISOString();
    /* Issue 1. The buyer's hold (taken at approve time, api/_hold.js) becomes the reservation here, and the home is
       marked reserved only for the buyer whose claim actually landed - all in the one statement that completes the
       payment, so the effect and the completion still land together.

       The order of the CTEs is the point. `claim` turns this buyer's own hold into a paid reservation; `made` inserts
       a reservation only when there was no hold to claim (a payment approved before holds existed, or a reconciled
       one), and its `on conflict do nothing` is what refuses a home another buyer holds or has bought - the partial
       unique index in db/schema.sql is the arbiter for two callers arriving at once. `locked` moves the listing, and
       it only moves it when one of the first two landed, so a losing completion can never leave a home marked
       reserved with the reservation of the buyer who lost. The payment update is guarded on `locked`, so a losing
       completion stays payable and falls through to the refund path below. */
    rows = await dbi.raw(
      `with claim as (
         update reservations set status = 'paid', expires_at = $6, hold_expires_at = null, resolved_at = null
          where payment_id = $1 and status = 'held'
            and exists (select 1 from listings where id = $4 and status = 'active')
          returning id
       ), made as (
         insert into reservations (listing_id, buyer_uid, payment_id, status, expires_at)
         select $4, $5, $1, 'paid', $6
          where not exists (select 1 from claim)
            and exists (select 1 from listings where id = $4 and status = 'active')
            and exists (select 1 from payments where pi_payment_id = $1 and status in ${PAYABLE_SQL})
         on conflict do nothing
         returning id
       ), locked as (
         update listings set status = 'reserved', updated_at = $3
          where id = $4 and status = 'active'
            and exists (select 1 from claim union all select 1 from made)
          returning id
       )
       update payments set status = 'completed', txid = coalesce($2, txid), completed_at = $3, note = null
        where pi_payment_id = $1 and status in ${PAYABLE_SQL}
          and exists (select 1 from locked)
        returning pi_payment_id, coalesce((select id from claim), (select id from made)) as reservation_id`,
      [led.pi_payment_id, txid || null, now, led.listing_ref, led.uid, expires]
    );
  }

  if (Array.isArray(rows) && rows.length) return { applied: true };

  // The statement changed nothing. Why decides what this is: success (someone else got there first), a payment that
  // must not be touched again, or an effect that genuinely could not land.
  // An unreadable row is not an answer. If either read below fails we stop and leave the payment alone: the
  // reconciler retries, and nothing is refunded or relabelled on a guess.
  let cur = null, unread = null;
  try {
    cur = (await dbi.rest('GET', 'payments', { query: `pi_payment_id=eq.${enc(led.pi_payment_id)}&select=pi_payment_id,status,note` }))[0];
  } catch (e) {
    unread = 'the payment could not be read back';
    log.warn('pay', { payment_id: led.pi_payment_id, what: 'status re-read failed', error: String(e.message || e).slice(0, 120) });
  }
  if (cur && cur.status === 'completed') return { applied: true };   // idempotent: a retry, a race, or reconcile
  if (cur && ['refund_due', 'refunded', 'cancelled'].includes(String(cur.status))) {
    return { applied: false, reason: cur.note || `this payment is ${cur.status}` };
  }
  if (led.kind === 'reservation') {
    // A reservation row with this payment id means the effect DID land, whatever the ledger says. This is the state
    // the atomic statement prevents from now on, and the one case that must never be called a refund: the money
    // bought the home. Finish the row instead of refunding it.
    let mine = [];
    try {
      // A hold is not evidence that the effect landed: it is the claim the buyer took before paying. Only a row that
      // moved past 'held' means the reservation exists. Without this, a payment whose home was taken while the sheet
      // was open would look "applied but unmarked" and never reach the refund it is owed.
      mine = await dbi.rest('GET', 'reservations', { query: `payment_id=eq.${enc(led.pi_payment_id)}&status=in.(paid,confirmed,cancelled,expired,refunded)&select=id` });
    } catch (e) {
      unread = 'the reservation could not be looked up';
      log.warn('pay', { payment_id: led.pi_payment_id, what: 'reservation lookup failed', error: String(e.message || e).slice(0, 120) });
    }
    if (mine.length) {
      const fixed = await dbi.raw(
        `update payments set status = 'completed', txid = coalesce($2, txid), completed_at = $3, note = null
          where pi_payment_id = $1 and status in ${PAYABLE_SQL}
          returning pi_payment_id`,
        [led.pi_payment_id, txid || null, now]
      );
      if (Array.isArray(fixed) && fixed.length) return { applied: true };
      return { applied: false, reason: 'the reservation exists but this payment could not be marked completed' };
    }
    // Pi has the money and the home went to someone else: the owner owes this person Pi.
    // A failed lookup is not proof the reservation is missing: refusing to refund on an unread is the only safe
    // direction, because the alternative tells a human to send Pi back for a home the buyer actually holds.
    if (unread) return { applied: false, reason: unread + ', so nothing was refunded or relabelled; the reconciler will retry' };
    // The home went to someone else, so this buyer's claim on it is over: the hold is released before the refund is
    // recorded, so a stale hold cannot keep the home off the market for the rest of its fifteen minutes.
    await dbi.raw(`delete from reservations where payment_id = $1 and status = 'held' returning id`, [led.pi_payment_id]).catch(e => log.warn('pay', { payment_id: led.pi_payment_id, what: 'hold not released on the refund path', error: String((e && e.message) || e).slice(0, 120) }));
    return refundDue(db, led, 'the listing was no longer available when this payment landed, so the reservation could not be recorded');
  }
  if (unread) return { applied: false, reason: unread + ', so nothing was refunded or relabelled; the reconciler will retry' };
  return unapplied(led, 'the listing was no longer waiting for payment, so it could not be published');
}

// If our server missed the confirmation (crash, network), recover from Pi's own record.
async function reconcile(uid) {
  if (!db.configured() || !piKey()) return;
  const rows = await db.rest('GET', 'payments', { query: `uid=eq.${enc(uid)}&status=eq.approved&order=created_at.desc&limit=5&select=*` });
  for (const led of rows) {
    if (Date.now() - new Date(led.created_at).getTime() < 60e3) continue;
    const p = await piPayment(led.pi_payment_id).catch(e => { log.warn('pay', { payment_id: led.pi_payment_id, what: 'Pi record unreadable during reconcile', error: String(e.message || e).slice(0, 120) }); return null; });
    if (!p || !p.status) continue;
    if (p.status.developer_completed) {
      await storePayer(led.pi_payment_id, p);
      await applyEffects(led, p.transaction && p.transaction.txid);
    }
    // The same guard every other write here carries: a late cancel must not relabel a payment another request has
    // already completed, or one that is owed back.
    else if (p.status.cancelled || p.status.user_cancelled) await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(led.pi_payment_id)}&status=eq.approved`, body: { status: 'cancelled', status_at: new Date().toISOString() } });
  }
}
module.exports = { piPayment, demoMode, isDemoPayment, applyEffects, reconcile, refundDue, storePayer, payerOf, PAYER_ADDRESS, RESERVATION_DAYS };
