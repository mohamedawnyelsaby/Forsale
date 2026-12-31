# Issue 7: three accounts can hide any listing. Options, and the one I recommend.

**Status: waiting on the owner's decision. No code in this branch implements any of it.** This file is the proposal
the review asked for; the implementation follows his choice and nothing here changes behaviour today.

## What the app does now

`api/report.js` counts the **distinct** reporters on a listing and hides it when three of them are "established":

- a reporter counts only if their profile row exists and is at least **7 days** old (`REPORTER_MIN_AGE_DAYS`), which
  already stops a batch of accounts made in the same minute;
- one report per account per listing is the unique constraint, so a single person cannot count twice;
- at three established reporters the listing is set to `flagged` (`api/report.js:55`), which removes it from every
  public surface and from search;
- a flagged listing is decided by the owner in the console: back up, or gone, with a reason (`api/_my_admin.js:347`).

So the hole is not "throwaway accounts". It is **three patient accounts**: create three accounts, wait a week, and
three reports take down any listing on the platform, with no activity, no purchase and no history behind them. On a
platform whose listings are paid for with a listing fee, that is a cheap way to hurt a competitor.

## The options

### A. Reporter reputation: a report counts only from an account with something to lose

A report counts towards the flag only when the reporter has completed activity: at least one **confirmed** reservation
as a buyer, or a listing of their own that has been live for 30 days without being flagged, or an account older than
30 days **with** at least one completed payment of either kind.

- Cost: a query per report (a count over `reservations`/`payments` for the reporter), and it makes reporting harder for
  a genuine new user - which is exactly the population that reports a scam first.
- Weakness: a determined attacker can buy one cheap listing to become "established". It raises the price of the attack
  from free to one listing fee per account; it does not remove it.
- Tests that would prove it: three established-by-age accounts with no activity cannot hide a listing; the same three
  with one confirmed reservation each can; an account with a completed payment but a 2-day-old profile still cannot.

### B. Admin review before hiding, except severe cases (recommended)

Reports accumulate and are visible in the console immediately, but a listing leaves the public list only when:

- the owner confirms the hide in the console (the default), or
- a **severe** reason is reported by at least two established accounts (`scam` and `offensive` are the two candidates),
  which hides immediately and still notifies the owner.

- Cost: the owner is in the loop for every non-severe hide, which is work; and a genuinely bad listing stays up until
  he looks.
- Strength: the attack stops paying. Three fake accounts produce a review queue entry, not a takedown, and the owner
  sees the reporters' history next to the report.
- Tests that would prove it: three coordinated accounts reporting `wrong_info` leave the listing `active` and create one
  review item; two established accounts reporting `scam` hide it immediately; the owner's confirm hides it, and his
  reject clears the reports and keeps it up.

### C. A weighted threshold with device and network signals

Weight reports by account age, activity and a coarse network signal, and require a higher total.

- Cost: it collects more about reporters, which sits against this project's "minimal personal data" rule, and it
  invents a scoring model nobody can audit.
- Rejected: it trades a documented rule for a number that will be argued about, and it weakens the privacy page's claims.

## Recommendation

**B, with A's activity rule used only to weight the review queue**, not to decide the hide. Concretely:

1. A report always records. Nothing is lost, and the console shows the queue with the reporters' age and history.
2. A listing is hidden automatically only for a severe reason reported by two established accounts. Everything else
   waits for the owner.
3. The owner's decision is already audited (`admin_audit`) and already has an appeal path: he can put a flagged listing
   back up (`api/_my_admin.js:355`), and the seller's route to that is the contact address on the privacy page.

Why not A alone: it prices the attack instead of removing it, and it locks out the newest users at the moment they are
most likely to be the ones who notice a scam. Why not C: it is a privacy cost and an unauditable score for a problem a
queue solves.

## The decision needed, in one line

Which option, and for B: which reasons count as severe enough to hide without him, and whether two established
reporters is the right number.

## What this does not change

Nothing in this branch. `api/report.js` still flags at three established reporters, and the tests that describe that
behaviour are untouched and passing.
