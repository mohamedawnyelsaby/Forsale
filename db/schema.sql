-- Forsale database, for plain Postgres (Neon). Idempotent: run it whole, run it again, nothing breaks and
-- nothing is dropped. Every statement either creates what is missing or widens what is there.
--
--   Neon console -> SQL Editor -> paste this file -> Run
--
-- All access goes through the Forsale API, which connects as its own role (forsale_app). That role is not the
-- table owner, so it cannot run DDL: migrations are applied by hand from the console, and the app degrades
-- safely until each one has been applied.
--
-- The statements that only make sense on Supabase (row level security, the storage bucket row) live in
-- db/supabase-optional.sql and are not part of this file.
--
-- One caveat about the Neon SQL editor: it splits a script on semicolons, which breaks a `do $$ ... $$` block. This
-- file keeps its single such block at the very end, and the rest of it runs cleanly either way. To apply the block,
-- select it on its own and run it, or run the whole file with psql.

create table if not exists profiles (
  pi_uid     text primary key,
  username   text,
  role       text not null default 'user' check (role in ('user','agent','admin')),
  created_at timestamptz not null default now(),
  last_seen  timestamptz
);

create table if not exists listings (
  id          uuid primary key default gen_random_uuid(),
  owner_uid   text not null references profiles(pi_uid),
  title       text not null check (char_length(title) between 3 and 80),
  city        text not null check (char_length(city) between 2 and 80),
  type        text not null check (type in ('apt','villa','com','land')),
  price_pi    numeric not null check (price_pi > 0 and price_pi <= 1000000000),
  beds        int not null default 0 check (beds between 0 and 50),
  baths       int not null default 0 check (baths between 0 and 50),
  area        numeric not null default 0 check (area >= 0 and area <= 10000000),
  description text not null default '' check (char_length(description) <= 2000),
  amenities   text[] not null default '{}',
  photos      text[] not null default '{}',
  status      text not null default 'pending_payment'
              check (status in ('pending_payment','active','hidden','sold','deleted','flagged')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists listings_status_created on listings (status, created_at desc);
create index if not exists listings_owner on listings (owner_uid);

create table if not exists payments (
  pi_payment_id text primary key,
  uid           text not null,
  kind          text not null check (kind in ('listing_fee','reservation')),
  listing_ref   text,                                   -- listing uuid
  amount        numeric not null,
  status        text not null default 'approved' check (status in ('approved','completed','cancelled','unapplied')),
  txid          text,
  note          text,                                   -- why an 'unapplied' payment needs a human: Pi took the money, the effect did not land
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);
-- Existing databases: add the note column. The status check is NOT re-declared here any more: this pair used to
-- drop it and re-add the four-value version, and the wider one below adds 'refund_due' and 'refunded'. On any
-- database that had ever owed a refund, re-running this file failed at this line with "check constraint
-- payments_status_check is violated by some row", so the migration could not be run twice - which is what this
-- file's header promises. The one definition below is the only one.
alter table payments add column if not exists note text;

create table if not exists reservations (
  id         uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings(id),
  buyer_uid  text not null references profiles(pi_uid),
  payment_id text not null references payments(pi_payment_id),
  status     text not null default 'paid' check (status in ('paid','cancelled','refunded')),
  created_at timestamptz not null default now(),
  unique (listing_id, buyer_uid)
);

-- Reports of listings by users. 3 different established reporters flag a listing (an account younger than 7 days
-- can report but does not count): it leaves the public list, and only the owner decides what happens next, by
-- setting status back to 'active' or leaving it 'flagged'.
create table if not exists reports (
  id           uuid primary key default gen_random_uuid(),
  listing_id   uuid not null references listings(id) on delete cascade,
  reporter_uid text not null,
  reason       text not null check (reason in ('spam','scam','wrong_info','offensive','other')),
  note         text not null default '' check (char_length(note) <= 500),
  created_at   timestamptz not null default now(),
  unique (listing_id, reporter_uid)
);
create index if not exists reports_listing on reports (listing_id);

/* ---------- Roles: buyer / seller / company (added with the three dashboards) ----------
   profiles.role stays what it always was (the platform role: user, agent, admin). A person's own choice of how
   they use Forsale lives in account_role, so an admin is still an admin whatever they picked. null means they
   have not chosen yet: the app asks once, right after the first Pi sign-in.
   A company is a profile with account_role = 'company'; company_members is its team, and a listing carries the
   company uid in company_uid. A company is an account that lists properties under one name. Its badge
   (company_verified) is granted and revoked by the owner of the platform, never chosen by the account itself, and
   it means "the company's documents were reviewed on this date", not a guarantee of anything. */
alter table profiles add column if not exists account_role text;
alter table profiles add column if not exists company_name text;
alter table profiles drop constraint if exists profiles_account_role_check;
alter table profiles add constraint profiles_account_role_check
  check (account_role is null or account_role in ('buyer','seller','company'));
alter table profiles drop constraint if exists profiles_company_name_check;
alter table profiles add constraint profiles_company_name_check
  check (company_name is null or char_length(company_name) between 2 and 120);

create table if not exists company_members (
  company_uid text not null references profiles(pi_uid),
  member_uid  text not null references profiles(pi_uid),
  role        text not null default 'member' check (role in ('owner','member')),
  created_at  timestamptz not null default now(),
  primary key (company_uid, member_uid)
);
create index if not exists company_members_member on company_members (member_uid);

-- posted_by is the person who created the listing (a member of the company, or the owner themselves).
-- No foreign keys on purpose: two references from listings to profiles would make the owner embed ambiguous.
alter table listings add column if not exists posted_by text;
alter table listings add column if not exists company_uid text;
create index if not exists listings_company on listings (company_uid);

-- Company verification. The badge exists only for company accounts, only with the date it was granted, and
-- only with a note short enough to be a sentence. coalesce is load-bearing: with account_role null the plain
-- comparison is null, and a CHECK constraint only fails on false, so it would let a personal account through.
alter table profiles add column if not exists company_verified boolean not null default false;
alter table profiles add column if not exists company_verified_at timestamptz;
alter table profiles add column if not exists company_verified_by text;
alter table profiles add column if not exists company_verified_note text;
alter table profiles drop constraint if exists profiles_company_verified_note_check;
alter table profiles add constraint profiles_company_verified_note_check
  check (company_verified_note is null or char_length(company_verified_note) <= 500);
alter table profiles drop constraint if exists profiles_company_verified_check;
alter table profiles add constraint profiles_company_verified_check check (
  (company_verified = false and company_verified_at is null)
  or (company_verified = true and coalesce(account_role, '') = 'company' and company_verified_at is not null));

-- One company name per platform, ignoring case and surrounding spaces.
create unique index if not exists profiles_company_name_unique
  on profiles (lower(btrim(company_name)))
  where account_role = 'company' and company_name is not null;

-- Who granted or revoked what, and when. Append-only: an audit trail that can be edited is not one.
create table if not exists admin_audit (
  id uuid primary key default gen_random_uuid(),
  admin_uid text not null,
  action text not null,
  target text,
  note text,
  created_at timestamptz not null default now()
);
create or replace function admin_audit_immutable() returns trigger language plpgsql as $fn$
  begin raise exception 'admin_audit is append-only'; end $fn$;
drop trigger if exists admin_audit_no_change on admin_audit;
create trigger admin_audit_no_change before update or delete on admin_audit
  for each row execute function admin_audit_immutable();

-- Reservation lifecycle (SPEC B T1). A paid reservation locks the listing for RESERVATION_DAYS; exactly one
-- reservation may be live for a listing at a time, and "live" means paid or confirmed, not just paid: the moment
-- a reservation becomes confirmed it must still hold the listing, or a second payment could start.
alter table listings drop constraint if exists listings_status_check;
alter table listings add constraint listings_status_check
  check (status in ('pending_payment','active','reserved','hidden','sold','deleted','flagged'));

alter table reservations add column if not exists expires_at timestamptz;
alter table reservations add column if not exists resolved_at timestamptz;
alter table reservations drop constraint if exists reservations_status_check;
alter table reservations add constraint reservations_status_check
  check (status in ('paid','confirmed','cancelled','expired','refunded'));
-- ---------- One-time clean-up: run this block on its own ----------
-- A database that predates this rule may already hold two live reservations for one listing, which would stop the
-- unique index below from being created. Nothing is deleted: the oldest reservation keeps the listing and the
-- others are marked expired so a human can refund them. Deterministic: oldest by created_at, ties broken by id.
-- It prints what it did, and on a database with nothing to fix it prints that instead, so running this file twice
-- is provably a no-op the second time.
do $$
declare changed int;
begin
  update reservations r set status = 'expired', resolved_at = coalesce(r.resolved_at, now())
   where r.status in ('paid','confirmed')
     and exists (
       select 1 from reservations o
        where o.listing_id = r.listing_id and o.status in ('paid','confirmed')
          and (o.created_at, o.id) < (r.created_at, r.id)
     );
  get diagnostics changed = row_count;
  if changed > 0 then
    raise notice 'reservations: % duplicate live reservation(s) marked expired so the one-live index could be created; refund them by hand', changed;
  else
    raise notice 'reservations: no duplicate live reservations, nothing changed';
  end if;
end $$;

create unique index if not exists reservations_one_live_per_listing
  on reservations (listing_id) where status in ('paid','confirmed');

alter table payments add column if not exists refund_note text;
-- When the payment entered the state it is in, where the code writes it. created_at is when the ledger row was made at
-- approve time, and a reservation payment is already seven days old when its refund becomes due - so an age check
-- against created_at fired seconds after every ordinary expiry. coalesce(status_at, created_at) keeps a database
-- without the column working.
alter table payments add column if not exists status_at timestamptz;
alter table payments drop constraint if exists payments_status_check;
alter table payments add constraint payments_status_check
  check (status in ('approved','completed','cancelled','unapplied','refund_due','refunded'));

-- Messaging between a buyer and the people who manage the listing, one thread per reservation (SPEC B T3).
-- A message is plain text, never markup: the client escapes it on the way out, and nothing here stores HTML.
create table if not exists messages (
  id             uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references reservations(id) on delete cascade,
  sender_uid     text not null,
  body           text not null check (char_length(body) between 1 and 1000),
  created_at     timestamptz not null default now()
);
create index if not exists messages_thread on messages (reservation_id, created_at);

-- Where each participant has read up to, so an unread count is a comparison and not a second query per thread.
create table if not exists reservation_reads (
  reservation_id uuid not null references reservations(id) on delete cascade,
  uid            text not null,
  last_read_at   timestamptz not null default now(),
  primary key (reservation_id, uid)
);

-- The shared rate limiter (api/_limit.js). One row per key per window, bumped by an atomic upsert, so the limit
-- holds across serverless instances instead of resetting with each one.
create table if not exists rate_hits (
  key text not null,
  bucket timestamptz not null,
  n int not null default 0,
  primary key (key, bucket)
);

/* ---------- Search (SPEC B T5) ----------
   The public list filters by city, type, price, beds and a text term, and pages through the result with a keyset
   cursor instead of an offset. Two things make that fast without a full scan:

   search_tsv is a generated column, so it is computed once on write and never by the reader, and the query plans
   against an index. 'simple' is deliberate: the site is bilingual and a language-specific stemmer would quietly
   mis-handle half the rows (Arabic titles under an English config). Trigrams on city and title cover the prefix
   and typo-ish case that full-text does not, which is how a search box is actually used.

   The two composite indexes match the two sort orders: price ascending and descending both read the same
   (status, price_pi) index, newest reads listings_status_created from above. Idempotent throughout.

   pg_trgm is what makes the two trigram indexes below possible. `city ilike '%...%'` cannot be answered by a btree
   (the leading wildcard defeats it), so without them the city filter reads the whole table; the same goes for a
   title match. It is a contrib extension, so a server built without contrib cannot apply this file: see the
   local-database note in the README.
*/
create extension if not exists pg_trgm;
alter table listings
  add column if not exists search_tsv tsvector
  generated always as (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(city, '') || ' ' || coalesce(description, ''))) stored;
create index if not exists listings_search_tsv on listings using gin (search_tsv);
create index if not exists listings_city_trgm on listings using gin (city gin_trgm_ops);
create index if not exists listings_title_trgm on listings using gin (title gin_trgm_ops);
create index if not exists listings_status_price on listings (status, price_pi, id);
create index if not exists listings_status_type_city on listings (status, type, city);

/* ---------- Account deletion (SPEC B T9) ----------
   deleted_at marks an account that asked to be removed. The row stays, because payments point at it and money needs a
   trail, but everything that identifies the person is gone: username and company_name are nulled, listings are
   marked deleted, memberships removed, messages replaced with a tombstone. A deleted account cannot sign in again:
   every request checks this column. Nothing here has a retention period of its own - how long the anonymised ledger
   stays is a decision, not an implementation detail, and it is recorded in the privacy page as such.
*/
alter table profiles add column if not exists deleted_at timestamptz;
create index if not exists profiles_deleted on profiles (deleted_at) where deleted_at is not null;

/* ---------- Photo hashes (SPEC B T7) ----------
   The sha256 of the normalized image, recorded on every upload. The same photo under a different account is a
   signal for a human, never an automatic refusal: the upload still succeeds and the listing it ends up on is
   flagged needs_review, which only an admin clears. The primary key is (hash, owner_uid) so one account uploading
   its own photo twice is a no-op rather than a second row.
*/
create table if not exists photo_hashes (
  hash       text not null,
  owner_uid  text not null,
  listing_id uuid,
  created_at timestamptz not null default now(),
  primary key (hash, owner_uid)
);
create index if not exists photo_hashes_hash on photo_hashes (hash);
-- The object key of the stored full image, so a listing save can ask "were any of these photos seen under another
-- account" without the browser telling it: the mapping from photo URL to row is ours, not the caller's.
alter table photo_hashes add column if not exists path text;
create index if not exists photo_hashes_path on photo_hashes (path);
create index if not exists photo_hashes_listing on photo_hashes (listing_id);

-- A listing whose photos were seen under another account waits for an admin. Default false: nothing is flagged
-- unless something actually looked wrong, and a listing that predates this column is not retro-flagged.
alter table listings add column if not exists needs_review boolean not null default false;
create index if not exists listings_needs_review on listings (needs_review) where needs_review;

/* ---------- Cached answers (SPEC B T8) ----------
   Marwan answers the same question more than once, and a cached answer costs nothing. The key is a sha256 of the
   language and the normalized question, so Arabic and English are separate entries and the same words in the same
   language hit. Only stateless questions are cached: a question about a listing, or one following a conversation,
   never lands here. The row is dropped after six hours by the code that reads it, and by the daily job.
*/
create table if not exists ai_cache (
  key        text primary key,
  lang       text not null,
  answer     text not null,
  created_at timestamptz not null default now()
);
create index if not exists ai_cache_created on ai_cache (created_at desc);

-- Saved searches (T11). The filters are the T5 whitelist, validated in api/_my_alerts.js before they get here, and
-- stored as jsonb so the count can reuse the same predicate builder the search page uses. last_seen_at is what
-- turns a count back to zero: nothing is pushed, the page reads how many live listings appeared since it was set.
create table if not exists saved_searches (
  id           uuid primary key default gen_random_uuid(),
  uid          text not null,
  filters      jsonb not null check (jsonb_typeof(filters) = 'object'),
  label        text check (label is null or char_length(label) between 1 and 60),
  last_seen_at timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
create index if not exists saved_searches_uid on saved_searches (uid, created_at desc);

-- Funnel events (T12). Counts, not people: only the eight allowlisted names arrive (api/_events.js refuses
-- anything else), no IP or user agent is stored, and the account is an HMAC of its uid under the session secret, so
-- the rows can be counted together and cannot be read back to a person. day is the UTC day the event was recorded.
create table if not exists events (
  id         uuid primary key default gen_random_uuid(),
  day        date not null default ((now() at time zone 'utc')::date),
  name       text not null,
  listing_id uuid,
  uid_hash   text,
  created_at timestamptz not null default now()
);
create index if not exists events_day_name on events (day, name);

/* ---------- Map point: listings.lat and listings.lng ----------
A listing may carry one point. Both columns are set or both are null, each inside the world. The public API shows
a visitor the point rounded to three decimals; the stored value is precise and only the owner sees it.
These columns were first applied to the running databases by hand, so this block makes a fresh database match
them. It is safe on a database that already has them, whatever the original constraints and index were called:
each rule is added only when the table carries no equivalent CHECK already, and the index only when no index on
the table already covers lat. Nothing is dropped and no data is touched.
*/
alter table listings add column if not exists lat numeric(9,6);
alter table listings add column if not exists lng numeric(9,6);

do $$
begin
  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'listings'::regclass and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ~* '\mlat\M' and pg_get_constraintdef(c.oid) !~* '\mlng\M'
       and pg_get_constraintdef(c.oid) ~ '90'
  ) then
    alter table listings add constraint listings_lat_range check (lat is null or lat between -90 and 90);
  end if;

  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'listings'::regclass and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ~* '\mlng\M' and pg_get_constraintdef(c.oid) !~* '\mlat\M'
       and pg_get_constraintdef(c.oid) ~ '180'
  ) then
    alter table listings add constraint listings_lng_range check (lng is null or lng between -180 and 180);
  end if;

  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'listings'::regclass and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ~* '\mlat\M' and pg_get_constraintdef(c.oid) ~* '\mlng\M'
  ) then
    alter table listings add constraint listings_point_pair check ((lat is null) = (lng is null));
  end if;

  if not exists (
    select 1 from pg_indexes
     where schemaname = current_schema() and tablename = 'listings' and indexdef ~* '\mlat\M'
  ) then
    create index listings_point on listings (lat, lng) where lat is not null;
  end if;
end $$;

-- Match the coarse coordinates used by public map and saved-search queries.
create index if not exists listings_public_point
  on listings (round(lat::numeric, 3), round(lng::numeric, 3)) where lat is not null;

/* ---------- The application role ----------
   The app connects as its own role, which is NOT the owner of these tables and therefore cannot change this
   schema. It needs the grants below to read and write, and it needs them again after every new table is added
   here: a table created above without them looks fine in the console and fails in the app. Run this block with
   the rest of the file. Replace forsale_app if the role has another name.

   Deliberately not granted: nothing extra on admin_audit (a trigger already refuses UPDATE and DELETE), and no
   ownership anywhere.
*/
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'forsale_app') then
    grant usage on schema public to forsale_app;
    grant select, insert, update, delete on all tables in schema public to forsale_app;
    grant usage, select on all sequences in schema public to forsale_app;
  end if;
end $$;


/* ---------- This run: the payer's address, the proof of a refund, and account suspension ----------

   payer_address is the address that actually paid, read from Pi's own payment record (PaymentDTO.from_address)
   after the server has verified the payment - never from the browser. It exists so a refund can be sent by hand:
   Pi has no automatic refund path for this app, so the owner needs somewhere to send the Pi back to. A missing
   address is null and never blocks a payment; a shape check keeps anything that is not a Pi/Stellar account out
   of the column. The address is stored only for user-to-app payments.

   refund_txid is the transaction id of the refund the owner sent from their own wallet. It is the proof that the
   money went back, and the ledger row is what changes when it does.

   The three suspension columns are one decision recorded in three parts, so they are all set or all null: a
   suspended_at with no note would be an account nobody can explain, and a note with no date is not a decision.
*/
alter table payments add column if not exists payer_address text;
alter table payments drop constraint if exists payments_payer_address_shape;
alter table payments add constraint payments_payer_address_shape
  check (payer_address is null or payer_address ~ '^G[A-Z2-7]{55}$');

alter table payments add column if not exists refund_txid text;
alter table payments drop constraint if exists payments_refund_txid_shape;
alter table payments add constraint payments_refund_txid_shape
  check (refund_txid is null or refund_txid ~ '^[0-9a-f]{64}$');

alter table profiles add column if not exists suspended_at timestamptz;
alter table profiles add column if not exists suspended_by text;
alter table profiles add column if not exists suspended_note text;

alter table profiles drop constraint if exists profiles_suspended_note_check;
alter table profiles add constraint profiles_suspended_note_check
  check (suspended_note is null or char_length(suspended_note) <= 500);

alter table profiles drop constraint if exists profiles_suspended_all_or_nothing;
alter table profiles add constraint profiles_suspended_all_or_nothing check (
  (suspended_at is null and suspended_by is null and suspended_note is null)
  or (suspended_at is not null and suspended_by is not null and suspended_note is not null));

create index if not exists profiles_suspended on profiles (suspended_at) where suspended_at is not null;

-- When the refund was sent, so the buyer's own page can say "refund sent" with a date rather than only that a
-- refund is owed. Set by the same audited action that marks the payment refunded.
alter table payments add column if not exists refunded_at timestamptz;

-- A heartbeat per job. Vercel's Hobby cron runs once a day and a stopped cron looks exactly like a quiet one from
-- outside, so each run writes when it last finished, how much it handled, and the error of the last run that failed.
-- Additive and idempotent: a database without this table still runs every job, and /api/health says the heartbeat is
-- unavailable rather than pretending the jobs are fine.
create table if not exists job_runs (
  job           text primary key,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz,
  last_count    int
);

-- Re-reservation (P0-5, the owner's one authorised non-additive change). The table-level unique (listing_id,
-- buyer_uid) made a buyer whose hold expired or was released unable to reserve that home again - and if applyEffects
-- ever received such a payment it marked the listing reserved while the insert conflicted, leaving a home held with no
-- live reservation. The constraint is found through the catalog rather than named, because an unnamed table
-- constraint's generated name is not something to guess, and the block is a no-op once it is gone.
-- reservations_one_live_per_listing stays: one live hold per listing is still the rule.
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'reservations'::regclass
       and con.contype = 'u'
       and (select array_agg(att.attname::text order by att.attname::text)
              from unnest(con.conkey) as k(attnum)
              join pg_attribute att on att.attrelid = con.conrelid and att.attnum = k.attnum)
           = array['buyer_uid','listing_id']
  loop
    execute format('alter table reservations drop constraint %I', c.conname);
    raise notice 'dropped the table-level unique constraint % on reservations(listing_id, buyer_uid)', c.conname;
  end loop;
end $$;

-- T1: every job run, append-only. A single row per job (job_runs, P0-3) could not answer "has the cron run today?",
-- because an opportunistic run from a page load overwrote the same row and made a dead cron look alive. Staleness is
-- computed from THIS table at read time: the last clean run with source 'cron', against the job's expected schedule.
-- Append-only, additive, and pruned by nothing yet - the rows are tiny and a year of daily runs is four rows a day.
create table if not exists job_run_log (
  id      bigserial primary key,
  job     text not null,
  ran_at  timestamptz not null default now(),
  source  text not null check (source in ('cron', 'lazy')),
  ok      boolean not null,
  count   int,
  error   text
);
create index if not exists job_run_log_job_source_ran_at on job_run_log (job, source, ran_at desc);

-- The beacon's own heartbeat: when a page last asked and got an answer. Its own table, not a row in job_run_log, because
-- the log's whole value is that its rows are job executions - and because staleness reads that table, so a beacon row
-- there would be one filter away from being mistaken for a run. Written at most once per window by one statement.
create table if not exists beacon_runs (
  id      bigserial primary key,
  ran_at  timestamptz not null default now()
);
create index if not exists beacon_runs_ran_at on beacon_runs (ran_at desc);

-- T2: one row per thing that is wrong, not one row per time it was noticed. The unique key is what makes a repeat a
-- counter bump instead of a second incident, and it is what makes the ack/resolve transitions unambiguous.
-- state: open -> acknowledged (a human has seen it) -> resolved (the check passed). Acknowledging never resolves:
-- only the check passing does, and a resolved incident may raise again after its re-arm window.
create table if not exists incidents (
  id                bigserial primary key,
  kind              text not null,
  subject           text not null default '',
  state             text not null default 'open' check (state in ('open','acknowledged','resolved')),
  first_raised_at   timestamptz not null default now(),
  last_raised_at    timestamptz not null default now(),
  raised_count      int not null default 1,
  note              text,
  acknowledged_at   timestamptz,
  acknowledged_by   text,
  resolved_at       timestamptz,
  rearm_after       timestamptz,
  unique (kind, subject)
);
-- N4: the console lists what is not resolved, newest first (api/_incidents.js openIncidents:
-- `where state <> 'resolved' order by last_raised_at desc`). The index was on (state), which can find the unresolved
-- rows but cannot answer that order, so every call sorted them. This one is keyed on the column the query orders by,
-- with the same predicate. Dropped first by name: databases that ran the previous version still carry the old one.
drop index if exists incidents_unresolved;
create index if not exists incidents_unresolved on incidents (last_raised_at desc) where state <> 'resolved';

/* ---------- The indexes the read paths actually need ----------

   Every statement below is idempotent. Measured on a seeded database of 100 000 listings, 100 000 payments and
   40 000 reservations, before and after (EXPLAIN ANALYZE, warm cache):

     the public list, first page (status in active,reserved; newest)   52 ms  ->  0.05 ms
     the public list, price ascending                                  24 ms  ->  0.11 ms
     the reconciler's read (status=approved, oldest first)             13.8 ms ->  0.08 ms
     the beacon's unapplied count (status=unapplied, oldest first)     10.8 ms ->  0.26 ms
     a payment's reservation (payment_id)                              2.8 ms  ->  0.05 ms

   The public list was a sequential scan of the whole table: `status = any('{active,reserved}')` ordered by
   (created_at desc, id desc) cannot be served by listings_status_created, which is keyed on ONE status at a
   time. The partial indexes below cover exactly the live set the list and the search read, so the planner
   matches them against the same predicate and stops sorting.
*/
create index if not exists listings_live_newest on listings (created_at desc, id desc)
  where status in ('active', 'reserved');
create index if not exists listings_live_price on listings (price_pi, id)
  where status in ('active', 'reserved');

-- payments had no secondary index at all. Every one of these reads was a full scan, and two of them run on
-- every owner page load through the beacon.
create index if not exists payments_status_created on payments (status, created_at);
create index if not exists payments_uid_status on payments (uid, status, created_at desc);

-- applyEffects() looks a reservation up by payment id on every payment it cannot apply, and two of the ten
-- invariants join on it. There was no index, so it was a scan of every reservation ever made.
create index if not exists reservations_payment on reservations (payment_id);

/* ---------- Two rules the tables were missing ----------

   One payment, one reservation. Nothing in the database said so: reservations.payment_id is a plain reference,
   so the same payment could be attached to a second reservation row, and every invariant counts LIVE rows only,
   so a duplicate on an expired row was invisible. The index is created only when no duplicate exists, because
   which row is the real one is a decision for a human, not for a migration.
*/
do $$
declare dupes int;
begin
  select count(*) into dupes from (
    select payment_id from reservations group by payment_id having count(*) > 1
  ) d;
  if dupes > 0 then
    raise notice 'reservations: % payment id(s) already back more than one reservation; resolve them by hand and run this file again to add reservations_one_payment', dupes;
  elsif not exists (
    select 1 from pg_indexes
     where schemaname = current_schema() and tablename = 'reservations' and indexname = 'reservations_one_payment'
  ) then
    create unique index reservations_one_payment on reservations (payment_id);
  end if;
end $$;

/* A live reservation must have an expiry. expires_at was nullable, and the expiry job asks for
   `expires_at < now()`, which is never true of NULL: a paid reservation with no expiry held its home for ever,
   and no invariant noticed, because it counted live reservations and this one was live. The CHECK is added only
   when no such row exists, so a database that already holds one is told rather than broken. */
do $$
declare bad int;
begin
  select count(*) into bad from reservations
   where status in ('paid', 'confirmed') and expires_at is null;
  if bad > 0 then
    raise notice 'reservations: % live reservation(s) have no expiry and can never expire; set one by hand and run this file again to add reservations_live_has_expiry', bad;
  elsif not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'reservations'::regclass and c.conname = 'reservations_live_has_expiry'
  ) then
    alter table reservations add constraint reservations_live_has_expiry
      check (status not in ('paid', 'confirmed') or expires_at is not null);
  end if;
end $$;

/* ---------- App-to-user refunds (A2U) ----------

   Pi's App-to-User flow moves Pi from the app's own wallet to a person, and Pi currently allows it on Testnet only
   (https://pi-apps.github.io/pi-sdk-docs/platform/PaymentsAdvanced). It is the refund path a released or expired
   reservation needs: until it existed, every refund was a person sending Pi from the wallet app by hand.

   This table is the claim on a payment, and the reason a second attempt cannot send twice. payment_id is the
   primary key: one refund row per payment, ever, so a second request has nowhere to write itself and the code has
   nothing to send. The row is written BEFORE any Pi call, which is what makes "one refund" true even if two admins
   press the button at the same moment or the function is retried after a crash.

   destination is copied from payments.payer_address inside the claim statement itself - the address Pi recorded for
   the payment being refunded. It is never taken from a request body, a query string or an admin's typing, so there
   is no code path in which a caller decides where the Pi goes.

   status: claimed (nothing sent yet) -> created (Pi knows the A2U payment) -> submitted (a transaction is on the
   chain, txid stored) -> completed (Pi confirmed it and the ledger was closed). failed means the attempt provably
   sent nothing and may be retried on the same row.
*/
create table if not exists payment_refunds (
  payment_id    text primary key references payments(pi_payment_id),
  amount        numeric not null check (amount > 0),
  destination   text not null check (destination ~ '^G[A-Z2-7]{55}$'),
  status        text not null default 'claimed'
                check (status in ('claimed','created','submitted','completed','failed')),
  pi_payment_id text unique,
  txid          text check (txid is null or txid ~ '^[0-9a-f]{64}$'),
  error         text,
  note          text,
  admin_uid     text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz
);

-- The daily cap counts the rows written today, so the day is the read pattern.
create index if not exists payment_refunds_created on payment_refunds (created_at);

/* The rules the application also checks, enforced where they cannot be skipped: in the database.
   - a refund can never be more than the payment took, and the refunds for one payment can never add up to more
     than it took. The claim statement carries the same bound; this is the backstop for every other writer,
     including a person at a psql prompt.
   - once Pi knows the payment (status created or later) the amount and the destination are frozen: a later write
     cannot redirect a refund that may already be on its way.
   Both raise a check-violation, which api/_db.js turns into a 400 rather than a 500. */
create or replace function payment_refunds_guard() returns trigger language plpgsql as $fn$
declare taken numeric; sent numeric;
begin
  select p.amount into taken from payments p where p.pi_payment_id = new.payment_id;
  if taken is null then
    raise exception 'payment_refunds: no payment %', new.payment_id using errcode = '23503';
  end if;
  -- What counts toward the total is what may have left the wallet: a failed attempt sent nothing, so it does not
  -- count against the payment - otherwise a failed refund at the full amount could never be retried on its own row.
  -- An INSERT counts every other row for this payment; an UPDATE must not count the row it is updating, and in a
  -- BEFORE UPDATE trigger NEW.ctid is not the row's identity yet - OLD.ctid is.
  if tg_op = 'UPDATE' then
    select coalesce(sum(r.amount), 0) into sent from payment_refunds r
     where r.payment_id = new.payment_id and r.ctid <> old.ctid and r.status <> 'failed';
  else
    select coalesce(sum(r.amount), 0) into sent from payment_refunds r
     where r.payment_id = new.payment_id and r.status <> 'failed';
  end if;
  if new.amount + sent > taken then
    raise exception 'payment_refunds: % already refunded plus % is more than the % this payment took', sent, new.amount, taken
      using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and old.status in ('created', 'submitted', 'completed')
     and (new.amount <> old.amount or new.destination <> old.destination) then
    raise exception 'payment_refunds: the amount and the destination are fixed once Pi knows the payment'
      using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end $fn$;

drop trigger if exists payment_refunds_guard on payment_refunds;
create trigger payment_refunds_guard before insert or update on payment_refunds
  for each row execute function payment_refunds_guard();

/* ---------- Issue 1: a hold between Pi's approve call and the payment completing ----------

   api/pi/approve.js used to look for a live reservation before calling Pi's /approve, and write nothing. The buyer
   then signs in the Pi Browser, which takes minutes, so two buyers could both be approved for one home inside that
   window; the second one only learned it when their payment completed into a refund.

   A hold closes it: one row, written before Pi is asked, carrying its own expiry and the terms the buyer is paying
   against. The partial unique index below is the arbiter, not the code - two concurrent approvals are decided by
   Postgres, and the loser is refused while the payment sheet is still open, so no Pi moves.

   A hold is deleted when it is released or when it goes stale; it is never 'cancelled' or 'expired' bookkeeping that
   could be mistaken for a reservation. Only api/_pay.js turns one into a paid reservation, in the statement that
   marks the payment completed. terms_snapshot is issue 2: what the seller was advertising when the buyer paid.

   Additive and idempotent. The index has to be dropped and recreated because a partial index's predicate cannot be
   altered in place; every row the old predicate covered is still covered by the new one.
*/
alter table reservations add column if not exists hold_expires_at timestamptz;
alter table reservations add column if not exists terms_snapshot jsonb;

alter table reservations drop constraint if exists reservations_status_check;
alter table reservations add constraint reservations_status_check
  check (status in ('held','paid','confirmed','cancelled','expired','refunded'));

-- A held row without an expiry would block a home for ever, so the shape is refused by the database too.
alter table reservations drop constraint if exists reservations_held_has_expiry;
alter table reservations add constraint reservations_held_has_expiry
  check (status <> 'held' or hold_expires_at is not null);

drop index if exists reservations_one_live_per_listing;
create unique index if not exists reservations_one_live_per_listing
  on reservations (listing_id) where status in ('held','paid','confirmed');

create index if not exists reservations_held_expiry on reservations (hold_expires_at) where status = 'held';
