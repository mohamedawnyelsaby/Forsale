// Pi's platform API. PI_API_BASE exists for the test suite, which runs a local mock of it (tests/helpers/pi-mock.js);
// production never sets it, so this is Pi's own host unless someone deliberately points it elsewhere.
const PI = String(process.env.PI_API_BASE || 'https://api.minepi.com/v2').replace(/\/$/, '');
// Server keys of the Pi app(s) that use this backend. PI_NETWORK_API_KEY = the App Studio app, PI_API_KEY = the Developer Portal app.
// Either one alone works; with both, a payment is read/approved with whichever key owns it.
const piKeys = () => [...new Set([process.env.PI_NETWORK_API_KEY, process.env.PI_API_KEY].filter(Boolean))];
const piKey = () => piKeys()[0] || '';
const headers = (key = piKey()) => ({ Authorization: `Key ${key}`, 'Content-Type': 'application/json' });
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(id);

// Calls the Pi Platform API with the app key. A payment that belongs to the other app answers 401/403/404, so the next key is tried.
async function piFetch(path, init = {}, ms = 8000) {
  let r;
  for (const key of piKeys()) {
    r = await fetch(PI + path, { ...init, headers: headers(key), signal: AbortSignal.timeout(ms) });
    if (r.ok || ![401, 403, 404].includes(r.status)) return r;
  }
  return r;
}
module.exports = { PI, headers, validId, piKey, piKeys, piFetch };
