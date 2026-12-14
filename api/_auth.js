// Identifies the caller from OUR signed session (issued by /api/login after App Studio validated the Pi token).
// Never trust a uid or username sent by the browser, and never call Pi's /v2/me here.
const { httpErr } = require('./_util');
const { verify, secret } = require('./_session');

async function requireUser(req) {
  const m = /^Bearer\s+(\S{10,4000})$/.exec((req.headers || {}).authorization || '');
  if (!m) throw httpErr(401, 'sign in required');
  if (!secret()) throw httpErr(503, 'server session secret is not configured');
  const user = verify(m[1]);
  if (!user) throw httpErr(401, 'invalid session');
  return user;
}
const optionalUser = async req => { try { return await requireUser(req); } catch (e) { return null; } };
module.exports = { requireUser, optionalUser };
