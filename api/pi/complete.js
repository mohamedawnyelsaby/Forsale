const { piFetch, validId, piKey } = require('../_pi');
const { piPayment, applyEffects, isDemoPayment, storePayer } = require('../_pay');
const { requireUser } = require('../_auth');
const db = require('../_db');
const { wrap, httpErr, enc } = require('../_util');
const log = require('../_log');

// Called after the user signs the transaction. Pi verifies it on the blockchain; only then do we publish/record anything.
module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!piKey()) throw httpErr(503, 'PI_NETWORK_API_KEY is not configured');
  const { paymentId, txid } = req.body || {};
  if (!validId(paymentId) || typeof txid !== 'string' || !/^[\w-]{6,200}$/.test(txid)) throw httpErr(400, 'invalid input');
  // A payment id is not a permission. Completing applies the effect, so the person asking must be the person who
  // paid: the ledger row and the session must name the same account, or nothing happens. The reconciler has no
  // session and does not come through here - it applies the same effects directly from Pi's own record.
  const user = await requireUser(req);
  const demo = /^demo_/.test(String(paymentId));
  // `pay` is Pi's own record of this payment, and it is read outside the branch because the ownership check below
  // needs it. It used to be declared inside the else block, which made every real (non-demo) completion throw a
  // ReferenceError and answer 500 after the buyer had signed: the page said the server had failed, and NOTHING
  // applied the effect afterwards. reconcile() only touches payments whose Pi record already says
  // developer_completed, and a handler that died before calling Pi's /complete never set that flag, so the payment
  // sat at 'approved' until a person finished it from the console. The demo branch has no Pi payment, so it stays null.
  let pay = null;
  if (demo) {
    // preview demo: the ledger row written at approve time is the whole truth, and the effect is applied as usual
    if (!isDemoPayment(paymentId, user)) throw httpErr(404, 'not found');
  } else {
    pay = await piPayment(paymentId);
    if (!(pay.status && pay.status.developer_approved)) throw httpErr(400, 'payment was not approved');
  }

  let led = null;
  if (db.configured()) {
    led = (await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${enc(paymentId)}&select=*` }))[0];
    if (!led) throw httpErr(400, 'unknown payment');
    if (!demo && led.uid !== String((pay || {}).user_uid)) throw httpErr(400, 'payment does not belong to this user');
    // The caller, not just Pi's record, has to be the payer.
    if (String(led.uid) !== String(user.uid)) throw httpErr(403, 'this payment is not yours to complete');
    if (led.status === 'completed') return res.json({ ok: true, already: true });
    // Money that is owed back, already refunded, or was cancelled is not money to buy anything with: the effect is
    // never applied again, and the page is told why instead of being left with a silent no-op.
    if (['refund_due', 'refunded', 'cancelled'].includes(String(led.status))) throw httpErr(409, led.note || `this payment is ${led.status}`);
  }
  if (!demo) {
    const r = await piFetch(`/payments/${paymentId}/complete`, { method: 'POST', body: JSON.stringify({ txid }) }, 10000);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { // it may already have been completed by an earlier attempt
      const again = await piPayment(paymentId).catch(e => { log.warn('pay', { payment_id: paymentId, what: 'Pi re-read failed after /complete said no', error: String(e.message || e).slice(0, 120) }); return null; });
      if (!(again && again.status && again.status.developer_completed)) return res.status(r.status).json(d);
    }
  }
  if (led) {
    // The address that paid is on Pi's record of the payment, and it only appears once the transaction exists, so
    // it is read now - after Pi has verified the transaction - and never from the request body. A missing address
    // is stored as null and changes nothing about the payment.
    if (!demo) {
      const settled = await piPayment(paymentId).catch(e => { log.warn('pay', { payment_id: paymentId, what: 'Pi record unreadable when storing the payer', error: String(e.message || e).slice(0, 120) }); return null; });
      if (settled) await storePayer(paymentId, settled);
    }
    const out = await applyEffects(led, txid);
    // Pi has the money at this point, so the payment itself is done; but if its effect did not land the page must
    // not be told everything is fine. The ledger row is left 'unapplied' with the reason for a retry or a refund.
    if (!out.applied) throw httpErr(409, out.reason);
  }
  res.json({ ok: true });
});
