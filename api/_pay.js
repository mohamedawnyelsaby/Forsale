// Shared payment helpers: reading a payment from Pi, and applying its effects exactly once (idempotent).
const { PI, headers } = require('./_pi');
const db = require('./_db');
const { enc } = require('./_util');

async function piPayment(id) {
  const r = await fetch(`${PI}/payments/${id}`, { headers: headers(), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw Object.assign(new Error('could not read payment'), { status: 502 });
  return r.json();
}

// A completed payment becomes: a published listing (listing fee) or a reservation row.
async function applyEffects(led, txid) {
  const now = new Date().toISOString();
  await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`, body: { status: 'completed', txid: txid || led.txid || null, completed_at: now } });
  if (led.kind === 'listing_fee' && led.listing_ref) {
    await db.rest('PATCH', 'listings', { query: `id=eq.${enc(led.listing_ref)}&owner_uid=eq.${enc(led.uid)}&status=eq.pending_payment`, body: { status: 'active', updated_at: now } });
  }
  if (led.kind === 'reservation' && led.listing_ref && !String(led.listing_ref).startsWith('sample:')) {
    await db.rest('POST', 'profiles', { body: { pi_uid: led.uid }, prefer: 'resolution=ignore-duplicates' });
    await db.rest('POST', 'reservations', { body: { listing_id: led.listing_ref, buyer_uid: led.uid, payment_id: led.pi_payment_id }, prefer: 'resolution=ignore-duplicates' });
  }
}

// If our server missed the confirmation (crash, network), recover from Pi's own record.
async function reconcile(uid) {
  if (!db.configured() || !process.env.PI_API_KEY) return;
  const rows = await db.rest('GET', 'payments', { query: `uid=eq.${enc(uid)}&status=eq.approved&order=created_at.desc&limit=5&select=*` });
  for (const led of rows) {
    if (Date.now() - new Date(led.created_at).getTime() < 60e3) continue;
    const p = await piPayment(led.pi_payment_id).catch(() => null);
    if (!p || !p.status) continue;
    if (p.status.developer_completed) await applyEffects(led, p.transaction && p.transaction.txid);
    else if (p.status.cancelled || p.status.user_cancelled) await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(led.pi_payment_id)}`, body: { status: 'cancelled' } });
  }
}
module.exports = { piPayment, applyEffects, reconcile };
