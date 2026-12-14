// Funnel events (SPEC B T12), collected so that as little as possible is collected.
//
// Four rules decide this file.
//
// 1. Only the eight allowlisted names are stored. The table cannot become a place where arbitrary text arrives.
// 2. No IP address, user agent or device id is read or written, because none of them is asked for.
// 3. The account appears only as an HMAC-SHA256 of its uid under a server secret, so two events from one person can
//    be counted together and the stored value cannot be turned back into a uid by anyone reading the table. Without
//    a secret the hash is left null rather than faked: an unhashed uid would be worse than a missing one.
// 4. A batch is at most ten, rate limited, and the client ignores failures. Analytics must never be the reason
//    something a person did fails.
const crypto = require('crypto');
const { httpErr, UUID } = require('./_util');
const { limit } = require('./_limit');

const NAMES = ['view', 'ask_marwan', 'reserve_start', 'reserve_paid', 'listing_create', 'listing_paid', 'search', 'share'];
const MAX_BATCH = 10;
const BATCHES_PER_MINUTE = 60;

// A key derived from the session secret and used for nothing else: HMAC(secret, 'event-uid:' + uid). The prefix
// keeps it from ever colliding with a session signature made with the same secret.
function uidHash(uid) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  return crypto.createHmac('sha256', secret).update('event-uid:' + String(uid)).digest('hex');
}

async function record(db, user, body) {
  const b = body || {};
  const list = Array.isArray(b.events) ? b.events : (b.name ? [b] : null);
  if (!list) throw httpErr(400, 'events must be an array');
  if (!list.length) return { ok: true, stored: 0 };
  if (list.length > MAX_BATCH) throw httpErr(400, `up to ${MAX_BATCH} events per batch`);
  if (!(await limit('event:' + user.uid, BATCHES_PER_MINUTE, 60))) throw httpErr(429, 'too many events');

  const hash = uidHash(user.uid);
  const rows = [];
  for (const e of list) {
    const name = String((e && e.name) || '');
    if (!NAMES.includes(name)) throw httpErr(400, 'unknown event');
    const raw = e && e.listing_id != null ? String(e.listing_id) : '';
    const lid = raw === '' ? null : raw;
    if (lid && !UUID.test(lid)) throw httpErr(400, 'invalid listing_id');
    rows.push({ name, listing_id: lid, uid_hash: hash });
  }
  await db.rest('POST', 'events', { body: rows, prefer: 'return=minimal' });
  return { ok: true, stored: rows.length };
}

module.exports = { record, uidHash, NAMES, MAX_BATCH, BATCHES_PER_MINUTE };
