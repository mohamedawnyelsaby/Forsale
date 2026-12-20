// The work that has to happen even when nobody is looking at the app.
//
// Vercel's Hobby plan runs a cron at most once a day, so nothing here may depend on being called at a precise
// moment: every job asks "what is true now?" and fixes it. Each is also safe to run twice, and safe to run while
// a request is doing the same thing.
const { enc } = require('./_util');
const log = require('./_log');
const { CONFIG } = require('./_beacon_config');
const { applyEffects, piPayment, storePayer } = require('./_pay');

const BATCH = 200;
// A run may read more than one batch - a backlog above the batch size was left half-processed - but never for ever:
// fifty batches is ten thousand reservations, and a row that cannot be expired (its home is no longer reserved)
// stays 'paid' and would be handed back by every read. The cap is a number, and hitting it is logged with the count.
const EXPIRE_MAX_BATCHES = 50;

// A paid reservation whose week is up: the buyer is owed their Pi back, and the home is available again.
// One statement per reservation: the reservation expires, the listing goes back on the market and the payment is
// marked owed, together or not at all. A failure is logged with the reservation id and counted, never swallowed.
const EXPIRED_NOTE = 'the reservation expired without an answer from the seller';
async function expireReservations(db, { limit = BATCH, maxBatches = EXPIRE_MAX_BATCHES } = {}) {
  const now = new Date().toISOString();
  let expired = 0, failed = 0, batches = 0, capped = false;
  // Ids this run has already looked at. A reservation whose home is no longer reserved can never be expired by the
  // statement, so it stays 'paid' and comes back in every batch; without this it would eat the whole cap.
  const seen = new Set();
  for (;;) {
    if (batches >= maxBatches) { capped = true; break; }
    // A failed read is not a quiet day. It is reported as a failure, with ok:false, so the caller and the alert can
    // see the difference between "nothing to expire" and "we could not ask".
    let rows;
    try {
      rows = await db.rest('GET', 'reservations', {
        query: `status=eq.paid&expires_at=lt.${enc(now)}&select=id,listing_id,payment_id&limit=${limit}`
      });
    } catch (e) {
      log.error('job', { job: 'expire', error: String(e.message || e).slice(0, 160) });
      return { expired, failed: failed + 1, ok: false };
    }
    batches++;
    const batch = rows.filter(r => r && !seen.has(String(r.id)));
    if (!batch.length) break;          // nothing new: the rows that are left cannot be expired by this statement
    for (const r of batch) {
      seen.add(String(r.id));
      try {
        const out = await db.raw(
          `with expired as (
             update reservations set status = 'expired', resolved_at = $2
              where id = $1 and status = 'paid'
                and exists (select 1 from listings where id = $3 and status = 'reserved')
              returning id
           ), freed as (
             update listings set status = 'active', updated_at = $2
              where id = $3 and status = 'reserved' and exists (select 1 from expired)
              returning id
           ), owed as (
             update payments set status = 'refund_due', note = $4, refund_note = $4, status_at = $2
              where pi_payment_id = $5 and status in ('completed','approved','unapplied')
                and exists (select 1 from freed)
              returning pi_payment_id
           )
           select (select id from expired) as reservation_id, (select id from freed) as listing_id,
                  (select pi_payment_id from owed) as payment_id`,
          [r.id, now, r.listing_id, EXPIRED_NOTE, r.payment_id || null]
        );
        if (!out.length || !out[0].reservation_id) continue;   // another runner got there first
        if (r.payment_id && !out[0].payment_id) log.error('job', { job: 'expire', reservation_id: r.id, reason: 'the refund could not be recorded' });
        expired++;
      } catch (e) {
        failed++;
        log.error('job', { job: 'expire', reservation_id: r.id, error: String(e.message || e).slice(0, 160) });
      }
    }
    if (rows.length < limit) break;    // the read returned less than a full batch: there is nothing behind it
  }
  if (capped) log.warn('job', { job: 'expire', reason: 'batch cap reached', batches, expired, failed });
  return { expired, failed, ok: failed === 0, batches, capped };
}

// Every payment Pi has already approved, checked against Pi's own record. The per-user reconcile in api/_pay.js
// only runs when that user opens their dashboard; this one catches the rest, in bounded batches with a time budget
// so a daily run can never sit there for minutes.
async function reconcileAll(db, { limit = 50, budgetMs = 8000, olderThanMs = 10 * 60e3, piPaymentFn = piPayment } = {}) {
  const started = Date.now();
  const cutoff = new Date(Date.now() - olderThanMs).toISOString();
  let rows;
  try {
    rows = await db.rest('GET', 'payments', {
      // Only 'approved'. 'unapplied' means a human has to decide (retry from the console, or refund), and a job that
      // retried it forever would hide the very state it is meant to surface.
      query: `status=eq.approved&created_at=lt.${enc(cutoff)}&order=created_at.asc&limit=${limit}&select=*`
    });
  } catch (e) {
    log.error('job', { job: 'reconcile', error: String(e.message || e).slice(0, 160) });
    return { checked: 0, applied: 0, cancelled: 0, untouched: 0, failed: 1, ok: false };
  }
  let checked = 0, applied = 0, cancelled = 0, failed = 0;
  for (const led of rows) {
    if (Date.now() - started > budgetMs) break;
    checked++;
    let p = null;
    try { p = await piPaymentFn(led.pi_payment_id); }
    catch (e) {
      failed++;
      log.warn('job', { job: 'reconcile', payment_id: led.pi_payment_id, error: String(e.message || e).slice(0, 120) });
      continue;
    }
    if (!p || !p.status) continue;
    if (p.status.developer_completed) {
      try {
        // The address Pi recorded is the only place a hand-made refund can be sent. The per-user reconcile stores it;
        // this path did not, so every payment the cron recovered had nowhere to refund to.
        await storePayer(led.pi_payment_id, p);
        const r = await applyEffects(led, p.transaction && p.transaction.txid);
        if (r && r.applied) applied++;
      } catch (e) {
        failed++;
        log.error('job', { job: 'reconcile', payment_id: led.pi_payment_id, error: String(e.message || e).slice(0, 160) });
      }
    } else if (p.status.cancelled || p.status.user_cancelled) {
      try {
        await db.rest('PATCH', 'payments', {
          query: `pi_payment_id=eq.${enc(led.pi_payment_id)}&status=eq.approved`,
          body: { status: 'cancelled' }
        });
        cancelled++;
      } catch (e) {
        failed++;
        log.error('job', { job: 'reconcile', payment_id: led.pi_payment_id, error: String(e.message || e).slice(0, 160) });
      }
    }
  }
  return { checked, applied, cancelled, untouched: rows.length - checked, failed, ok: failed === 0 };
}

// The beacon's heartbeat. One statement, and it writes at most once per window: the `where not exists` is the whole
// rate limit, so a page load costs one cheap indexed insert attempt and not a write. It is deliberately not a job run -
// different table - because job_run_log is what staleness is computed from and a beacon is not a job executing.
const BEACON_WINDOW_MS = 5 * 60e3;
async function recordBeacon(db, { now = new Date(), windowMs = BEACON_WINDOW_MS } = {}) {
  const at = now instanceof Date ? now.toISOString() : String(now);
  const since = new Date(new Date(at).getTime() - windowMs).toISOString();
  try {
    await db.raw(
      `insert into beacon_runs (ran_at) select $1::timestamptz
        where not exists (select 1 from beacon_runs where ran_at > $2::timestamptz)`,
      [at, since]
    );
    return { recorded: true };
  } catch (e) {
    // A beacon that cannot write its heartbeat still answers: the checks are what the bar is for.
    log.debug('beacon_runs_unavailable', { error: why(e) });
    return { recorded: false, reason: 'beacon_runs not writable' };
  }
}

// When a page last got an answer. Null means never, which the console says rather than guessing.
async function lastBeaconAt(db) {
  try {
    const rows = await db.raw('select max(ran_at) as last_at from beacon_runs');
    return (Array.isArray(rows) && rows[0] && rows[0].last_at) || null;
  } catch (e) {
    log.debug('beacon_runs_unavailable', { what: 'read', error: why(e) });
    return null;
  }
}

/* ---------- invariants ----------

   Eleven statements that must be true of the money, checked and reported, never repaired. A repair here would be a
   guess: the console's retry and the owner's refund are the two ways a human settles a row, and this only says
   where to look. Read-only, bounded, and each check returns a count plus up to ten ids - enough to act on, not
   enough to page through. */
// The one predicate that means "this payment bought nothing". It is used twice - by the invariant that reports a
// sample and by the daily scan that has to know the whole set - so it lives in one place.
const PAID_NOT_FULFILLED_WHERE = `p.status = 'completed'
          and (
            (p.kind = 'reservation' and not exists (select 1 from reservations r
                where r.payment_id = p.pi_payment_id and r.status in ('paid','confirmed')))
            or (p.kind = 'listing_fee' and not exists (select 1 from listings l where l.id::text = p.listing_ref))
          )`;

async function checkInvariants(db, { sample = 10 } = {}) {
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  // Each check is one statement: the database counts, and hands back at most `sample` ids to look at. Nothing here
  // reads rows to count them, and nothing here writes.
  // Each check is named as it runs, so a failure says WHICH check could not run. A bare count was not enough: the
  // fourth check never ran on a real database (a uuid compared to text), and "unavailable: 1" did not say so.
  const unavailable = [];
  const q = (name, text, values = []) => db.raw(text, values)
    .then(r => (Array.isArray(r) && r[0]) || { n: null, ids: null })
    .catch(e => {
      unavailable.push(name);
      log.error('invariants', { check: name, error: String(e.message || e).slice(0, 160) });
      return { n: null, ids: null };
    });
  const slice = `[1:${Math.max(1, Math.min(50, sample))}]`;
  const check = r => ({ count: Number(r.n) || 0, ids: (r.ids || []).filter(Boolean) });

  const [reserved, openRes, noRow, pending, owed, approved, suspendedSelling, paidUnreserved, paidNotFulfilled, unappliedOld, onePaymentOneHome] = await Promise.all([
    // 1. a home marked reserved must have exactly one paid reservation
    q('reserved_without_one_paid_reservation', `select count(*)::int as n, (array_agg(l.id))${slice} as ids from listings l
        where l.status = 'reserved'
          and (select count(*) from reservations r where r.listing_id = l.id and r.status = 'paid') <> 1`),
    // 2. a live reservation must be backed by a completed payment
    q('open_reservation_payment_not_completed', `select count(*)::int as n, (array_agg(r.id))${slice} as ids from reservations r
        left join payments p on p.pi_payment_id = r.payment_id
        where r.status in ('paid','confirmed') and (p.status is null or p.status <> 'completed')`),
    // 3. a completed reservation payment must have its reservation row
    q('completed_reservation_without_reservation', `select count(*)::int as n, (array_agg(p.pi_payment_id))${slice} as ids from payments p
        where p.status = 'completed' and p.kind = 'reservation'
          and not exists (select 1 from reservations r where r.payment_id = p.pi_payment_id)`),
    // 4. a completed listing fee must have published the listing
    q('completed_listing_fee_still_pending', `select count(*)::int as n, (array_agg(p.pi_payment_id))${slice} as ids from payments p
        join listings l on l.id::text = p.listing_ref
        where p.status = 'completed' and p.kind = 'listing_fee' and l.status = 'pending_payment'`),
    // 5. money owed back must not sit for a week
    q('refund_due_older_than_7d', `select count(*)::int as n, (array_agg(pi_payment_id))${slice} as ids from payments
        where status = 'refund_due' and coalesce(status_at, created_at) < $1`, [weekAgo]),
    // 6. an approved payment must not sit for an hour
    q('approved_older_than_1h', `select count(*)::int as n, (array_agg(pi_payment_id))${slice} as ids from payments
        where status = 'approved' and created_at < $1`, [hourAgo]),
    // 7. a suspended account must not still be advertising homes
    q('suspended_user_with_active_listings', `select count(*)::int as n, (array_agg(p.pi_uid))${slice} as ids from profiles p
        where p.suspended_at is not null
          and exists (select 1 from listings l where l.owner_uid = p.pi_uid and l.status in ('active','reserved'))`),
    // 8. a paid reservation must belong to a home that is actually held. The mirror of check 1: that one finds a
    // held home with no live reservation, this one finds a live reservation on a home that is not held - the state a
    // half-finished release or a hand-edited row leaves behind, where the buyer believes the home is theirs.
    // Demo accounts are excluded: a seeded fixture must never be able to make a real check red. A real row is still
    // caught, because the exclusion is by uid and not by state - the same state on a real account raises it.
    q('paid_reservation_on_unreserved_listing', `select count(*)::int as n, (array_agg(r.id))${slice} as ids
        from reservations r
        join listings l on l.id = r.listing_id
        where r.status = 'paid' and l.status <> 'reserved'
          and r.buyer_uid <> all($1::text[])`, [require('./_own').DEMO_UIDS]),
    // 9. T6: a payment recorded as paid that bought nothing. Its money is gone and no reservation and no published
    // listing came of it - the one state where the buyer paid and the product never existed. Detection only: this
    // never repairs, never refunds and never touches the row. A repair here would be a guess about which of the two
    // halves failed, and the console's retry and the owner's refund are how a human settles it.
    // "Bought nothing" means the thing it paid for is either absent or no longer standing in its favour. A listing
    // that exists in ANY state was bought - sold, hidden, flagged and deleted included, because the fee bought the
    // listing and what happened to it afterwards belongs to the checks that own those states. A reservation that
    // expired is the opposite case: the row exists but it stopped standing, so the money bought nothing.
    q('paid_not_fulfilled', `select count(*)::int as n, (array_agg(p.pi_payment_id))${slice} as ids from payments p
        where ${PAID_NOT_FULFILLED_WHERE}`),
    // 10. N4: a payment Pi completed that this server could not apply. Money taken with nothing given, and until now
    // no check counted it - the alert path names it and the console has a retry, but the beacon, which is what says
    // the money is in a state a human would recognise, did not look at it at all. One hour, the same line as check 6:
    // a row seconds old may still be the retry in progress, and one still there an hour later has nobody dealing with
    // it. Detection only: the console's retry and the owner's refund are how it gets settled, never this.
    q('unapplied_older_than_1h', `select count(*)::int as n, (array_agg(pi_payment_id))${slice} as ids from payments
        where status = 'unapplied' and coalesce(status_at, created_at) < $1`, [hourAgo]),
    // 11. one payment bought one home. The unique index on reservations(payment_id) stops new ones, but it is created
    // only when the table holds no duplicate already, so a database that predates it can still carry one - and if
    // both listings happen to be in a status the other checks accept, nothing else notices: one payment, two live
    // reservations, no incident. This counts the double directly rather than by accident.
    q('payment_backing_more_than_one_live_reservation', `select count(*)::int as n, (array_agg(payment_id))${slice} as ids from (
        select payment_id from reservations
         where status in ('paid','confirmed') and payment_id is not null
         group by payment_id having count(*) > 1
      ) d`)
  ]);

  const checks = {
    reserved_without_one_paid_reservation: check(reserved),
    open_reservation_payment_not_completed: check(openRes),
    completed_reservation_without_reservation: check(noRow),
    completed_listing_fee_still_pending: check(pending),
    refund_due_older_than_7d: check(owed),
    approved_older_than_1h: check(approved),
    suspended_user_with_active_listings: check(suspendedSelling),
    paid_reservation_on_unreserved_listing: check(paidUnreserved),
    paid_not_fulfilled: check(paidNotFulfilled),
    unapplied_older_than_1h: check(unappliedOld),
    payment_backing_more_than_one_live_reservation: check(onePaymentOneHome)
  };
  const total = Object.values(checks).reduce((n, c) => n + c.count, 0);
  // ok is false when a check could not run: 'we could not ask' is not 'the money is fine'.
  return {
    ok: total === 0 && unavailable.length === 0,
    total,
    unavailable: unavailable.length,
    unavailable_checks: unavailable,
    checked_at: new Date().toISOString(),
    checks
  };
}

// How much money is sitting in a state a human has to deal with. Counts and an age, never a uid, a key or a txid.
async function unappliedSummary(db) {
  let rows;
  try {
    rows = await db.rest('GET', 'payments', {
      query: 'status=in.(unapplied,refund_due)&select=pi_payment_id,status,created_at&order=created_at.asc&limit=1000'
    });
  } catch (e) {
    log.error('job', { job: 'summary', error: String(e.message || e).slice(0, 160) });
    return { unapplied: 0, refund_due: 0, oldest_minutes: null, error: 'unavailable' };
  }
  const oldest = rows.length ? rows[0].created_at : null;
  return {
    unapplied: rows.filter(r => r.status === 'unapplied').length,
    refund_due: rows.filter(r => r.status === 'refund_due').length,
    oldest_minutes: oldest ? Math.max(0, Math.round((Date.now() - new Date(oldest).getTime()) / 60e3)) : null
  };
}

// An optional Telegram message, alongside the webhook and never instead of it. Counts only: no uid, no payment id,
// no key. The bot token is part of the URL, so it must never reach a log line or an error message: the failure below
// is a fixed sentence, not e.message, precisely because e.message can carry the URL.
async function alertTelegram(summary, fetchFn) {
  const token = String(process.env.ALERT_TELEGRAM_BOT_TOKEN || '').trim();
  const chat = String(process.env.ALERT_TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chat || !fetchFn) return null;
  const parts = [`Forsale: ${summary.unapplied} payment(s) unapplied`, `${summary.refund_due} awaiting a refund`];
  if (summary.oldest_minutes != null) parts.push(`oldest ${summary.oldest_minutes} min`);
  const text = parts.join(', ') + '.';
  try {
    const r = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000)
    });
    return { ok: Boolean(r && r.ok), status: r ? r.status : 0 };
  } catch (e) {
    return { ok: false, error: 'telegram unreachable' };
  }
}

// A webhook if one is configured, a log line otherwise. The body carries counts only, so nothing private can leak
// through a URL someone later pastes into a chat. Telegram, when configured, is an extra sink with the same rule.
async function alertUnapplied(db, {
  fetchFn = (typeof fetch === 'function' ? fetch : null), failedReservations = 0, invariants = null,
  failedPayments = 0, unavailableChecks = 0
} = {}) {
  const summary = { ...(await unappliedSummary(db)) };
  if (failedReservations) summary.failed_reservations = failedReservations;
  // A payment the reconciler could not check, and a check that could not run, are both work nobody has done. They
  // used to stop at the job's return value, which no one reads: a total outage raised no alert at all.
  if (failedPayments) summary.failed_payments = failedPayments;
  if (unavailableChecks) summary.unavailable_checks = unavailableChecks;
  // A broken invariant is worth a human's attention even when no money is sitting unapplied.
  if (invariants && invariants.total) summary.violations = invariants.total;
  const total = summary.unapplied + summary.refund_due + failedReservations + failedPayments + unavailableChecks
    + (summary.violations || 0);
  if (!total) return { ...summary, alerted: false };
  const url = String(process.env.ALERT_WEBHOOK_URL || '').trim();
  let result;
  if (!url || !fetchFn) {
    log.info('payments_attention', summary);
    result = { ...summary, alerted: false, logged: true };
  } else {
    try {
      const r = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'forsale', ...summary }),
        signal: AbortSignal.timeout(8000)
      });
      result = { ...summary, alerted: r.ok, status: r.status };
      // A webhook that answered 500 did not deliver the alert, so the alert job did not do its job. Without this
      // the daily run recorded a clean 'alert' run every day while nothing was reaching anyone.
      if (!r.ok) result.error = 'the webhook refused the alert (' + r.status + ')';
    } catch (e) {
      result = { ...summary, alerted: false, error: 'webhook unreachable' };
    }
  }
  const telegram = await alertTelegram(summary, fetchFn);
  if (telegram) result.telegram = telegram;
  return result;
}

/* ---------- heartbeats ----------
   A cron that stopped, a job that has never run and a job that ran an hour ago look identical from outside. Each run
   now leaves a row in job_runs: when it last finished cleanly, how much it handled, and the error of the last run
   that failed. The table arrives with a migration, so a database without it still runs every job - the write is
   best effort, logged at debug, and /api/health reports the heartbeat as unavailable instead of guessing.
*/
const JOBS = ['expire', 'reconcile', 'invariants', 'alert'];

// Never a uid, a key or a txid: an error message is scrubbed the same way a log line is.
const why = e => log.clean(String((e && e.message) || e || '').slice(0, 300)) || null;

async function recordRun(db, job, { ok, count = null, error = null, source } = {}) {
  if (!JOBS.includes(String(job))) return { recorded: false, reason: 'unknown job' };
  // The outcome is not defaulted either. A caller that forgot it would write a clean run - the same hole as a
  // forgotten source, and the same answer: refuse and say why.
  if (typeof ok !== 'boolean') return { recorded: false, reason: 'ok must be true or false' };
  // The source is not optional and not defaulted: a page-load caller that forgot it would write cron evidence, which
  // is the exact bug this log exists to prevent. Anything that is not 'cron' or 'lazy' is refused.
  if (source !== 'cron' && source !== 'lazy') return { recorded: false, reason: 'source must be cron or lazy' };
  if (!db || typeof db.raw !== 'function') return { recorded: false, reason: 'no database' };
  const now = new Date().toISOString();
  try {
    // The append-only log first: this is what staleness is computed from, and it must know WHERE the run came from.
    // An opportunistic run (a page load) is not evidence that the cron is alive.
    await db.raw(
      `insert into job_run_log (job, ran_at, source, ok, count, error) values ($1, $2, $3, $4, $5, $6)`,
      [String(job), now, source, Boolean(ok), count == null ? null : Number(count),
        ok ? null : (error ? why({ message: error }) : 'failed')]
    );
    await db.raw(
      `insert into job_runs (job, last_ok_at, last_error, last_error_at, last_count)
       values ($1, $2, $3, $4, $5)
       on conflict (job) do update set
         last_ok_at    = coalesce(excluded.last_ok_at, job_runs.last_ok_at),
         last_error    = excluded.last_error,
         last_error_at = excluded.last_error_at,
         last_count    = coalesce(excluded.last_count, job_runs.last_count)`,
      [String(job), ok ? now : null, ok ? null : (error ? why({ message: error }) : 'failed'),
        ok ? null : now, count == null ? null : Number(count)]
    );
    return { recorded: true };
  } catch (e) {
    log.debug('job_runs_unavailable', { job, error: why(e) });
    return { recorded: false, reason: 'job_runs not writable' };
  }
}

// Staleness, computed at read time from the append-only log and each job's expected schedule. Never from a stored
// flag: a flag is written by the job that may have died. Only CRON runs count, so an opportunistic run from a page
// load cannot make a dead cron look alive.
async function jobStaleness(db, { now = Date.now(), config = CONFIG } = {}) {
  let rows, first;
  try {
    rows = await db.raw(`select job, source, max(ran_at) as last_at,
                                max(ran_at) filter (where ok) as last_ok_at,
                                (array_agg(ok order by ran_at desc))[1] as last_was_ok,
                                count(*)::int as runs
                           from job_run_log group by job, source`);
    // The grace window is measured from the first CRON row only. A lazy run is written by a page load, so counting it
    // would let any visitor open a window in which four jobs that have never run read as merely late.
    first = (await db.raw("select min(ran_at) as first_at from job_run_log where source = 'cron'"))[0];
  } catch (e) {
    log.debug('job_run_log_unavailable', { error: why(e) });
    return { available: false, stale: [], grace: [], never_ran: [], jobs: {} };
  }
  const ms = v => (v ? new Date(v).getTime() : null);
  const FUTURE = 60e3;   // a minute of clock skew is tolerated; anything more is not evidence of anything
  const firstRaw = ms(first && first.first_at);
  // A row dated in the future must not buy the whole system a grace period: min(ran_at) would be in the future and
  // every never-run job would read as 'grace'. Such a first row is ignored for that purpose.
  const firstAt = firstRaw != null && firstRaw <= now + FUTURE ? firstRaw : null;
  // Only a real cron row can make the system young. With no cron row at all, a job has never run and says so.
  const young = firstAt != null && now - firstAt < config.grace_ms;
  const jobs = {}, stale = [], grace = [], neverRan = [];
  for (const name of Object.keys(config.jobs)) {
    const every = config.jobs[name].every_ms;
    const cron = (rows || []).filter(r => String(r.job) === name && String(r.source) === 'cron');
    const lastCronAt = cron.length ? ms(cron.reduce((a, r) => (ms(r.last_at) > ms(a) ? r.last_at : a), cron[0].last_at)) : null;
    const lastOkAt = cron.length ? ms(cron.reduce((a, r) => (ms(r.last_ok_at) > ms(a) ? r.last_ok_at : a), cron[0].last_ok_at)) : null;
    const runs = cron.reduce((n, r) => n + Number(r.runs || 0), 0);
    // The most recent cron run decides first: twenty failures after one clean run is not "ok". A run dated in the
    // future is not evidence of health either - it is a clock that cannot be trusted, so it reads as failed.
    const latest = cron.reduce((acc, r) => {
      const t = ms(r.last_at);
      if (t == null) return acc;
      if (acc.at == null || t > acc.at) return { at: t, ok: r.last_was_ok === true || r.last_was_ok === 't' };
      return acc;
    }, { at: null, ok: null });
    let state;
    if (lastCronAt == null) state = young ? 'grace' : 'never';
    // A write dated in the future is not evidence of anything: not of a run, and not of a clean one. The skew
    // tolerance above exists for deciding whether the log is young, and is deliberately NOT applied here - a minute
    // of tolerance on the evidence is a minute in which a skewed row reads as a completed, clean run.
    // Its own state, not 'unknown': the log answered, the row is dated ahead, and a broken clock or a bad write is a
    // different fact from a read that failed. Two surfaces told different stories about this one.
    else if (lastCronAt > now) state = 'future';
    else if (latest.ok !== true) state = 'failed';                    // the latest cron run failed
    else if (lastOkAt == null) state = 'failed';
    else if (lastOkAt > now) state = 'future';
    else if (now - lastOkAt > every * config.overdue_factor) state = 'overdue';
    else state = 'ok';
    const overdueMs = lastOkAt != null ? now - lastOkAt - every : null;
    if (state === 'overdue' || state === 'failed' || state === 'never' || state === 'unknown' || state === 'future') stale.push(name);
    if (state === 'grace') grace.push(name);
    if (state === 'never') neverRan.push(name);
    jobs[name] = {
      state,
      label: config.jobs[name].label,
      last_cron_at: lastCronAt == null ? null : new Date(lastCronAt).toISOString(),
      last_clean_at: lastOkAt == null ? null : new Date(lastOkAt).toISOString(),
      cron_runs: runs,
      overdue_ms: overdueMs,
      expected_every_ms: every
    };
  }
  return { available: true, stale, grace, never_ran: neverRan, jobs, checked_at: new Date(now).toISOString() };
}

// What the health output and the console show: per job, when it last finished, how stale that is, and whether it has
// ever run at all. `available:false` means the heartbeat table is not there yet - not that the jobs are broken.
// The state comes from jobStaleness; the stored job_runs row is history only. staleMs and the age arithmetic that used
// to decide the state from it are gone, so no reader thinks the 36h threshold is still live here.
async function jobHealth(db, { now = Date.now() } = {}) {
  let rows;
  try {
    rows = await db.raw('select job, last_ok_at, last_error, last_error_at, last_count from job_runs');
  } catch (e) {
    log.debug('job_runs_unavailable', { what: 'read', error: why(e) });
    return { available: false, stale: [], never_ran: [], jobs: {} };
  }
  const staleness = await jobStaleness(db, { now });
  const by = new Map((Array.isArray(rows) ? rows : []).map(r => [String(r.job), r]));
  const jobs = {}, stale = [], neverRan = [];
  for (const name of JOBS) {
    const r = by.get(name);
    const lastOk = r && r.last_ok_at ? String(r.last_ok_at) : null;
    // The stored row is the console's history; the STATE comes from the read-time staleness, so there is one answer to
    // "is this job healthy" and it is the one computed from cron runs. When that read failed there is no state to give:
    // falling back to job_runs.last_ok_at would paint a tick from the stored flag this whole design exists to distrust,
    // and a 57014 from a statement timeout would look exactly like a healthy job.
    const computed = staleness.jobs[name];
    const state = computed ? computed.state : 'unknown';
    const isStale = state === 'overdue' || state === 'failed' || state === 'never' || state === 'unknown' || state === 'future';
    if (isStale) stale.push(name);
    if (state === 'never') neverRan.push(name);
    // The date beside the state comes from the same evidence as the state: the append-only log. The job_runs row is
    // written by the job itself and can be touched by a lazy page load, so it printed "last ran today" for a cron that
    // had been dead for forty hours while the state beside it correctly said stale.
    const fromLog = computed || null;
    jobs[name] = {
      state,
      last_cron_at: fromLog ? (fromLog.last_cron_at || null) : null,
      last_ok_at: fromLog ? (fromLog.last_clean_at || null) : null,
      last_count: r && r.last_count != null ? Number(r.last_count) : null,
      last_error: (r && r.last_error) || null,
      last_error_at: (r && r.last_error_at) || null,
      stale: isStale,
      never_ran: !r
    };
  }
  // 'unknown' is already in stale: isStale includes it, so there is nothing to add here.
  return { available: true, staleness_available: staleness.available !== false, stale, never_ran: neverRan, jobs, staleness };
}

// The daily run: safe to call twice, safe to call while a user is doing the same thing, and never unbounded.
// T6. A payment recorded as paid that bought nothing is a state the payment path can no longer produce - every
// completion is one atomic statement that also lands its effect - so this is a record of what the daily scan FOUND,
// not a hook in the money path. That is deliberate: an incident must never be able to fail a payment, and the payment
// statement is atomic precisely so that its failure means "the payment did not happen". Detection only: nothing here
// refunds, relabels or repairs.
async function raisePaidNotFulfilled(db, invariants) {
  const c = invariants && invariants.checks && invariants.checks.paid_not_fulfilled;
  if (!c) return { raised: 0, resolved: 0, failed: 0 };
  // The invariant hands back a sample for a human to look at; closing an incident needs the WHOLE set, or a
  // payment that is still bad would have its incident closed by a sample that happened not to include it.
  let bad;
  try {
    const rows = await db.raw(`select p.pi_payment_id from payments p where ${PAID_NOT_FULFILLED_WHERE}`);
    bad = new Set((Array.isArray(rows) ? rows : []).map(r => String(r.pi_payment_id)));
  } catch (e) {
    // An unreadable answer is not an empty one: nothing is raised and nothing is closed on a guess.
    return { raised: 0, resolved: 0, failed: 1, error: why(e) };
  }
  let raised = 0, resolved = 0, failed = 0;
  for (const id of (Array.isArray(c.ids) ? c.ids : [])) {
    try {
      await require('./_incidents').raise(db, {
        kind: 'paid_not_fulfilled',
        subject: String(id),
        note: 'paid, with no reservation and no published listing'
      });
      raised++;
    } catch (e) {
      // A record that cannot be written must not make the daily run fail: the invariant above already reported it.
      failed++;
      log.warn('incident_raise_failed', { kind: 'paid_not_fulfilled', subject: String(id), error: why(e) });
    }
  }
  // Nothing else resolves this kind, so without this every payment that was ever flagged stays open forever, and
  // the owner learns to stop reading the list. Only the rows that are no longer bad are closed.
  try {
    const open = await db.raw(`select subject from incidents where kind = 'paid_not_fulfilled' and state <> 'resolved'`);
    for (const r of (Array.isArray(open) ? open : [])) {
      if (bad.has(String(r.subject))) continue;
      await require('./_incidents').resolve(db, { kind: 'paid_not_fulfilled', subject: String(r.subject) });
      resolved++;
    }
  } catch (e) {
    failed++;
    log.warn('incident_resolve_failed', { kind: 'paid_not_fulfilled', error: why(e) });
  }
  return { raised, resolved, failed };
}

async function runDaily(db) {
  const expired = await expireReservations(db).catch(e => ({ error: why(e) }));
  const reconciled = await reconcileAll(db).catch(e => ({ error: why(e) }));
  const invariants = await checkInvariants(db).catch(e => ({ error: why(e) }));
  const paidNotFulfilled = await raisePaidNotFulfilled(db, invariants).catch(e => ({ error: why(e) }));
  const alert = await alertUnapplied(db, {
    failedReservations: (expired && expired.failed) || 0,
    failedPayments: (reconciled && reconciled.failed) || 0,
    unavailableChecks: (invariants && invariants.unavailable) || 0,
    invariants
  }).catch(e => ({ error: why(e) }));
  // The heartbeat is written from the result, so "the job ran and found nothing" and "the job could not run" are two
  // different rows rather than the same silence. A violation is not a job failure: the job ran, the money is wrong.
  const heartbeats = {
    expire: await recordRun(db, 'expire', {
      source: 'cron',
      ok: !expired.error && expired.ok !== false,
      count: expired.expired || 0,
      error: expired.error || (expired.ok === false ? 'the reservations could not be read' : null)
    }),
    reconcile: await recordRun(db, 'reconcile', {
      source: 'cron',
      ok: !reconciled.error && reconciled.ok !== false,
      count: reconciled.checked || 0,
      error: reconciled.error || (reconciled.ok === false ? 'a payment could not be checked' : null)
    }),
    invariants: await recordRun(db, 'invariants', {
      source: 'cron',
      ok: !invariants.error && !(invariants.unavailable > 0),
      count: invariants.total || 0,
      error: invariants.error || (invariants.unavailable ? 'a check could not run' : null)
    }),
    alert: await recordRun(db, 'alert', {
      source: 'cron',
      ok: !alert.error,
      count: (alert.unapplied || 0) + (alert.refund_due || 0),
      error: alert.error || null
    })
  };
  // ok is the whole run's answer, not each job's: a total outage used to leave the endpoint reporting ok:true because
  // nothing computed this. A violation is not a failure of the run - the run happened and found something.
  const ok = !expired.error && expired.ok !== false
    && !reconciled.error && reconciled.ok !== false
    && !invariants.error && !(invariants.unavailable > 0)
    && !alert.error;
  return { ok, expired, reconciled, invariants, alert, heartbeats, paid_not_fulfilled: paidNotFulfilled };
}

// The lazy runner used by /api/my: at most once a minute per instance, so a busy dashboard does not become a
// stream of job queries, and a quiet app still gets its reservations expired.
let lastRun = 0;
async function runLazy(db) {
  if (Date.now() - lastRun < 60e3) return { skipped: true };
  lastRun = Date.now();
  const out = await expireReservations(db);
  // The lazy path is the same job, so it leaves the same heartbeat: a quiet cron with a busy site is still evidence
  // that expiry is running.
  await recordRun(db, 'expire', {
    ok: !(out && out.ok === false),
    count: (out && out.expired) || 0,
    error: out && out.ok === false ? 'the reservations could not be read' : null,
    source: 'lazy'
  });
  return out;
}

module.exports = { expireReservations, runLazy, reconcileAll, unappliedSummary, alertUnapplied, alertTelegram, runDaily, checkInvariants, recordRun, recordBeacon, lastBeaconAt, raisePaidNotFulfilled, jobHealth, jobStaleness, JOBS, BATCH };
