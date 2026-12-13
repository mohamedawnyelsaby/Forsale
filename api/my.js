// Everything that belongs to the signed-in user, in one function.
//
// Vercel's Hobby plan allows twelve Serverless Functions per deployment, and the app already uses all twelve
// (the files whose names start with an underscore are shared modules, not functions). So the account and the
// company live here beside the seller and buyer views rather than in functions of their own:
//
//   GET  /api/my?what=me            the profile, the role, the company, the memberships
//   GET  /api/my?what=company       every listing the company owns, who posted what, the requests, the counts
//   GET  /api/my?what=listings      the seller dashboard: my listings and who reserved each
//   GET  /api/my?what=reservations  the buyer dashboard: my reservations
//   POST /api/my {action:'role'}                 choose buyer / seller / company (changeable later)
//   POST /api/my {action:'team-add'|'team-remove'}  the company holder manages its team
const db = require('./_db');
const { requireUser } = require('./_auth');
const { wrap, httpErr, enc } = require('./_util');
const { pub } = require('./listings');
const { reconcile } = require('./_pay');
const { ROLES } = require('./_own');

const FIELDS = 'id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,owner:profiles(username)';
const PROFILE = 'pi_uid,username,role,account_role,company_name,created_at';
const MAX_TEAM = 10;

const profileOf = uid => db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=${PROFILE}` }).then(r => r[0] || null);
const pubProfile = p => ({ uid: p.pi_uid, username: p.username || '', role: p.account_role || null, company_name: p.company_name || null });

/* ---------- the account ---------- */
async function meView(user) {
  let p = await profileOf(user.uid);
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
    company = { uid: user.uid, name: p.company_name || '', members: members.length, listings: listings.length };
  }
  return { profile: pubProfile(p), company, memberships };
}

async function setRole(user, b) {
  const role = String(b.account_role || '');
  if (!ROLES.includes(role)) throw httpErr(400, 'invalid role');
  const p = await profileOf(user.uid);
  if (!p) throw httpErr(409, 'profile not created yet');
  const patch = { account_role: role };
  if (role === 'company') {
    const name = String(b.company_name || '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 120) throw httpErr(400, 'company name must be 2-120 characters');
    patch.company_name = name;
  } else if (p.account_role === 'company') {
    // leaving the company role would orphan its listings and its team, so refuse while either exists
    const [ls, mem] = await Promise.all([
      db.rest('GET', 'listings', { query: `company_uid=eq.${enc(user.uid)}&status=neq.deleted&select=id&limit=1` }),
      db.rest('GET', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&select=member_uid&limit=1` })
    ]);
    if (ls.length || mem.length) throw httpErr(400, 'the company still has listings or team members');
  }
  const row = (await db.rest('PATCH', 'profiles', {
    query: `pi_uid=eq.${enc(user.uid)}`,
    body: patch,
    prefer: 'return=representation'
  }))[0];
  return { profile: pubProfile(row) };
}

/* ---------- the company ---------- */
const companyRow = uid => db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,username,account_role,company_name` }).then(r => r[0] || null);

async function companySnapshot(companyUid) {
  const co = await companyRow(companyUid);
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
  return {
    company: { uid: companyUid, name: co.company_name || '', holder: co.username || '' },
    members: members.map(m => ({ uid: m.member_uid, username: who(m.member_uid), role: m.role, joined: m.created_at,
      posted: rows.filter(l => l.posted_by === m.member_uid).length })),
    listings: rows,
    requests: resv.map(r => ({ id: r.id, listing_id: r.listing_id, listing: (rows.find(l => l.id === r.listing_id) || {}).title || '',
      buyer: (r.buyer && r.buyer.username) || '', created_at: r.created_at, status: r.status })),
    counts: {
      listings: rows.length,
      active: rows.filter(l => l.status === 'active').length,
      pending_payment: rows.filter(l => l.status === 'pending_payment').length,
      sold: rows.filter(l => l.status === 'sold').length,
      requests: resv.length,
      team: members.length
    }
  };
}

async function companyView(user) {
  // the holder sees their company; a member sees the company they belong to
  const mine = await companyRow(user.uid);
  let uid = null;
  if (mine && mine.account_role === 'company') uid = user.uid;
  else {
    const m = await db.rest('GET', 'company_members', { query: `member_uid=eq.${enc(user.uid)}&select=company_uid&limit=1` });
    uid = m.length ? m[0].company_uid : null;
  }
  if (!uid) return { company: null, members: [], listings: [], requests: [], counts: { listings: 0, active: 0, pending_payment: 0, sold: 0, requests: 0, team: 0 } };
  return companySnapshot(uid);
}

async function team(user, b) {
  const mine = await companyRow(user.uid);
  if (!mine || mine.account_role !== 'company') throw httpErr(403, 'only a company account can manage its team');
  if (b.action === 'team-add') {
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
    return companySnapshot(user.uid);
  }
  const uid = String(b.uid || '');
  if (!uid) throw httpErr(400, 'who?');
  await db.rest('DELETE', 'company_members', { query: `company_uid=eq.${enc(user.uid)}&member_uid=eq.${enc(uid)}` });
  return companySnapshot(user.uid);
}

/* ---------- the views the dashboards read ---------- */
module.exports = wrap(async (req, res) => {
  if (!db.configured()) throw httpErr(503, 'database not configured');
  const user = await requireUser(req);
  res.setHeader('Cache-Control', 'no-store');
  const what = (req.query && req.query.what) || 'listings';

  if (req.method === 'GET') {
    if (what === 'me') return res.json(await meView(user));
    if (what === 'company') return res.json(await companyView(user));
    await reconcile(user.uid).catch(() => {}); // finish payments whose confirmation was interrupted
    if (what === 'listings') {
      const rows = await db.rest('GET', 'listings', { query: `owner_uid=eq.${enc(user.uid)}&status=neq.deleted&select=${FIELDS}&order=created_at.desc` });
      let resv = [];
      if (rows.length) resv = await db.rest('GET', 'reservations', { query: `listing_id=in.(${rows.map(r => r.id).join(',')})&select=id,listing_id,created_at,buyer:profiles(username)` });
      return res.json({ listings: rows.map(r => ({ ...pub(r), reservations: resv.filter(x => x.listing_id === r.id).map(x => ({ id: x.id, buyer: (x.buyer && x.buyer.username) || '', created_at: x.created_at })) })) });
    }
    if (what === 'reservations') {
      const rows = await db.rest('GET', 'reservations', { query: `buyer_uid=eq.${enc(user.uid)}&select=id,status,created_at,listing:listings(id,title,city,price_pi,photos)&order=created_at.desc` });
      return res.json({ reservations: rows });
    }
    throw httpErr(400, 'unknown view');
  }

  if (req.method === 'POST') {
    const action = String((req.body || {}).action || '');
    if (action === 'role') return res.json(await setRole(user, req.body || {}));
    if (action === 'team-add' || action === 'team-remove') return res.json(await team(user, req.body || {}));
    throw httpErr(400, 'unknown action');
  }

  throw httpErr(405, 'method not allowed');
});
