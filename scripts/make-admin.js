#!/usr/bin/env node
// Give an account the admin role, or take it away, from a terminal.
//
//   node scripts/make-admin.js grant  <username|pi_uid> --yes
//   node scripts/make-admin.js revoke <username|pi_uid> --yes
//
// The role lives on profiles.role, and every admin route re-reads it per request, so the change takes effect on the
// next call with no deploy. It is the owner's own tool: it acts with the database credentials it is given, it prints
// what changed and nothing else, and it writes an admin_audit row so the grant is in the record with everything else.
//
// It refuses: without --yes (a grant is a deliberate act, not a typo), a profile that does not exist (the person must
// sign in to the app once first, because the role is attached to their Pi uid), and a demo account.
const { DEMO_UIDS } = require('../api/_own');

const usage = () => 'usage: node scripts/make-admin.js grant|revoke <username|pi_uid> --yes';

async function run({ action, who, db }) {
  const out = [];
  const say = line => { out.push(line); };
  if (!['grant', 'revoke'].includes(String(action))) return { code: 2, out: [usage()] };
  if (!who) return { code: 2, out: [usage()] };
  if (!db || (db.configured && !db.configured())) return { code: 2, out: ['DATABASE_URL is not set. Nothing to do.'] };

  const enc = encodeURIComponent;
  const sel = 'select=pi_uid,username,role';
  let rows = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(who)}&${sel}` });
  if (!rows || !rows.length) rows = await db.rest('GET', 'profiles', { query: `username=eq.${enc(who)}&${sel}` });
  if (!rows || !rows.length) {
    return { code: 1, out: [`no profile for "${who}". That account has to sign in to the app once before it can hold a role.`] };
  }
  const p = rows[0];
  if (DEMO_UIDS.includes(p.pi_uid)) return { code: 1, out: [`"${p.username}" is a demo account (${p.pi_uid}); a demo account cannot be an admin.`] };

  const before = p.role || '(none)';
  const after = action === 'grant' ? 'admin' : null;
  const afterLabel = after || '(none)';
  if ((p.role || null) === after) {
    say(`${p.username} (${p.pi_uid}): role is already ${afterLabel}, nothing changed`);
    return { code: 0, out };
  }

  await db.rest('PATCH', 'profiles', { query: `pi_uid=eq.${enc(p.pi_uid)}`, body: { role: after } });
  await db.rest('POST', 'admin_audit', {
    body: {
      admin_uid: 'cli',
      action: action === 'grant' ? 'admin-grant' : 'admin-revoke',
      target: p.pi_uid,
      note: `${action} via scripts/make-admin.js`
    }
  });
  say(`${p.username} (${p.pi_uid}): role ${before} -> ${afterLabel}`);
  say('an admin_audit row records this change');
  return { code: 0, out };
}

module.exports = { run };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const yes = argv.includes('--yes');
  const positional = argv.filter(a => !a.startsWith('--'));
  if (!yes) {
    console.error('refusing: this changes who can administer the site. Add --yes when you mean it.');
    console.error(usage());
    process.exit(2);
  }
  const db = require('../api/_db');
  run({ action: positional[0], who: positional[1], db })
    .then(r => { for (const line of r.out) (r.code ? console.error : console.log)(line); process.exit(r.code); })
    .catch(e => { console.error('make-admin failed:', e.message); process.exit(1); });
}
