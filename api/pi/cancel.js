const { piFetch, validId, piKey } = require('../_pi');
const { requireUser } = require('../_auth');
const { isDemoPayment } = require('../_pay');
const { releaseHold } = require('../_hold');
const db = require('../_db');
const { wrap, httpErr, enc } = require('../_util');
const log = require('../_log');

// Cancels a payment that was started but never reached the blockchain (otherwise it blocks the user's next payment).
//
// A payment id is not a permission. Whoever holds one used to be able to cancel someone else's payment, so the
// caller must now be signed in and must be the person the payment belongs to: the ledger row when we have one,
// Pi's own record otherwise. A payment we have no record of and Pi does not attribute to the caller is refused
// with the same 403 as someone else's, so the endpoint cannot be used to probe which ids exist.
module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!piKey()) throw httpErr(503, 'PI_NETWORK_API_KEY is not configured');
  const { paymentId } = req.body || {};
  if (!validId(paymentId)) throw httpErr(400, 'invalid paymentId');

  const user = await requireUser(req); // 401 without a valid session
  const demo = /^demo_/.test(String(paymentId));
  if (demo && !isDemoPayment(paymentId, user)) throw httpErr(404, 'not found');

  let led = null;
  if (db.configured()) {
    led = (await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${enc(paymentId)}&select=uid` }))[0] || null;
  }
  if (led) {
    if (String(led.uid) !== user.uid) throw httpErr(403, 'not your payment');
  } else if (!demo) {
    const r = await piFetch(`/payments/${paymentId}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json(d);
    if (String(d.user_uid) !== user.uid) throw httpErr(403, 'not your payment');
  }

  if (demo) {
    // nothing to cancel at Pi: the ledger row written at approve time is the whole truth
    if (led && db.configured()) {
      await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(paymentId)}&status=eq.approved`, body: { status: 'cancelled' } })
        .catch(e => log.warn('pay', { payment_id: paymentId, what: 'demo cancel not recorded', error: String(e.message || e).slice(0, 120) }));
      // Issue 1: a cancelled payment must not keep its home off the market until the hold expires.
      await releaseHold(db, paymentId, 'the buyer cancelled a demo payment at the sheet');
    }
    return res.json({ ok: true, demo: true });
  }

  const r = await piFetch(`/payments/${paymentId}/cancel`, { method: 'POST' });
  const d = await r.json().catch(() => ({}));
  if (r.ok && db.configured()) {
    await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(paymentId)}&status=eq.approved`, body: { status: 'cancelled' } })
      .catch(e => log.warn('pay', { payment_id: paymentId, what: 'cancel not recorded in the ledger', error: String(e.message || e).slice(0, 120) }));
    // Issue 1: the payment is dead at Pi, so the hold it was taken against goes back to the market now.
    await releaseHold(db, paymentId, 'the buyer cancelled at the sheet');
  }
  res.status(r.status).json(d);
});
