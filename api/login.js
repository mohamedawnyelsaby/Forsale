const db = require('./_db');
const { wrap, httpErr } = require('./_util');
const { issue, secret } = require('./_session');
const APP_STUDIO_LOGIN = 'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

// Exchanges the Pi accessToken with App Studio (once per sign-in). App Studio checks it against the Pi Platform,
// so the uid/username it returns are the only identity we trust. Then we issue our own session from that result.
module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!secret()) throw httpErr(503, 'server session secret is not configured');
  const accessToken = req.body && req.body.accessToken;
  if (typeof accessToken !== 'string' || !/^\S{10,4000}$/.test(accessToken)) throw httpErr(400, 'invalid accessToken');
  let r;
  try {
    r = await fetch(APP_STUDIO_LOGIN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken }), signal: AbortSignal.timeout(8000) });
  } catch (e) { throw httpErr(502, 'could not verify session'); }
  if (!r.ok) {
    // Log why App Studio refused (never the token) so it shows in Vercel logs; the page only gets the upstream status code.
    const why = (await r.text().catch(() => '')).split(accessToken).join('[token]').slice(0, 200);
    console.error('[login] App Studio refused the token:', r.status, why);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(401).json({ error: 'invalid session', upstream: r.status });
  }
  const d = await r.json().catch(() => null);
  const u = d && d.user;
  if (!u || !u.uid) throw httpErr(401, 'invalid session');
  const user = { uid: String(u.uid), username: String(u.username || '') };
  if (db.configured()) {
    await db.rest('POST', 'profiles', { body: { pi_uid: user.uid, username: user.username, last_seen: new Date().toISOString() }, prefer: 'resolution=merge-duplicates' }).catch(() => {});
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ sessionToken: issue(user), user });
});
