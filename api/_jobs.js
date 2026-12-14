// The work that has to happen even when nobody is looking at the app.
//
// Vercel's Hobby plan runs a cron at most once a day, so nothing here may depend on being called at a precise
// moment: every job asks "what is true now?" and fixes it. Each is also safe to run twice, and safe to run while
// a request is doing the same thing.
const { enc } = require('./_util');
const { refundDue } = require('./_pay');

const BATCH = 200;

// A paid reservation whose week is up: the buyer is owed their Pi back, and the home is available again.
// The update is conditional on the status it expects, so two runners cannot both resolve the same reservation.
async function expireReservations(db, { limit = BATCH } = {}) {
  const now = new Date().toISOString();
  const rows = await db.rest('GET', 'reservations', {
    query: `status=eq.paid&expires_at=lt.${enc(now)}&select=id,listing_id,payment_id&limit=${limit}`
  }).catch(() => []);
  let expired = 0;
  for (const r of rows) {
    const done = await db.rest('PATCH', 'reservations', {
      query: `id=eq.${enc(r.id)}&status=eq.paid`,
      body: { status: 'expired', resolved_at: now },
      prefer: 'return=representation'
    }).catch(() => []);
    if (!Array.isArray(done) || !done.length) continue;   // another runner got there first
    await db.rest('PATCH', 'listings', { query: `id=eq.${enc(r.listing_id)}&status=eq.reserved`, body: { status: 'active', updated_at: now } }).catch(() => {});
    await refundDue(db, { pi_payment_id: r.payment_id }, 'the reservation expired without an answer from the seller').catch(() => {});
    expired++;
  }
  return { expired };
}

// The lazy runner used by /api/my: at most once a minute per instance, so a busy dashboard does not become a
// stream of job queries, and a quiet app still gets its reservations expired.
let lastRun = 0;
async function runLazy(db) {
  if (Date.now() - lastRun < 60e3) return { skipped: true };
  lastRun = Date.now();
  return expireReservations(db);
}

module.exports = { expireReservations, runLazy, BATCH };
