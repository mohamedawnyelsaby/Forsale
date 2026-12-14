// The signed-in account: the profile row, the role, and the company it holds.
//
// Split out of api/my.js so that function stays a dispatcher. Vercel's Hobby plan allows twelve Serverless
// Functions per deployment, so this is a shared module (the underscore keeps it out of the count), not a route.
const { httpErr, enc } = require('./_util');
const { ROLES } = require('./_own');

// The listing shape every dashboard reads. Kept here because the company and seller views share it.
const FIELDS = 'id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,owner:profiles(username)';
const PROFILE = 'pi_uid,username,role,account_role,company_name,created_at,suspended_at';
const PROFILE_SAFE = 'pi_uid,username,role,account_role,company_name,created_at';

// suspended_at arrives with a migration: a database without it still answers, without the suspension flag
const profileOf = (db, uid) => db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=${PROFILE}` })
  .catch(() => db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=${PROFILE_SAFE}` }))
  .then(r => r[0] || null);
const pubProfile = p => ({ uid: p.pi_uid, username: p.username || '', role: p.account_role || null, company_name: p.company_name || null });

async function meView(db, user) {
  let p = await profileOf(db, user.uid);
  if (!p) {
    // first entry after Pi sign-in: the profile row is created here, so a role always has somewhere to live
    p = (await db.rest('POST', 'profiles', {
      body: { pi_uid: user.uid, username: user.username },
      prefer: 'resolution=merge-duplicates,return=representation'
    }))[0];
  }
  const memberships = await db.rest('GET', 'company_members', { query: `member_uid=eq.${enc(user.uid)}&select=company_uid,role` });
  let company = null;
  if (p.account_role === 'company') {
    const [listings, members] = await Promise.all([
      db.rest('GET', 'listings', { query: `company_uid=eq.${enc(user.uid)}&status=neq.deleted&select=id` }),
      db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&select=member_uid` })
    ]);
    const badge = await badgeOf(db, user.uid);
    company = {
      uid: user.uid, name: p.company_name || '', members: members.length, listings: listings.length,
      // the company sees its own status, read-only: granting is not something an account can do
      verified: Boolean(badge && badge.company_verified),
      verified_at: (badge && badge.company_verified_at) || null
    };
  }
  // admin is the platform role (profiles.role), not the person's own choice of buyer/seller/company
  return {
    profile: pubProfile(p), admin: p.role === 'admin', company, memberships,
    // a boolean and nothing more: the account is told it is suspended, never by whom or why in this view. The reason
    // is in the audit log, and the person can ask through the support contact on the banner.
    suspended: Boolean(p.suspended_at)
  };
}

// Two companies may not carry the same name. Compared the way a person reads it: case and runs of spaces
// ignored. Checked here as well as by the unique index, because the index is a migration and this code has to
// be correct before that migration reaches the database.
const normName = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

async function nameTaken(db, name, uid) {
  const rows = await db.rest('GET', 'profiles', { query: 'account_role=eq.company&select=pi_uid,company_name' });
  const n = normName(name);
  return rows.some(r => String(r.pi_uid) !== String(uid) && normName(r.company_name) === n);
}

// The badge columns arrive with a migration. They are read on their own, so a database that does not have them
// yet still changes roles normally instead of failing the whole request.
async function badgeOf(db, uid) {
  try {
    const rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=company_verified,company_verified_at` });
    return rows[0] || null;
  } catch (e) { return null; }
}

// Cleared as a set: the constraint wants verified false and verified_at null together.
const CLEAR_BADGE = { company_verified: false, company_verified_at: null, company_verified_by: null, company_verified_note: null };

// The audit table is a migration too. A reset that cannot be recorded is still a reset: the badge must never
// survive a rename just because the log table is missing.
async function auditReset(db, uid, note) {
  try { await db.rest('POST', 'admin_audit', { body: { admin_uid: uid, action: 'company-verify-reset', target: uid, note } }); }
  catch (e) { /* not migrated yet: the reset itself still happened */ }
}

async function setRole(db, user, b) {
  const role = String(b.account_role || '');
  if (!ROLES.includes(role)) throw httpErr(400, 'invalid role');
  const p = await profileOf(db, user.uid);
  if (!p) throw httpErr(409, 'profile not created yet');
  const patch = { account_role: role };
  let resetReason = null;   // set when this change makes a granted badge untrue
  if (role === 'company') {
    const name = String(b.company_name || '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 120) throw httpErr(400, 'company name must be 2-120 characters');
    if (await nameTaken(db, name, user.uid)) throw httpErr(409, 'that company name is already taken');
    patch.company_name = name;
    // A verified company that renames itself would be claiming a review of a name nobody reviewed. The badge goes,
    // and the audit trail says why. Renaming back does not restore it: only the owner can grant it again.
    if (p.account_role === 'company' && normName(p.company_name) !== normName(name)) {
      const badge = await badgeOf(db, user.uid);
      if (badge && badge.company_verified) {
        Object.assign(patch, CLEAR_BADGE);
        resetReason = `company renamed from "${String(p.company_name || '')}" to "${name}"`;
      }
    }
  } else if (p.account_role === 'company') {
    // leaving the company role would orphan its listings and its team, so refuse while either exists
    const [ls, mem] = await Promise.all([
      db.rest('GET', 'listings', { query: `company_uid=eq.${enc(user.uid)}&status=neq.deleted&select=id&limit=1` }),
      db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&select=member_uid&limit=1` })
    ]);
    if (ls.length || mem.length) throw httpErr(400, 'the company still has listings or team members');
    const badge = await badgeOf(db, user.uid);
    if (badge && badge.company_verified) {
      Object.assign(patch, CLEAR_BADGE);
      resetReason = 'left the company role';
    }
  }
  let row;
  try {
    row = (await db.rest('PATCH', 'profiles', {
      query: `pi_uid=eq.${enc(user.uid)}`,
      body: patch,
      prefer: 'return=representation'
    }))[0];
  } catch (e) {
    // the unique index on company_name is the real guard once it is applied; it must read as a 409 to the
    // person filling the form, not as a server error, and it also covers the race two sign-ups can lose.
    if (e && e.code === '23505') throw httpErr(409, 'that company name is already taken');
    throw e;
  }
  if (resetReason) await auditReset(db, user.uid, resetReason);
  return { profile: pubProfile(row) };
}

module.exports = { meView, setRole, profileOf, pubProfile, FIELDS, PROFILE };
