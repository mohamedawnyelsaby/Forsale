const log = require('./_log');
const httpErr = (status, message) => Object.assign(new Error(message), { status });
// Wraps a handler: JSON errors with the right status, never leaks internals, and writes one log line per
// request with an id the caller also receives in x-request-id.
const wrap = fn => async (req, res) => {
  const started = Date.now();
  const requestId = log.requestId(req);
  try { if (!res.headersSent) res.setHeader('x-request-id', requestId); } catch (e) { /* headers already gone */ }
  try {
    await fn(req, res);
  } catch (e) {
    const status = e.status && e.status < 600 ? e.status : 500;
    if (status >= 500) log.capture(e, { requestId, route: log.route(req) });
    if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'server error' : e.message });
    return log.request({ requestId, req, res, status, ms: Date.now() - started, err: status >= 500 || /^\/api\/pi\//.test(req.url || '') ? e : null });
  }
  return log.request({ requestId, req, res, status: res.statusCode, ms: Date.now() - started });
};
const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
module.exports = { httpErr, wrap, enc, UUID };
