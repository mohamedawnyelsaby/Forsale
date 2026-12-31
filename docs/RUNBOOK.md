# Runbook / دليل التشغيل

> **بالعربية، باختصار:** هذا الدليل لما تفعله في الحالات اليومية والطارئة: فحص يومي قصير، مبالغ معلّقة تحتاج ردًّا يدويًا بـ Pi، حجوزات تنتهي، توثيق الشركات، تدوير الأسرار، ماذا يحدث لو توقّف Pi، نسخة احتياطية من Neon وكيف تُجرَّب، وملاحظة البدء البارد. كل خطوة مكتوبة لتُنفَّذ من شخص واحد دون أن يخمّن.

Everything below is a step someone can follow without guessing. If a step is impossible for you, that is a finding: write it in the incident log at the bottom rather than working around it silently.

## 1. The daily check (five minutes)

1. Open `https://forsale-homes.vercel.app/api/health?key=<HEALTH_KEY>` and read four things: `database`, `payments_unapplied`, `schema`, `runtime`.
   - `database: false` → the app cannot reach Postgres. Go to section 7.
   - `payments_unapplied.count` above 0 → section 2. `oldest` is how long someone has been waiting.
   - `schema` shows a `false` for a migration you deployed → that migration did not reach this database. Section 8.
   - `runtime.db_ms` in the thousands on a first request is a cold start, not a fault (section 9). `runtime.sharp.ok: false` means the image pipeline is down: photo uploads will fail.
2. Open the console as an admin: Funnel, Activity, Photos to review, Money waiting, Flagged listings. Each section says "Nothing is waiting" when it is empty; that sentence is the good answer.
3. Run `npm run smoke:prod -- https://forsale-homes.vercel.app` from the repo. Ten checks, exit 0, nothing slower than two seconds.

## 2. Money: `unapplied` and `refund_due`

Two different situations, and the difference matters:

- **`unapplied`** means Pi took the payment and the effect did not land, but it may still land: the daily job retries these. Look at `note` (it says why) and at the age. Younger than a day: wait for the next daily run and look again. Older than a day, or the note names a permanent cause (a listing deleted, a seller gone): treat it as `refund_due`.
- **`refund_due`** means a human owes this person Pi. The console can send it back from the app's own testnet wallet, once per payment (section 2a), or a person can send it by hand from the wallet app (section 2). Either way the record is what proves it.

### The refund deadline (issue 4)

**A `refund_due` row is paid within 7 days of the moment it became due, and the app measures that for us.** Nothing here
is automatic: the owner sends every refund by hand or from the console. What the app does is make a missed deadline
visible instead of quiet:

| age of a `refund_due` row | what the app does | what a person does |
|---|---|---|
| 0 - 24 hours | counted in the console's Money tab, oldest first, and in the alert summary (`oldest_minutes`) | look at the note; if it is a permanent cause, refund now |
| 24 hours - 7 days | the same, with the age in front of the owner every time the console opens | refund it; there is no queue to wait behind |
| 7 days or more | **`refund_due_older_than_7d` invariant fails**, which raises the money incident and shows in the beacon | treat it as overdue: refund the same day, and say why it took a week |

The 7-day line is the same number as `RESERVATION_DAYS` by design: a buyer waits seven days for a seller's answer, and
the owner should not then keep that buyer's Pi for another week.

The buyer's own page shows the state without being asked: `refund_pending` while the money is owed, and
`refund_sent_at` with the date once it has gone back (`api/_my_reservations.js`). A buyer never has to write in to ask
whether a refund exists.

**What is deliberately not here:** an automatic refund. `api/_a2u.js` can send one from the app's own testnet wallet,
and the console offers it per payment, but nothing sends a refund on its own. Enabling that is the owner's decision and
it is not made in this file.

### The refund, step by step

1. **Find the row.** Console → **Money** tab (or `GET /api/my?what=admin-payments`). The list is oldest first, so the
   person who has waited longest is at the top. Each row shows the payer's username, the shortened uid, what the
   payment was for (the listing's title, when it was for a listing), the amount, the status and the note saying why
   the money is owed. A payment stuck at `approved` for more than an hour is labelled **stuck**: it is not refundable
   from this screen, but it is the one to look at first, because it usually means the person closed the payment
   sheet and will come back.
2. **Copy the address.** The row shows the wallet address that paid, in an LTR run, with a copy button. Press it;
   the button answers "Address copied" / "تم نسخ العنوان". Never retype it: 56 characters typed by hand is how a
   refund goes to the wrong account. If a row has no address, Pi did not return one for that payment; ask the payer
   for theirs in the reservation thread before sending anything.
3. **Send the Pi.** Either let the app send it (section 2a: **Refund from the app wallet** on the same row, testnet
   only), or send it from Pi's own wallet app to that address, in the amount on the row, as one transaction. A
   refund the app sent is recorded by itself and the row leaves the list; the steps below are for the manual path.
4. **Record it.** Back in the row: type the reason (5 to 500 characters, it goes into the audit log), paste the
   transaction id into the optional **refund txid** field, and press **Refund sent**. That calls
   `admin-payment-refunded` with `{pi_payment_id, note, refund_txid?}`, which in one transaction sets the status to
   `refunded`, stores the note, the transaction id and the time, and writes the `admin_audit` row. The row leaves the
   list, and the buyer's own page now says "Refund sent" with the date.
5. **If the console is unavailable**, the same effect is one SQL statement, and it is the owner's to run:
   `update payments set status='refunded', refunded_at=now(), refund_note='<why>' where pi_payment_id='<id>';`
   and then, because the audit row is the point of the audit row:
   `insert into admin_audit (admin_uid, action, target, note) values ('<your uid>','payment-refunded','<id>','<why>');`
   Nothing deletes the payment row: the record stays, without the person's name, for as long as the retention
   decision says.

Never mark `refunded` before the Pi is actually sent. The status is the only record that the obligation was met, and
the buyer sees it.

## 2a. App-to-user refunds (the app wallet sends the Pi back)

Pi's App-to-User (A2U) payment moves Pi from the app's own wallet to a person, and Pi currently allows it on
**Testnet only** (`https://pi-apps.github.io/pi-sdk-docs/platform/PaymentsAdvanced`). Forsale uses it for one thing:
refunding a payment the app owes back. The code is `api/_a2u.js`; the console action is
`admin-payment-refund-a2u` on `POST /api/my`.

What makes it safe, and what a reviewer should check:

- **Testnet only.** The refund refuses to run when `PI_SANDBOX` is `false`, so a mainnet deployment cannot send Pi
  from the app wallet even if the variables below are set there by mistake.
- **The destination is never an input.** It is `payments.payer_address` - the address Pi recorded for the payment
  being refunded - copied into the refund row by the claim statement itself. Pi's own record of the new payment is
  then read back and compared with it before anything is signed; a mismatch cancels the payment and sends nothing.
- **One refund per payment, by primary key.** `payment_refunds.payment_id` is the key. The row is written before Pi
  is called, so a second admin, a retry or a replayed request finds the claim taken and stops. A failure that
  provably sent nothing (`failed`) may be retried on the same row; a failure after submitting never is.
- **The amount cannot exceed the payment**, and the refunds for one payment cannot add up to more. The claim
  statement carries the bound and a trigger on the table carries it again.
- **Admin only, with the console's own authorization**, and a **daily cap** on the total value sent
  (`A2U_DAILY_CAP_PI`, default 10 π). A refund that would pass the cap is refused, not queued.

Configuration, on the deployment that sends refunds and nowhere else:

| Variable | What it is |
| --- | --- |
| `PI_WALLET_PRIVATE_SEED` | The testnet app wallet's secret seed: 56 characters, starting with `S`. Its public key must be the wallet that received the payments. A real secret: environment only, never the repository, never a log line. |
| `A2U_DAILY_CAP_PI` | The most Pi one day of refunds may send. Default 10. |

The wallet has to hold testnet Pi to send any: a refund fails at the blockchain step if the app wallet is empty.

**This reverses an earlier rule, on the owner's decision, and the reversal is the point of this section.** This file
used to say, in the strongest terms, that a wallet seed or private key must never be stored in this project's
environment or repository. The owner decided on 21 December 2026 to build A2U so refunds stop being a manual chore
and so the testnet app can meet Pi's five-wallet condition; A2U cannot be built without the app wallet signing, and
that needs the seed. So the rule is now the opposite, with the conditions above: environment only, never the
repository, never a log line, and only on the deployment that sends refunds.

Say it plainly to anyone who has access: **`PI_WALLET_PRIVATE_SEED` is the testnet app wallet's spending key.** Any
person who can read that deployment's environment variables - a Vercel dashboard login, a CI secret, a `.env` file
copied to a laptop - can move that wallet's entire balance. That is acceptable while the wallet holds test play-Pi
and nothing else. It is not acceptable for a wallet holding real Pi, and it is one of the reasons A2U is refused
when `PI_SANDBOX=false`.

### When the refund is refused because the payer changed wallets

Pi may report a different wallet for a user than the one that paid, because a person can change their active Pi
wallet. The refund then stops before anything is signed: the app-to-user payment is cancelled, the refund row is
left `failed`, the payment stays `refund_due`, and the console shows the refusal as the error.

What the operator does next:

1. Ask the payer for their **current** wallet address in the reservation thread. Do not guess it and do not reuse the
   old one: a payment to a wallet somebody no longer holds is money lost.
2. Send the Pi by hand from the wallet app, to the address they gave you (section 2, steps 2 to 4). The manual path
   still works after a `failed` attempt - that is deliberate, because the app sent nothing.
3. Record it with **Refund sent**, pasting the transaction id, and put "address from the buyer in the thread" in the
   reason. The audit row then says where the address came from.

### When a refund reports that nothing was sent

The console can say "nothing was sent" after a submit that failed. That sentence is Pi's record talking, not a
guarantee: if the submit hung rather than failed, the transaction may have reached the chain with its response lost,
and Pi's own record can lag the chain for a moment.

So before pressing again: open that payment in Pi (the message names its payment id) and look for a transaction.
A transaction means the money moved - record it with **Refund sent** and the transaction id, and do not press
refund again. No transaction, a minute or two later, means it is safe to try again; the app will let you, because
the attempt is recorded as `failed`.

### The five transfers Pi asks for before it grants the mainnet app wallet

Five different Pi accounts each make a small payment in the testnet app (a reservation is the natural one), and each
is refunded once from the console. Five payments from five accounts means five refunds to five distinct wallets -
one refund per payment, so nothing can be doubled up.

**Raise `A2U_DAILY_CAP_PI` for that session.** The default is 10 Pi, which is deliberately low, and five refunds of
the default 5 Pi reservation is 25 Pi: the third refund would be refused by the cap and the run would stop there.
Set it to 30 for the session, do the five, then put it back to the default. The cap is per calendar day, counted
from the refund rows, so a run spread over midnight starts again from zero.

## 3. Reservations

- A paid reservation holds a listing until `expires_at` (default `RESERVATION_DAYS=7`). The daily job expires the ones that ran out, releases the listing, and marks the payment `refund_due` with the reason "the reservation expired without an answer from the seller".
- The seller answers from their dashboard: **Confirm the sale** (the listing becomes sold, the buyer keeps the home) or **Release it** (the home returns to the market, and the buyer must be refunded in Pi by hand: section 2).
- If a seller disappears, an admin can release the reservation from the console. The buyer's Pi is still a manual refund.
- One live reservation per listing is enforced by a partial unique index in the database, not by the page: a double tap cannot create two.

## 4. Company verification (the badge)

The badge means "identity and documents were reviewed on this date". It is never chosen by the company itself.

- **Console:** as an admin, **Admin: company verification** → **Verify** with a note of 5 to 500 characters saying what was reviewed. **Remove badge** reverses it and writes the same kind of audit row.
- **Terminal:** `DATABASE_URL=... node scripts/verify-company.js --uid <pi_uid> --note "documents reviewed, file 12"`, and `--unverify` to reverse.
- Changing the company name removes the badge automatically, because the badge belongs to the name that was reviewed.

## 5. Rotating every secret

Rotate one at a time, deploy, and check `npm run smoke:prod` between each. Each rotation has a cost, stated below.

| Secret | Where | Effect of rotating |
| --- | --- | --- |
| `PI_NETWORK_API_KEY` / `PI_API_KEY` | Vercel env + Pi Developer Portal | Payments verification and the Pi API calls fail until both sides match. Rotate in the Portal first, then Vercel, then redeploy. |
| `SESSION_SECRET` | Vercel env | **Every signed-in person is signed out** on the next request, and any session token in flight stops working. That is the point of it, and it is also why you rotate it during a quiet hour. |
| `CRON_SECRET` | Vercel env | The daily job stops until Vercel's cron sends the new value. Update both in the same minute. |
| Database credentials | Neon → Roles → reset password, then Vercel `DATABASE_URL` | The app answers 500 on every data route until the new URL is deployed. Do it in one sitting: reset, paste, redeploy, run the smoke set. |
| Object-storage keys | Neon storage / S3 → new key pair, then Vercel `OBJECT_STORAGE_*` | Photo uploads fail until redeployed; existing photo URLs keep working. |
| AI keys (`GEMINI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`) | provider console, then Vercel | Marwan stops answering if every key is bad; with two providers set, the second answers. |
| `HEALTH_KEY` | Vercel env | The health endpoint answers 401 to the old key. Update the monitor in the same minute or it will alert. |
| `ALERT_WEBHOOK_URL` | Vercel env | The daily summary stops arriving. Nothing else changes. |

Never paste a secret into a chat, an issue, a commit or a log. The app's logger redacts anything that looks like one; your terminal history is not so careful.

## 6. When the Pi API is down

- Sign-in fails: the page shows the Pi login button and nothing happens. The app is otherwise readable: listings, search, and the maps keep working.
- Payment verification fails: `_pay.js` leaves the payment `unapplied` with a note rather than marking it completed. Nothing is lost: when Pi is back, the daily job reconciles it, and a payment that cannot be applied ends as `refund_due`.
- Nothing to do but wait, and then run the daily job once by hand:
  `curl -H "Authorization: Bearer $CRON_SECRET" "https://forsale-homes.vercel.app/api/health?job=daily"` — it returns what it expired, reconciled and alerted.

## 7. The database is unreachable

1. Vercel → the project → Logs, filter `"event":"request"` with `status:500`, and read `error.message`.
2. Neon console → the project → is the branch awake? A scale-to-zero branch wakes on the first query; the first request after that is slow, not broken (section 9).
3. Neon → **Roles** → is the app role's password the one in `DATABASE_URL`? A rotated password that was not deployed looks exactly like an outage.
4. Neon → **Monitoring** → connection count. `PGPOOL_MAX` defaults to 3 per instance; a spike in instances with a low Neon connection limit is a real cause.
5. If the branch itself is damaged: section 10, restore.

## 8. A migration that did not reach the database

The code degrades safely when a migration is absent, which is exactly why it can go unnoticed. Signs:

- `/api/health` → `schema` shows `false` for a feature you deployed.
- A log line `"event":"schema_fallback"` with `feature: "listings"` and the columns it dropped: the map pin or the badge is missing for everyone.

Procedure: open the SQL the migration ships (`db/schema.sql` for the geo columns, the migration notes in the README for the rest), run it in the Neon SQL editor **on the branch that is actually serving**, then read the result back:

```sql
select column_name from information_schema.columns where table_name='listings' and column_name in ('lat','lng');
select conname from pg_constraint where conrelid='listings'::regclass and contype='c';
```

Then re-read `/api/health` and confirm the flag turned true. DDL runs as the owner role: `forsale_app` is not the table owner, so run it in the Neon editor, not through the app's connection string.

## 9. Cold starts, the connection pool, and round trips

A branch that scales to zero wakes on the first query. Measured on this project: about 4 s for the first request, about 0.7 s warm. `/api/health` reports `runtime.db_ms` so this is a number, not a feeling.

### The pool (`api/_db.js`)

One pool per process, created on the first query and reused for every later one in that instance.

| Setting | Value | Why |
| --- | --- | --- |
| `max` | 3 (`PGPOOL_MAX` overrides) | One invocation is one request issuing a handful of queries; a server-sized pool would only hold connections open |
| `idleTimeoutMillis` | 10 s | An idle instance should not keep a connection, which is also what lets the compute suspend |
| `connectionTimeoutMillis` | 10 s | An unreachable database answers in ten seconds instead of hanging the function |
| `allowExitOnIdle` | true | A finished invocation does not keep the process alive for a socket |
| `statement_timeout` | 15 s | A runaway query is cut off by the server; longer than the function's own budget on purpose |
| `application_name` | `forsale` | The connections are identifiable in the database's own views |
| `ssl` | on, `rejectUnauthorized: false` | Encrypted everywhere except a local database; verification is off because the platform chain is not in the image |

The URL's `sslmode` parameter is stripped before the pool is built: the driver warns on every connection when it sees
an alias, and each warning lands in the runtime log at error level, which inflates the project's error rate with lines
that are not failures. The TLS settings are set explicitly instead.

### Round trips

- A search page (`GET /api/listings`) is **one** statement.
- A single listing is one read plus the seller-trust aggregate, which is cached for a minute per seller.
- A dashboard view is one read per panel it shows, not one per row.
- A transaction (`db.tx`) takes one connection for its whole duration and releases it even when it throws.

What was measured here and deliberately **not** changed: giving each request a single connection for its whole
lifetime (rather than one per statement) would need request-scoped state through `AsyncLocalStorage`, and the current
shape releases each connection as soon as its statement finishes, which is the behaviour Neon's pooled endpoint is
designed for. Changing it would be a refactor with no measured win, so it was left alone.

### Settings the owner decides in the Neon dashboard

- **Scale-to-zero (suspend delay).** Neon → the branch → Compute → suspend delay. A longer delay means fewer cold
  starts and more billed compute hours; a shorter one the reverse. Nothing in the app depends on being warm: the daily
  job is written to be true whenever it runs, and `/api/health` reports `runtime.db_ms` so the effect is measurable.
- **The pooled connection string.** Neon offers a pooled endpoint (PgBouncer) next to the direct one. With it, more
  concurrent functions share fewer server connections; without it, each function instance talks to the compute
  directly. `DATABASE_URL` decides which one this app uses, and it is an environment variable the owner sets, not
  something the code chooses. The pool above is small enough for either.
- **A separate preview database.** Preview deployments and production currently share one database unless someone
  separates them. `PROD_DATABASE_URL_FINGERPRINT` exists so a preview refuses to seed its demo fixtures into
  production data, but that is a guard, not a separation: the preview environment should have **its own** Neon branch,
  with its own `DATABASE_URL`, so a preview migration or a demo seed can never reach production rows.

## 10. Backup branch and a restore drill

Do this drill once, record the date, and repeat before mainnet.

1. Neon console → the project → **Branches** → **New branch** → *from* the production branch, at *current* data. Name it `drill-YYYYMMDD`. This is a copy: the production branch is not touched.
2. Point a preview deployment at the copy: Vercel → the preview environment → `DATABASE_URL` = the new branch's connection string. Deploy a preview from `main`.
3. Open the preview and check three things: the home page lists the same number of real listings as production, a listing detail page opens, and `/api/config` answers `db: true`.
4. Record the outcome below. If any of the three is wrong, the drill failed and the backup is not trusted.
5. Delete the drill branch when you are done (Neon → Branches → the branch → Delete). Deleting a *copy* is safe; never delete the production branch.

| Drill date | Branch used | Result | Notes |
| --- | --- | --- | --- |
| _not yet run_ | | | |

A point-in-time restore is a different operation (Neon → **Restore**), and it rewrites history on a branch. Take a backup branch first, always, so a bad restore is itself reversible.

## 11. Incident template

Copy this into a file, fill it in during the incident, and keep it. The value is in what it forces you to write down.

```
Incident: <one line>
Started (EET): <time>        Noticed by: <you / monitor / a person>
What people saw: <the page, the action, the error text>
Blast radius: <who, how many, which data>
Timeline (EET):
  <time> what you checked, what you found
  <time> what you changed
Cause: <the one sentence you would tell the owner>
Fix: <commit or action>
Data lost or exposed: <none / what>
Follow-ups: <each with an owner and a date>
```

Rules during an incident: change one thing at a time, write down what you changed before you change it, and never edit the database by hand while you are unsure which branch you are on.

## 12. Owner decisions still open

- Admin role on production (nothing in the console works until an account has it).
- ~~The four placeholders `npm run check:mainnet` refused on~~ resolved 21 December 2026: the legal name, the contact
  address and the governing law are in both pages, the retention period is 24 months from the account's last activity,
  and the gate exits 0. Still open from that group: `CONTACT_EMAIL` set on each Vercel project, and a lawyer's review
  of the terms.
- Retention for anonymised payment rows, and for the `events` table.
- `ALERT_WEBHOOK_URL`, and now optionally the Telegram sink.
- The Neon scale-to-zero delay, the pooled connection string, and a separate database for preview (section 9).
- Whether to apply for an app-to-user (outgoing) wallet, which is the only way refunds could ever be automatic
  (section 2a). Nothing is built until Pi approves it.

## 13. Suspending an account

A suspended account can read everything and write nothing. It can still finish money that is already in flight - a
payment that completes or is cancelled - and it can still delete its own account.

To suspend someone:

1. Console → **Users** → type at least three letters of the username → pick the account.
2. Look at the counts before you decide: listings by status, reservations by status, payments by status, and the
   reports against their listings by reason. There is no wallet address and no message body on this screen, by design.
3. Write the reason (5 to 500 characters) in the field beside the button, then press **Suspend** twice: the first press
   asks, the second acts.
4. What happens in one transaction: `suspended_at`, `suspended_by` and `suspended_note` are set; their **active**
   listings become `hidden`; the audit row is written, and its note records how many listings were hidden.
5. What does not happen: reservations, payments and company memberships are untouched. A buyer's reservation is not
   cancelled by someone else's suspension, and a payment that is owed still shows in **Money**.

**Unsuspending** is the same screen and the same two presses. It restores the ability to write and nothing else: the
listings the suspension hid stay hidden until their owner shows them again, because that is the owner's decision and
not the admin's.

A suspended account is told so in the app: a banner with the support contact, and the write buttons refuse with the
same sentence. It is not told who suspended it or why - that is in the audit log, which is the record.

## 14. The admin console

Reached from the account sheet, one menu item that only appears when the profile's platform role is `admin`. It is its
own view at `#admin/<tab>`, and only the tab you open asks the server for anything.

| Tab | What it answers |
| --- | --- |
| Overview | Labelled counts for the last 14 days: new accounts, new listings, payments and reservations by status, flagged listings open, refunds due |
| Reports | Every flagged listing with its photos, description, price, city and seller, every report with its reason and date (never the reporter), and Restore / Delete with a required note. The duplicate-photo queue is here too |
| Money | Payments that need a human: unapplied, refund due, and approved-but-quiet for over an hour (labelled stuck). The address to refund to, the note, and the optional transaction id |
| Users | Search by username, the account's counts, and Suspend / Unsuspend |
| Companies | The verification badge, granted and revoked with a note inside the confirmation step |
| Audit | The log: who did what to whom, when and why, fifty at a time |
| Funnel | How many of each allowlisted event happened on each day, counted by the database |

Every decision needs a reason of 5 to 500 characters, and the destructive ones are two-step: the first press asks, the
second acts. Nothing is edited or deleted from the console; every change is a new audit row.

## 15. Reading the audit log

**Audit** tab, or `GET /api/my?what=admin-audit`. Newest first, fifty rows a page, filterable by action and by target.

- The cursor is opaque and keyset-based on `(created_at, id)`. Use the **Load more** button rather than constructing
  one: a cursor that was not issued by the server is refused.
- Each row names the admin, the action in words, the target as `@username` or a listing title when it resolves, the
  note and the time.
- There is no edit and no delete anywhere. The table itself refuses both with a trigger, so even a database client
  cannot rewrite history - if you ever need to correct a record, write another one.

What to look for in a weekly read: suspensions with no note (there should be none), refunds recorded without a
transaction id, and any burst of decisions on one target.
