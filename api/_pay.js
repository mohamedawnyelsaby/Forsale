// Shared payment helpers: reading a payment from Pi, and applying its effects exactly once (idempotent).
const { piFetch, piKey } = require('./_pi');
const db = require('./_db');
const { enc } = require('./_util');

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
    await db.rest('POST', 'profiles', { body: { pi_uid: led.uid }, prefer: 'resolution=ignore-duplicates' });
    // ignore-duplicates keeps a retry safe; return=representation is how we tell a real insert from a duplicate
    // (a lost race for the same listing and buyer answers with an empty list, not an error).
    const made = await db.rest('POST', 'reservations', {
      body: { listing_id: led.listing_ref, buyer_uid: led.uid, payment_id: led.pi_payment_id },
      prefer: 'resolution=ignore-duplicates,return=representation'
    });
    if (!Array.isArray(made) || !made.length) return unapplied(led, 'this buyer already has a reservation for this listing, so a second one could not be recorded');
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
    if (p.status.developer_completed) await applyEffects(led, p.transaction && p.transaction.txid);
    else if (p.status.cancelled || p.status.user_cancelled) await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`, body: { status: 'cancelled' } });
  }
}
module.exports = { piPayment, demoMode, isDemoPayment, applyEffects, reconcile };
