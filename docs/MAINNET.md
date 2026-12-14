# Mainnet go/no-go checklist / قائمة الانتقال إلى الشبكة الرئيسية

> **بالعربية، باختصار:** لا انتقال إلى الشبكة الرئيسية قبل أن تُعلَّم كل بنود هذه القائمة. كل بند له دليل مكتوب، لا انطباع. المتطلبات الخاصة بـ Pi يجب أن يتحقق منها المالك من وثائق Pi الرسمية الحالية، لأننا لا نستطيع التحقق منها من هنا.

Nothing here moves the app toward mainnet by itself. This file is the gate, and every line needs evidence written next to it: a date, a link, a commit, or a screenshot path.

## A. The sandbox plan passed

- [ ] `docs/SANDBOX-TEST.md` run end to end on a real phone in Pi Browser, with two accounts, on the sandbox.
- [ ] The pass/fail table is filled in, signed, and every failure is either fixed or written down as accepted with a reason.
- [ ] The failure-injection steps were run, not skipped: app closed mid-payment, cancel at the sheet, double-tap, expiry.

Evidence: ____________________  Date: __________

## B. The placeholders are resolved

- [ ] `[[OWNER_LEGAL_NAME]]` in `public/terms.html` and `public/privacy.html` replaced with the real legal name.
- [ ] `[[CONTACT_EMAIL]]` replaced with an address someone actually reads, and `CONTACT_EMAIL` set in the environment so the site shows it.
- [ ] `[[GOVERNING_LAW]]` replaced with the governing law, confirmed with a lawyer.
- [ ] `npm run check:mainnet` exits 0 (it lists every remaining placeholder and refuses while any remain).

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

Evidence: ____________________  Date: __________

## G. Pi's own requirements, verified by the owner

These are listed from Pi's "Mainnet Listing Requirements" and PiNet documentation as they read when this file was written. **I could not verify them against Pi's current official documentation from here, and they change**: the owner must read the current versions and tick each line.

- [ ] Developer identity verification (KYC) complete in the Pi Developer Portal.
- [ ] A production domain that does not start with "pi" and is not the testnet domain (a URL can be verified for one app only).
- [ ] The mainnet app registered in the Developer Portal, with the domain verified.
- [ ] `PI_SANDBOX=false`, the mainnet app key in `PI_NETWORK_API_KEY`, the mainnet `PI_VALIDATION_KEY`, and `/validation-key.txt` reachable.
- [ ] A second Vercel project (or a separate environment) for mainnet, with its own Neon project and its own env vars. Test data must never mix with real data.
- [ ] The Pi App Studio / mainnet checklist read in full and any item not covered here written into this file.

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
- Enforcing CSP: the decision in section F, not a default.
- Automatic refunds and payouts: Pi App-to-User payments are not implemented, so refunds are manual and the RUNBOOK says so.
