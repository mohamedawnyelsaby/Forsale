// Adds the company verification columns, the admin audit table and the company-name uniqueness rule.
//
//   DATABASE_URL='postgres://...' node scripts/migrate-company-verified.js
//
// Idempotent: it can be run twice and the second run changes nothing. The one thing it may change in data is
// duplicate company names, because a unique index cannot be created while they exist. Those renames are
// deterministic (oldest keeps the name, the rest get " (2)", " (3)" in created_at order) and every one of them
// is printed. Nothing else is touched.
const db = require('../api/_db');

const DDL = [
  `alter table profiles add column if not exists company_verified boolean not null default false`,
  `alter table profiles add column if not exists company_verified_at timestamptz`,
  `alter table profiles add column if not exists company_verified_by text`,
  `alter table profiles add column if not exists company_verified_note text`,
  `alter table profiles drop constraint if exists profiles_company_verified_note_check`,
  `alter table profiles add constraint profiles_company_verified_note_check
     check (company_verified_note is null or char_length(company_verified_note) <= 500)`,
  // The badge may only exist where it can be true: a company account, with the date it was granted.
  // coalesce matters: with account_role null the comparison is null, and a CHECK only fails on false, so the
  // plain "account_role = 'company'" would let a personal account carry the badge.
  `alter table profiles drop constraint if exists profiles_company_verified_check`,
  `alter table profiles add constraint profiles_company_verified_check check (
     (company_verified = false and company_verified_at is null)
     or (company_verified = true and coalesce(account_role, '') = 'company' and company_verified_at is not null))`,
  `create table if not exists admin_audit (
     id uuid primary key default gen_random_uuid(),
     admin_uid text not null,
     action text not null,
     target text,
     note text,
     created_at timestamptz not null default now()
   )`,
  // Append-only: an audit trail that can be edited or deleted is not an audit trail.
  `create or replace function admin_audit_immutable() returns trigger language plpgsql as $fn$
     begin raise exception 'admin_audit is append-only'; end $fn$`,
  `drop trigger if exists admin_audit_no_change on admin_audit`,
  `create trigger admin_audit_no_change before update or delete on admin_audit
     for each row execute function admin_audit_immutable()`,
  // The application role may attempt an audit write; the trigger, not a missing privilege, is what stops an edit.
  `do $g$ begin
     if exists (select 1 from pg_roles where rolname = 'forsale_app') then
       grant select, insert, update, delete on admin_audit to forsale_app;
     end if;
   end $g$`
];

const UNIQUE = `create unique index if not exists profiles_company_name_unique
  on profiles (lower(btrim(company_name)))
  where account_role = 'company' and company_name is not null`;

async function dedupe() {
  const rows = await db.raw(`select pi_uid, company_name, created_at from profiles
    where account_role = 'company' and company_name is not null
    order by created_at asc nulls last, pi_uid asc`);
  const seen = new Map(); // lower(trim(name)) -> { taken:Set(lower), keep:uid }
  const changes = [];
  for (const r of rows) {
    const key = String(r.company_name).trim().toLowerCase();
    let group = seen.get(key);
    if (!group) { seen.set(key, { taken: new Set([key]), keep: r.pi_uid }); continue; }
    // a later row with the same name: find the first free " (n)" suffix
    const base = String(r.company_name).trim().replace(/\s*\(\d+\)$/, '');
    let n = 2, next = `${base} (${n})`;
    while (group.taken.has(next.trim().toLowerCase())) { n += 1; next = `${base} (${n})`; }
    group.taken.add(next.trim().toLowerCase());
    changes.push({ uid: r.pi_uid, from: r.company_name, to: next });
  }
  for (const c of changes) {
    await db.raw(`update profiles set company_name = $1 where pi_uid = $2`, [c.to, c.uid]);
    console.log(`renamed ${c.uid}: "${c.from}" -> "${c.to}"`);
  }
  return changes.length;
}

(async () => {
  if (!db.configured()) { console.error('DATABASE_URL is not set'); process.exit(1); }
  for (const sql of DDL) await db.raw(sql);
  const renamed = await dedupe();
  await db.raw(UNIQUE);
  const [cols] = await db.raw(`select count(*)::int as n from information_schema.columns
    where table_name = 'profiles' and column_name like 'company_verified%'`);
  console.log(`columns present: ${cols.n}/4, duplicate names renamed: ${renamed}, unique index ensured`);
  process.exit(0);
})().catch(e => { console.error('migration failed:', e.message); process.exit(1); });
