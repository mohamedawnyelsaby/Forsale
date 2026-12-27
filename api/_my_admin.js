// The owner's own console: verify a company, or take the badge back.
//
// Two rules decide everything here. The admin role is read from the database on every call, never from the
// session: a session that was issued to an admin yesterday is not proof that the person is one now. And the
// badge is only ever set by this path, never by the account itself, so no request body can grant it.
const { httpErr, enc, UUID } = require('./_util');
const log = require('./_log');
const { DEMO_UIDS } = require('./_own');
const { isSuspended } = require('./_auth');
const { piPayment, applyEffects } = require('./_pay');

const NOTE_MIN = 5, NOTE_MAX = 500;
const BADGE_COLUMNS = 'company_verified,company_verified_at,company_verified_by,company_verified_note';

async function requireAdmin(db, user) {
  const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(user.uid)}&select=pi_uid,role` });
  const p = rows[0];
  if (!p || p.role !== 'admin') throw httpErr(403, 'admins only');
  return p;
}

const note = n => {
  const s = String(n || '').replace(/\s+/g, ' ').trim();
  if (s.length < NOTE_MIN || s.length > NOTE_MAX) throw httpErr(400, `note must be ${NOTE_MIN}-${NOTE_MAX} characters`);
  return s;
};

async function targetCompany(db, uid) {
  if (!/^[\w.-]{3,80}$/.test(String(uid || ''))) throw httpErr(400, 'invalid uid');
  if (DEMO_UIDS.includes(String(uid))) throw httpErr(400, 'a demo account can never be verified');
  const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,username,account_role,company_name` });
  const p = rows[0];
  if (!p) throw httpErr(404, 'no such account');
  if (p.account_role !== 'company') throw httpErr(400, 'only a company account can carry the badge');
  return p;
}

/* Every mutation below runs inside one transaction, with its audit row. The rule is the reason: an action nobody
   can find in the log afterwards cannot be reviewed, so an action whose log line fails is an action that did not
   happen. It used to be the other way round - change first, log second, and a hand-written "rollback" that
   re-applied the same values it was supposed to undo, which left a cleared badge with no record and a reply
   saying nothing had changed. The database now decides: both writes commit, or neither does. */
const auditIn = async (t, admin_uid, action, target, why) => {
  try {
    await t.rest('POST', 'admin_audit', { body: { admin_uid, action, target, note: why } });
  } catch (e) {
    throw httpErr(503, 'the audit log is not available, so nothing was changed');
  }
};

// what=admin-companies
async function adminCompanies(db, user) {
  await requireAdmin(db, user);
  let rows;
  try {
    rows = await db.rest('GET', 'profiles', {
      query: `account_role=eq.company&select=pi_uid,username,company_name,created_at,${BADGE_COLUMNS}&order=company_name.asc&limit=500`
    });
  } catch (e) {
    // the badge migration has not reached this database yet: list the companies, say the badge is unavailable
    rows = await db.rest('GET', 'profiles', {
      query: 'account_role=eq.company&select=pi_uid,username,company_name,created_at&order=company_name.asc&limit=500'
    }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; });
    return { migrated: false, companies: rows.map(pub) };
  }
  return { migrated: true, companies: rows.map(pub) };
}

const pub = p => ({
  uid: p.pi_uid,
  username: p.username || '',
  name: p.company_name || '',
  verified: Boolean(p.company_verified),
  verified_at: p.company_verified_at || null,
  note: p.company_verified_note || null
});

async function setVerified(db, admin, uid, why, verified) {
  const company = await targetCompany(db, uid);
  const body = verified
    ? { company_verified: true, company_verified_at: new Date().toISOString(), company_verified_by: admin.uid, company_verified_note: why }
    : { company_verified: false, company_verified_at: null, company_verified_by: null, company_verified_note: null };
  const row = await db.tx(async t => {
    let rows;
    try {
      rows = await t.rest('PATCH', 'profiles', { query: `pi_uid=eq.${enc(uid)}`, body, prefer: 'return=representation' });
    } catch (e) {
      if (e && (e.code === '42703' || e.status === 400)) throw httpErr(503, 'the verification migration has not been applied yet');
      throw e;
    }
    if (!Array.isArray(rows) || !rows.length) throw httpErr(404, 'no such account');
    await auditIn(t, admin.uid, verified ? 'company-verify' : 'company-unverify', uid, why);
    return rows[0];
  });
  return { company: { ...pub({ ...company, ...row }), uid }, action: verified ? 'verified' : 'unverified' };
}

async function verify(db, user, b) {
  await requireAdmin(db, user);
  return setVerified(db, user, b.uid, note(b.note), true);
}

async function unverify(db, user, b) {
  await requireAdmin(db, user);
  return setVerified(db, user, b.uid, note(b.note), false);
}

// ---------- the rest of the console ----------

/* Listings that reporters took off the public list, with what was said about them, so the owner can decide.
   Each row carries what a decision needs: the photos (so a bait listing is obvious at a glance), a truncated
   description, the price, the city, the seller's username and every report with its reason, note and date.
   Never the reporter: a report is a signal about a listing, not a person to be identified to the seller's side. */
const FLAGGED_FIELDS = 'id,title,city,price_pi,description,photos,owner_uid,created_at';
async function adminFlagged(db, user) {
  await requireAdmin(db, user);
  const rows = await db.rest('GET', 'listings', {
    query: `status=eq.flagged&select=${FLAGGED_FIELDS}&order=created_at.desc&limit=100`
  });
  if (!rows.length) return { listings: [] };
  const ids = rows.map(r => r.id);
  const uids = [...new Set(rows.map(r => String(r.owner_uid || '')).filter(Boolean))];
  const [reports, people] = await Promise.all([
    db.rest('GET', 'reports', {
      query: `listing_id=in.(${ids.join(',')})&select=listing_id,reason,note,created_at&order=created_at.desc&limit=500`
    }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }),
    uids.length ? db.rest('GET', 'profiles', { query: `pi_uid=in.(${uids.map(enc).join(',')})&select=pi_uid,username` }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }) : []
  ]);
  const name = new Map(people.map(p => [String(p.pi_uid), String(p.username || '')]));
  const byListing = new Map();
  for (const r of reports) {
    const k = String(r.listing_id);
    if (!byListing.has(k)) byListing.set(k, []);
    byListing.get(k).push({ reason: r.reason, note: r.note || '', created_at: r.created_at });
  }
  return {
    listings: rows.map(l => ({
      id: l.id,
      title: l.title,
      city: l.city,
      price_pi: l.price_pi,
      description: String(l.description || ''),
      photos: Array.isArray(l.photos) ? l.photos.slice(0, 10) : [],
      owner: name.get(String(l.owner_uid)) || '',
      created_at: l.created_at,
      reports: byListing.get(String(l.id)) || []
    }))
  };
}

// Listings whose photos were also uploaded by another account. Nothing is wrong for certain: the same agency may
// legitimately re-post its own photo, which is why this is a queue for a human and not a refusal at upload time.
async function adminReview(db, user) {
  await requireAdmin(db, user);
  const rows = await db.rest('GET', 'listings', {
    query: 'needs_review=eq.true&select=id,title,city,price_pi,owner_uid,status,photos,created_at&order=created_at.desc&limit=100'
  });
  return { listings: rows };
}

/* Money that needs a human: Pi taken for something this server could not deliver, refunds still owed, and payments
   that were approved and then went quiet - a payment stuck at 'approved' for more than an hour is either a user who
   walked away from the payment sheet or a completion this server never heard about, and both need looking at.

   Everything the owner needs to send the Pi back is on the row: who paid, what for, how much, and the address Pi
   recorded. The address is the payer's, read from Pi's own record; the username is resolved here so a row can never
   arrive as a bare uid nobody can act on, and the uid is shortened because the owner does not need the whole thing
   to find a person they are looking at. Oldest first: the person who has been waiting longest is at the top. */
const PAYMENT_COLUMNS = 'pi_payment_id,uid,kind,listing_ref,amount,status,note,refund_note,created_at';
const PAYMENT_COLUMNS_NEW = `${PAYMENT_COLUMNS},payer_address,refund_txid,refunded_at`;
const STUCK_AFTER_MS = 3600e3;
const shortUid = uid => String(uid || '').slice(0, 8);

async function adminPayments(db, user) {
  await requireAdmin(db, user);
  const stuckBefore = new Date(Date.now() - STUCK_AFTER_MS).toISOString();
  const read = async (query, cols) => db.rest('GET', 'payments', { query: `${query}&select=${cols}&order=created_at.asc` });

  // The three columns arrive with a migration. A database without them still shows the money: the refund still has
  // to be recordable, so the view degrades to the columns it has and says so, rather than answering 502 and leaving
  // the owner with no list at all.
  const load = cols => Promise.all([
    read('status=in.(unapplied,refund_due)&limit=200', cols),
    read(`status=eq.approved&created_at=lt.${enc(stuckBefore)}&limit=100`, cols)
  ]);
  let migrated = true, waiting, stuck;
  try {
    [waiting, stuck] = await load(PAYMENT_COLUMNS_NEW);
  } catch (e) {
    migrated = false;
    [waiting, stuck] = await load(PAYMENT_COLUMNS);
  }

  const rows = [...waiting, ...stuck].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (!rows.length) return { migrated, payments: [] };

  const uids = [...new Set(rows.map(r => String(r.uid || '')).filter(Boolean))];
  const listingIds = [...new Set(rows.map(r => String(r.listing_ref || '')).filter(v => UUID.test(v)))];
  const [people, listings] = await Promise.all([
    uids.length ? db.rest('GET', 'profiles', { query: `pi_uid=in.(${uids.map(enc).join(',')})&select=pi_uid,username` }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }) : [],
    listingIds.length ? db.rest('GET', 'listings', { query: `id=in.(${listingIds.join(',')})&select=id,title` }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }) : []
  ]);
  const name = new Map(people.map(p => [String(p.pi_uid), String(p.username || '')]));
  const title = new Map(listings.map(l => [String(l.id), String(l.title || '')]));

  return {
    migrated,
    payments: rows.map(r => ({
      pi_payment_id: r.pi_payment_id,
      uid: shortUid(r.uid),
      // never an empty identifier: an account with no username is shown by the start of its uid
      payer: name.get(String(r.uid)) || shortUid(r.uid),
      has_username: Boolean(name.get(String(r.uid))),
      kind: r.kind,
      amount: r.amount,
      status: r.status,
      stuck: r.status === 'approved',
      listing_id: UUID.test(String(r.listing_ref || '')) ? String(r.listing_ref) : null,
      listing_title: title.get(String(r.listing_ref)) || null,
      note: r.note || null,
      refund_note: r.refund_note || null,
      payer_address: r.payer_address || null,
      refund_txid: r.refund_txid || null,
      refunded_at: r.refunded_at || null,
      created_at: r.created_at
    }))
  };
}

/* Overview: the last fourteen days, counted by the database.
   Every number here is a GROUP BY with one bound parameter, so the cost is the same whether the platform has ten rows
   or a hundred thousand, and the owner reads labelled counts instead of a row of "a + b + c" that means nothing
   without a key. Nothing is read into this process and counted here: a read of five hundred rows counted in
   JavaScript is a number that quietly stops being true the day there are five hundred and one. */
const OVERVIEW_DAYS = 14;
const sinceIso = () => new Date(Date.now() - (OVERVIEW_DAYS - 1) * 864e5).toISOString();
const byDay = (rows, key = 'n') => Object.fromEntries((rows || []).map(r => [String(r.day), Number(r[key]) || 0]));
const byStatus = rows => Object.fromEntries((rows || []).map(r => [String(r.status || r.name), Number(r.n) || 0]));
const total = rows => (rows && rows[0] ? Number(rows[0].n) || 0 : 0);

// The owner says "I have seen this". It does not resolve anything: only a passing check does that. The route exists
// because a state the console can render and nothing can produce is a state that will be rendered wrongly.
async function adminAckIncident(db, user, body = {}) {
  await requireAdmin(db, user);
  const kind = String(body.kind || '').trim();
  const subject = String(body.subject || '').trim();
  if (!kind || !subject) throw httpErr(400, 'kind and subject are required');
  // One transaction, with its audit row, like every other mutation on this surface: an action nobody can find in the
  // log afterwards is an action that cannot be reviewed.
  return db.tx(async t => {
    const row = await require('./_incidents').acknowledge(t, { kind, subject, by: user.username || user.uid || 'owner' });
    if (!row) throw httpErr(404, 'no open incident for that kind and subject');
    await auditIn(t, user.uid, 'incident-ack', kind + ':' + subject, 'acknowledged');
    return { ok: true, incident: { kind: row.kind, subject: row.subject, state: row.state, acknowledged_at: row.acknowledged_at, rearm_after: row.rearm_after } };
  });
}

async function adminOverview(db, user) {
  await requireAdmin(db, user);
  const since = sinceIso();
  // A read that fails returns null, not []: an empty array is a count of zero, and "the payments table did not answer"
  // and "there are no payments" are different facts. The old version turned every error into [] and the console printed
  // eight zeros over a locked table - including a refund the owner owed, which disappeared exactly when the database
  // was slow.
  const unreadable = [];
  const q = (name, text, values = [since]) => db.raw(text, values).catch(e => {
    unreadable.push(name);
    log.warn('read_failed', { where: '_my_admin', what: name, error: String((e && e.message) || e).slice(0, 120) });
    return null;
  });
  const [accounts, listings, payments, reservations, flagged, owed] = await Promise.all([
    q('accounts', `select created_at::date as day, count(*)::int as n from profiles where created_at >= $1 group by 1 order by 1`),
    q('listings', `select created_at::date as day, count(*)::int as n from listings where created_at >= $1 group by 1 order by 1`),
    q('payments', `select status, count(*)::int as n from payments where created_at >= $1 group by 1`),
    q('reservations', `select status, count(*)::int as n from reservations where created_at >= $1 group by 1`),
    q('flagged', `select count(*)::int as n from listings where status = 'flagged'`, []),
    q('refunds_due', `select count(*)::int as n from payments where status in ('unapplied','refund_due')`, [])
  ]);
  // The same six invariants the health output reports, so the owner sees a broken money state where he works.
  const invariants = await require('./_jobs').checkInvariants(db).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return null; });
  // What is wrong right now, as the beacon recorded it. Read-only: the console lists incidents, it does not close them.
  const lastBeacon = await require('./_jobs').lastBeaconAt(db);
  const incidents = await require('./_incidents').openIncidents(db)
    .catch(e => { log.warn('read_failed', { where: '_my_admin', what: 'incidents', error: String((e && e.message) || e).slice(0, 120) }); return null; });
  // Which optional migrations this database has. A missing one is not an error - the code degrades - but it has to be
  // visible where the owner works, or "the bar never turns green" is a mystery.
  const schema = await require('./_schema').probe(db).catch(e => { log.warn('read_failed', { where: '_my_admin', what: 'schema', error: String((e && e.message) || e).slice(0, 120) }); return null; });
  // And the same heartbeat: which job last finished, and whether one has gone quiet for more than a day and a half.
  const jobs = await require('./_jobs').jobHealth(db).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return null; });
  const newAccounts = byDay(accounts), newListings = byDay(listings);
  const days = [...new Set([...Object.keys(newAccounts), ...Object.keys(newListings)])].sort();
  // null, not {} and not 0: the console has to be able to say it could not read this, and a zero is a claim.
  const paymentsByStatus = payments ? byStatus(payments) : null;
  const reservationsByStatus = reservations ? byStatus(reservations) : null;
  return {
    days: OVERVIEW_DAYS,
    new_accounts: newAccounts,
    new_listings: newListings,
    payments_by_status: paymentsByStatus,
    reservations_by_status: reservationsByStatus,
    flagged_open: flagged ? total(flagged) : null,
    refunds_due: owed ? total(owed) : null,
    // Every count above that could not be read, by name. The console renders "could not be read" for each, instead of
    // a zero that looks like an answer.
    unreadable,
    // The invariants with the two fields that make them honest: how many checks could not run, and which. The route used
    // to send ok/total/checks only, so the renderer's "could not run" rows could never appear and five checks that never
    // executed read as five passing zeros.
    invariants: invariants ? {
      ok: invariants.ok, total: invariants.total, checks: invariants.checks,
      unavailable: invariants.unavailable, unavailable_checks: invariants.unavailable_checks,
      checked_at: invariants.checked_at
    } : null,
    jobs: jobs || null,
    schema: schema || null,
    incidents: incidents ? { ...incidents, last_beacon_at: lastBeacon } : null,
    // What this system cannot see, stated rather than implied. A console that lists only what it checked invites the
    // owner to believe the rest is fine.
    blind_spots: require('./_incidents').blindSpots(),
    totals: {
      accounts: accounts ? Object.values(newAccounts).reduce((a, b) => a + b, 0) : null,
      listings: listings ? Object.values(newListings).reduce((a, b) => a + b, 0) : null,
      payments: paymentsByStatus ? Object.values(paymentsByStatus).reduce((a, b) => a + b, 0) : null,
      reservations: reservationsByStatus ? Object.values(reservationsByStatus).reduce((a, b) => a + b, 0) : null
    },
    per_day: days.map(day => ({ day, accounts: newAccounts[day] || 0, listings: newListings[day] || 0 }))
  };
}

// Clearing a review flag: the reason goes to the audit log, which is where a decision's reasoning belongs.
async function reviewClear(db, user, b) {
  await requireAdmin(db, user);
  const id = String(b.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpErr(400, 'invalid id');
  const why = note(b.note);
  const rows = await db.rest('GET', 'listings', { query: `id=eq.${id}&select=id,needs_review` });
  if (!rows.length) throw httpErr(404, 'not found');
  if (!rows[0].needs_review) throw httpErr(400, 'that listing is not waiting for review');
  await db.tx(async t => {
    const upd = await t.rest('PATCH', 'listings', { query: `id=eq.${id}&needs_review=eq.true`, body: { needs_review: false }, prefer: 'return=representation' });
    if (!upd || !upd.length) throw httpErr(502, 'nothing was changed');
    await auditIn(t, user.uid, 'listing-review-clear', id, why);
  });
  return { ok: true, id };
}

// A flagged listing goes back up, or goes away. Both are decisions with a reason attached.
async function listingDecision(db, user, b, to) {
  await requireAdmin(db, user);
  const why = note(b.note);
  const id = String(b.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpErr(400, 'invalid listing');
  const row = (await db.rest('GET', 'listings', { query: `id=eq.${enc(id)}&select=id,status,title` }))[0];
  if (!row) throw httpErr(404, 'not found');
  if (row.status !== 'flagged') throw httpErr(400, 'only a flagged listing can be decided here');
  await db.tx(async t => {
    const upd = await t.rest('PATCH', 'listings', {
      query: `id=eq.${enc(id)}&status=eq.flagged`,
      body: { status: to, updated_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    if (!upd || !upd.length) throw httpErr(409, 'nothing was changed');
    await auditIn(t, user.uid, to === 'active' ? 'listing-restore' : 'listing-delete', id, why);
  });
  return { listing: { id, status: to } };
}

/* A listing whose fee never arrived, published by the owner without it.
   The seller paid nothing, so no reconciler will ever complete it: the row sits at pending_payment for ever and the
   public list only ever shows 'active'. This is the one door out of that state, and it follows the rule the money
   already follows - the status change and its audit row are one transaction, and the update is conditional on the
   listing still waiting, so a race answers 409 instead of a false success.
   Three refusals, each for its own reason: a demo fixture is not a real property; a listing that is no longer waiting
   for payment is not this decision; and a listing_fee payment in 'approved' or 'unapplied' is money Pi may already
   have taken - publishing it free would leave that payment to be completed later against a listing that never needed
   it, so the two paths would disagree about what happened. */
const PENDING_FIELDS = 'id,title,city,price_pi,description,photos,owner_uid,status,created_at';
const PENDING_LIMIT = 100;

// what=admin-pending: the queue, bounded like every other read in the console.
async function adminPending(db, user) {
  await requireAdmin(db, user);
  const rows = await db.rest('GET', 'listings', {
    query: `status=eq.pending_payment&select=${PENDING_FIELDS}&order=created_at.desc&limit=${PENDING_LIMIT}`
  });
  if (!rows.length) return { listings: [] };
  const uids = [...new Set(rows.map(r => String(r.owner_uid || '')).filter(Boolean))];
  const people = uids.length
    ? await db.rest('GET', 'profiles', { query: `pi_uid=in.(${uids.map(enc).join(',')})&select=pi_uid,username` })
      .catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; })
    : [];
  const name = new Map(people.map(p => [String(p.pi_uid), String(p.username || '')]));
  return {
    listings: rows.map(l => ({
      id: l.id,
      title: l.title,
      city: l.city,
      price_pi: l.price_pi,
      description: String(l.description || ''),
      // every photo the listing holds: the owner is deciding about the property, and a bait listing is obvious in the
      // pictures. The writer caps a listing at ten, so this is bounded by the data, not by a slice here.
      photos: Array.isArray(l.photos) ? l.photos : [],
      owner: name.get(String(l.owner_uid)) || '',
      created_at: l.created_at
    }))
  };
}

async function publishListing(db, user, b) {
  await requireAdmin(db, user);
  const why = note(b.note);
  const id = String(b.id || '');
  if (!UUID.test(id)) throw httpErr(400, 'invalid listing');
  const row = (await db.rest('GET', 'listings', { query: `id=eq.${enc(id)}&select=id,status,owner_uid` }))[0];
  if (!row) throw httpErr(404, 'not found');
  if (DEMO_UIDS.includes(String(row.owner_uid))) throw httpErr(400, 'a demo listing can never be published');
  // A suspended account is not published for, by any door: the suspension already hid its listings, and an admin
  // publishing one here would put it back up for an account the owner decided against.
  if (await isSuspended(row.owner_uid)) throw httpErr(409, 'the owner of this listing is suspended, so it cannot be published');
  if (row.status !== 'pending_payment') throw httpErr(400, 'only a listing waiting for payment can be published here');
  const fee = await db.rest('GET', 'payments', {
    query: `listing_ref=eq.${enc(id)}&kind=eq.listing_fee&status=in.(approved,unapplied)&select=pi_payment_id,status&limit=1`
  });
  if (fee.length) throw httpErr(409, `this listing has a listing fee payment in ${fee[0].status}, so it is not free to publish`);
  await db.tx(async t => {
    const upd = await t.rest('PATCH', 'listings', {
      query: `id=eq.${enc(id)}&status=eq.pending_payment`,
      body: { status: 'active', updated_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    if (!upd || !upd.length) throw httpErr(409, 'nothing was changed');
    await auditIn(t, user.uid, 'listing-publish', id, why);
  });
  return { listing: { id, status: 'active' } };
}

// Marking a refund as sent: the money moved outside this app, so the record is what changes here.
async function paymentRefunded(db, user, b) {
  await requireAdmin(db, user);
  const why = note(b.note);
  const id = String(b.pi_payment_id || '');
  if (!/^[\w.-]{4,80}$/.test(id)) throw httpErr(400, 'invalid payment');
  // The transaction id of the refund is optional - the owner may mark it before the wallet app gives them one - but
  // when it is given it has to be a transaction id and nothing else.
  const rawTx = b.refund_txid == null ? '' : String(b.refund_txid).trim();
  if (rawTx && !/^[0-9a-f]{64}$/.test(rawTx)) throw httpErr(400, 'refund_txid must be 64 lowercase hex characters');
  const row = (await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${enc(id)}&select=pi_payment_id,status` }))[0];
  if (!row) throw httpErr(404, 'not found');
  if (!['unapplied', 'refund_due'].includes(row.status)) throw httpErr(400, 'this payment is not waiting for a refund');
  // A payment that already has an app-to-user refund must not also be marked refunded by hand: the two paths would
  // disagree about who sent what, and the A2U row is the one Pi can prove. But an attempt that sent nothing must not
  // lock the manual path out: 'failed', and a 'claimed' row that never reached Pi, are exactly the states in which
  // the app sent no Pi and the operator still has to send it. Only created/submitted/completed block this.
  // A database without the table has no A2U refund to find, so the read may come back empty rather than blocking.
  const a2u = await db.rest('GET', 'payment_refunds', { query: `payment_id=eq.${enc(id)}&select=payment_id,status,pi_payment_id` })
    .catch(e => { log.warn('read_failed', { where: '_my_admin', what: 'payment_refunds', error: String((e && e.message) || e).slice(0, 120) }); return []; });
  const sent = a2u.find(r => ['created', 'submitted', 'completed'].includes(String(r.status))
    || (String(r.status) === 'claimed' && r.pi_payment_id));
  if (sent) throw httpErr(409, `an app-to-user refund already exists for this payment (${sent.status})`);
  await db.tx(async t => {
    const body = { status: 'refunded', refund_note: why, refunded_at: new Date().toISOString() };
    if (rawTx) body.refund_txid = rawTx;
    const upd = await t.rest('PATCH', 'payments', {
      query: `pi_payment_id=eq.${enc(id)}&status=in.(unapplied,refund_due)`,
      body,
      prefer: 'return=representation'
    });
    if (!upd || !upd.length) throw httpErr(409, 'nothing was changed');
    await auditIn(t, user.uid, 'payment-refunded', id, rawTx ? `${why} · txid ${rawTx}` : why);
  });
  return { payment: { pi_payment_id: id, status: 'refunded', refund_txid: rawTx || null } };
}
/* Refunding through Pi instead of by hand: the app's own wallet sends the Pi back, so nobody has to copy an address
   into a wallet app and hope. Everything that makes that safe lives in api/_a2u.js; this is the console's door to it,
   with the same admin authorization and the same reason every other decision on this screen carries. */
async function paymentRefundA2U(db, user, b) {
  await requireAdmin(db, user);
  const why = note(b.note);
  return require('./_a2u').refund(db, user, { pi_payment_id: b.pi_payment_id, amount: b.amount, note: why });
}

// Retrying an unapplied payment: the one way a payment that Pi completed but this server could not apply gets
// finished without a refund. It is deliberately narrow - only 'unapplied', only when Pi's own record says
// developer_completed - and it runs the same atomic applyEffects a completion does, then writes the audit row.
// A retry that cannot apply anything changes nothing and says why.
async function paymentRetry(db, user, b) {
  await requireAdmin(db, user);
  const why = note(b.note);
  const id = String(b.pi_payment_id || '');
  if (!/^[\w.-]{4,80}$/.test(id)) throw httpErr(400, 'invalid payment');
  const led = (await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${enc(id)}&select=*` }))[0];
  if (!led) throw httpErr(404, 'not found');
  if (led.status !== 'unapplied') throw httpErr(400, 'only a payment waiting for a human can be retried here');
  const p = await piPayment(id).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return null; });
  if (!(p && p.status && p.status.developer_completed)) {
    throw httpErr(409, 'Pi does not say this payment completed, so nothing was retried');
  }
  // The effect and the audit row are one transaction. They were two: auditIn threw 503 saying nothing had changed
  // while applyEffects had already published the listing and completed the payment - a false statement about money.
  // db.tx hands the callback the same shape applyEffects already takes.
  await db.tx(async t => {
    const out = await applyEffects(led, p.transaction && p.transaction.txid, t);
    if (!out.applied) throw httpErr(409, out.reason || 'the effect still cannot be applied');
    await auditIn(t, user.uid, 'payment-retry', id, why);
  });
  return { payment: { pi_payment_id: id, status: 'completed' } };
}

/* what=admin-users: finding a person, and everything an admin needs to decide about them.
   Two shapes, one action: ?q= searches usernames by prefix (three characters at least, twenty results at most) and
   ?uid= shows one account. The detail is counts by status, never content: no wallet address, no message body, no
   report text. An admin deciding whether to suspend someone needs the shape of their activity, not their private
   conversations, and the console is not a place to read other people's messages. */
const USER_SEARCH_MIN = 3, USER_SEARCH_MAX = 20;
const PROFILE_COLUMNS = 'pi_uid,username,role,account_role,company_name,created_at,suspended_at,suspended_note';

async function adminUsers(db, user, q) {
  await requireAdmin(db, user);
  const uid = String((q || {}).uid || '');
  if (uid) {
    if (!/^[\w.-]{3,80}$/.test(uid)) throw httpErr(400, 'invalid uid');
    const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=${PROFILE_COLUMNS}` })
      // The suspended columns arrive with a migration: the fallback is expected, a failure of the fallback is not.
      .catch(e => { log.debug('read_failed', { where: '_my_admin', why: 'suspension columns not there yet', error: String((e && e.message) || e).slice(0, 120) });
        return db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,username,role,account_role,company_name,created_at` })
          .catch(e2 => { log.warn('read_failed', { where: '_my_admin', error: String((e2 && e2.message) || e2).slice(0, 120) }); return []; }); });
    const p = rows[0];
    if (!p) throw httpErr(404, 'no such account');
    // four grouped counts, all bound to this one uid
    const count = (text, values = [uid]) => db.raw(text, values).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; });
    const [listings, reservations, payments, reports] = await Promise.all([
      count(`select status, count(*)::int as n from listings where owner_uid = $1 group by 1`),
      count(`select status, count(*)::int as n from reservations where buyer_uid = $1 group by 1`),
      count(`select status, count(*)::int as n from payments where uid = $1 group by 1`),
      count(`select r.reason as status, count(*)::int as n from reports r join listings l on l.id = r.listing_id where l.owner_uid = $1 group by 1`)
    ]);
    const map = rows2 => Object.fromEntries((rows2 || []).map(r => [String(r.status), Number(r.n) || 0]));
    return {
      user: {
        uid: p.pi_uid,
        username: p.username || '',
        role: p.role || 'user',
        account_role: p.account_role || null,
        company_name: p.company_name || null,
        joined: p.created_at || null,
        suspended: Boolean(p.suspended_at),
        suspended_at: p.suspended_at || null,
        suspended_note: p.suspended_note || null
      },
      listings: map(listings),
      reservations: map(reservations),
      payments: map(payments),
      reports: map(reports)
    };
  }
  const term = String((q || {}).q || '').replace(/\s+/g, ' ').trim();
  if (term.length < USER_SEARCH_MIN) return { results: [], min: USER_SEARCH_MIN };
  const rows = await db.raw(
    `select pi_uid, username, role, account_role, company_name, created_at, suspended_at
       from profiles
      where username is not null and username ilike $1
      order by username asc
      limit ${USER_SEARCH_MAX}`,
    [term.replace(/[\\%_]/g, m => '\\' + m) + '%']
  ).catch(e => { log.debug('read_failed', { where: '_my_admin', why: 'suspended_at not there yet', error: String((e && e.message) || e).slice(0, 120) });
    return db.raw(
    `select pi_uid, username, role, account_role, company_name, created_at
       from profiles
      where username is not null and username ilike $1
      order by username asc
      limit ${USER_SEARCH_MAX}`,
    [term.replace(/[\\%_]/g, m => '\\' + m) + '%']
  ).catch(e2 => { log.warn('read_failed', { where: '_my_admin', error: String((e2 && e2.message) || e2).slice(0, 120) }); return []; }); });
  return {
    results: (rows || []).map(p => ({
      uid: p.pi_uid, username: p.username || '', role: p.role || 'user',
      company_name: p.company_name || null, joined: p.created_at || null, suspended: Boolean(p.suspended_at)
    })),
    min: USER_SEARCH_MIN
  };
}

/* what=admin-audit: the log, read only, fifty rows at a time.
   Keyset pagination on (created_at, id) rather than an offset: an audit log is written to while it is read, and an
   offset would skip a row or repeat one the moment something is appended between two pages. The cursor is opaque - it
   is the pair, base64url-encoded - so a caller cannot invent one and page through rows they were not given, and it is
   checked against the same shapes the query uses before it is bound.
   Every row names the admin, the action, the target as a person or a listing when that can be resolved, the note and
   the time. There is no edit and no delete anywhere: the table itself refuses both. */
const AUDIT_PAGE = 50;
const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const unb64 = s => { try { const o = JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8')); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } };
const AUDIT_CURSOR = /^[A-Za-z0-9_-]{8,200}$/;

async function adminAudit(db, user, q) {
  await requireAdmin(db, user);
  const action = String((q || {}).action || '').replace(/\s+/g, ' ').trim().slice(0, 60) || null;
  const target = String((q || {}).target || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  const rawCursor = String((q || {}).cursor || '');
  let cursor = null;
  if (rawCursor) {
    if (!AUDIT_CURSOR.test(rawCursor)) throw httpErr(400, 'invalid cursor');
    const c = unb64(rawCursor);
    if (!c || typeof c.c !== 'string' || typeof c.i !== 'string' || !UUID.test(c.i) || Number.isNaN(Date.parse(c.c))) throw httpErr(400, 'invalid cursor');
    cursor = { c: c.c, i: c.i };
  }
  const values = [action, target];
  let where = '($1::text is null or action = $1) and ($2::text is null or target = $2)';
  if (cursor) {
    values.push(cursor.c, cursor.i);
    where += ` and (created_at, id) < ($3::timestamptz, $4::uuid)`;
  }
  values.push(AUDIT_PAGE + 1);
  const rows = await db.raw(
    `select id, admin_uid, action, target, note, created_at
       from admin_audit
      where ${where}
      order by created_at desc, id desc
      limit $${values.length}`,
    values
  );
  const hasMore = rows.length > AUDIT_PAGE;
  const page = hasMore ? rows.slice(0, AUDIT_PAGE) : rows;

  // the labels: an admin's username, and a target that is a person or a listing rather than a bare id
  const adminUids = [...new Set(page.map(r => String(r.admin_uid || '')).filter(Boolean))];
  const targetIds = [...new Set(page.map(r => String(r.target || '')).filter(Boolean))];
  const targetListingIds = targetIds.filter(t => UUID.test(t));
  const [admins, people, listings] = await Promise.all([
    adminUids.length ? db.rest('GET', 'profiles', { query: `pi_uid=in.(${adminUids.map(enc).join(',')})&select=pi_uid,username` }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }) : [],
    targetIds.length ? db.rest('GET', 'profiles', { query: `pi_uid=in.(${targetIds.map(enc).join(',')})&select=pi_uid,username` }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }) : [],
    targetListingIds.length ? db.rest('GET', 'listings', { query: `id=in.(${targetListingIds.join(',')})&select=id,title` }).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; }) : []
  ]);
  const adminName = new Map(admins.map(p => [String(p.pi_uid), String(p.username || '')]));
  const personName = new Map(people.map(p => [String(p.pi_uid), String(p.username || '')]));
  const listingTitle = new Map(listings.map(l => [String(l.id), String(l.title || '')]));

  const last = page[page.length - 1];
  return {
    rows: page.map(r => ({
      id: r.id,
      admin: adminName.get(String(r.admin_uid)) || String(r.admin_uid || ''),
      action: r.action,
      target: r.target || null,
      target_kind: UUID.test(String(r.target || '')) && listingTitle.has(String(r.target)) ? 'listing' : (personName.has(String(r.target)) ? 'account' : null),
      target_label: listingTitle.get(String(r.target)) || (personName.has(String(r.target)) ? '@' + personName.get(String(r.target)) : (r.target || '')),
      note: r.note || null,
      created_at: r.created_at
    })),
    next: hasMore && last ? b64({ c: new Date(last.created_at).toISOString(), i: String(last.id) }) : null
  };
}

/* Suspension: an account that may read but not write.
   The three columns are one decision, so they are written together and cleared together. Suspending hides the
   account's active listings in the same transaction - the count goes into the audit note, because "how much did this
   decision change" is part of what a decision record is for - and leaves reservations, payments and company
   memberships alone: those carry other people's money and other people's work, and an admin decision about one
   account must not quietly cancel them. Unsuspending restores the ability to write and nothing else: the listings
   the suspension hid stay hidden until their owner shows them again, which is a decision the owner makes. */
async function setSuspended(db, admin, b, suspend) {
  await requireAdmin(db, admin);
  const uid = String(b.uid || '');
  if (!/^[\w.-]{3,80}$/.test(uid)) throw httpErr(400, 'invalid uid');
  if (DEMO_UIDS.includes(uid)) throw httpErr(400, 'a demo account cannot be suspended');
  if (uid === admin.uid) throw httpErr(400, 'you cannot suspend your own account');
  const why = note(b.note);
  const p = (await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,username,role,suspended_at` }))[0];
  if (!p) throw httpErr(404, 'no such account');
  if (p.role === 'admin') throw httpErr(400, 'an admin account cannot be suspended here');
  if (suspend && p.suspended_at) throw httpErr(409, 'that account is already suspended');
  if (!suspend && !p.suspended_at) throw httpErr(409, 'that account is not suspended');

  return db.tx(async t => {
    let hidden = 0;
    if (suspend) {
      const upd = await t.rest('PATCH', 'listings', {
        query: `owner_uid=eq.${enc(uid)}&status=eq.active`,
        body: { status: 'hidden', updated_at: new Date().toISOString() },
        prefer: 'return=representation'
      });
      hidden = Array.isArray(upd) ? upd.length : 0;
    }
    const done = await t.rest('PATCH', 'profiles', {
      query: `pi_uid=eq.${enc(uid)}`,
      body: suspend
        ? { suspended_at: new Date().toISOString(), suspended_by: admin.uid, suspended_note: why }
        : { suspended_at: null, suspended_by: null, suspended_note: null },
      prefer: 'return=representation'
    });
    if (!done || !done.length) throw httpErr(404, 'no such account');
    await auditIn(t, admin.uid, suspend ? 'user-suspend' : 'user-unsuspend', uid,
      (suspend && hidden ? `${why} · ${hidden} active listing(s) hidden` : why).slice(0, 500));
    return { uid, suspended: suspend, hidden };
  });
}

const suspendUser = (db, user, b) => setSuspended(db, user, b, true);
const unsuspendUser = (db, user, b) => setSuspended(db, user, b, false);

// what=admin-funnel: a daily table of counts, and nothing else. No uid_hash, no listing id and no per-person row
// leaves this function: the owner sees how many of each thing happened on each day, never who did it. Counted by the
// database with one bound parameter, so the page costs the same on a quiet day and a busy one.
async function funnel(db, user) {
  await requireAdmin(db, user);
  const since = new Date(Date.now() - (OVERVIEW_DAYS - 1) * 864e5).toISOString().slice(0, 10);
  const rows = await db.raw(
    `select day::text as day, name, count(*)::int as n from events where day >= $1::date group by 1, 2 order by 1, 2`,
    [since]
  ).catch(e => { log.warn('read_failed', { where: '_my_admin', error: String((e && e.message) || e).slice(0, 120) }); return []; });
  const counts = {}, names = new Set(), days = new Set();
  let all = 0;
  for (const r of rows) {
    const d = String(r.day), n = String(r.name), c = Number(r.n) || 0;
    days.add(d); names.add(n); all += c;
    (counts[d] = counts[d] || {})[n] = c;
  }
  return { days: [...days].sort(), names: [...names].sort(), counts, total: all };
}

module.exports = { adminAckIncident, funnel,
  adminCompanies, adminFlagged, adminPayments, adminOverview, adminReview, reviewClear, listingDecision, publishListing, adminPending, paymentRefunded, paymentRefundA2U, paymentRetry,
  verify, unverify, suspendUser, unsuspendUser, adminUsers, adminAudit, requireAdmin, setVerified, setSuspended, NOTE_MIN, NOTE_MAX
};
