const db = require('./_db');
const { requireUser, requireActive } = require('./_auth');
const { wrap, httpErr, enc, UUID } = require('./_util');
const { limit } = require('./_limit');

const REASONS = ['spam', 'scam', 'wrong_info', 'offensive', 'other'];
const FLAG_AT = 3;   // different established reporters needed before a listing leaves the public list
// A report from an account younger than this is still stored, but it does not count towards the flag: three
// throwaway accounts made in the same minute must not be able to take a real seller's listing down.
const REPORTER_MIN_AGE_DAYS = 7;

// A signed-in user reports an active listing. One report per user per listing; 20 per day.
// At FLAG_AT different established reporters the listing becomes 'flagged': hidden from everyone, and the
// owner cannot re-activate it.
module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!db.configured()) return res.status(503).json({ error: 'database not configured', configured: false });
  const user = await requireUser(req), b = req.body || {};
  requireActive(user);   // a suspended account cannot report anyone
  if (!UUID.test(String(b.listing_id))) throw httpErr(400, 'invalid listing');
  if (!REASONS.includes(b.reason)) throw httpErr(400, 'invalid reason');
  const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 500);

  const l = (await db.rest('GET', 'listings', { query: `id=eq.${b.listing_id}&select=id,owner_uid,status` }))[0];
  if (!l || l.status !== 'active') throw httpErr(404, 'not found');
  if (l.owner_uid === user.uid) throw httpErr(400, 'you cannot report your own listing');

  /* Issue 8: an atomic daily cap, not a count followed by an insert - concurrent reports all read the same count.
     It fails closed, so a database that cannot answer stops the report instead of waving an unlimited number
     through. One report per listing is still the unique constraint's job; a repeat of the same listing therefore
     costs one of the day's twenty, which is the safe direction for a cap. */
  if (!(await limit('report-day:' + user.uid, 20, 86400, { failClosed: true }))) throw httpErr(429, 'daily report limit reached');
  // The rows are still counted as well: the counter is what makes the cap hold under concurrency, and the count is
  // the backstop for a counter that was reset (a fresh rate_hits table, or reports made before this change). Two
  // statements, but neither of them can be raced past the cap on its own any more.
  const since = new Date(Date.now() - 864e5).toISOString();
  const mine = await db.rest('GET', 'reports', { query: `reporter_uid=eq.${enc(user.uid)}&created_at=gte.${enc(since)}&select=id` });
  if (mine.length >= 20) throw httpErr(429, 'daily report limit reached');

  await db.rest('POST', 'reports', { query: 'on_conflict=listing_id,reporter_uid', body: { listing_id: b.listing_id, reporter_uid: user.uid, reason: b.reason, note }, prefer: 'resolution=ignore-duplicates' });
  const all = await db.rest('GET', 'reports', { query: `listing_id=eq.${b.listing_id}&select=reporter_uid` });
  const reporters = [...new Set(all.map(r => String(r.reporter_uid)))];
  let established = 0;
  if (reporters.length) {
    const cutoff = Date.now() - REPORTER_MIN_AGE_DAYS * 864e5;
    const rows = await db.rest('GET', 'profiles', {
      query: `pi_uid=in.(${reporters.map(enc).join(',')})&select=pi_uid,created_at`
    });
    // a reporter with no profile row, or no readable join date, is treated as new: it never counts.
    established = new Set(rows
      .filter(p => p.created_at && Date.parse(p.created_at) <= cutoff)
      .map(p => String(p.pi_uid))).size;
  }
  if (established >= FLAG_AT) {
    await db.rest('PATCH', 'listings', { query: `id=eq.${b.listing_id}&status=eq.active`, body: { status: 'flagged', updated_at: new Date().toISOString() } });
  }
  res.json({ ok: true });
});
