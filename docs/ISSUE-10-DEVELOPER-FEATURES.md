# Issue 10: developer projects, progress, installments and attribution - design only

**Status: design. No SQL applied, no code written, nothing enabled.** The review says this waits until 1 to 9 are done
and the owner has approved the design. This file is the design he is being asked to approve; it is written to be argued
with before it is built.

## What developers are asking for

A company that builds and sells units needs four things the platform does not model:

1. **A project**: one building with many units, not one listing per flat typed in by hand.
2. **Progress**: what has been built, with dates and photos, so a buyer paying in instalments can see the thing they
   are paying for.
3. **Instalments**: a schedule of payments over time.
4. **Attribution**: which agent or partner brought the buyer, so commission can be agreed and paid.

## The one rule that shapes all of it

**Every instalment is a Pi payment the buyer approves, one at a time.** There is no stored card, no automatic debit, no
standing order, and nothing that takes money because a date arrived. A schedule is a plan the buyer sees; each payment
on it is a Pi payment they approve in Pi Browser, exactly like the listing fee and the reservation today. That is what
keeps this app inside the Pi policy rules - Pi login only, Pi only, no other currency - and it is also what makes a
missed instalment harmless: nothing charges, the instalment simply shows as overdue.

## Data model, additive only

Written out here, not applied. Every table is `create table if not exists`, nothing alters an existing table, and the
migration would run before any code that reads it.

```sql
create table if not exists projects (
  id            uuid primary key default gen_random_uuid(),
  company_uid   text not null references profiles(pi_uid),   -- a company account, as listings already do
  name          text not null check (char_length(name) between 3 and 120),
  city          text not null,
  description   text not null default '',
  handover_at   date,
  created_at    timestamptz not null default now()
);

create table if not exists project_units (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references projects(id) on delete cascade,
  listing_id    uuid references listings(id),                -- the public page a buyer already knows
  label         text not null,                               -- "Unit 4B"
  price_pi      numeric not null check (price_pi > 0),
  status        text not null default 'available'
                check (status in ('available','reserved','sold')),
  created_at    timestamptz not null default now()
);

create table if not exists project_updates (                  -- the progress feed
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references projects(id) on delete cascade,
  posted_by     text not null,
  body          text not null check (char_length(body) between 1 and 2000),
  photos        text[] not null default '{}',
  progress_pct  int check (progress_pct between 0 and 100),
  created_at    timestamptz not null default now()
);

create table if not exists installment_plans (
  id            uuid primary key default gen_random_uuid(),
  unit_id       uuid not null references project_units(id) on delete cascade,
  buyer_uid     text not null,
  total_pi      numeric not null check (total_pi > 0),
  created_at    timestamptz not null default now(),
  unique (unit_id, buyer_uid)
);

create table if not exists installments (
  id            uuid primary key default gen_random_uuid(),
  plan_id       uuid not null references installment_plans(id) on delete cascade,
  seq           int not null,
  due_on        date not null,
  amount_pi     numeric not null check (amount_pi > 0),
  status        text not null default 'scheduled'
                check (status in ('scheduled','paid','overdue','cancelled')),
  payment_id    text references payments(pi_payment_id),      -- the Pi payment the buyer approved
  paid_at       timestamptz,
  unique (plan_id, seq)
);

create table if not exists attributions (
  id            uuid primary key default gen_random_uuid(),
  unit_id       uuid not null references project_units(id) on delete cascade,
  agent_uid     text not null,                                -- an account, never a name and address
  role          text not null check (role in ('agent','partner')),
  agreed_at     timestamptz not null default now(),
  note          text check (note is null or char_length(note) <= 500),
  unique (unit_id, agent_uid, role)
);
```

Three deliberate choices:

- **`installments.payment_id` points at the existing `payments` table.** An instalment is not a second money system: it
  is a row in the ledger with `kind = 'installment'` (a widening of the `payments_kind_check`, which is additive), so
  the invariants, the refund path, the console and the audit trail all apply to it unchanged.
- **No amount is stored anywhere that a browser can change.** The schedule is written by the server from the plan, and
  the amount a Pi payment carries is compared against the schedule row before it is approved, the way the listing fee
  and the reservation are compared today.
- **Attribution stores accounts, not people.** An agent is a `pi_uid`. No email, no phone, no address - the privacy page
  stays true without a new paragraph about contact data.

## How the pieces use what exists

- **Login and identity**: unchanged. Pi only.
- **Public pages**: a project is a page built from `projects` + its units; each unit that is for sale is an ordinary
  listing, so search, the map and the share cards keep working without a second code path.
- **Money**: `api/pi/approve.js` gains one branch, `kind = 'installment'`, that checks the amount against the schedule
  and the buyer against the plan, then takes a hold the same way a reservation does. Completion marks the instalment
  paid in the same statement that completes the payment.
- **Refunds**: an instalment that has to go back uses `refund_due` and the console exactly as a reservation fee does.
  No new refund path.
- **Progress**: `project_updates` is a feed; a buyer on a plan sees it, a visitor sees the public parts.

## What is explicitly out of scope

- No automatic debit, no card, no stored payment method, no "charge on the due date".
- No commission payment automation: attribution is recorded, and paying an agent stays a hand-made Pi transfer with the
  existing admin path.
- No new Vercel function: the routes belong in `api/my.js` and `api/listings.js` behind their existing `what=` switches.

## The decisions the owner has to make before any of this is built

1. Does a developer project page replace individual listings for a building, or sit beside them?
2. What happens to a plan when a buyer misses an instalment: does the unit return to `available`, and on what day?
3. Is a listing fee charged per unit, per project, or not at all for a developer?
4. Who may see the progress feed: anyone, or only buyers on a plan?

Until those are answered this file is the whole of issue 10, and the answer to "what was built" is: nothing.
