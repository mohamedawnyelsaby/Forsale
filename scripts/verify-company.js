#!/usr/bin/env node
// Verify (or unverify) a company from a terminal, for the days before the admin console is open.
//
//   DATABASE_URL=... node scripts/verify-company.js --uid <pi uid> --note "documents reviewed, file 12" [--unverify]
//
// It is the owner's own tool: it acts with the database credentials it is given, records the same audit row the
// admin action does, and prints only what changed. No secret is ever printed.
const db = require('../api/_db');
const { setVerified } = require('../api/_my_admin');

const args = process.argv.slice(2);
const get = k => { const i = args.indexOf('--' + k); return i === -1 ? null : (args[i + 1] || ''); };
const uid = get('uid');
const why = get('note');
const unverify = args.includes('--unverify');

(async () => {
  if (!db.configured()) { console.error('DATABASE_URL is not set'); process.exit(2); }
  if (!uid || !why) { console.error('usage: node scripts/verify-company.js --uid <uid> --note "<5-500 chars>" [--unverify]'); process.exit(2); }
  try {
    const r = await setVerified(db, { uid: 'cli-owner' }, uid, why, !unverify);
    console.log(`${r.action}: ${r.company.name || r.company.username || uid} (${r.company.uid})`);
    if (r.company.verified_at) console.log(`verified at: ${r.company.verified_at}`);
  } catch (e) {
    console.error('failed:', e.message);
    process.exit(1);
  }
})();
