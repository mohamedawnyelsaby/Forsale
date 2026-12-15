const db = require('./_db');
const log = require('./_log');
const { enc } = require('./_util');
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
  // A session for an account that has been deleted stops working here, on every route that needs a user: a signed
  // token is proof of who asked, not proof that the account still exists.
  if (db.configured()) {
    // suspended_at arrives with a migration. A database without it must still answer, and the deleted check above
    // must not stop working because of a column that is not there yet, so the query falls back rather than failing.
    const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(user.uid)}&select=deleted_at,suspended_at` })
      .catch(e => { log.debug('read_failed', { where: '_auth', why: 'suspended_at not there yet', error: String((e && e.message) || e).slice(0, 120) });
        return db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(user.uid)}&select=deleted_at` })
          .catch(e2 => { log.warn('read_failed', { where: '_auth', error: String((e2 && e2.message) || e2).slice(0, 120) }); return []; }); });
    if (rows[0] && rows[0].deleted_at) throw httpErr(401, 'this account was deleted');
    user.suspended = Boolean(rows[0] && rows[0].suspended_at);
  }
  return user;
}
const optionalUser = async req => { try { return await requireUser(req); } catch (e) { return null; } };

/* ---------- suspension ----------

   One place decides whether a suspended account may write, and every write path calls it: a rule enforced in nine
   places by nine different people is a rule that will be missing from the tenth. A suspended account can still read
   everything it could read before, because otherwise it cannot see why it was suspended, and it can still finish
   money that is already in flight - a payment that completes and a payment that is cancelled both still work - so
   nobody's Pi is stranded by an admin decision.

   The flag comes from the session read above, so the check costs no extra query on the routes that already needed
   the profile. */
const SUSPENDED = 'your account is suspended';
function requireActive(user) {
  if (user && user.suspended) throw httpErr(403, SUSPENDED);
  return user;
}

// Whether an account is suspended right now, for the paths that hold a uid rather than a session: the public list
// must not show a suspended seller's homes, and a payment landing for a suspended buyer must not create a
// reservation. A database without the column says no, which is what it did before the column existed.
async function isSuspended(uid) {
  if (!db.configured() || !uid) return false;
  const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=suspended_at` }).catch(e => { log.warn('read_failed', { where: '_auth', error: String((e && e.message) || e).slice(0, 120) }); return null; });
  return Boolean(rows && rows[0] && rows[0].suspended_at);
}

module.exports = { requireUser, optionalUser, requireActive, isSuspended, SUSPENDED };
