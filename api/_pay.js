// Shared payment helpers: reading a payment from Pi, and applying its effects exactly once (idempotent).
const { piFetch, piKey } = require('./_pi');
const db = require('./_db');
const { enc } = require('./_util');
const { isSuspended } = require('./_auth');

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
async function unapplied(led, reason) {
  await db.rest('PATCH', 'payments', {
    query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`,
    body: { status: 'unapplied', note: String(reason).slice(0, 300) }
  }).catch(() => {});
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
  }).catch(() => {});   // the ledger row is not worth failing a payment over
  return address;
}

// Money Pi has taken for something this server could not deliver, and which needs the owner to send Pi back by
// hand. Not 'unapplied': that state means "try again later", and this one means "a human owes this person Pi".
async function refundDue(dbi, led, reason) {
  await dbi.rest('PATCH', 'payments', {
    query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`,
    body: { status: 'refund_due', note: String(reason).slice(0, 300), refund_note: String(reason).slice(0, 300) }
  }).catch(() => {});
  console.error('[pay] refund due:', led.pi_payment_id, reason);   // never keys, never the txid
  return { applied: false, reason, refund_due: true };
}

// A completed payment becomes: a published listing (listing fee) or a reservation row.
// The effect lands first and is verified; only then is the payment marked completed. If the effect does not
// land, the payment is left 'unapplied' with the reason, so nothing is ever marked completed that delivered nothing.
async function applyEffects(led, txid) {
  const now = new Date().toISOString();
  if (led.kind === 'listing_fee') {
    if (!led.listing_ref) return unapplied(led, 'this payment has no listing attached to it');
    const rows = await db.rest('PATCH', 'listings', {
      query: `id=eq.${enc(led.listing_ref)}&owner_uid=eq.${enc(led.uid)}&status=eq.pending_payment`,
      body: { status: 'active', updated_at: now }, prefer: 'return=representation'
    });
    if (!Array.isArray(rows) || !rows.length) return unapplied(led, 'the listing was no longer waiting for payment, so it could not be published');
  } else if (led.kind === 'reservation') {
    if (!led.listing_ref) return unapplied(led, 'this payment has no listing attached to it');
    if (String(led.listing_ref).startsWith('sample:')) return unapplied(led, 'sample listings are not real properties, so no reservation can exist for this payment');
    // A suspended buyer's reservation does not land. Pi has the money, so the payment is left 'unapplied' with the
    // reason: it appears in the console next to the refunds owed, which is where a human settles it.
    if (await isSuspended(led.uid)) return unapplied(led, 'account suspended');
    await db.rest('POST', 'profiles', { body: { pi_uid: led.uid }, prefer: 'resolution=ignore-duplicates' });
    // One statement, one transaction: the listing only leaves 'active' if it still is active, and the reservation
    // is inserted in the same breath. Two payments racing for the same home cannot both win, and a crash cannot
    // leave a paid reservation sitting on a listing that is still advertised as available.
    const expires = new Date(Date.now() + RESERVATION_DAYS * 864e5).toISOString();
    let made;
    try {
      made = await db.raw(
        `with locked as (
           update listings set status = 'reserved', updated_at = $3
            where id = $1 and status = 'active'
            returning id
         )
         insert into reservations (listing_id, buyer_uid, payment_id, status, expires_at)
         select $1, $2, $4, 'paid', $5 from locked
         on conflict do nothing
         returning id`,
        [led.listing_ref, led.uid, now, led.pi_payment_id, expires]
      );
    } catch (e) {
      return unapplied(led, 'the reservation could not be recorded: ' + String(e.message || e).slice(0, 120));
    }
    if (!Array.isArray(made) || !made.length) {
      // Either this buyer already holds it (a retry) or someone else got there first. Either way Pi has the money
      // and the reservation did not land, so it is the owner's to settle by hand.
      return refundDue(led, 'the listing was no longer available when this payment landed, so the reservation could not be recorded');
    }
  } else {
    return unapplied(led, 'unknown payment kind');
  }
  await db.rest('PATCH', 'payments', {
    query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`,
    body: { status: 'completed', txid: txid || led.txid || null, completed_at: now, note: null }
  });
  return { applied: true };
}

// If our server missed the confirmation (crash, network), recover from Pi's own record.
async function reconcile(uid) {
  if (!db.configured() || !piKey()) return;
  const rows = await db.rest('GET', 'payments', { query: `uid=eq.${enc(uid)}&status=eq.approved&order=created_at.desc&limit=5&select=*` });
  for (const led of rows) {
    if (Date.now() - new Date(led.created_at).getTime() < 60e3) continue;
    const p = await piPayment(led.pi_payment_id).catch(() => null);
    if (!p || !p.status) continue;
    if (p.status.developer_completed) {
      await storePayer(led.pi_payment_id, p);
      await applyEffects(led, p.transaction && p.transaction.txid);
    }
    else if (p.status.cancelled || p.status.user_cancelled) await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`, body: { status: 'cancelled' } });
  }
}
module.exports = { piPayment, demoMode, isDemoPayment, applyEffects, reconcile, refundDue, storePayer, payerOf, PAYER_ADDRESS, RESERVATION_DAYS };
