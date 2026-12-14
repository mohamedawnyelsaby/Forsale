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

const audit = (db, admin_uid, action, target, why) =>
  db.rest('POST', 'admin_audit', { body: { admin_uid, action, target, note: why } });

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
  let row;
  try {
    row = (await db.rest('PATCH', 'profiles', { query: `pi_uid=eq.${enc(uid)}`, body, prefer: 'return=representation' }))[0];
  } catch (e) {
    if (e && (e.code === '42703' || e.status === 400)) throw httpErr(503, 'the verification migration has not been applied yet');
    throw e;
  }
  // an admin action that cannot be recorded does not happen: the log is the point of the log
  try {
    await audit(db, admin.uid, verified ? 'company-verify' : 'company-unverify', uid, why);
  } catch (e) {
    await db.rest('PATCH', 'profiles', {
      query: `pi_uid=eq.${enc(uid)}`,
      body: verified ? { company_verified: false, company_verified_at: null, company_verified_by: null, company_verified_note: null } : body
    }).catch(() => {});
    throw httpErr(503, 'the audit log is not available, so nothing was changed');
  }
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

module.exports = { adminCompanies, verify, unverify, requireAdmin, setVerified, NOTE_MIN, NOTE_MAX };
