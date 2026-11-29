const { PI, headers, validId } = require('../_pi');

// Cancels a payment that was started but never reached the blockchain (otherwise it blocks the user's next payment).
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.PI_API_KEY) return res.status(503).json({ error: 'PI_API_KEY is not configured' });
  const { paymentId } = req.body || {};
  if (!validId(paymentId)) return res.status(400).json({ error: 'invalid paymentId' });
  try {
    const r = await fetch(`${PI}/payments/${paymentId}/cancel`, { method: 'POST', headers: headers() });
    res.status(r.status).json(await r.json());
  } catch (e) { res.status(500).json({ error: 'server error' }); }
};
