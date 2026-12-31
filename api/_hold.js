// A short hold on a home, taken before Pi's approve call.
//
// The problem it solves: approve.js used to look for a *live reservation* (paid or confirmed) before calling Pi's
// /approve. Between that read and the buyer signing there is a window of minutes in which nothing is written, so two
// buyers could both be approved for one home and the second one only found out when their payment completed into a
// refund. A hold closes that window: it is written before Pi is asked, it is one row per home (a partial unique index
// in db/schema.sql is the arbiter, not this file), and it carries its own expiry so a buyer who walks away cannot
// block a home forever.
//
// What a hold is NOT: money. A held row has no payment taken, it never moves a listing's status, and it is deleted -
// not marked cancelled - when it is released or when it goes stale. Only the completion path turns one into a paid
// reservation, in the same statement that marks the payment completed (api/_pay.js), so a hold can never be left
// behind as a phantom reservation.
const log = require('./_log');

// Long enough for a buyer to sign in the Pi Browser sheet, short enough that a browser closed mid-payment does not
// take a home off the market for the afternoon. Read once, named once.
const HOLD_MINUTES = Number(process.env.HOLD_MINUTES) > 0 ? Number(process.env.HOLD_MINUTES) : 15;

// The terms a buyer agreed to when they started paying (issue 2). Kept with the hold, and carried into the
// reservation by the completion statement, so "what was advertised when I paid" is a stored fact and not a
// re-read of a listing the seller may have edited since.
const TERMS = ['title', 'city', 'type', 'price_pi', 'beds', 'baths', 'area', 'description', 'photos', 'lat', 'lng'];
const termsOf = listing => {
  const out = {};
  for (const k of TERMS) if (listing && listing[k] !== undefined) out[k] = listing[k];
  return out;
};

const TAKEN = 'another buyer is paying for this home right now, so this payment cannot be taken';

/* Take the hold, or answer null because someone else has it.
   Two statements, and the split is deliberate. The clean-up of stale holds is housekeeping: PostgreSQL runs the
   sub-statements of one WITH concurrently against the same snapshot, so a delete and an insert in one statement
   cannot see each other's work - the insert's uniqueness check still saw the expired row and refused the new claim.
   The claim itself is the second statement, and it is the one that has to be atomic: a single INSERT whose arbiter is
   the partial unique index, so two concurrent buyers are decided by Postgres and the loser gets no row.
     - mine: a retry by the same buyer and payment is idempotent - it returns the hold it already has;
     - held: refused by the unique index when another buyer holds, pays for, or has confirmed this home.
   The listing must still be active: a home hidden or sold while the payment sheet was open takes no hold. */
async function takeHold(db, { listingId, buyerUid, paymentId, listing, minutes = HOLD_MINUTES }) {
  const until = new Date(Date.now() + minutes * 60e3).toISOString();
  // An abandoned payment must not keep a home off the market for the rest of its window.
  await db.raw(
    `delete from reservations where listing_id = $1 and status = 'held' and hold_expires_at < now() and payment_id <> $2 returning id`,
    [listingId, paymentId]
  );
  const rows = await db.raw(
    `with mine as (
       select id from reservations where payment_id = $3 and status = 'held'
     ), held as (
       insert into reservations (listing_id, buyer_uid, payment_id, status, hold_expires_at, terms_snapshot)
       select $1, $2, $3, 'held', $4::timestamptz, $5::jsonb
        where not exists (select 1 from mine)
          and exists (select 1 from listings where id = $1 and status = 'active')
       on conflict do nothing
       returning id
     )
     select coalesce((select id from mine), (select id from held)) as hold_id`,
    [listingId, buyerUid, paymentId, until, JSON.stringify(termsOf(listing))]
  );
  const id = rows && rows[0] && rows[0].hold_id;
  return id ? String(id) : null;
}

// Give the home back. A hold is deleted rather than cancelled: nothing was bought, so there is nothing to remember,
// and the buyer's own page does not fill up with reservations for payments that never happened. The guard is on the
// status, so a hold that a completion is converting at the same moment is left alone (its row lock decides which
// statement sees 'held' first).
async function releaseHold(db, paymentId, why) {
  if (!paymentId) return false;
  try {
    const rows = await db.raw(
      `delete from reservations where payment_id = $1 and status = 'held' returning id`,
      [paymentId]
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch (e) {
    // The hold expires on its own, so a failed release costs the home HOLD_MINUTES of exposure, never a lost home.
    log.warn('reservation', { payment_id: paymentId, what: 'hold not released', why: String(why || '').slice(0, 120), error: String((e && e.message) || e).slice(0, 120) });
    return false;
  }
}

module.exports = { HOLD_MINUTES, TAKEN, TERMS, termsOf, takeHold, releaseHold };
