// The account: which of the three roles this person picked, and what the app needs to draw their dashboard.
//
// Pi sign-in gives a uid and a username, so this is the only place a role is decided. The browser may ask for a
// role, but it can never say who it is: the uid comes from our signed session, never from the body.
const db = require('./_db');
const { requireUser } = require('./_auth');
const { wrap, httpErr, enc } = require('./_util');
const { ROLES } = require('./_own');

const FIELDS = 'pi_uid,username,role,account_role,company_name,company_verified,verified,created_at';
const pub = p => ({
  uid: p.pi_uid,
  username: p.username || '',
  role: p.account_role || null,
  company_name: p.company_name || null,
  company_verified: Boolean(p.company_verified),
  verified: Boolean(p.verified)
});

const read = async uid => (await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=${FIELDS}` }))[0] || null;

module.exports = wrap(async (req, res) => {
  if (!db.configured()) return res.status(503).json({ error: 'database not configured', configured: false });
  const user = await requireUser(req);
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    let p = await read(user.uid);
    if (!p) {
      // first entry after Pi sign-in: the profile row is created here, so a role always has somewhere to live
      p = (await db.rest('POST', 'profiles', {
        body: { pi_uid: user.uid, username: user.username },
        prefer: 'resolution=merge-duplicates,return=representation'
      }))[0];
    }
    const memberships = await db.rest('GET', 'company_members', {
      query: `member_uid=eq.${enc(user.uid)}&select=company_uid,role`
    });
    let company = null;
    if (p.account_role === 'company') {
      const listings = await db.rest('GET', 'listings', {
        query: `company_uid=eq.${enc(user.uid)}&status=neq.deleted&select=id`
      });
      const members = await db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&select=member_uid,role` });
      company = { uid: user.uid, name: p.company_name || '', verified: Boolean(p.company_verified), members: members.length, listings: listings.length };
    }
    return res.json({ profile: pub(p), company, memberships });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    const role = String(b.account_role || '');
    if (!ROLES.includes(role)) throw httpErr(400, 'invalid role');
    const p = await read(user.uid);
    if (!p) throw httpErr(409, 'profile not created yet');

    const patch = { account_role: role };
    if (role === 'company') {
      const name = String(b.company_name || '').replace(/\s+/g, ' ').trim();
      if (name.length < 2 || name.length > 120) throw httpErr(400, 'company name must be 2-120 characters');
      patch.company_name = name;
      if (p.account_role !== 'company') patch.company_verified = false; // a new company is never verified
    } else if (p.account_role === 'company') {
      // leaving the company role would orphan its listings and its team, so refuse while either exists
      const [ls, mem] = await Promise.all([
        db.rest('GET', 'listings', { query: `company_uid=eq.${enc(user.uid)}&status=neq.deleted&select=id&limit=1` }),
        db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&select=member_uid&limit=1` })
      ]);
      if (ls.length || mem.length) throw httpErr(400, 'the company still has listings or team members');
      patch.company_verified = false;
    }
    const row = (await db.rest('PATCH', 'profiles', {
      query: `pi_uid=eq.${enc(user.uid)}`,
      body: patch,
      prefer: 'return=representation'
    }))[0];
    return res.json({ profile: pub(row) });
  }

  throw httpErr(405, 'method not allowed');
});
