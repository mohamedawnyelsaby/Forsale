# Sandbox test on a real phone / اختبار بيئة التجربة على هاتف حقيقي

> **بالعربية، باختصار:** خطة اختبار بحسابين على هاتف حقيقي داخل Pi Browser. كل خطوة مكتوبة بثلاثة أعمدة: ما تفعله، ما يجب أن تراه، وما يجب أن يكون في قاعدة البيانات أو السجل. في النهاية حالات فشل متعمّدة (إغلاق التطبيق وسط الدفع، الإلغاء، الضغط المزدوج، انتهاء الحجز) وجدول نجاح/فشل.

Run this against a **preview deployment on the Pi sandbox**, never production. Two Pi accounts, two devices if you have them (or one device and one browser profile), because the interesting bugs need two people.

Record every step in the pass/fail table at the end. A step that passes by accident is not a pass: write what you saw.

Environment for this run: `PI_SANDBOX=true` (the default), a preview deployment with its own database branch, `RESERVATION_DAYS=1` **on the preview only** so expiry can be observed in a day, and the console open on a third session with an admin account.

## 0. Before you start

| Action | Expected UI | Expected ledger / database | Log events to look for |
| --- | --- | --- | --- |
| Open the preview URL in Pi Browser on the phone | The page renders, the bottom bar is visible, no horizontal scroll | — | `request` lines with `status:200` |
| Tap **Connect Pi** | The Pi sign-in sheet appears, then the sheet closes and the button shows the username | `profiles` gains a row with `pi_uid` and `username`, `account_role` null until the role is chosen | `request` `route:/api/login` 200 |
| Choose a role (buyer on account A, seller on account B) | The role dialog disappears and the dashboard matches the role | `profiles.account_role` set | `request` `route:/api/my` 200 |

## 1. A listing, with a real photo

| Action | Expected UI | Expected ledger / database | Log events |
| --- | --- | --- | --- |
| As **B** (seller): Sell → fill title, city, price, beds, baths, area → tap the map to place a pin | The pin lands where you tapped, the coordinates are shown under the map | — | — |
| Tap **+ Add photos** and choose a photo from the phone's camera roll | A thumbnail appears, the upload finishes, the cover badge is on the first photo | `listings.photos` holds URLs; the stored file has **no GPS** (see below); `photo_hashes` gains a row | `request` `route:/api/photos` 200 |
| Tap **Pay 1 π & publish** | The Pi payment sheet appears, then the listing shows "Awaiting payment" and then Live | `payments` row `kind:listing_fee` `status:completed`; `listings.status` `active` | `request` `route:/api/pay` 200 |
| Confirm the stored photo has no location: download it from the storage URL and inspect its metadata | No GPS fields | The file is the sharp-processed one, not the original | — |
| Check the listing page in a normal browser (not signed in) | Photos, price, the map, the reserve bar; the pin is rounded to about 110 m | `listings.lat/lng` exact in the database, rounded in the public JSON | — |

## 2. A reservation, and the two ways it can end

| Action | Expected UI | Expected ledger / database | Log events |
| --- | --- | --- | --- |
| As **A** (buyer): open B's listing → **Reserve with Pi · 5 π** | The payment sheet, then "Reserved ✔ The seller can now see your reservation." | `reservations` row `status:paid` with `expires_at` = now + `RESERVATION_DAYS`; `payments` row `kind:reservation` `completed`; the listing shows the Reserved badge | `request` `route:/api/pay` 200 |
| Try to reserve the same listing again with a second account | Refused: one live reservation per listing | The database refuses it too (partial unique index), not only the page | — |
| As **B**: dashboard → the reservation → **Confirm the sale** | The listing becomes Sold; A's dashboard shows the home as confirmed | `reservations.status:confirmed`; `listings.status:sold`; `admin_audit` not involved | `request` `route:/api/my` 200 |
| Second round: as **B**, **Release it** instead | The listing returns to the market; A sees "Your Pi is being refunded by hand" | `reservations.status:expired` (or released), `payments.status:refund_due` with a note | `request` 200 |
| Refund it by hand in Pi, then the console → **Refund sent** | The row leaves "Money waiting" | `payments.status:refunded`, `refunded_at` set, `admin_audit` row | `admin-payment-refunded` |

## 3. Failure injection (this is the part that finds bugs)

| Injection | Expected UI | Expected state after recovery | Log events |
| --- | --- | --- | --- |
| **Close the app in the middle of the payment sheet** on a reserve | Reopening the app shows no reservation, or a reservation that is settled by the daily job | `payments` row is `unapplied` with a note, then completed or `refund_due` after `GET /api/health?job=daily` | `request`, then `pay` with the reconcile outcome |
| **Cancel at the payment sheet** | "Cancelled", the listing is unchanged, nothing was taken | `payments` row `cancelled` (or none); no reservation | — |
| **Double-tap Reserve** as fast as you can | One reservation, one payment sheet at most | One `reservations` row; the unique index refuses the second | — |
| **Let a reservation expire** (`RESERVATION_DAYS=1` on preview, wait a day) | The listing is back on the market, the buyer sees the refund note | `reservations.status:expired`, `payments.status:refund_due` | `job`/`request` lines from the daily run |
| **Upload a 12 MB photo straight from the phone camera** | Either it uploads resized, or a clear refusal; never a silent failure | The stored file is within limits; `photo_hashes` row only on success | `request` `route:/api/photos` with the status |
| **Delete the account with a live reservation** | Refused, with the reason ("a reservation in progress or a payment still being settled") | Nothing deleted | — |
| **Delete the account with nothing live** | "Your account was deleted", signed out | `profiles` anonymised, listings deleted, messages replaced with a marker, payment rows kept without the name | `request` `route:/api/my` 200 |
| **As B, remove a team member** who had posted a listing | The member loses the company's listings on their next request | `company_members` row gone; the member's dashboard no longer shows company listings | `request` 403 on a company action from the removed member |
| **Admin: verify a company, then rename it** | The badge disappears with a warning | `company_verified` false, the audit row kept | `admin-company-verify`, `admin-company-unverify` |
| **Admin: clear a flagged photo with no reason** | Refused, "Write what you checked first" | No `admin_audit` row | — |
| **Open the app with the network throttled to offline after load** | The page keeps working; a failed load says "Could not load. Please try again." rather than looking empty | — | — |

## 4. What each role must not be able to do

| Attempt | Expected |
| --- | --- |
| A buyer calls the admin endpoints (`/api/my?what=admin-payments`) | 403, and nothing in the body |
| A buyer edits or deletes someone else's listing | 403 / 404, nothing changed |
| A removed team member posts on behalf of the company | 403 |
| Anyone opens `/api/health` without the key | 401 (key set) or 404 (unset), and a body that describes nothing |
| A signed-out visitor opens a listing page | The app shell with no listing data in its meta tags |

## 5. Pass/fail table

Fill this in as you go. A failure here is worth more than a success: it is the reason the run exists.

| # | Step | Pass / Fail | What you actually saw |
| --- | --- | --- | --- |
| 1 | Pi sign-in on a real phone | | |
| 6 | Suspension matrix (section 6) | | |
| 7 | Refund recorded with a real test payment (section 7) | | |
| 8 | Admin console on a 380px phone (section 8) | | |
| 9 | Hostile text everywhere (section 9) | | |
| 2 | Role chosen, dashboard matches | | |
| 3 | Listing with a real photo, no GPS in the stored file | | |
| 4 | Listing fee paid, listing live | | |
| 5 | Reservation paid, unique per listing | | |
| 6 | Seller confirms the sale | | |
| 7 | Seller releases, refund by hand, marked refunded | | |
| 8 | App closed mid-payment, recovered by the daily job | | |
| 9 | Cancelled at the sheet, nothing taken | | |
| 10 | Double-tap creates one reservation | | |
| 11 | Expiry releases the home and marks the refund | | |
| 12 | Oversized photo refused or resized, never silent | | |
| 13 | Deletion blocked with a live reservation | | |
| 14 | Deletion completes with nothing live | | |
| 15 | Removed member loses company control | | |
| 16 | Admin verify, then rename removes the badge | | |
| 17 | Buyer cannot reach admin endpoints | | |
| 18 | Health endpoint closed without the key | | |

Signed off by: ____________________  Date: ____________  Build (commit): ____________

## 6. Suspension, on a real phone

Do this with two accounts on two devices, or one device and one browser profile: an admin and a seller.

| Step | Expected |
| --- | --- |
| Admin → Users → search three letters of the seller's username | The account appears, with its role and join month |
| Open it | Counts by status for listings, reservations and payments, and the reports against their listings. No wallet address, no message body |
| Suspend with a reason under five characters | Refused in the page, nothing sent |
| Suspend with a real reason: press once | The button asks ("Confirm?"), and only the second press acts |
| On the seller's device, pull to refresh | A banner says the account is suspended, with the support contact. The write buttons refuse with the same sentence |
| As the seller: try to publish, edit a listing, send a message, save a search | Each one refused, with the reason, and nothing created |
| As the seller: open the dashboard and read everything | Still works: reading is not blocked |
| As the seller: start a payment, then cancel it | Cancel still works, so no Pi is stranded |
| As the admin: unsuspend | The seller can write again; the listings the suspension hid are still hidden |
| As the seller: show one of those listings again | It appears in the public list |

## 7. A refund, recorded with a real (small) test payment

1. On a sandbox app, take one real reservation payment from a test account (the smallest amount the app allows).
2. Make it need a refund: have the seller release the reservation from their dashboard.
3. Admin → **Money**: the row is there, oldest first, with the payer's username, the amount and the reason. **The
   address is shown**: copy it with the copy button, do not retype it.
4. Send the Pi back from Pi's own wallet app, to that address, in the amount shown. Keep the transaction id.
5. Back in the row: type the reason, paste the transaction id, press **Refund sent** twice.
6. Expected: the row leaves the list; the audit log has a `payment-refunded` row naming you and carrying the
   transaction id; the buyer's dashboard says "Refund sent" with the date.
7. If the address is missing on the row: Pi did not return one for that payment. Ask the payer in the thread, and note
   in the refund reason that the address came from the buyer.

## 8. The admin console on a 380px phone

| Check | Expected |
| --- | --- |
| Open the account sheet as an admin | One extra item, "Owner console". As a non-admin, no item at all |
| Open the console | It fills the screen; the tab bar wraps onto two lines rather than scrolling sideways |
| Open **Overview**, then close the tab and reopen the console | One request per opened tab: the network panel shows one call on open, and one more only when you change tab |
| Every tab | Readable at 380px, nothing cut off, no horizontal scroll |
| Switch the app to Arabic | Tabs, counts, buttons and notes all in Arabic, laid out right-to-left, with Latin usernames and addresses still left-to-right inside their own runs |
| Switch to dark | Same contrast as the rest of the app; no white flashes |

## 9. Hostile text

Post a listing whose title, city and description contain `<img src=x onerror=alert(1)>`, and a report note with the
same. Then look at: the public list, the listing page, the share card, **Reports** in the console, **Users** (a
username containing markup), and **Audit**.

Expected everywhere: the text is visible as text, no alert fires, and no element is created from it. A company name
containing markup, in **Companies**, behaves the same way.

## 10. The first real listing, end to end

Do this once on the sandbox, with a real Pi account, and read the log afterwards.

| Step | Expected |
| --- | --- |
| Sign in with Pi | The session is issued; your username appears in the header |
| Add a listing and pay the 1 π fee | The Pi sheet opens, the fee is approved, the sheet completes, and the listing appears as **Live** |
| Look at the listing on the public list | It is there, with its photos, and it can be opened by someone else |
| If the fee is refused with "belongs to another user" | The log has one `uid_mismatch_suspect` line with the LENGTHS and character classes of the two ids, never the ids. That means the login identity and the payment identity are written differently, and it needs fixing before anyone else tries to publish |
