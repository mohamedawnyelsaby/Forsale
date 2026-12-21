# Forsale

Global real-estate marketplace for Pi Network. A static front-end in `public/`, Vercel serverless functions in `api/`, and a Postgres data layer (Neon). The search and the listing are the product.

## Structure

- `public/index.html` the whole app: HTML, CSS and JS in one file, Arabic and English, light and dark, RTL and LTR. `privacy.html` and `terms.html` are drafts.
- `api/` one file per endpoint. Vercel's Hobby plan allows exactly **twelve** serverless functions and the app uses all twelve, so anything new either folds into an existing endpoint or lives in a module whose name starts with `_` (a module, not a function).
  - `api/listings.js` the public list, one listing, create, edit, delete. `api/my.js` the account, the company and the two dashboards. `api/report.js` reports. `api/photos.js` photo upload. `api/login.js` Pi sign-in and the preview demo entry. `api/ai.js` Marwan, the AI advisor. `api/config.js` public settings. `api/health.js` deployment health. `api/pi/*` the Pi payment callbacks.
  - `api/_db.js` the data layer, `api/_pg.js` the query translator, `api/_own.js` who may change a listing, `api/_limit.js` the shared rate limiter, `api/_session.js` the signed session, `api/_pay.js` the payment reconcile flow, and the `api/_my_*.js` modules that `api/my.js` dispatches to.
- `db/schema.sql` the database, idempotent, for plain Postgres. `db/supabase-optional.sql` the Supabase-only extras, not part of any migration.
- `scripts/db-check.js` proves the data layer against a real database (`npm run db:check`).
- `tests/` automated checks (`npm test`).

## Accounts and roles

- Pi sign-in only: `/api/login` validates the Pi access token (App Studio first, then the Pi Platform's `/v2/me`) and issues our own signed session. Nothing the browser sends about identity is trusted.
- `profiles.role` is the platform role (`user`, `agent`, `admin`). `profiles.account_role` is how the person uses Forsale: `buyer`, `seller` or `company`, changeable later.
- A **company** is an account with `account_role = 'company'`. It has a name (unique across the platform, ignoring case and spaces), a team (`company_members`), and listings that belong to the company rather than to whoever posted them: a member who leaves loses control of them.
- A company's **verification badge** is granted and revoked by the platform owner only, never chosen by the account, and it means "the company's documents were reviewed on this date". It is not a guarantee of anything, and the wording says so. Every other company is shown as an unverified company.

## Listings, reports, payments

- Creating a listing charges the listing fee in Pi; the listing stays `pending_payment` until the payment lands.
- Three different **established** reporters (accounts at least 7 days old) flag a listing and it leaves the public list. Reports from newer accounts are stored but do not count, and there is a daily per-user report limit.
- Reservations charge the reservation fee. `api/_pay.js` reconciles payments whose confirmation was interrupted: a payment Pi took but the app never applied is kept as `unapplied` with a note for a human, and `/api/health` reports how many are waiting.

## Deploy on Vercel

1. Import this repo. `vercel.json` serves `public/` and runs `api/*`.
2. Environment variables are listed with their meaning in `.env.example`: `DATABASE_URL`, `SESSION_SECRET`, `HEALTH_KEY`, the `OBJECT_STORAGE_*` set, `PI_NETWORK_API_KEY` (the Pi server key; `PI_API_KEY` is accepted as the same value), and at least two of `GEMINI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`.
3. `engines.node` is `26.x`, which is what Vercel lists as its current default; 24.x and 22.x are also available there.
4. Pi Developer Portal: set the app URL and put the Validation Key in `public/validation-key.txt`. Test in the Pi sandbox, then register a mainnet app, set `PI_SANDBOX=false` and redeploy.

## Preview and production

A preview deployment **must** use its own database or Neon branch. Preview and production share one database unless someone separates them, and a preview that writes demo rows into production data is a real incident. Set `PROD_DATABASE_URL_FINGERPRINT` to a distinctive fragment of the production connection string and preview demo mode refuses to run against it.

Demo mode (`POST /api/login {demo:'buyer'|'seller'|'company'}`) exists only on preview deployments, keyed to `VERCEL_ENV === 'preview'`, and refuses before it reads the request anywhere else. Its fixture listings are deliberately not active, so a visitor can never reserve one.

## Deploying a batch, and proving it

Vercel's Hobby plan allows **100 deployments per rolling 24 hours across the whole account** (vercel.com/docs/limits), so this project deploys in batches, not per commit. The order matters:

1. **Migrate first.** A task that adds a table or a column is applied to the database *before* the code that reads it is pushed (procedure below). A deploy that lands before its migration fails at runtime, and quietly.
2. **Push once, with the guard.** `sh scripts/push-verified.sh` pushes `main` to `main` over SSH and then proves the remote has the commit. It prints `push confirmed: main is <sha>`, or fails loudly. Do not push to another branch to try something: every push is a deployment, and deployments are rationed.
3. **Wait for the build, and read the right signal.** The commit status on GitHub is the honest one, not the dashboard's refresh:
   ```sh
   curl -s https://api.github.com/repos/mohamedawnyelsaby/Forsale/commits/<sha>/status | head -c 400
   ```
   `"state":"success"` with `"Deployment has completed"` means it is live. `"Deployment rate limited"` means **no deployment was created** and the commit is not live: say so rather than assuming it shipped.
4. **Run the smoke set against the live URL.** `npm run smoke:prod -- https://forsale-homes.vercel.app` runs the whole list below in one go, prints each check with its timing, flags anything slower than two seconds, and exits non-zero if any check fails. The list and the script are the same list: when one changes, change both. The lines are written out here as well, because a person reading a failed run needs to see what was supposed to happen.

```sh
H=https://forsale-homes.vercel.app
curl -s -o /dev/null -w '%{http_code}\n' $H                                   # 200
curl -s $H | grep -c 'flushEvents'                                            # >= 1: the funnel batcher is in the page
curl -s -o /dev/null -w '%{http_code}\n' $H/api/config                       # 200
curl -s $H/validation-key.txt | wc -c                                              # 128: 128 hex characters; in mainnet mode it must be a real key, never the testnet fallback, and `smoke:prod` fails on either
curl -s $H/api/listings | head -c 120                                         # JSON containing a "listings" array
curl -s -o /dev/null -w '%{http_code}\n' "$H/api/my?what=alerts"             # 401 without a session
curl -s -o /dev/null -w '%{http_code}\n' "$H/api/my?what=admin-funnel"       # 401 without a session
curl -s -o /dev/null -w '%{http_code}\n' -X POST $H/api/my \
  -H 'content-type: application/json' -d '{"action":"event","events":[]}'     # 401 without a session
curl -s -o /dev/null -w '%{http_code}\n' $H/api/health                       # 401: HEALTH_KEY is set in production and the call had no key. 404 would mean the key is unset (both are the door being closed, not a fault)
curl -s -o /dev/null -w '%{http_code}\n' $H/privacy                          # 200
curl -s -o /dev/null -w '%{http_code}\n' $H/terms                            # 200
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' $H/icon-1024.png    # 200 image/png
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' $H/apple-touch-icon.png  # 200 image/png
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' $H/og.png           # 200 image/png
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' $H/favicon.ico      # 200, an image type
curl -s $H/manifest.webmanifest | head -c 120                                 # JSON with an "icons" array
```

Then, by eye (a phone width and a desktop width, Arabic and English, light and dark):

- the home page: the hero, the search card, the filter bar, the cards, the bottom bar, and **no horizontal scrollbar**;
- one listing page: photos, price, the map or its "could not load" line, the reserve button;
- the account sheet: the language and theme rows, Privacy and Terms in the surrounding text colour (not the browser's blue), the footer in Arabic;
- with an admin account signed in: the console's Funnel section renders one row per day with counts and no identifiers.

A deployment counts as verified only when every line was run **against the commit that is actually serving**. The commit status is what says which commit that is.

**If the build goes red:** do not push again to fix it, that spends another slot. Promote the previous green deployment (Vercel → Deployments → the last green one → ⋯ → Promote to Production), which restores service without a build, then fix forward on `main` and wait for the next window.

## Migrations

Migrations are additive and idempotent only: create what is missing, widen what is there, never drop or truncate data. The app role cannot run DDL, so they are applied by hand in the Neon SQL editor. The code has to be correct before its migration lands: a constraint is checked in the API as well as by the index, and a missing table degrades to a weaker behaviour rather than an outage (the rate limiter falls back to per-instance counters, for example).

Before migrating production, take a Neon backup branch of it.

## Payments and prices

Every price and payment is in Pi. Sellers set their own Pi price; the page reads the fees from `/api/config`. Before a mainnet launch, re-check the Pi App Studio and mainnet listing checklist.

## AI spend caps

Marwan's model calls are counted twice: per day across the platform (`AI_DAILY_CAP`, default 2000) and per day for one account (`AI_USER_DAILY_CAP`, default 30). Both are optional and both are no-ops when unset, because the defaults live in the code; setting either is a deliberate change to how much a day can cost. A call over either cap is refused rather than queued, and the refusal is an ordinary answer to the user, not an error. The counters are rows in the same table the rate limiter uses, so they survive a cold start and are shared by every instance.

Both are listed in `.env.example` with the same defaults, and `tests/env-docs.test.js` fails the build if any variable read by `api/` or `scripts/` is missing from that file.

## The first load has a budget

`public/index.html` is what every visitor downloads before anything appears, so its size is a test:
`tests/budget.test.js` fails if it gzips past **88,000 bytes**. It measured 84,834 on 16 December 2026, after the
audit's accessibility and failure-path fixes: the focus trap and inert background for the full-screen panels, the photo
fallback, the share dialog and the two-step saved-search delete. It was 81,222 earlier the same day, after the owner
console moved to `public/admin.js`. The budget went to 88,000 on 21 December 2026: the seller-dashboard arming change
had already taken the page to 86,858, within 142 bytes of the old 87,000, and the wallet_address scope with the scope
version key that makes an older stored session ask for it again measured 87,148. The budget is deliberately a little
above the measured size: enough room for a feature, not enough to hide a habit.

If you genuinely need more room, raise `MAX_INDEX_GZIP` in that file and say here why, with the new measured size and
the date. Moving code out of the page - into `public/admin.js`, or anywhere loaded on demand - is almost always the
better answer. Do not raise it to make a red test green without that sentence.

## Tests

`npm install && npm test` runs the whole suite in one invocation: 292 tests, about 30 seconds wall on the development box (measured 14 December 2026). `npm run db:check` runs the same query shapes against a real database and cleans up after itself; it needs `DATABASE_URL` in the environment.

### The real-database tests

`npm run test:integration` runs `tests/integration/*.test.js` against a real PostgreSQL, and **skips, with a named
reason, when `TEST_DATABASE_URL` is not set** - plain `npm test` never needs a database. CI runs them in the
`real-postgres` job against a `postgres:16` service container, and that job is the gate: it is the only place they run
with the full schema, extensions included.

Two things worth knowing before you debug one:

- They run **one at a time** (`--test-concurrency=1`). Every test starts from an empty schema, and two of them doing
  DDL at once deadlocked on the first CI run. Concurrency there is a correctness setting, not a speed one.
- **A schema mutation proves nothing unless the schema is dropped first.** The schema is applied with
  `create table if not exists`, so changing `db/schema.sql` and re-running the suite leaves the OLD table in place and
  the mutation silently does nothing. Drop first (`drop schema public cascade; create schema public;`), then apply, or
  the "mutation fails the test" claim is false. This was hit for real while mutating the incidents table: removing
  `unique (kind, subject)` passed until the schema was dropped.
- A rejected write is reported by the test helpers as the table, the columns in the body and the Postgres code. That
  wrapper exists because the first three CI failures were undiagnosable from a log that only said "database rejected
  the request".

**Drills and destructive tests are CI-only.** A drill - anything that drops a constraint, empties a table, or
exercises a failure path against real data - runs against the `postgres:16` service container that CI builds from
`db/schema.sql` and throws away. It never runs against a Vercel preview, a Neon branch, or any shared database,
whatever that environment happens to point at. That is what makes the isolation provable: the drill's database exists
only for the length of the job. A drill against a shared database is forbidden even when it looks harmless, and a
statement that must run on production is the owner's to run, not a drill.

For a local database, `pip install pgserver` gives a PostgreSQL 16 binary with no contrib: the schema's
`create extension if not exists pg_trgm` line fails there, and so do the two `gin_trgm_ops` indexes that need it, so a
local run needs that one line and those two index lines removed from a **temporary copy** of `db/schema.sql`, restored
afterwards. Point the tests at it with

    TEST_DATABASE_URL='postgresql://postgres:@/forsale_test?host=<pgdata>&application_name=localhost' npm run test:integration

The `application_name` is load-bearing: `api/_db.js` turns TLS on for anything that is not localhost, and a unix socket
cannot do TLS. A local pass is evidence that the SQL is well formed; it is **not** the gate, because the schema it runs
against is missing the trigram extension and the two indexes CI's `postgres:16` container has.

## Continuous integration and dependency updates

- `.github/workflows/ci.yml` runs `npm ci` and `npm test` on every push to `main` and on every pull request, with a 15-minute timeout and read-only repository access. The Node version is not repeated there: it is read from `engines.node` in `package.json` (`26.x`), the same field Vercel builds with, so CI and the runtime that serves the site cannot drift apart.
- The suite is **not** split into fast and slow parts. It was measured at 292 tests in 30.9 seconds wall, well inside the timeout, and a second script would only be one more thing to keep in step. If it ever runs to minutes, `test` stays complete and CI runs both parts.
- `.github/dependabot.yml` opens weekly grouped updates: npm minor and patch together, GitHub Actions together, majors on their own so a breaking change is read rather than merged in a bundle.

## Logs and error reporting

- `api/_log.js` writes one JSON line per event: `{ts, level, event, ...fields}`. `wrap()` in `api/_util.js` logs one line per request with `requestId`, `method`, `route`, `status` and `ms`, and returns the same id in the `x-request-id` header, so a report of a problem can be matched to the line that describes it.
- A field whose name looks like a credential (`token`, `key`, `secret`, `authorization`, `cookie`, `session`, `txid`, `body`, `dsn`, `signature`) is replaced with `[redacted]` at any depth; a credential-shaped string is cut out of an error message; and the query string is never logged, because this app carries keys in query strings (`?key=`, `?job=`). `tests/log.test.js` asserts each of those rather than trusting them.
- `LOG_LEVEL` (`debug`, `info`, `warn`, `error`; default `info`) controls how much is written.
- Sentry is optional and off. When `SENTRY_DSN` is set **and** `@sentry/node` is installed, 5xx errors are captured with headers, cookies, body and query string stripped; with no DSN, or without the package, `capture()` is a no-op that returns false and nothing else changes. `@sentry/node` is deliberately not a dependency: it is a large package against a 250MB function budget, and nothing would exercise it until a DSN exists. To switch it on: `npm i @sentry/node`, set `SENTRY_DSN`, redeploy.

## Uptime monitoring

Point a monitor at `GET /api/health?key=<HEALTH_KEY>` every five minutes. It answers 200 with a small JSON body: which keys are configured, whether the database answers, and how many payments are stuck unapplied with the age of the oldest. It also carries three sections that make a platform problem readable rather than mysterious: `schema` (which optional migrations this database actually has, ten booleans), `runtime` (`node`, `db_ms` — the time a trivial query took, which is how a Neon cold start shows itself, about 4 s cold against about 0.7 s warm — and `sharp`, proven by encoding a 2x2 image in memory, because the native binary is what breaks when a platform changes), and the stuck-payment count. A probe that fails reports `ok:false` with a short reason instead of taking the endpoint down, so one broken piece does not hide the other four. A 5xx, or `database: false`, is the alert. **In production with `HEALTH_KEY` unset the endpoint answers 404 by design**, so set the key first or the monitor will read 404 forever and tell you nothing.

Alerts have a second, optional sink: set `ALERT_TELEGRAM_BOT_TOKEN` and `ALERT_TELEGRAM_CHAT_ID` and the same summary is posted to Telegram as well, alongside `ALERT_WEBHOOK_URL` rather than instead of it. The message carries counts only, and the bot token never appears in a log line or an error message: a failed send reports the fixed sentence "telegram unreachable" for exactly that reason.

The daily job is watched differently: `GET /api/health?job=daily` with `Authorization: Bearer <CRON_SECRET>` is what Vercel's cron calls, and `alertUnapplied()` inside it posts a counts-only summary to `ALERT_WEBHOOK_URL` when that is set. A monitor on the daily route is not a substitute for the cron; it does not make the job run.

## Content-Security-Policy

`vercel.json` sends a strict `Content-Security-Policy-Report-Only` alongside the older connect-src-only header. It reports, it does not block, so nothing can break while the policy is proven. It is **not** enforcing and this run did not change that.

### Where the reports go

The policy names `report-uri /api/config?csp=1` (and `report-to default`, with the matching `Reporting-Endpoints` header), and `api/config.js` accepts a `POST ?csp=1`. It takes only `application/csp-report`, `application/reports+json` or `application/json`, reads at most 8 KB, rate-limits per IP through the shared limiter, logs exactly one line per report and answers `204` whatever happens, because a browser must never see an error from a reporting endpoint. Nothing is stored and nothing is echoed. `GET /api/config` is byte for byte what it was.

Each report is one JSON line in the Vercel runtime log:

```
{"ts":"...","level":"info","event":"csp_violation","directive":"img-src","blocked":"https://evil.example.net/track.gif","document":"/listing/abc"}
```

`blocked` is reduced to origin and path, `document` to the path, and both query strings are dropped: a URL is not a safe thing to keep, and this app carries keys in query strings. To read them: Vercel → the project → Logs, filter `"event":"csp_violation"`, and group by `directive` and `blocked`. A violation of a host we expect (`sdk.minepi.com`, `tile.openstreetmap.org`, the Neon storage host, `socialchain.app`) is a missing entry in the policy, not a bug in the page.

### When it may be enforced

All of these, over about a week of real sessions in Pi Browser, not a single desktop browser:

1. No `csp_violation` line whose `blocked` host is one the app legitimately loads.
2. No report with `directive` `script-src` or `default-src` from the app's own pages (`document` starting `/`), which would mean inline code the policy would break.
3. `frame-ancestors` still allows `socialchain.app` and `*.minepi.com`, because Pi Browser embeds the app.
4. A rollback that costs one deployment: renaming the header back is the whole rollback, and the enforcing header must keep the same allowlist as the report-only one, not a shorter one.

Only then rename `Content-Security-Policy-Report-Only` to `Content-Security-Policy` (keeping the older connect-src-only header out of the way, since two enforcing policies intersect and the narrower one wins).

The decision to keep it report-only for now, the reason, what the enforcing header covers today and the review date are in **`docs/CSP-DECISION.md`**. The conditions above are maintained here; that file points at them rather than keeping a second copy.

## The owner console

`#admin/<tab>`: Overview, Reports, Money, Users, Companies, Audit, Funnel. Reached from the account sheet, and the item
only appears when `profiles.role` is `admin`; every call behind it re-reads that role from the database, so the view is a
convenience and never a permission. Only the tab that is open asks for anything.

What lives there, and what each tab is for, is in `docs/RUNBOOK.md` sections 13 to 15. The policy the app must keep to
is in `docs/PI-POLICY-AUDIT.md`, and `tests/pi-policy.test.js` fails if it stops being true.

## Known limits

- Privacy and terms are drafts and need the owner's details.
- The listing photos in the public page's sample cards are illustrations.
- No email is sent: there is no mail provider connected.
- The browse map view still draws the inline SVG world outline with pins placed by price, with no tile requests. The seller form and the listing page use real tiles (see below).

## Maps and tiles (T10)

A listing can carry a point: `listings.lat` and `listings.lng`, `numeric(9,6)`, with a range check each (`-90..90`, `-180..180`) and a check that they are both set or both null. `api/listings.js` refuses half a point, a value outside the world, and anything that is not a number, before the database sees it. A point is stored to about 10 cm.

What a visitor sees is rounded to three decimals, about 110 m: close enough to show the neighbourhood, too coarse to walk to a particular door. The person who placed it, and the company that owns the listing, get the stored value exactly. A search can be narrowed with `bbox=west,south,east,north`; a listing with no point is never inside a box.

The map is Leaflet 1.9.4, vendored under `public/vendor/leaflet` (MIT, licence included) rather than loaded from a CDN, and the tiles are OpenStreetMap's, with the attribution shown on every map. That attribution is the condition for using their tiles, so it stays visible: it is not decoration and must not be hidden by CSS. The tile request carries the tile coordinates and nothing else.

This is fine at this scale. It is not fine for heavy traffic: OpenStreetMap's tile service is run on donated capacity and its usage policy rules out a busy commercial site. If the app grows, the tile source moves to our own (a self-hosted tile server or a paid provider) and the URL in `TILES` changes; the attribution stays. The enforced CSP allows `https://tile.openstreetmap.org` in `img-src` for exactly this, and nothing else was widened.

## Company verification (the badge)

Policy, as the owner set it: a badge exists **only** for company accounts (`account_role = 'company'`). Individual sellers never get one. Only the platform owner grants or revokes it, manually, after reviewing documents. No API route lets an account request, set or influence it. The badge means exactly "the company's identity and documents were reviewed on the date shown" and is not a guarantee of any listing; the UI and the terms say so in both languages, and an unverified company is shown as "Unverified company".

How it is enforced:
- `api/_my_admin.js`, reached through `POST /api/my` with `{action:'admin-company-verify'|'admin-company-unverify', uid, note}`. The admin role is re-read from `profiles.role` on every call, never taken from the session. The note is 5 to 500 characters. Demo accounts are refused. If the audit row cannot be written, the change is rolled back: an admin action that cannot be recorded does not happen.
- `GET /api/my?what=admin-companies` lists every company with its badge state, for the owner console in the page (rendered only when the profile reports the platform role `admin`).
- `scripts/verify-company.js` (`npm run company:verify -- --uid <uid> --note "<5-500 chars>" [--unverify]`) does the same from a terminal, for the days before the console is open.
- The badge is cleared automatically when a verified company renames itself or leaves the company role, with a `company-verify-reset` row in the audit trail.
- `admin_audit` is append-only: a trigger raises on UPDATE and DELETE, so the record of who granted what cannot be edited away.
- Public reads never expose `company_verified_by` or `company_verified_note`: a listing publishes `seller_company {name, verified, verified_at}` and nothing else.

The columns and the audit table come from `db/schema.sql`. Until that migration is applied the app degrades: listings still read (the query falls back without the badge columns), role changes still work, and the owner console says the columns are missing instead of failing.

## The daily job

`GET /api/health?job=daily` runs three jobs and is authorised only by `Authorization: Bearer <CRON_SECRET>`; with `CRON_SECRET` unset the route answers 404, and the health key is not accepted in its place. A caller is limited to ten attempts per ten minutes before the token is even compared, so a wrong token costs a counter bump rather than a function invocation anyone can repeat at speed. `vercel.json` schedules it once a day. Vercel's documentation says Cron Jobs are available on all plans, and on Hobby the limit is 100 cron jobs per project with a minimum interval of once per day and per-hour precision (±59 minutes), so it does fire, but not at a precise time: nothing here may depend on the exact minute (source: vercel.com/docs/schedules/cron-jobs/usage-and-pricing, read 14 Dec 2026). That hourly precision is the reason every job is written to ask "what is true now?" rather than "is it time yet?": do not tighten a job into an assumption about 03:00, because on this plan it may run at 03:59 or at 02:01. If the cron is ever disabled, the manual `curl` below and the lazy runner keep the data correct. Every job is written to be true whenever it runs and safe to run twice:

- `expireReservations()`: a paid reservation past its `expires_at` becomes `expired`, its listing goes back to `active`, and its payment becomes `refund_due`. The same job also runs lazily, at most once a minute per instance, when someone loads `/api/my`.
- `reconcileAll()`: every payment Pi approved but this server never applied is re-checked against Pi's own record, in a bounded batch with a time budget.
- `alertUnapplied()`: a counts-only summary of payments in `unapplied` and `refund_due`, posted to `ALERT_WEBHOOK_URL` if it is set, logged otherwise. It carries counts and an age, never a uid, a key or a txid.

To run it by hand: `curl -H "Authorization: Bearer $CRON_SECRET" https://forsale-homes.vercel.app/api/health?job=daily`.

Refunds are manual by design: Pi has no automatic refund path in this codebase, so the ledger records `refund_due` with a reason and the owner sends Pi back and marks it `refunded`.

## How to apply a migration (the procedure, not a preference)

The Neon SQL editor splits a script on semicolons and reports the last statement's result, so a paste of the whole
file can fail in the middle, report "Statement executed successfully", and leave later statements unapplied. That
has happened here twice. The documented procedure is therefore:

1. Run the DDL as its own batch, never the whole file in one paste.
2. Run the `do $$ ... $$` clean-up block at the end of `db/schema.sql` **on its own**, last, because the editor
   cannot parse a block containing semicolons.
3. **If the migration created a table, re-run the grants block and read the privilege back.** `grant ... on all
   tables` only covers the tables that existed when it ran, so a table created afterwards is invisible to the app
   role: reads return nothing and writes fail, both silently if the caller catches the error. This has cost two
   debugging rounds. Prove it with a query, not with the migration's success message:
   ```sql
   select has_table_privilege('forsale_app', 'the_new_table', 'select') as can_select,
          has_table_privilege('forsale_app', 'the_new_table', 'insert') as can_insert;
   ```
4. Read the catalog back and paste that result into the report. Never trust the editor's message:
   ```sql
   select table_name from information_schema.tables where table_schema='public' order by 1;
   select table_name || '.' || column_name from information_schema.columns where table_schema='public' order by 1;
   select indexname from pg_indexes where schemaname='public' order by 1;
   select distinct trigger_name from information_schema.triggers;
   ```
5. Before production, take a Neon backup branch of it, and check the pre-state (row counts, whether the objects
   already exist) so the after-state means something.

`npm run db:migrate` does all of this properly — it sends the file to Postgres as one server-parsed script and reads
the catalog back — but it needs an **owner** connection string in `MIGRATE_DATABASE_URL`, because the application
role does not own these tables and cannot run DDL. Keep that variable in the gitignored env file, mode 600, and use
it only for migrations. Until an owner URL is available, the four steps above are the way.

## The owner's hand test

`docs/beacon-hand-test.md` is the five-minute check the owner runs on his phone, in Arabic and English, with the
steps no automated test can prove marked as such. If you change what the bar or the console shows, change that file in
the same commit.
