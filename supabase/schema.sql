-- Forsale database. Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- All access goes through the Forsale API (service key). Row Level Security is ON with NO policies,
-- so the public anon key can read/write nothing.
create extension if not exists pgcrypto;

create table if not exists profiles (
  pi_uid     text primary key,
  username   text,
  role       text not null default 'user' check (role in ('user','agent','admin')),
  verified   boolean not null default false,          -- set to true by you after checking the seller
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
  verified    boolean not null default false,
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
-- Existing databases: widen the status check and add the note column (idempotent).
alter table payments add column if not exists note text;
alter table payments drop constraint if exists payments_status_check;
alter table payments add constraint payments_status_check check (status in ('approved','completed','cancelled','unapplied'));

create table if not exists reservations (
  id         uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings(id),
  buyer_uid  text not null references profiles(pi_uid),
  payment_id text not null references payments(pi_payment_id),
  status     text not null default 'paid' check (status in ('paid','cancelled','refunded')),
  created_at timestamptz not null default now(),
  unique (listing_id, buyer_uid)
);

-- Reports of listings by users. 3 different reporters flag a listing: it leaves the public list and only you (in the
-- Supabase table editor: set status back to 'active', or leave it 'flagged') decide what happens next.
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

alter table profiles     enable row level security;
alter table reports      enable row level security;
alter table listings     enable row level security;
alter table payments     enable row level security;
alter table reservations enable row level security;

-- Public bucket for listing photos (uploads happen only through the API).
insert into storage.buckets (id, name, public) values ('listing-photos', 'listing-photos', true)
on conflict (id) do nothing;
