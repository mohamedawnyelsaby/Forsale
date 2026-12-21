# Mainnet go/no-go checklist / قائمة الانتقال إلى الشبكة الرئيسية

> **بالعربية، باختصار:** لا انتقال إلى الشبكة الرئيسية قبل أن تُعلَّم كل بنود هذه القائمة. كل بند له دليل مكتوب، لا انطباع. المتطلبات الخاصة بـ Pi يجب أن يتحقق منها المالك من وثائق Pi الرسمية الحالية، لأننا لا نستطيع التحقق منها من هنا.

Nothing here moves the app toward mainnet by itself. This file is the gate, and every line needs evidence written next to it: a date, a link, a commit, or a screenshot path.

## A. The sandbox plan passed

- [ ] `docs/SANDBOX-TEST.md` run end to end on a real phone in Pi Browser, with two accounts, on the sandbox.
- [ ] The pass/fail table is filled in, signed, and every failure is either fixed or written down as accepted with a reason.
- [ ] The failure-injection steps were run, not skipped: app closed mid-payment, cancel at the sheet, double-tap, expiry.

Evidence: ____________________  Date: __________

## B. The placeholders are resolved

The four values are the owner's, confirmed by him on 21 December 2026, and written into `public/privacy.html` and
`public/terms.html` in both languages: his legal name (he is an individual, not a company), an address he reads, Egypt
as the governing law, and a retention period of 24 months from the account's last activity.

- [x] The legal name in `public/terms.html` and `public/privacy.html` replaced with the real one, in both languages.
- [ ] The contact address replaced with an address someone actually reads, and `CONTACT_EMAIL` set in the environment
  so the app shows it. The address is on both pages; the variable is still the owner's to set on each Vercel project.
- [ ] The governing law replaced, and confirmed with a lawyer. It is written in both pages; no lawyer has seen it yet.
- [x] The retention period the owner decided (24 months from the account's last activity) written into
  `public/privacy.html` in both languages, and the maintainer comment that carried the token replaced with the values.
- [x] `npm run check:mainnet` exits 0 (it lists every remaining placeholder and refuses while any remain).

These four were exactly the tokens the gate refused on, and `tests/mainnet-doc.test.js` fails if this list and the
gate drift apart again: a fourth token once appeared in a page and not here, so section B could be ticked green while
`npm run check:mainnet` was still red. The gate is green now, and the same test holds the line from the other side: a
placeholder added later has to be named here.

These are the owner's decisions, not engineering's. The app never invents a legal name, an address or a jurisdiction.

## C. A restore was proven

- [ ] A Neon backup branch was created and a preview deployment was pointed at it (RUNBOOK section 10).
- [ ] The drill table in RUNBOOK.md carries a date and a result.
- [ ] A point-in-time restore was performed at least once on a copy, and the copy was deleted afterwards.

Evidence: ____________________  Date: __________

## D. The owner has the admin role, and the console works

- [ ] An admin account exists on the mainnet database (`scripts/make-admin.js grant <username> --yes`, or the SQL in the README).
- [ ] The console opens for it: Activity, Funnel, Photos to review, Money waiting, Flagged listings, company verification.
- [ ] A second, ordinary account gets 403 from every admin endpoint.

Evidence: ____________________  Date: __________

## E. Alerts are wired to a human

- [ ] `ALERT_WEBHOOK_URL` set and a test alert received (the daily job posts a counts-only summary).
- [ ] Optionally `ALERT_TELEGRAM_BOT_TOKEN` and `ALERT_TELEGRAM_CHAT_ID` set, and a test message received.
- [ ] An uptime monitor on `/api/health?key=...` every five minutes, alerting the same human.
- [ ] Someone is named as the person who reads the alert, with a response time they agreed to.

Evidence: ____________________  Date: __________

## F. The CSP decision is recorded

- [ ] Either the report-only policy was promoted to enforcing after the conditions in the README held for about a week of real Pi Browser sessions, or the decision to keep it report-only is written down with the reason and a review date.
- [ ] If promoted: the enforcing policy keeps the same allowlist, and `frame-ancestors` still permits Pi Browser.

Written down: `docs/CSP-DECISION.md` (21 December 2026) - report-only on purpose, what the enforcing header covers
today, why the rest is not enforced yet, the four conditions the README sets, and a review date of 18 January 2027.
The tick on the first line and the date below are the owner's, not the document's.

Evidence: ____________________  Date: __________

## G. Pi's own requirements, verified by the owner

The full table, with sources and with the evidence in this repository, is **`docs/PI-POLICY-AUDIT.md`**. It is the file
to read before this section: it separates what the code proves (and what a test fails on), what only the owner can do,
and what only Pi can accept. Nothing below may be ticked because the code looks right.

These lines use Pi's Mainnet Listing Requirements and [Launch](https://pi-apps.github.io/pi-sdk-docs/Launch).
The Launch page describes the official incoming wallet step and the conditional outgoing wallet step.

- [ ] Developer identity verification (KYC) complete in the Pi Developer Portal - **owner only; no code can prove it**.
- [ ] Branding and domain: the domain does not start with "pi", and no Pi logo, colour or design element is used -
  **owner's judgement**, with the audit recording what is checkable.
- [ ] A production domain verified for one app only, and the mainnet app registered in the Developer Portal.
- [ ] `PI_SANDBOX=false`, the mainnet app key in `PI_NETWORK_API_KEY`, the mainnet `PI_VALIDATION_KEY`, and
  `/validation-key.txt` reachable. `npm run smoke:prod` fails while a deployment says mainnet and serves the testnet
  fallback key, or a value that is not a 128-character hex key, so this line is checked by that run rather than left to
  be read. The run is a manual step (RUNBOOK section 1): nothing in CI or in the Vercel build calls it, so it proves
  this line only on the days someone runs it.
- [ ] Generate the app wallet keypair, apply for an Incoming Multisig Wallet for U2A, allow time for Pi Core Team review, and connect the approved wallet in the Developer Portal.
- [ ] If the app needs A2U, check eligibility and apply for an Outgoing Wallet. Pi currently limits A2U to testnet and selected mainnet apps.
  Forsale implements A2U **on testnet only** (RUNBOOK section 2a): it refuses to send when `PI_SANDBOX=false`. A
  mainnet refund is the manual procedure in RUNBOOK section 2 until Pi approves an outgoing wallet for this app.
- [ ] The testnet app has made A2U payments to five distinct wallets, which is Pi's condition for the mainnet app
  wallet. RUNBOOK section 2a says how to produce them.
- [ ] A second Vercel project (or environment) for mainnet, with its own Neon branch and its own environment variables.
- [ ] The Pi App Studio / mainnet checklist read in full, and any item not covered here written into this file.

The policy itself is now guarded by `tests/pi-policy.test.js`, which fails if an off-origin link, a new tab,
`window.open(`, a second login method, an email or phone field, or any currency but Pi comes back. That is a guard
against regression, not evidence that Pi has accepted the app.

Evidence: ____________________  Date: __________

## H. A first-weeks cap on activity

- [ ] A number agreed for the first two weeks: the maximum number of live listings, and the maximum number of reservations per day, with the person who watches them named.
- [ ] `AI_DAILY_CAP` and `AI_USER_DAILY_CAP` set to values the owner is willing to pay for on day one (defaults: 2000 and 30).
- [ ] The refund procedure in RUNBOOK section 2 walked through once with a real (small) payment, so the first real refund is not the first time anyone has done it.
- [ ] Someone checks `/api/health` and the console every day for those two weeks, and writes down what they saw.

Evidence: ____________________  Date: __________

## What is deliberately not in this run

- The per-listing "checked" badge: specified, not built.
- The Vite split (`docs/T14-VITE-PLAN.md`): stopped on its own escape clause, five jsdom harnesses would need rewriting first.
- Enforcing CSP: the decision in section F, written down in `docs/CSP-DECISION.md`, not a default.
- Automatic refunds and payouts on mainnet: A2U is implemented for testnet only, so a mainnet refund is still manual and the RUNBOOK says so.
