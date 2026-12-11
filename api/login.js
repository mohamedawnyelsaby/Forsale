const db = require('./_db');
const { wrap, httpErr } = require('./_util');
const { issue, secret } = require('./_session');
const { PI } = require('./_pi');
const APP_STUDIO_LOGIN = 'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

// Two kinds of Pi apps use this backend, so there are two ways to validate the Pi accessToken (one exchange per sign-in, in this order):
// 1. App Studio app: App Studio checks the token against the Pi Platform and returns the verified identity.
// 2. Developer Portal app (and Sandbox): the Pi Platform's own /v2/me, which is what Pi documents for those apps.
// Either way we ignore any uid/username the browser sends and issue our own session from the verified result.
// App Studio looks the app up from the page's origin (its own sample apps call it from the browser), so we pass the caller's
// origin along. If it still answers 404 (app unknown to it), skip it for 10 minutes so sign-in goes straight to Pi's /v2/me.
let studioSkipUntil = 0;
async function viaAppStudio(accessToken, origin) {
  if (Date.now() < studioSkipUntil) return { status: 404, why: 'skipped: App Studio did not know this app a moment ago' };
  try {
    const headers = { 'Content-Type': 'application/json', ...(origin ? { Origin: origin, Referer: origin + '/' } : {}) };
    const r = await fetch(APP_STUDIO_LOGIN, { method: 'POST', headers, body: JSON.stringify({ accessToken }), signal: AbortSignal.timeout(8000) });
    if (r.status === 404) studioSkipUntil = Date.now() + 10 * 60e3;
    if (!r.ok) return { status: r.status, why: (await r.text().catch(() => '')).split(accessToken).join('[token]').slice(0, 200) };
    const u = (await r.json().catch(() => null) || {}).user;
    return u && u.uid ? { user: { uid: String(u.uid), username: String(u.username || '') } } : { status: 200, why: 'no user in reply' };
  } catch (e) { return { status: 0, why: 'unreachable' }; }
}
async function viaPi(accessToken) {
  try {
    const r = await fetch(`${PI}/me`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const u = await r.json().catch(() => null);
    return u && u.uid ? { uid: String(u.uid), username: String(u.username || '') } : null;
  } catch (e) { return null; }
}

const originOf = req => {
  const h = (req && req.headers) || {}, o = String(h.origin || '');
  if (/^https:\/\/[\w.-]{3,100}$/.test(o)) return o;
  return /^[\w.-]{3,100}$/.test(String(h.host || '')) ? `https://${h.host}` : '';
};

const handler = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!secret()) throw httpErr(503, 'server session secret is not configured');
  const accessToken = req.body && req.body.accessToken;
  if (typeof accessToken !== 'string' || !/^\S{10,4000}$/.test(accessToken)) throw httpErr(400, 'invalid accessToken');
  res.setHeader('Cache-Control', 'no-store');
  const studio = await viaAppStudio(accessToken, originOf(req));
  const user = studio.user || await viaPi(accessToken);
  if (!user) {
    console.error('[login] token refused by App Studio and by Pi:', studio.status, studio.why);   // never the token itself
    return res.status(401).json({ error: 'invalid session', upstream: studio.status });
  }
  if (db.configured()) {
    await db.rest('POST', 'profiles', { body: { pi_uid: user.uid, username: user.username, last_seen: new Date().toISOString() }, prefer: 'resolution=merge-duplicates' }).catch(() => {});
  }
  res.json({ sessionToken: issue(user), user });
});
handler.resetStudio = () => { studioSkipUntil = 0; };   // used by the tests
module.exports = handler;
