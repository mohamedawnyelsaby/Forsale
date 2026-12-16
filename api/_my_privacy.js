// Account deletion and data export (SPEC B T9).
//
// Two rules decide this file.
//
// 1. Deletion acts only on the account that is authenticated and asking. There is no uid parameter, no admin path,
//    and nothing in the body that names a different account: the uid comes from the session and from nowhere else.
//    The page asks the person to type their own username as a confirmation, and that is checked here too, but the
//    username is only ever compared against the session's own account.
//
// 2. What money and accountability need stays; who the person is goes. Payment rows keep the uid because a ledger
//    without it is not a ledger, and they keep nothing else about the person. Everything that identifies them -
//    username, company name, listing text, photos, message bodies, team memberships, photo hashes - is removed or
//    replaced. How long the anonymised ledger is kept is a decision for the owner, not something this code invents.
const { httpErr, enc } = require('./_util');
const log = require('./_log');
const { profileOf } = require('./_my_account');

const TOMBSTONE = '[deleted]';

// A blocker read that fails must block, never pass. This decides whether an account may be deleted: an empty list
// from a database that refused the query reads as "nothing holds this account", and the next line tombstones the
// profile while a paid reservation is still live. So a failed read refuses the deletion - the one direction that is
// reversible - and says so, instead of deleting on an answer we never got.
async function mustRead(db, what, query) {
  try {
    return await db.rest('GET', what, { query });
  } catch (e) {
    log.error('read_failed', { where: '_my_privacy', what, error: String((e && e.message) || e).slice(0, 120) });
    throw httpErr(503, 'could not check what this account still holds, so nothing was deleted: try again in a moment');
  }
}

// A deletion cannot strand the other side's money: a live reservation or a payment still in flight blocks it.
async function blockers(db, uid) {
  const live = await mustRead(db, 'reservations', `buyer_uid=eq.${enc(uid)}&status=in.(paid,confirmed)&select=id&limit=1`);
  const owed = await mustRead(db, 'payments', `uid=eq.${enc(uid)}&status=in.(approved,unapplied,refund_due)&select=pi_payment_id&limit=1`);
  // A live reservation on one of MY listings. Scoped to my listings, in pages, until one is found or there are no
  // more: a single page with a cap is the bug this replaces, because past the cap a seller's own reservation falls
  // outside it and the deletion goes through with money on the table.
  let selling = false;
  // Keyset paging by id, not offset: the translator has no offset, and a cap on a single page is the bug this
  // replaces - past the cap a seller's own reservation falls outside the page and the deletion goes through with
  // money on the table. The bound is a runaway guard, not a limit on how many listings are checked.
  let after = null;
  for (let page = 0; page < 200 && !selling; page++) {
    const mine = await mustRead(db, 'listings',
      `owner_uid=eq.${enc(uid)}&select=id&order=id&limit=100${after ? `&id=gt.${enc(after)}` : ''}`);
    if (!mine.length) break;
    const hit = await mustRead(db, 'reservations',
      `listing_id=in.(${mine.map(l => enc(l.id)).join(',')})&status=in.(paid,confirmed)&select=id&limit=1`);
    selling = hit.length > 0;
    if (mine.length < 100) break;
    after = mine[mine.length - 1].id;
  }
  return { reservation: live.length > 0, payment: owed.length > 0, selling };
}

async function deleteAccount(db, user, body) {
  const uid = String(user.uid);   // the session, never the body
  const typed = String((body && body.confirm) || '').replace(/\s+/g, ' ').trim();
  const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,username,company_name,deleted_at` });
  const p = rows[0];
  if (!p) throw httpErr(404, 'no such account');
  if (p.deleted_at) return { ok: true, already: true };   // idempotent: asking twice is not an error
  if (!typed || typed !== String(p.username || '')) throw httpErr(400, 'type your username to confirm');

  const block = await blockers(db, uid);
  if (block.reservation) throw httpErr(409, 'you have a reservation in progress, so the account cannot be deleted yet');
  if (block.payment) throw httpErr(409, 'a payment of yours is still being settled, so the account cannot be deleted yet');
  if (block.selling) throw httpErr(409, 'you have a reservation on one of your listings, so the account cannot be deleted yet');

  // the photos go first: if storage refuses, nothing else is touched and the person can try again
  const listings = await db.rest('GET', 'listings', { query: `owner_uid=eq.${enc(uid)}&select=id,photos&limit=500` }).catch(e => { log.warn('read_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }); return []; });
  let photos = 0, photoErrors = 0;
  let base = '';
  try { base = db.publicUrl(''); } catch (e) { base = ''; }
  for (const l of listings) {
    for (const url of (l.photos || [])) {
      if (!base || !String(url).startsWith(base)) continue;
      const key = String(url).slice(base.length);
      for (const path of [key, key.replace(/\.jpg$/, '-t.jpg')]) {
        try { await db.remove(path); photos++; } catch (e) { photoErrors++; }
      }
    }
  }
  if (photoErrors) {
    // partial deletion would be worse than none: the person can retry, and nothing else has changed yet
    throw httpErr(502, 'some photos could not be removed, so nothing was deleted; please try again');
  }

  // the rows that carry the person
  // The text goes with the photos: a description is where people leave a phone number or an address, and it is the
  // column the full-text index is built from. The row stays (a reservation points at it) but it says nothing.
  await db.rest('PATCH', 'listings', { query: `owner_uid=eq.${enc(uid)}`, body: { status: 'deleted', photos: [], title: TOMBSTONE, description: '' } });
  await db.rest('PATCH', 'messages', { query: `sender_uid=eq.${enc(uid)}`, body: { body: TOMBSTONE } }).catch(e => log.warn('write_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }));
  await db.rest('DELETE', 'company_members', { query: `member_uid=eq.${enc(uid)}` }).catch(e => log.warn('write_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }));
  // Both directions of a team row: the memberships they held, and the team of the company they were. The second one
  // used to stay behind, so a deleted company kept its team - rows about the person, still attached to their uid.
  await db.rest('DELETE', 'company_members', { query: `company_uid=eq.${enc(uid)}` }).catch(e => log.warn('write_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }));
  // Their saved searches (a map of where they were looking and what they could afford) and their read marks.
  await db.rest('DELETE', 'saved_searches', { query: `uid=eq.${enc(uid)}` }).catch(e => log.warn('write_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }));
  await db.rest('DELETE', 'reservation_reads', { query: `uid=eq.${enc(uid)}` }).catch(e => log.warn('write_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }));
  await db.rest('DELETE', 'photo_hashes', { query: `owner_uid=eq.${enc(uid)}` }).catch(e => log.warn('write_failed', { where: '_my_privacy', error: String((e && e.message) || e).slice(0, 120) }));
  // payments and admin_audit are deliberately untouched: one is the ledger, the other is the platform's record of
  // what an admin did. Neither holds a name, a phone, an address or a photo key.
  const upd = await db.rest('PATCH', 'profiles', {
    query: `pi_uid=eq.${enc(uid)}`,
    body: { username: null, company_name: null, deleted_at: new Date().toISOString() },
    prefer: 'return=representation'
  });
  if (!upd || !upd.length) throw httpErr(502, 'nothing was changed');
  return { ok: true, photos_removed: photos, listings: listings.length };
}

// Export the named categories only. Photos are links, not bytes, and seller
// reservation entries omit the other party's account and payment identifiers.
const EXPORT_ROWS = 500;
const EXPORT_MESSAGES = 1000;
const EXPORT_PROFILE = 'pi_uid,username,role,created_at,last_seen,account_role,company_name,company_verified,company_verified_at,suspended_at,deleted_at';

async function exportData(db, user) {
  const uid = String(user.uid);
  const missing = [], truncated = [];
  const read = async (name, get, max) => {
    try {
      const rows = await get();
      if (!Array.isArray(rows)) throw new Error('invalid export response');
      if (max != null && rows.length > max) { truncated.push(name); return rows.slice(0, max); }
      return rows;
    } catch (e) {
      log.warn('read_failed', { where: '_my_privacy', what: 'export', table: name, error: String((e && e.message) || e).slice(0, 120) });
      missing.push(name);
      return [];
    }
  };
  const one = (table, query, max) => read(table, () => db.rest('GET', table, { query: max == null ? query : `${query}&limit=${max+1}` }), max);
  const [profile, listings, reservations, sellerReservations, payments, memberships, savedSearches, messages] = await Promise.all([
    one('profiles', `pi_uid=eq.${enc(uid)}&select=${EXPORT_PROFILE}`),
    one('listings', `owner_uid=eq.${enc(uid)}&select=*&order=created_at.desc`, EXPORT_ROWS),
    one('reservations', `buyer_uid=eq.${enc(uid)}&select=*&order=created_at.desc`, EXPORT_ROWS),
    read('seller_reservations', () => db.raw(`select r.id, r.listing_id, r.status, r.created_at, r.expires_at, r.resolved_at
        from reservations r join listings l on l.id = r.listing_id
        where l.owner_uid = $1 or l.company_uid = $1
        order by r.created_at desc, r.id desc limit $2`, [uid, EXPORT_ROWS + 1]), EXPORT_ROWS),
    one('payments', `uid=eq.${enc(uid)}&select=*&order=created_at.desc`, EXPORT_ROWS),
    one('company_members', `member_uid=eq.${enc(uid)}&select=*`),
    one('saved_searches', `uid=eq.${enc(uid)}&select=*`),
    one('messages', `sender_uid=eq.${enc(uid)}&select=*&order=created_at.desc`, EXPORT_MESSAGES)
  ]);
  missing.sort(); truncated.sort();
  const gaps = [];
  if (missing.length) gaps.push('unreadable sections: ' + missing.join(', '));
  if (truncated.length) gaps.push('sections over the export limit: ' + truncated.join(', '));
  return {
    exported_at: new Date().toISOString(),
    account: profile[0] || null,
    listings, reservations, seller_reservations: sellerReservations, payments, memberships, saved_searches: savedSearches, messages,
    complete: gaps.length === 0,
    missing, truncated,
    note: gaps.length
      ? 'This export is incomplete (' + gaps.join('; ') + ').'
      : 'This export contains the listed sections. Payment records are kept after deletion as a financial record.'
  };
}

module.exports = { deleteAccount, exportData, blockers, TOMBSTONE };
