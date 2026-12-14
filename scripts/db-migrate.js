#!/usr/bin/env node
// Apply db/schema.sql to a real database, then read back what is actually there.
//
//   MIGRATE_DATABASE_URL='postgres://...' npm run db:migrate     (the OWNER connection)
//
// The application role cannot run DDL: it is not the owner of these tables, by design. So this script reads
// MIGRATE_DATABASE_URL and falls back to DATABASE_URL, and it says plainly what to do when the URL it was given
// is the app's.
//
// The whole file goes to Postgres as one script, so `do $$ ... $$` blocks, dollar quoting and semicolons inside a
// block are parsed by the server, not by a web editor that splits on ';' (which is how two migrations were wrongly
// believed to have applied). Notices raised by the file are printed. Afterwards it reads the catalog back and prints
// what it found, so the answer comes from the database and not from the script's own optimism.
//
// It is additive and idempotent by construction: db/schema.sql only creates what is missing and widens what is
// there. Running it twice is the expected way to prove that.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const url = String(process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL || '').trim();
const usingAppRole = !process.env.MIGRATE_DATABASE_URL;
if (!url) { console.error('MIGRATE_DATABASE_URL (or DATABASE_URL) is not set'); process.exit(2); }

const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');

const CHECKS = [
  ['tables', `select table_name from information_schema.tables where table_schema='public'
              and table_name in ('profiles','listings','payments','reservations','reports','company_members',
                                 'admin_audit','rate_hits','messages','reservation_reads') order by 1`],
  ['columns', `select table_name || '.' || column_name as c from information_schema.columns where table_schema='public'
               and ((table_name='profiles' and column_name like 'company_verified%')
                 or (table_name='reservations' and column_name in ('expires_at','resolved_at'))
                 or (table_name='payments' and column_name = 'refund_note')) order by 1`],
  ['indexes', `select indexname from pg_indexes where schemaname='public'
               and indexname in ('profiles_company_name_unique','reservations_one_live_per_listing','messages_thread') order by 1`],
  ['triggers', `select distinct trigger_name from information_schema.triggers where trigger_name='admin_audit_no_change'`],
  ['grants', `select distinct table_name from information_schema.role_table_grants
              where grantee='forsale_app' and table_name in ('admin_audit','rate_hits','messages','reservation_reads') order by 1`]
];

(async () => {
  const client = new Client({
    connectionString: url,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }
  });
  client.on('notice', n => console.log('[notice]', n.message));
  await client.connect();
  try {
    await client.query(sql);
    console.log('applied db/schema.sql');
  } catch (e) {
    if (/permission denied for schema public|must be owner/i.test(e.message)) {
      console.error('migration failed:', e.message);
      console.error(usingAppRole
        ? 'That URL is the application role, which does not own these tables. Set MIGRATE_DATABASE_URL to the owner connection and run again.'
        : 'The connection given cannot change this schema. Use the owner connection for migrations.');
      process.exitCode = 1;
      return;
    }
    console.error('migration failed:', e.message);
    if (e.position) console.error('at character', e.position);
    process.exitCode = 1;
    return;
  } finally {
    // read back whatever happened, even after a failure: the state is the point, not the script's exit code
    try {
      for (const [label, q] of CHECKS) {
        const r = await client.query(q);
        const key = Object.keys(r.rows[0] || {})[0] || '?';
        const values = r.rows.map(row => row[key]);
        console.log(`${label}: ${values.length ? values.join(', ') : 'NONE'}`);
      }
    } catch (e) {
      console.error('read-back failed:', e.message);
    }
    await client.end();
  }
})();
