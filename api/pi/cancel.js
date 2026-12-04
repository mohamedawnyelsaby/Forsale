const { PI, headers, validId } = require('../_pi');
const db = require('../_db');
const { wrap, httpErr, enc } = require('../_util');

// Cancels a payment that was started but never reached the blockchain (otherwise it blocks the user's next payment).
module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!process.env.PI_API_KEY) throw httpErr(503, 'PI_API_KEY is not configured');
  const { paymentId } = req.body || {};
  if (!validId(paymentId)) throw httpErr(400, 'invalid paymentId');
  const r = await fetch(`${PI}/payments/${paymentId}/cancel`, { method: 'POST', headers: headers(), signal: AbortSignal.timeout(8000) });
  const d = await r.json().catch(() => ({}));
  if (r.ok && db.configured()) await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${enc(paymentId)}&status=eq.approved`, body: { status: 'cancelled' } }).catch(() => {});
  res.status(r.status).json(d);
});
