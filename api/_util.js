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
    // A 5xx raised through httpErr is a sentence written for a person ("could not check what this account still
    // holds, so nothing was deleted"). Replacing it with "server error" told them nothing while the real cause sat in
    // the log. Only an error the app did not raise on purpose keeps the generic text.
    const deliberate = Boolean(e.status) && status >= 500;
    if (!res.headersSent) res.status(status).json({ error: status >= 500 && !deliberate ? 'server error' : e.message });
    return log.request({ requestId, req, res, status, ms: Date.now() - started, err: status >= 500 || /^\/api\/pi\//.test(req.url || '') ? e : null });
  }
  return log.request({ requestId, req, res, status: res.statusCode, ms: Date.now() - started });
};
const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A rate-limit key for a caller, derived from their address. The limiter needs a stable key per caller, not the
// caller's address: the privacy page says the address is not stored, and the counter table is storage - a row keyed
// "ai:203.0.113.9" is that person's address, sitting in the database until the bucket is swept. So an address
// becomes a one-way value under the session secret before it is used as a key: the bucket still counts one caller's
// requests together, and the table holds nothing that can be read back into an address. Without a secret there is
// nothing to hash with, and a raw address is worse than no limit - but a deployment without one cannot sign anybody
// in either (api/_session.js), so that case is a broken deployment, not a privacy choice.
const crypto = require('crypto');
function ipKey(ip) {
  const raw = String(ip || 'unknown');
  const secret = process.env.SESSION_SECRET || process.env.PI_NETWORK_API_KEY || process.env.PI_API_KEY || '';
  // No secret (a test run, or a deployment that cannot sign anyone in anyway): still a hash, so no address is ever
  // written down. It is unsalted there, which is weaker - but the promise on the page is about what is stored.
  return 'ip:' + (secret
    ? crypto.createHmac('sha256', secret).update('ratelimit:' + raw).digest('hex').slice(0, 32)
    : crypto.createHash('sha256').update('ratelimit:' + raw).digest('hex').slice(0, 32));
}
module.exports = { httpErr, wrap, enc, UUID, ipKey };
