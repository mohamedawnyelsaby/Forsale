# Forsale — the fix ledger

One row per item. Read this first in every session; it lands with every fix PR.

**How to read it.** `status` is one of todo, in progress, PR open, merged, verified, blocked. `PR` and `commit` are
filled when they exist, not before. `evidence` is the test name, the screenshot or the log line that proves the
row's claim; a row with no evidence is not done. `open question` is anything only the owner can answer — it is never
closed by guessing.

An item is done only when all seven gate points hold (work queue §1). Nothing is merged without the owner writing
`merge PR #N`, and no item is verified without his phone check.

**PR #16.** Branch `fix/a1-close-paid-reservations`, base `main` at `72edd38`. It carries this ledger and item A1.

## The queue

| id | item | status | PR | commit | evidence | open question |
|----|------|--------|----|--------|----------|---------------|
| A1 | Close paid reservations by a code setting, **closed by default**; existing records keep working; terms updated | merged | #16 | c555528 (merge of 6cf16a5) | `tests/pi-flows.test.js` (refused before Pi's approve call; a payment approved before the close still completes), `tests/reservations-closed-ui.test.js` (no buy button, no fee, seller conversation kept), `tests/reservations.test.js` (release and confirm still work), `tests/jobs.test.js` (expiry still refunds), `tests/admin.test.js` (a refund can still be marked sent) | See A1's note below: the page has no way to message a seller without a reservation, and giving one would need a schema change |
| A1b | A free buyer-to-seller contact path for a buyer who never reserved. **Design, schema SQL, abuse limits and privacy text first; no code until the owner approves that design** | blocked on design approval | | | `messages.reservation_id` is `NOT NULL` today (`db/schema.sql:209`), so no thread can exist without a reservation | What may be sent, how it is rate-limited per account and per IP, what the seller is told about the sender before replying, who may read the thread, and what the privacy page must disclose |
| A2 | The owner never sees a buy button on his own listing | in progress | | | audit P10 (button rendered for the owner), owner correction in the note below | Which server field says "this listing is mine"? Proposal: `owner: true` on the listing row, never the username |
| A3 | A refused or failed payment call shows a clear message; `/api/pi/cancel` response handled; an 8s Pi timeout is not an unexplained 500 | todo | | | | |
| A4 | No "refunded" button on an "approved" row | todo | | | audit P3: `public/admin.js:269` renders it unconditionally, `api/_my_admin.js:449` refuses it | |
| A5 | Closing rule for payments stuck in "approved", from Pi documentation. Design approval first | blocked on design approval | | | audit P4 and §4 of the Stage 1 audit | The owner's rule (below) is accepted as design only and is not built |
| A6 | `storePayer` never overwrites an address with null | todo | | | | |
| B1 | Enforced `frame-ancestors` keeping Pi Browser | todo | | | | |
| B2 | `make-admin` revoke writes 'user' | todo | | | | |
| B3 | `api/ai.js` refuses suspended and deleted accounts | todo | | | | |
| B4 | AI limits do not fail open on database errors | todo | | | | |
| B5 | Demo mode cannot act on real listings | todo | | | | |
| B6 | Database pool error handler | todo | | | | |
| B7 | Session revocation: design approval first | blocked on design approval | | | | |
| B8 | Users never see environment variable names in errors | todo | | | | audit P7 |
| C1 | Sticky headers with the health banner | todo | | | | audit P2 |
| C2 | Safe areas at the bottom | todo | | | | audit P16, P17 — see the P17 note: do not drop `--sb` before a phone check in Pi Browser |
| C3 | Marwan chat input not covered | todo | | | | audit P1 |
| C4 | Console dates readable and in order; Arabic names | todo | | | | audit P5, P6, P11 |
| C5 | Wrong reservation counters | todo | | | | audit item 6 — see the C5 note: **not disproved** |
| C6 | Listings visible on the first screen | todo | | | | audit P9 |
| C7 | Empty search message | todo | | | | |
| C8 | Arabic aria-labels, 44px targets | todo | | | | audit P14, P15 |
| C9 | Publish button shows the fee from `/api/config` | todo | | | | |
| D | AI review and automatic publishing (Stage 5). Design, cost, privacy text and any SQL approved before code | todo — after A1 is verified | | | | Also carries audit item 12: which AI provider variable names exist on each Vercel project, unreadable without the owner's dashboard |
| E | `test:fuzz` and `test:integration` still use `--test-force-exit`; give them the same guarantee | todo | | | | |

## The Stage 1 audit findings, mapped

| id | item | status | PR | commit | evidence | open question |
|----|------|--------|----|--------|----------|---------------|
| P1 | Chat input and Send behind the fixed tab bar (High) | todo → C3 | | | audit §1, `36-marwan-input-at-bottom-*.png` | |
| P2 | Content scrolls in a 32px band above the sticky header (High) | todo → C1 | | | audit §1, `06-listing-scrolled-*.png` | |
| P3 | "Refund sent" rendered on rows the server refuses (High) | todo → A4 | | | audit §1, `33-admin-money-approved-*.png` | |
| P4 | `reconcile()` never closes an `approved` row that expired (High) | blocked → A5 | | | audit §1 and §4 | The owner's rule is accepted as design only, see the A5 note |
| P5 | Per-day rows print `Date#toString()` and are out of order (Medium) | todo → C4 | | | audit §1, `32-admin-perday-*.png` | |
| P6 | English internal names in the Arabic console (Medium) | todo → C4 | | | audit §1, `30-admin-checks-ar.png`, `31-admin-jobs-ar.png` | |
| P7 | Environment variable names reach users (Medium) | todo → B8 | | | audit §1, `37-photo-upload-error.png`, `23-pay-refused-envvar.png` | |
| P8 | Owner console Money rows overflow horizontally in Arabic (Medium) | todo → C10 (new: layout group) | | | audit §1, `33-admin-money-approved-ar.png` | |
| P9 | Home hero fills the first screen, no listing visible (Medium) | todo → C6 | | | audit §1, `01-home-en-light.png` | |
| P10 | Buy button shown to the listing's own owner (Medium) | in progress → A2 | | | audit §1, `38-own-listing-buy.png` | The guard must read an ownership flag from the server, not the username (see the A2 note) |
| P11 | Latin `en-GB` stamp inside an Arabic sentence (Low) | todo → C4 | | | audit §1, `18-admin-overview-ar-light.png` | |
| P12 | Seller dashboard title truncates to "Seller dashbo…" (Low) | todo → C11 (new: layout group) | | | audit §1, `09-dash-seller-en-light.png` | |
| P13 | Funnel day badge wraps inside its circle (Low) | todo → C12 (new: layout group) | | | audit §1, `19-admin-overview-bottom-ar-light.png` | |
| P14 | `aria-label="Save"` stays English on the Arabic listing page; Leaflet controls (Low) | todo → C8 | | | audit §1, `05-listing-own-ar-light.png` | |
| P15 | 15+ touch targets under 44×44 (Low) | todo → C8 | | | audit §1, `measurements.json → smallTargets` | |
| P16 | Account sheet has no bottom safe-area inset (Low) | todo → C2 | | | audit §1, `12-account-bottom-ar-light.png` | |
| P17 | Bottom inset is a UA sniff (`--sb`), not `env()` (Low) | todo → C2 | | | audit §1, `public/index.html:1351` | Do not remove the `--sb` fallback before a phone check in Pi Browser (see the P17 note) |

New sub-items created here because the audit found something no queue item covers: **C10** (P8), **C11** (P12),
**C12** (P13). They join group C when it is worked.

## The owner's corrections

Four corrections were given by the owner on 28 December 2026. They override the audit where the two disagree, and
they are recorded here rather than in a commit message so they cannot be lost.

**C5 — item 6 is NOT disproved.** The audit's verdict ("disproved for this commit") is wrong.
`public/index.html:825-826` counts every reservation regardless of status and says they need a reply, where only
`paid` ones do. Reproduce it with a released row and an expired row: the dashboard's "need a reply" number counts
them, and no listing can answer them. It belongs to C5, and C5 stays open until a test with those two rows proves the
count is right.

**A2 — item 9, the guard failed in real life.** The mock showed the client guard working, but production logs on
27/12 at 23:12 show a `reserve` request on the owner's own listing reaching the server. So the guard at
`public/index.html:681` (`x.seller === user.username`) did not hold in production. Find out why, and do not rely on
the username: use an ownership flag from the server. The client check stays as a courtesy, never as the guard.

**P17 — do not remove the `--sb` fallback.** The audit proposes dropping the UA sniff and using
`env(safe-area-inset-bottom)` alone. Not before a phone check in Pi Browser: the owner's screenshots show content
under the system bar there. Keep the fallback until the phone check says it is unnecessary.

**A5 — P4's rule is accepted as design only.** The closing rule for an `approved` payment is a design, not a build
order yet, and it must also cover two cases the audit's version leaves open: Pi answering that it has no such
payment, and a cancel call that fails. In both, leave the ledger row where it is and raise an incident — never move a
row on a guess.

## A1 — what was built, and what is still open

**Built.** A code setting, `SETTINGS.reservations_open` in `api/_data.js`, default `true` (reservations open, the
behaviour main already has). Set to `false` and deployed, and:

- `api/pi/approve.js` refuses a new reservation inside the `reserve` branch, before Pi's approve call and before any
  ledger row, with 409 and a plain reason. The buyer sees it in the payment sheet and no Pi moves.
- `/api/config` carries `reservations_open`, so the page knows without a second request.
- The listing page renders no buy button (neither the in-page one nor the fixed bottom bar) and no fee text, in both
  languages; it says reservations are paused where the button was, and the seller conversation a buyer already has
  is one tap away.
- The terms (`public/terms.html`, English and Arabic) say reservations may be paused, that no fee is charged while
  they are, and that an existing reservation keeps its seven days and its refund rules.
- Existing records are untouched, proven per path: completing (`pi-flows`), releasing and confirming
  (`reservations`), expiring (`jobs`), refunding (`admin`).

**Merged.** The owner wrote `merge PR #16` on 28 December 2026. Main is at merge commit `c555528` (the branch head
was `6cf16a5`, and CI `npm test` and `real-postgres` were both green on that exact head before the merge). Both
projects serve the merged code: `/api/config` on `forsale-homes.vercel.app` and on `forsale-mainnet.vercel.app`
returns `"reservations_open": false`. GitHub's own pull-request record still shows #16 as open rather than merged,
because the merge commit was pushed to `main` from a clone instead of through GitHub's merge button; the commits are
in `main` and the PR is not a place to pretend otherwise. A1 is verified only after the owner's phone check.

**The default.** The first version of this PR shipped the setting as `true`, which meant merging it closed nothing.
The owner rejected that on 28 December 2026 and it now ships `false`: a deploy of this branch takes no new
reservations. The tests whose flows need reservations open set the flag to `true` in their own setup, without
changing a single assertion, and `tests/reservations-default.test.js` asserts the shipped default from a process
that never touched it — setting and public config both `false`, a reservation refused, and a listing fee still
approved. Whoever sets it back to `true` must change the reservations paragraph in `public/terms.html` and the
closed note in `public/index.html` in the same change; the comment on the setting says so.

**Open, for the owner: decided.** The app has no way to message a seller without a reservation
(`messages.reservation_id` is `NOT NULL`, `db/schema.sql:209`). The owner chose option (b) on 28 December 2026: a
free buyer-to-seller contact path, designed before it is built. It is row **A1b** above, and no code is written for
it until the design, the schema SQL, the abuse limits and the privacy text are approved.
