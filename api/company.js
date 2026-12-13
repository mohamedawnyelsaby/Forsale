// The company dashboard's data: every listing the company owns, who on the team posted what, and the requests
// across all of them. A company is a profile with account_role 'company'; its team lives in company_members.
//
// Only the company's holder can change the team. A member can read the company they belong to, and can manage the
// listings they posted (that rule lives in _own.js and is enforced by /api/listings, not here).
const db = require('./_db');
const { requireUser } = require('./_auth');
const { wrap, httpErr, enc } = require('./_util');
const { pub } = require('./listings');

const FIELDS = 'id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,verified,created_at,owner:profiles(username,verified)';
const MAX_TEAM = 10;

const holder = async uid => (await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,username,account_role,company_name,company_verified` }))[0] || null;

async function snapshot(companyUid) {
  const co = await holder(companyUid);
  if (!co) throw httpErr(404, 'company not found');
  const [members, listings] = await Promise.all([
    db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(companyUid)}&select=member_uid,role,created_at` }),
    db.rest('GET', 'listings', { query: `company_uid=eq.${enc(companyUid)}&status=neq.deleted&select=${FIELDS}&order=created_at.desc` })
  ]);
  const uids = [...new Set([companyUid, ...members.map(m => m.member_uid), ...listings.map(l => l.posted_by).filter(Boolean)])];
  const people = uids.length
    ? await db.rest('GET', 'profiles', { query: `pi_uid=in.(${uids.map(enc).join(',')})&select=pi_uid,username` })
    : [];
  const name = Object.fromEntries(people.map(p => [p.pi_uid, p.username || '']));
  const who = uid => (uid === companyUid ? name[companyUid] || co.username || '' : name[uid] || '');

  const resv = listings.length
    ? await db.rest('GET', 'reservations', {
        query: `listing_id=in.(${listings.map(l => l.id).join(',')})&select=id,listing_id,created_at,status,buyer:profiles(username)&order=created_at.desc`
      })
    : [];
  const byListing = {};
  resv.forEach(r => { (byListing[r.listing_id] = byListing[r.listing_id] || []).push({ id: r.id, buyer: (r.buyer && r.buyer.username) || '', created_at: r.created_at, status: r.status }); });

  const rows = listings.map(l => ({ ...pub(l), posted_by: l.posted_by || '', posted_by_name: who(l.posted_by), reservations: byListing[l.id] || [] }));
  const counts = {
    listings: rows.length,
    active: rows.filter(l => l.status === 'active').length,
    pending_payment: rows.filter(l => l.status === 'pending_payment').length,
    sold: rows.filter(l => l.status === 'sold').length,
    requests: resv.length,
    team: members.length
  };
  return {
    company: { uid: companyUid, name: co.company_name || '', verified: Boolean(co.company_verified), holder: co.username || '' },
    members: members.map(m => ({ uid: m.member_uid, username: who(m.member_uid), role: m.role, joined: m.created_at,
      posted: rows.filter(l => l.posted_by === m.member_uid).length })),
    listings: rows,
    requests: resv.map(r => ({ id: r.id, listing_id: r.listing_id, listing: (rows.find(l => l.id === r.listing_id) || {}).title || '',
      buyer: (r.buyer && r.buyer.username) || '', created_at: r.created_at, status: r.status })),
    counts
  };
}

module.exports = wrap(async (req, res) => {
  if (!db.configured()) return res.status(503).json({ error: 'database not configured', configured: false });
  const user = await requireUser(req);
  res.setHeader('Cache-Control', 'no-store');
  const mine = await holder(user.uid);

  if (req.method === 'GET') {
    // the holder sees their company; a member sees the company they belong to
    let uid = null;
    if (mine && mine.account_role === 'company') uid = user.uid;
    else {
      const m = await db.rest('GET', 'company_members', { query: `member_uid=eq.${enc(user.uid)}&select=company_uid&limit=1` });
      uid = m.length ? m[0].company_uid : null;
    }
    if (!uid) return res.json({ company: null, members: [], listings: [], requests: [], counts: { listings: 0, active: 0, pending_payment: 0, sold: 0, requests: 0, team: 0 } });
    return res.json(await snapshot(uid));
  }

  if (req.method === 'POST') {
    if (!mine || mine.account_role !== 'company') throw httpErr(403, 'only a company account can manage its team');
    const b = req.body || {};
    const action = String(b.action || '');
    if (action === 'add') {
      const username = String(b.username || '').trim().replace(/^@/, '');
      if (!/^[\w.-]{3,40}$/.test(username)) throw httpErr(400, 'enter a Pi username');
      const target = (await db.rest('GET', 'profiles', { query: `username=eq.${enc(username)}&select=pi_uid,username,account_role` }))[0];
      if (!target) throw httpErr(404, 'that Pi user has not signed in to Forsale yet');
      if (target.pi_uid === user.uid) throw httpErr(400, 'you are the company');
      if (target.account_role === 'company') throw httpErr(400, 'that account is a company of its own');
      const have = await db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&select=member_uid` });
      if (have.length >= MAX_TEAM) throw httpErr(429, `a team is up to ${MAX_TEAM} people`);
      await db.rest('POST', 'company_members', {
        body: { company_uid: user.uid, member_uid: target.pi_uid, role: 'member' },
        prefer: 'resolution=ignore-duplicates'
      });
      return res.json(await snapshot(user.uid));
    }
    if (action === 'remove') {
      const uid = String(b.uid || '');
      if (!uid) throw httpErr(400, 'who?');
      await db.rest('DELETE', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&member_uid=eq.${enc(uid)}` });
      return res.json(await snapshot(user.uid));
    }
    throw httpErr(400, 'unknown action');
  }

  throw httpErr(405, 'method not allowed');
});
