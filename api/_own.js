// Who may change a listing. One rule, in one place, so the UI can never be the thing that decides it.
//
// A listing belongs to the person who posted it (owner_uid) and, when it was posted for a company, to that
// company (company_uid). It can be edited or taken down by the person who posted it, or by a member of the
// company that owns it. Nobody else: not another member of another company, not an admin through this route.
const { enc } = require('./_util');

const ROLES = ['buyer', 'seller', 'company'];

// The fixture accounts the preview demo writes. Their rows never belong in anything a visitor can see, whatever
// their status, so the public listing queries exclude them at the query level rather than trusting a status.
const DEMO_UIDS = ['demo_buyer', 'demo_seller', 'demo_company', 'demo_agent'];
const NOT_DEMO = `owner_uid=not.in.(${DEMO_UIDS.join(',')})`;

// isCompanyMember must be the answer for THIS listing's company_uid, not "member of some company".
function canManage(user, listing, isCompanyMember) {
  if (!user || !listing) return false;
  // A listing posted for a company belongs to the company, not to whoever happened to post it: when a member
  // leaves the team, their old listings stay with the company and they lose control of them. Posting it was
  // never the thing that granted control - being the company, or being on its team today, is.
  if (listing.company_uid) return Boolean(isCompanyMember) || String(listing.company_uid) === String(user.uid);
  return String(listing.owner_uid) === String(user.uid);
}

// The company a person posts for, if any: their own company when they hold the company role, otherwise the
// company they are a member of. Never inferred from a name, an email or a claim in the request body.
async function companyOf(db, uid) {
  const p = (await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=pi_uid,account_role` }))[0];
  if (p && p.account_role === 'company') return String(uid);
  // Ordered explicitly: a person on two teams must always resolve to the same company, not to whichever row
  // the database happened to return. Oldest membership first, then by company id, so the rule is readable.
  const m = await db.rest('GET', 'company_members', {
    query: `member_uid=eq.${enc(uid)}&select=company_uid&order=created_at.asc,company_uid.asc&limit=1`
  });
  return m.length ? String(m[0].company_uid) : null;
}

const isMember = async (db, companyUid, uid) => {
  if (!companyUid) return false;
  const rows = await db.rest('GET', 'company_members', {
    query: `company_uid=eq.${enc(companyUid)}&member_uid=eq.${enc(uid)}&select=member_uid&limit=1`
  });
  return rows.length > 0;
};

module.exports = { ROLES, DEMO_UIDS, NOT_DEMO, canManage, companyOf, isMember };
