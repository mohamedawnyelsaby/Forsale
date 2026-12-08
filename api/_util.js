const httpErr = (status, message) => Object.assign(new Error(message), { status });
// Wraps a handler: JSON errors with the right status, never leaks internals.
const wrap = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (e) {
    const status = e.status && e.status < 600 ? e.status : 500;
    if (status >= 500 || /^\/api\/pi\//.test(req.url || '')) console.error('[api]', req.url, status, e.message);
    if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'server error' : e.message });
  }
};
const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
module.exports = { httpErr, wrap, enc, UUID };
