// Identifies the caller by asking Pi who owns the access token (never trust a uid sent by the browser).
const { httpErr } = require('./_util');
const db = require('./_db');
const cache = new Map();

async function requireUser(req) {
  const m = /^Bearer\s+(\S{10,4000})$/.exec(req.headers.authorization || '');
  if (!m) throw httpErr(401, 'sign in required');
  const hit = cache.get(m[1]);
  if (hit && hit.exp > Date.now()) return hit.user;
  let r;
  try { r = await fetch('https://api.minepi.com/v2/me', { headers: { Authorization: `Bearer ${m[1]}` }, signal: AbortSignal.timeout(8000) }); }
  catch (e) { throw httpErr(502, 'could not verify session'); }
  if (!r.ok) throw httpErr(401, 'invalid session');
  const d = await r.json();
  if (!d || !d.uid) throw httpErr(401, 'invalid session');
  const user = { uid: String(d.uid), username: String(d.username || '') };
  if (cache.size > 500) cache.clear();
  cache.set(m[1], { user, exp: Date.now() + 60e3 });
  if (db.configured()) {
    await db.rest('POST', 'profiles', { body: { pi_uid: user.uid, username: user.username, last_seen: new Date().toISOString() }, prefer: 'resolution=merge-duplicates' }).catch(() => {});
  }
  return user;
}
const optionalUser = async req => { try { return await requireUser(req); } catch (e) { return null; } };
module.exports = { requireUser, optionalUser };
