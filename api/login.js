const db = require('./_db');
const { wrap, httpErr } = require('./_util');
const { issue, secret } = require('./_session');
const { PI } = require('./_pi');
const APP_STUDIO_LOGIN = 'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

// Two kinds of Pi apps use this backend, so there are two ways to validate the Pi accessToken (one exchange per sign-in, in this order):
// 1. App Studio app: App Studio checks the token against the Pi Platform and returns the verified identity.
// 2. Developer Portal app (and Sandbox): the Pi Platform's own /v2/me, which is what Pi documents for those apps.
// Either way we ignore any uid/username the browser sends and issue our own session from the verified result.
async function viaAppStudio(accessToken) {
  try {
    const r = await fetch(APP_STUDIO_LOGIN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken }), signal: AbortSignal.timeout(8000) });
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

module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!secret()) throw httpErr(503, 'server session secret is not configured');
  const accessToken = req.body && req.body.accessToken;
  if (typeof accessToken !== 'string' || !/^\S{10,4000}$/.test(accessToken)) throw httpErr(400, 'invalid accessToken');
  res.setHeader('Cache-Control', 'no-store');
  const studio = await viaAppStudio(accessToken);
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
