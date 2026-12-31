// One thread per reservation, between the buyer and the people who manage the listing.
//
// Two rules shape all of it. Who may read or write a thread is decided from the reservation and the listing, not
// from anything the browser sends. And the unread counts for a whole dashboard come from one pass over the data,
// never one query per thread: a seller with twenty conversations must not cost twenty round trips every 15 seconds.
const { httpErr, enc, UUID } = require('./_util');
const log = require('./_log');
const { canManage, isMember } = require('./_own');
const { limit } = require('./_limit');

const MAX_BODY = 1000;
const CLOSED_AFTER_DAYS = 30;      // a resolved reservation's thread stays readable, but not writable, this long
const SEND_PER_HOUR = 60;

const canRead = (user, r, l, member) => Boolean(user && r && l) && (String(r.buyer_uid) === String(user.uid) || canManage(user, l, member));

// Every reservation the caller is a party to, with its thread state. Three queries in total, whatever the number
// of threads: the reservations, the messages for all of them at once, and the read marks.
async function threadsView(db, user) {
  const mine = await db.rest('GET', 'reservations', {
    // buyer_uid is selected because the role below is computed from it: a projection that left it out made the buyer
    // of their own thread read as 'other' on a real database, while a fake that returned whole rows hid it.
    query: `buyer_uid=eq.${enc(user.uid)}&select=id,listing_id,buyer_uid,status,created_at,expires_at,resolved_at,listing:listings(id,title,city,owner_uid,company_uid)`
  });
  // listings this person manages, so a seller sees their own threads too
  const owned = await db.rest('GET', 'listings', { query: `owner_uid=eq.${enc(user.uid)}&select=id` });
  const memberships = await db.rest('GET', 'company_members', { query: `member_uid=eq.${enc(user.uid)}&select=company_uid` });
  const companyUids = memberships.map(m => String(m.company_uid));
  let managedIds = owned.map(l => l.id);
  if (companyUids.length) {
    const coListings = await db.rest('GET', 'listings', { query: `company_uid=in.(${companyUids.map(enc).join(',')})&select=id` });
    managedIds = [...new Set([...managedIds, ...coListings.map(l => l.id)])];
  }
  const managed = new Set(managedIds);
  const sellerRows = managedIds.length
    ? await db.rest('GET', 'reservations', {
        query: `listing_id=in.(${managedIds.map(enc).join(',')})&select=id,listing_id,buyer_uid,status,created_at,expires_at,resolved_at,listing:listings(id,title,city,owner_uid,company_uid)`
      })
    : [];
  const byId = new Map();
  for (const r of [...mine, ...sellerRows]) if (!byId.has(r.id)) byId.set(r.id, r);
  const rows = [...byId.values()];
  if (!rows.length) return { threads: [] };

  const ids = rows.map(r => r.id);
  const [messages, reads] = await Promise.all([
    db.rest('GET', 'messages', { query: `reservation_id=in.(${ids.map(enc).join(',')})&select=reservation_id,sender_uid,created_at&order=created_at.desc` }).catch(e => { log.warn('read_failed', { where: '_my_messages', error: String((e && e.message) || e).slice(0, 120) }); return []; }),
    db.rest('GET', 'reservation_reads', { query: `reservation_id=in.(${ids.map(enc).join(',')})&uid=eq.${enc(user.uid)}&select=reservation_id,last_read_at` }).catch(e => { log.warn('read_failed', { where: '_my_messages', error: String((e && e.message) || e).slice(0, 120) }); return []; })
  ]);
  const readAt = new Map(reads.map(r => [String(r.reservation_id), String(r.last_read_at)]));
  const counts = new Map();
  const lastMessage = new Map();
  for (const m of messages) {
    const k = String(m.reservation_id);
    if (!lastMessage.has(k)) lastMessage.set(k, m.created_at);
    const mark = readAt.get(k);
    if (String(m.sender_uid) !== String(user.uid) && (!mark || String(m.created_at) > mark)) {
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return {
    threads: rows.map(r => ({
      reservation_id: r.id,
      listing: r.listing || null,
      status: r.status,
      role: String(r.buyer_uid) === String(user.uid) ? 'buyer' : (managed.has(String(r.listing_id)) ? 'seller' : 'other'),
      last_message_at: lastMessage.get(String(r.id)) || null,
      unread: counts.get(String(r.id)) || 0,
      closed: isClosed(r)
    })).sort((a, b) => String(b.last_message_at || '').localeCompare(String(a.last_message_at || '')))
  };
}

const isClosed = r => {
  if (!r || !r.resolved_at) return false;
  return Date.now() - new Date(r.resolved_at).getTime() > CLOSED_AFTER_DAYS * 864e5;
};

async function reservationFor(db, user, id) {
  if (!UUID.test(String(id || ''))) throw httpErr(400, 'invalid reservation');
  const r = (await db.rest('GET', 'reservations', {
    query: `id=eq.${enc(id)}&select=id,listing_id,buyer_uid,status,resolved_at,created_at`
  }))[0];
  if (!r) throw httpErr(404, 'not found');
  const l = (await db.rest('GET', 'listings', { query: `id=eq.${enc(r.listing_id)}&select=id,owner_uid,company_uid` }))[0];
  if (!l) throw httpErr(404, 'not found');
  const member = l.company_uid ? await isMember(db, l.company_uid, user.uid) : false;
  if (!canRead(user, r, l, member)) throw httpErr(403, 'not your conversation');
  return { r, l };
}

async function threadView(db, user, reservationId) {
  const { r } = await reservationFor(db, user, reservationId);
  // The newest 200, not the oldest 200: ordering ascending and cutting at 200 showed the start of a long
  // conversation and hid everything after it, so the two people could no longer see what was just said to them.
  const rows = (await db.rest('GET', 'messages', {
    query: `reservation_id=eq.${enc(r.id)}&select=id,sender_uid,body,created_at&order=created_at.desc&limit=200`
  })).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));   // the newest page, read top to bottom
  return {
    reservation_id: r.id,
    status: r.status,
    closed: isClosed(r),
    messages: rows.map(m => ({ id: m.id, mine: String(m.sender_uid) === String(user.uid), body: m.body, created_at: m.created_at }))
  };
}

async function sendMessage(db, user, b) {
  const { r } = await reservationFor(db, user, b.reservation_id);
  if (isClosed(r)) throw httpErr(400, 'this conversation is closed');
  const body = String(b.body || '').replace(/\s+/g, ' ').trim();
  if (body.length < 1 || body.length > MAX_BODY) throw httpErr(400, `a message must be 1-${MAX_BODY} characters`);
  if (!(await limit('msg:' + user.uid, SEND_PER_HOUR, 3600, { failClosed: true }))) throw httpErr(429, 'too many messages, try again later');
  const row = (await db.rest('POST', 'messages', {
    body: { reservation_id: r.id, sender_uid: user.uid, body },
    prefer: 'return=representation'
  }))[0];
  return { message: { id: row.id, mine: true, body: row.body, created_at: row.created_at } };
}

async function markRead(db, user, b) {
  const { r } = await reservationFor(db, user, b.reservation_id);
  await db.rest('POST', 'reservation_reads', {
    query: 'on_conflict=reservation_id,uid',
    body: { reservation_id: r.id, uid: user.uid, last_read_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates'
  });
  return { ok: true };
}

module.exports = { threadsView, threadView, sendMessage, markRead, MAX_BODY, CLOSED_AFTER_DAYS };
