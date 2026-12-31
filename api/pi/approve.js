const { piFetch, validId, piKey } = require('../_pi');
const { LISTINGS, LISTING_FEE, cfg } = require('../_data');
const { piPayment, isDemoPayment } = require('../_pay');
const { requireUser, isSuspended } = require('../_auth');
const { takeHold, releaseHold, TAKEN } = require('../_hold');
const db = require('../_db');
const { wrap, httpErr, enc, UUID } = require('../_util');
const log = require('../_log');

// Called when a payment is created. We read it from Pi (never trust the browser) and only approve
// exact, valid payments.
//
// One rule: never approve a payment whose effect this server cannot record.
// Every check below runs before Pi's /approve call, so a payment we cannot honour is refused while
// the user is still looking at the Pi payment sheet: the Pi SDK shows them the error and no Pi moves.
// The only Pi call before the decision is the read of the payment itself, which is how we learn what
// is being paid for. With no database there is nothing to read for, so we refuse without calling Pi.
// What a uid looks like without being one: how long it is and what it is made of. Enough to see that the login
// identity and the payment identity disagree in FORMAT, which is the one thing a refusal message cannot say.
const shape = v => {
  const s = String(v == null ? '' : v);
  const cls = /^[0-9]+$/.test(s) ? 'digits'
    : /^[0-9a-f-]+$/i.test(s) ? 'hex-dash'
      : /^[A-Za-z0-9_]+$/.test(s) ? 'alnum'
        : 'other';
  return { len: s.length, cls };
};

const NO_DB = 'the marketplace database is not configured, so this payment cannot be taken';
const SAMPLE = 'this is a sample listing, not a real property, so it cannot be reserved';
const RESERVATIONS_CLOSED = 'reservations are closed right now, so this payment cannot be taken';

module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!piKey()) throw httpErr(503, 'PI_NETWORK_API_KEY is not configured');
  const { paymentId } = req.body || {};
  if (!validId(paymentId)) throw httpErr(400, 'invalid paymentId');

  // No database means no listing and no reservation can be recorded for any payment: refuse first.
  // Answered directly, not through wrap, so the reason reaches the page instead of a generic 500.
  if (!db.configured()) return res.status(503).json({ error: NO_DB, configured: false });

  // A payment id is not a permission: whoever asks must be the person the payment belongs to, exactly as in cancel.js
  // and complete.js. Approving is what lets the payer sign, so it is not a thing an anonymous caller may do.
  const user = await requireUser(req);

  // preview demo: no Pi call, but the caller must be a demo account and every check below still runs
  const demo = /^demo_/.test(String(paymentId));
  const pay = demo
    ? await (async () => {
        const u = await requireUser(req);
        if (!isDemoPayment(paymentId, u)) throw httpErr(404, 'not found');
        return { amount: (req.body || {}).amount, user_uid: u.uid, metadata: (req.body || {}).metadata || {} };
      })()
    : await piPayment(paymentId);
  const m = pay.metadata || {}, amount = Number(pay.amount), uid = String(pay.user_uid || '');
  if (uid !== String(user.uid)) throw httpErr(403, 'this payment is not yours');
  const bad = () => httpErr(400, 'amount does not match the expected Pi amount');
  const lid = m.listingId === undefined || m.listingId === null ? '' : String(m.listingId);
  let kind, ref, terms = null;

  if (m.type === 'listing') {
    if (amount !== LISTING_FEE) throw bad();
    if (!UUID.test(lid)) throw httpErr(400, 'invalid listing');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${lid}&select=id,owner_uid,status` }))[0];
    if (!l) throw httpErr(400, 'this listing no longer exists, so it cannot be published');
    if (l.owner_uid !== uid) {
      // The likeliest cause is that the two identities are the same person written two ways - the login says one
      // string, Pi's payment says another. That is invisible in the refusal, so log the SHAPES: lengths and character
      // classes only, never the uids themselves, which are personal data.
      log.warn('uid_mismatch_suspect', {
        listing_id: l.id,
        payer_uid_len: shape(uid).len, payer_uid_class: shape(uid).cls,
        owner_uid_len: shape(l.owner_uid).len, owner_uid_class: shape(l.owner_uid).cls
      });
      throw httpErr(400, 'this listing belongs to another user, so it cannot be paid for here');
    }
    if (l.status !== 'pending_payment') throw httpErr(400, 'this listing is not waiting for payment, so it cannot be paid for again');
    kind = 'listing_fee'; ref = l.id;
  } else if (m.type === 'reserve') {
    // A1. The owner can close new paid reservations from code (SETTINGS in api/_data.js). Refused here, inside the
    // branch that knows what is being paid for, and before Pi's approve call and before the ledger row: the buyer
    // sees the refusal in the payment sheet and no Pi moves. Reading the payment from Pi above is the one call that
    // came before this decision, and it is a read - it is how the server learns this payment is a reservation.
    // Nothing below this line runs for a new reservation while they are closed; existing ones never come back here.
    if (cfg().reservations_open === false) throw httpErr(409, RESERVATIONS_CLOSED);
    if (amount !== cfg().reserve_pi) throw bad();
    // Refused here, before Pi's approve call, so the buyer sees it in the payment sheet and no Pi moves. Paying for
    // a listing is still allowed below: that money is already owed, and refusing it would strand it.
    if (await isSuspended(uid)) throw httpErr(403, 'your account is suspended, so this reservation cannot be made');
    // Sample listings are illustrations, never real inventory: no payment may ever be taken for one.
    if (/^\d+$/.test(lid) && LISTINGS.some(l => String(l.id) === lid)) throw httpErr(400, SAMPLE);
    if (!UUID.test(lid)) throw httpErr(400, 'invalid listing');
    const l = (await db.rest('GET', 'listings', { query: `id=eq.${lid}&select=id,owner_uid,status,title,city,type,price_pi,beds,baths,area,description,photos,lat,lng` }))[0];
    if (!l) throw httpErr(400, 'this listing no longer exists, so it cannot be reserved');
    if (l.status !== 'active') throw httpErr(400, 'this listing is not available for reservation');
    if (l.owner_uid === uid) throw httpErr(400, 'you cannot reserve your own listing');
    // Only a LIVE reservation by this buyer refuses: a hold that expired or was released is over, and the same person
    // may reserve the same home again (P0-5). The table-level unique that used to forbid it is dropped by the
    // migration; reservations_one_live_per_listing is what still keeps one live hold per listing.
    const dup = await db.rest('GET', 'reservations', {
      query: `listing_id=eq.${lid}&buyer_uid=eq.${enc(uid)}&status=in.(paid,confirmed)&select=id`
    });
    if (dup.length) throw httpErr(400, 'you already reserved this listing');
    // One live reservation per listing. Checked here, before Pi's approve call, so the buyer sees the refusal in
    // the payment sheet and no Pi moves. The partial unique index in the database is the backstop for the race.
    const live = await db.rest('GET', 'reservations', { query: `listing_id=eq.${lid}&status=in.(paid,confirmed)&select=id&limit=1` });
    if (live.length) throw httpErr(400, 'this listing is already reserved by someone else');
    kind = 'reservation'; ref = l.id; terms = l;
  } else throw httpErr(400, 'unknown payment type');

  // The ledger row is written before approval: if this write fails, the payment is never approved.
  await db.rest('POST', 'payments', { body: { pi_payment_id: paymentId, uid, kind, listing_ref: ref, amount, status: 'approved' }, prefer: 'resolution=ignore-duplicates' });

  /* Issue 1. The hold goes in after the ledger row (a reservation row references a payment) and before Pi is asked,
     so the refusal reaches the buyer in the payment sheet and no Pi moves. Two buyers racing here are decided by the
     partial unique index, not by this process: the loser gets no row, and is answered 409.
     The ledger row written a line above is then marked cancelled with the reason. It records that this payment was
     never approved at Pi - nothing was taken - and it keeps a refused attempt visible instead of leaving an
     'approved' row that the aging check would raise an incident about an hour later. */
  if (kind === 'reservation') {
    const hold = await takeHold(db, { listingId: ref, buyerUid: uid, paymentId, listing: terms });
    if (!hold) {
      await db.rest('PATCH', 'payments', {
        query: `pi_payment_id=eq.${enc(paymentId)}&status=eq.approved`,
        body: { status: 'cancelled', note: TAKEN, status_at: new Date().toISOString() }
      }).catch(e => log.warn('pay', { payment_id: paymentId, what: 'the refused approval was not recorded', error: String(e.message || e).slice(0, 120) }));
      throw httpErr(409, TAKEN);
    }
  }

  if (demo) return res.json({ ok: true, demo: true });   // nothing to approve at Pi: there is no Pi payment
  let r;
  try {
    r = await piFetch(`/payments/${paymentId}/approve`, { method: 'POST' });
  } catch (e) {
    // Pi was never reached, so no money can move: the home goes back on the market now instead of at the expiry.
    if (kind === 'reservation') await releaseHold(db, paymentId, 'Pi could not be reached for the approval');
    throw e;
  }
  const out = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error('[pi/approve] Pi refused to approve:', r.status, JSON.stringify(out).slice(0, 200));
    // A refused approval takes no money, so the hold must not keep the home off the market.
    if (kind === 'reservation') await releaseHold(db, paymentId, 'Pi refused the approval');
  }
  res.status(r.status).json(out);
});
