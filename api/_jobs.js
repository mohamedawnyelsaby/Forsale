// The work that has to happen even when nobody is looking at the app.
//
// Vercel's Hobby plan runs a cron at most once a day, so nothing here may depend on being called at a precise
// moment: every job asks "what is true now?" and fixes it. Each is also safe to run twice, and safe to run while
// a request is doing the same thing.
const { enc } = require('./_util');
const log = require('./_log');
const { applyEffects, piPayment } = require('./_pay');

const BATCH = 200;

// A paid reservation whose week is up: the buyer is owed their Pi back, and the home is available again.
// One statement per reservation: the reservation expires, the listing goes back on the market and the payment is
// marked owed, together or not at all. A failure is logged with the reservation id and counted, never swallowed.
const EXPIRED_NOTE = 'the reservation expired without an answer from the seller';
async function expireReservations(db, { limit = BATCH } = {}) {
  const now = new Date().toISOString();
  const rows = await db.rest('GET', 'reservations', {
    query: `status=eq.paid&expires_at=lt.${enc(now)}&select=id,listing_id,payment_id&limit=${limit}`
  }).catch(e => {
    log.error('job', { job: 'expire', error: String(e.message || e).slice(0, 160) });
    return [];
  });
  let expired = 0, failed = 0;
  for (const r of rows) {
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
           update payments set status = 'refund_due', note = $4, refund_note = $4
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
  return { expired, failed };
}

// Every payment Pi has already approved, checked against Pi's own record. The per-user reconcile in api/_pay.js
// only runs when that user opens their dashboard; this one catches the rest, in bounded batches with a time budget
// so a daily run can never sit there for minutes.
async function reconcileAll(db, { limit = 50, budgetMs = 8000, olderThanMs = 10 * 60e3, piPaymentFn = piPayment } = {}) {
  const started = Date.now();
  const cutoff = new Date(Date.now() - olderThanMs).toISOString();
  const rows = await db.rest('GET', 'payments', {
    query: `status=in.(approved,unapplied)&created_at=lt.${enc(cutoff)}&order=created_at.asc&limit=${limit}&select=*`
  }).catch(() => []);
  let checked = 0, applied = 0, cancelled = 0;
  for (const led of rows) {
    if (Date.now() - started > budgetMs) break;
    checked++;
    const p = await piPaymentFn(led.pi_payment_id).catch(() => null);
    if (!p || !p.status) continue;
    if (p.status.developer_completed) {
      const r = await applyEffects(led, p.transaction && p.transaction.txid).catch(() => null);
      if (r && r.applied) applied++;
    } else if (p.status.cancelled || p.status.user_cancelled) {
      await db.rest('PATCH', 'payments', {
        query: `pi_payment_id=eq.${enc(led.pi_payment_id)}&status=in.(approved,unapplied)`,
        body: { status: 'cancelled' }
      }).catch(() => {});
      cancelled++;
    }
  }
  return { checked, applied, cancelled, untouched: rows.length - checked };
}

// How much money is sitting in a state a human has to deal with. Counts and an age, never a uid, a key or a txid.
async function unappliedSummary(db) {
  const rows = await db.rest('GET', 'payments', {
    query: 'status=in.(unapplied,refund_due)&select=pi_payment_id,status,created_at&order=created_at.asc&limit=1000'
  }).catch(() => []);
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
async function alertUnapplied(db, { fetchFn = (typeof fetch === 'function' ? fetch : null), failedReservations = 0 } = {}) {
  const summary = { ...(await unappliedSummary(db)) };
  if (failedReservations) summary.failed_reservations = failedReservations;
  const total = summary.unapplied + summary.refund_due + failedReservations;
  if (!total) return { ...summary, alerted: false };
  const url = String(process.env.ALERT_WEBHOOK_URL || '').trim();
  let result;
  if (!url || !fetchFn) {
    console.log('[jobs] payments needing attention:', JSON.stringify(summary));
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
    } catch (e) {
      result = { ...summary, alerted: false, error: 'webhook unreachable' };
    }
  }
  const telegram = await alertTelegram(summary, fetchFn);
  if (telegram) result.telegram = telegram;
  return result;
}

// The daily run: safe to call twice, safe to call while a user is doing the same thing, and never unbounded.
async function runDaily(db) {
  const expired = await expireReservations(db).catch(e => ({ error: String(e.message || e).slice(0, 120) }));
  const reconciled = await reconcileAll(db).catch(e => ({ error: String(e.message || e).slice(0, 120) }));
  const alert = await alertUnapplied(db, { failedReservations: (expired && expired.failed) || 0 }).catch(e => ({ error: String(e.message || e).slice(0, 120) }));
  return { expired, reconciled, alert };
}

// The lazy runner used by /api/my: at most once a minute per instance, so a busy dashboard does not become a
// stream of job queries, and a quiet app still gets its reservations expired.
let lastRun = 0;
async function runLazy(db) {
  if (Date.now() - lastRun < 60e3) return { skipped: true };
  lastRun = Date.now();
  return expireReservations(db);
}

module.exports = { expireReservations, runLazy, reconcileAll, unappliedSummary, alertUnapplied, alertTelegram, runDaily, BATCH };
