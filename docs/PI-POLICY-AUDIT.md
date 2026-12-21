# Pi policy audit

What this file is: every requirement the app has to meet to be a Pi app, where the requirement comes from, the
line of code or the test that proves it here, and whether it is proven at all. A requirement that no test can
prove is never marked met, however confident anyone is: it is marked OWNER (the owner has to do it) or PI-REVIEW
(Pi has to accept it).

Read on 14 December 2026. The official pages were fetched during this run; their wording is quoted, not
paraphrased from memory.

## Sources

| # | Source | URL | Official? |
| --- | --- | --- | --- |
| S1 | Mainnet Listing Requirements (Pi SDK docs) | https://pi-apps.github.io/pi-sdk-docs/getting-started/MainnetListing | Official |
| S2 | Platform API reference (PaymentDTO, approve/complete/cancel, A2U `POST /payments`) | https://pi-apps.github.io/pi-sdk-docs/platform/PlatformAPI | Official |
| S3 | Payments (approval and completion flow) | https://pi-apps.github.io/pi-sdk-docs/platform/Payments | Official |
| S4 | Pi SDK docs home (what the SDK is; U2A and A2U) | https://pi-apps.github.io/pi-sdk-docs/ | Official |
| S5 | The brief forwarded by the owner | owner's message, not a Pi page | Secondary |
| S6 | Launch your app / Mainnet setup (Pi SDK docs) | https://pi-apps.github.io/pi-sdk-docs/Launch | Official |

S6 confirms the U2A incoming wallet and the conditional A2U outgoing wallet steps. Wallet setup and approval are Developer Portal checks, not something a source review can prove.

## Requirements

| # | Requirement (quoted or closely paraphrased) | Source | Official? | Evidence in this repo | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | "Your app must be fully operational with a clean, user-friendly interface. All interactive elements should function correctly" | S1 | Official | `tests/` (323 tests at the start of this run), `npm run smoke:prod` (`scripts/smoke-prod.js`), `api/health.js` probes | MET |
| R2 | "Developers must complete KYC to verify their identity before submitting an application to list" | S1 | Official | nothing in code can prove a person's KYC | OWNER |
| R3 | "Your app's URL/domain must not start with 'pi' or misuse Pi branding. Avoid using Pi's official logo, colors, or design elements" | S1 | Official | domain `forsale-homes.vercel.app` does not start with `pi`; no Pi logo asset under `public/`; the wordmark is the app's own (`public/index.html`) | OWNER (the colour and logo judgement is a human one) |
| R4 | "Apps must integrate Pi's Authentication SDK for user logins. Other login methods, such as email or third-party accounts, are prohibited" | S1 | Official | `public/index.html` `Pi.authenticate(SCOPES,onInc)` with `SCOPES=['username','payments','wallet_address']` (the wallet scope is what lets Pi resolve a buyer's address for an app-to-user refund; a refusal falls back to `SCOPES_BASE=['username','payments']`); `api/login.js:110-127` accepts only a Pi access token and exchanges it for our own session; the only other way in is the preview-only demo fence `api/login.js:75,93-103`; `tests/pi-policy.test.js` fails on any other scope list, on `<input type="email">`/`type="tel"`, and on the demo path answering anything but 404 when `VERCEL_ENV=production` | MET |
| R5 | "All transactions must be conducted in Pi, with no support for non-Pi Tokens or fiat currencies" | S1 | Official | amounts are Pi only: `api/pi/approve.js:44,52` compare against `LISTING_FEE` / `cfg().reserve_pi` from `api/_data.js`; no currency field exists in `db/schema.sql`; `tests/pi-policy.test.js` scans the interface, the terms, the privacy page, the OG meta and the payment memos for any other currency word or symbol | MET |
| R6 | "Apps should not redirect users to external websites, apps or services" | S1 | Official | **fixed in this run**: the OpenStreetMap credit at `public/index.html:940` was an `<a href="https://www.openstreetmap.org/copyright" target="_blank">` and is now plain text; Leaflet's own "Leaflet" prefix link is switched off at `public/index.html:958` (`setPrefix(false)`); `docs/terms` gained a "Map data" section with the credit as text. `tests/pi-policy.test.js` fails on any `<a>` pointing off-origin, on `target="_blank"`, on `window.open(`, and on a literal off-origin assignment to `location.href/assign/replace` | FIXED IN THIS RUN |
| R7 | "Only collect user data essential for your app's functionality. Unnecessary collection of personal information, like emails or phone numbers, is prohibited unless required for the app's functionality" | S1 | Official | the inventory below; no email, phone, postal address or device identifier is collected anywhere | MET |
| R8 | Developer identity verification (the brief's wording of R2) | S5 | Secondary | see R2 | OWNER |
| R9 | “Generate an app wallet keypair for the “Connect App Wallet” step, then apply for an Incoming Multisig Wallet for the U2A payment flow. The review process can take time, but once the application is approved by the Pi Core Team, you can connect the approved wallet to your app.” | S6 | Official | Verify application, review and wallet connection in the Developer Portal. The repository cannot prove approval. | OWNER / PI-REVIEW |
| R10 | “Similarly, if your app needs to process A2U payments (currently available only for testnet apps and selected mainnet apps), you must submit an application for an Outgoing Wallet.” | S6 | Official, conditional on A2U | A2U is built for testnet only (`api/_a2u.js`, RUNBOOK section 2a) and refuses to send when `PI_SANDBOX=false`. A mainnet outgoing wallet is still the owner's application to make. | OWNER for a mainnet outgoing wallet |
| R11 | Own branding, distinct from Pi's | S5 | Secondary | own name, own palette in `public/index.html` `:root` custom properties, own type | OWNER |
| R12 | Pi Core Team review and listing in the Ecosystem directory | S1 | Official | nothing in code can prove a review | PI-REVIEW |

Statuses mean: **MET** a test or the code proves it and `npm test` fails if it stops being true; **FIXED IN THIS
RUN** it was untrue and the fix is in this run; **OWNER** only the owner can do it; **PI-REVIEW** only Pi can
accept it.

## What data is collected, and why (R7)

Every field below is read or written by the app. Anything that was not essential would be removed; nothing was
found to remove.

| Data | Where it comes from | Where it is stored | Why it is needed |
| --- | --- | --- | --- |
| App-specific Pi uid | Pi's `/me` (or App Studio's verified reply) at sign-in | `profiles.pi_uid` | It is the only identity the app has: it owns listings, reservations, payments and messages |
| Pi username | the same reply, `username` scope | `profiles.username` | Shown as the seller's name on a listing and to the buyer in a reservation thread |
| Chosen role (buyer / seller / company) | the person picks it after the first sign-in | `profiles.account_role` | Decides which dashboard and which actions apply |
| Company name | typed by a company account | `profiles.company_name` | It is what a company listing is published under |
| Listing content: title, city, type, price in Pi, beds, baths, area, description, amenities, photos, map point | typed by the seller | `listings.*` | This is the product: a listing is the thing being sold |
| Report reason and note | typed by a reporter | `reports.reason`, `reports.note` | Moderation. The reporter's uid is stored so one account cannot report the same listing twice; it is never shown to the owner |
| Messages between buyer and seller | typed by either side of a reservation | `messages.body` | The two sides of a reservation have to be able to talk |
| Payment record: id, payer uid, kind, listing, amount, txid, note | Pi's payment record | `payments.*` | Money has to have a trail. Never typed by the user |
| Payer wallet address | `from_address` of Pi's own payment record (`PaymentDTO`, S2), never the browser | `payments.payer_address` | Without it a refund cannot be sent. Disclosed on the privacy page |
| Refund transaction id | typed by the owner when a refund is sent | `payments.refund_txid` | Proof that the refund happened |
| Funnel event name and listing id | the app itself | `events.name`, `events.listing_id` | Counts of what happens, not who did it |
| Hashed uid for those events | `HMAC-SHA256(SESSION_SECRET, 'event-uid:' + uid)` | `events.uid_hash` | Counts one person's events together without storing the uid (`api/_events.js:22-26`) |
| Photo hash | `sha256` of the uploaded image | `photo_hashes.hash` | Detect the same photo under two accounts. The hash cannot be turned back into an image |
| Sign-in timestamp | the server | `profiles.last_seen` | Tells a dead account from a live one in support |
| Rate-limit counters | the server | `rate_hits.key`, `bucket`, `n` | Abuse limiting. The key is the route plus, for sign-in, the caller's IP address, held for the length of the window (10 minutes) and swept after a day (`api/_limit.js:29-34`) |

Not collected anywhere: email address, phone number, postal address, real name, date of birth, device identifier,
user agent, advertising identifier, location from the device (a map point is a property's, typed by the seller).

## What this audit could not prove

- Anything about the owner's Pi developer account, KYC status, wallet, or the app's review status.
- Whether Pi considers the tile requests to `tile.openstreetmap.org` a "redirection to an external site". They are
  background image requests with no navigation and no link, and the owner decided the tiles himself, but the
  judgement is Pi's, not this repo's. It is recorded as a question for the Pi review, not as a pass.

## User text is never markup (checked, not assumed)

Everything a person types is escaped where it is rendered, and nothing turns text into a link:

- `public/index.html:410` is the one escaper, used at 78 render sites. The ones that carry user text: a listing
  title (`esc(x.t[lang])`), a description (`esc(x.desc)`), a message body (`esc(m.body)`), a company name and a
  report note in the console.
- There is no auto-linker anywhere: no `linkify`, no rewrite of a URL inside text into an anchor. A description
  that contains `https://…` shows as that text.
- The share card is built server-side and escapes every injected value for an attribute (`api/_og.js:22`), and
  the photo it advertises must live on our own storage host.
- `tests/pi-policy.test.js` fails if an auto-linker appears, if an anchor is built from a URL found in text, or if
  one of those render sites loses its `esc()`.
