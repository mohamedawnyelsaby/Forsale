-- Optional: only for a Supabase deployment.
--
-- The app itself only needs Postgres (db/schema.sql). These statements are Supabase-specific and will fail on a
-- plain Postgres/Neon database, so they are kept apart from the schema and are not part of any migration run.
--
--   Supabase SQL Editor -> paste -> Run

-- Defence in depth: the app talks to Postgres with its own role and never uses the anon key, but if one is ever
-- exposed, row level security with no policies means it can read and write nothing.
alter table profiles         enable row level security;
alter table reports          enable row level security;
alter table listings         enable row level security;
alter table payments         enable row level security;
alter table reservations     enable row level security;
alter table company_members  enable row level security;

-- Public bucket for listing photos (uploads happen only through the API, never from the browser).
insert into storage.buckets (id, name, public) values ('listing-photos', 'listing-photos', true)
on conflict (id) do nothing;
