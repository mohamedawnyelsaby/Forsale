// Our own signed session, issued only after App Studio has validated the Pi access token.
// Format: v1.<base64url payload>.<base64url HMAC-SHA256>. The payload holds only the uid/username App Studio returned.
const crypto = require('crypto');
const TTL_MS = 12 * 3600e3;

// SESSION_SECRET if set, otherwise a one-way key derived from the Pi API key (so no new env var is needed to go live).
let warnedDerived = false;
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const k = process.env.PI_NETWORK_API_KEY || process.env.PI_API_KEY;
  if (k) {
    // Production still works without SESSION_SECRET, but rotating the Pi key would then sign everyone out.
    if (!warnedDerived && process.env.VERCEL_ENV === 'production') {
      warnedDerived = true;
      console.warn('[session] SESSION_SECRET is not set; the session key is derived from the Pi key. Set SESSION_SECRET to decouple them.');
    }
    return crypto.createHmac('sha256', k).update('forsale-session-v1').digest('hex');
  }
  return null;
}
const b64 = b => Buffer.from(b).toString('base64url');
const sign = (key, data) => crypto.createHmac('sha256', key).update(data).digest('base64url');

function issue(user) {
  const key = secret();
  if (!key) return null;
  const body = b64(JSON.stringify({ uid: String(user.uid), username: String(user.username || ''), exp: Date.now() + TTL_MS }));
  return `v1.${body}.${sign(key, 'v1.' + body)}`;
}

function verify(token) {
  const key = secret();
  const m = /^v1\.([\w-]+)\.([\w-]+)$/.exec(token || '');
  if (!key || !m) return null;
  const want = Buffer.from(sign(key, 'v1.' + m[1])), got = Buffer.from(m[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let p; try { p = JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch (e) { return null; }
  if (!p || !p.uid || !(p.exp > Date.now())) return null;
  return { uid: String(p.uid), username: String(p.username || '') };
}
module.exports = { issue, verify, secret };
