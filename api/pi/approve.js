const { piFetch, validId, piKey } = require('../_pi');
const { LISTINGS, LISTING_FEE, cfg } = require('../_data');
const { piPayment } = require('../_pay');
const db = require('../_db');
const { wrap, httpErr, enc, UUID } = require('../_util');
const sandbox = () => process.env.PI_SANDBOX !== 'false';

// Called when a payment is created. We read it from Pi (never trust the browser) and only approve exact, valid payments.
module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!piKey()) throw httpErr(503, 'PI_NETWORK_API_KEY is not configured');
  const { paymentId } = req.body || {};
  if (!validId(paymentId)) throw httpErr(400, 'invalid paymentId');
  const pay = await piPayment(paymentId);
  const m = pay.metadata || {}, amount = Number(pay.amount), uid = String(pay.user_uid || '');
  const bad = () => httpErr(400, 'amount does not match the expected Pi amount');
  let kind, ref = null;

  if (m.type === 'listing') {
    if (amount !== LISTING_FEE) throw bad();
    kind = 'listing_fee';
    if (db.configured()) {
      if (!UUID.test(String(m.listingId))) throw httpErr(400, 'invalid listing');
      const l = (await db.rest('GET', 'listings', { query: `id=eq.${m.listingId}&select=id,owner_uid,status` }))[0];
      if (!l || l.owner_uid !== uid || l.status !== 'pending_payment') throw httpErr(400, 'this listing cannot be paid for');
      ref = l.id;
    }
  } else if (m.type === 'reserve') {
    if (amount !== cfg().reserve_pi) throw bad();
    kind = 'reservation';
    const lid = String(m.listingId);
    if (UUID.test(lid)) {
      if (!db.configured()) throw httpErr(400, 'listing is not available');
      const l = (await db.rest('GET', 'listings', { query: `id=eq.${lid}&select=id,owner_uid,status` }))[0];
      if (!l || l.status !== 'active') throw httpErr(400, 'listing is not available');
      if (l.owner_uid === uid) throw httpErr(400, 'you cannot reserve your own listing');
      const dup = await db.rest('GET', 'reservations', { query: `listing_id=eq.${lid}&buyer_uid=eq.${enc(uid)}&select=id` });
      if (dup.length) throw httpErr(400, 'you already reserved this listing');
      ref = lid;
    } else if (/^\d+$/.test(lid) && LISTINGS.some(l => String(l.id) === lid)) {
      // Sample listings are fake: only allowed for test-network payments (Pi says which network the payment is on) or when PI_SANDBOX is on.
      if (!sandbox() && pay.network !== 'Pi Testnet') throw httpErr(400, 'sample listings cannot be reserved');
      ref = 'sample:' + lid;
    } else throw httpErr(400, 'invalid listing');
  } else throw httpErr(400, 'unknown payment type');

  if (db.configured()) await db.rest('POST', 'payments', { body: { pi_payment_id: paymentId, uid, kind, listing_ref: ref, amount, status: 'approved' }, prefer: 'resolution=ignore-duplicates' });
  const r = await piFetch(`/payments/${paymentId}/approve`, { method: 'POST' });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) console.error('[pi/approve] Pi refused to approve:', r.status, JSON.stringify(out).slice(0, 200));
  res.status(r.status).json(out);
});
