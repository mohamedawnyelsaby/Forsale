// The owner's own console: verify a company, or take the badge back.
//
// Two rules decide everything here. The admin role is read from the database on every call, never from the
// session: a session that was issued to an admin yesterday is not proof that the person is one now. And the
// badge is only ever set by this path, never by the account itself, so no request body can grant it.
const { httpErr, enc } = require('./_util');
const { DEMO_UIDS } = require('./_own');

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
    }).catch(() => []);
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

// Listings that reporters took off the public list, with what was said about them, so the owner can decide.
async function adminFlagged(db, user) {
  await requireAdmin(db, user);
  const rows = await db.rest('GET', 'listings', {
    query: 'status=eq.flagged&select=id,title,city,price_pi,owner_uid,created_at&order=created_at.desc&limit=100'
  });
  if (!rows.length) return { listings: [] };
  const reports = await db.rest('GET', 'reports', {
    query: `listing_id=in.(${rows.map(r => r.id).join(',')})&select=listing_id,reason,note,created_at&order=created_at.desc&limit=500`
  }).catch(() => []);
  const byListing = new Map();
  for (const r of reports) {
    const k = String(r.listing_id);
    if (!byListing.has(k)) byListing.set(k, []);
    byListing.get(k).push({ reason: r.reason, note: r.note || '', created_at: r.created_at });
  }
  return {
    listings: rows.map(l => ({ ...l, reports: byListing.get(String(l.id)) || [] }))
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

// Money that needs a human: Pi taken for something this server could not deliver, and refunds still owed.
async function adminPayments(db, user) {
  await requireAdmin(db, user);
  const rows = await db.rest('GET', 'payments', {
    query: 'status=in.(unapplied,refund_due)&select=pi_payment_id,uid,kind,listing_ref,amount,status,note,refund_note,created_at&order=created_at.asc&limit=200'
  });
  return { payments: rows };
}

// Who has joined recently, and how much happened per day. Counted in the server, from bounded reads.
async function adminOverview(db, user) {
  await requireAdmin(db, user);
  const [signups, listings, payments] = await Promise.all([
    db.rest('GET', 'profiles', { query: 'select=pi_uid,username,account_role,created_at&order=created_at.desc&limit=50' }).catch(() => []),
    db.rest('GET', 'listings', { query: 'select=id,status,created_at&order=created_at.desc&limit=500' }).catch(() => []),
    db.rest('GET', 'payments', { query: 'select=pi_payment_id,status,created_at&order=created_at.desc&limit=500' }).catch(() => [])
  ]);
  const day = iso => String(iso || '').slice(0, 10);
  const days = new Map();
  const bump = (d, k) => { if (!d) return; const row = days.get(d) || { day: d, signups: 0, listings: 0, payments: 0 }; row[k]++; days.set(d, row); };
  signups.forEach(p => bump(day(p.created_at), 'signups'));
  listings.forEach(l => bump(day(l.created_at), 'listings'));
  payments.forEach(p => bump(day(p.created_at), 'payments'));
  return {
    signups,
    counts: [...days.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 14)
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

// Marking a refund as sent: the money moved outside this app, so the record is what changes here.
async function paymentRefunded(db, user, b) {
  await requireAdmin(db, user);
  const why = note(b.note);
  const id = String(b.pi_payment_id || '');
  if (!/^[\w.-]{4,80}$/.test(id)) throw httpErr(400, 'invalid payment');
  const row = (await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${enc(id)}&select=pi_payment_id,status` }))[0];
  if (!row) throw httpErr(404, 'not found');
  if (!['unapplied', 'refund_due'].includes(row.status)) throw httpErr(400, 'this payment is not waiting for a refund');
  await db.tx(async t => {
    const upd = await t.rest('PATCH', 'payments', {
      query: `pi_payment_id=eq.${enc(id)}&status=in.(unapplied,refund_due)`,
      body: { status: 'refunded', refund_note: why },
      prefer: 'return=representation'
    });
    if (!upd || !upd.length) throw httpErr(409, 'nothing was changed');
    await auditIn(t, user.uid, 'payment-refunded', id, why);
  });
  return { payment: { pi_payment_id: id, status: 'refunded' } };
}

// what=admin-funnel: a daily table of counts, and nothing else. No uid_hash, no listing id and no per-person row
// leaves this function: the owner sees how many of each thing happened on each day, never who did it.
async function funnel(db, user) {
  await requireAdmin(db, user);
  const since = new Date(Date.now() - 13 * 864e5).toISOString().slice(0, 10);
  const rows = await db.rest('GET', 'events', { query: `day=gte.${enc(since)}&select=day,name&limit=20000` }).catch(() => []);
  const counts = {}, names = new Set(), days = new Set();
  for (const r of rows) {
    const d = String(r.day), n = String(r.name);
    days.add(d); names.add(n);
    (counts[d] = counts[d] || {})[n] = (counts[d][n] || 0) + 1;
  }
  return { days: [...days].sort(), names: [...names].sort(), counts, total: rows.length };
}

module.exports = { funnel,
  adminCompanies, adminFlagged, adminPayments, adminOverview, adminReview, reviewClear, listingDecision, paymentRefunded,
  verify, unverify, requireAdmin, setVerified, NOTE_MIN, NOTE_MAX
};
