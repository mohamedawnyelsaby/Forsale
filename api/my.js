// Everything that belongs to the signed-in user, in one function.
//
// Vercel's Hobby plan allows twelve Serverless Functions per deployment, and the app already uses all twelve
// (the files whose names start with an underscore are shared modules, not functions). So the account and the
// company live here beside the seller and buyer views rather than in functions of their own:
//
//   GET  /api/my?what=me            the profile, the role, the company, the memberships
//   GET  /api/my?what=company       every listing the company owns, who posted what, the requests, the counts
//   GET  /api/my?what=listings      the seller dashboard: my listings and who reserved each
//   GET  /api/my?what=reservations  the buyer dashboard: my reservations
//   GET  /api/my?what=admin-companies  the owner's console: every company and its badge (admin only)
//   GET  /api/my?what=admin-users&q=|&uid=  the console: find an account, or one account's counts (admin only)
//   GET  /api/my?what=admin-audit&cursor=&action=&target=  the console: the audit log, read only (admin only)
//   GET  /api/my?what=threads          every conversation this person is part of, with unread counts
//   GET  /api/my?what=messages&reservation_id=...  one thread
//   POST /api/my {action:'role'}                 choose buyer / seller / company (changeable later)
//   POST /api/my {action:'team-add'|'team-remove'}  the company holder manages its team
//   POST /api/my {action:'admin-payment-refund-a2u', pi_payment_id, note, amount?}  owner only: the app wallet
//                                   sends the Pi back on testnet (api/_a2u.js), once per payment
//   POST /api/my {action:'admin-company-verify'|'admin-company-unverify', uid, note}  owner only
//   GET  /api/my?what=admin-pending     the console: listings whose fee never arrived (admin only)
//   POST /api/my {action:'admin-listing-publish', id, note}  owner only: publish one of them without its fee
//   POST /api/my {action:'admin-user-suspend'|'admin-user-unsuspend', uid, note}     owner only
//   POST /api/my {action:'reservation-confirm'|'reservation-release', id}  the seller of that listing
//   GET  /api/my?what=alerts           saved searches, each with the number of new listings since last seen
//   POST /api/my {action:'event', events:[{name,listing_id}]}  funnel events, allowlisted, hashed, batched
//   GET  /api/my?what=admin-funnel      the owner's daily counts (admin only)
//   POST /api/my {action:'search-save'|'search-delete'|'search-seen'}  the person's own saved searches
//
// This file is only the dispatcher: authentication, the method/what/action routing, and the error wrapping.
// The work itself lives in the underscore modules beside it, so a later feature can grow here without a
// thirteenth function.
const db = require('./_db');
const log = require('./_log');
const { requireUser, requireActive } = require('./_auth');
const { wrap, httpErr } = require('./_util');
const { reconcile } = require('./_pay');
const { runLazy } = require('./_jobs');
const { meView, setRole } = require('./_my_account');
const { companyView, team } = require('./_my_company');
const { listingsView } = require('./_my_listings');
const { reservationsView, reservationAction } = require('./_my_reservations');
const { deleteAccount, exportData } = require('./_my_privacy');
const { adminAckIncident, adminCompanies, adminFlagged, adminPayments, adminOverview, adminReview, reviewClear, listingDecision, publishListing, adminPending, paymentRefunded, paymentRefundA2U, paymentRetry, verify, unverify, suspendUser, unsuspendUser, adminUsers, adminAudit, funnel } = require('./_my_admin');
const { record: recordEvent } = require('./_events');
const { threadsView, threadView, sendMessage, markRead } = require('./_my_messages');
const { saveSearch, deleteSearch, alerts, seen } = require('./_my_alerts');

// The writes a suspended account may not make. Everything else it could do before still works: reading, cleaning up
// its own saved searches, marking a thread read, finishing or cancelling a payment that is already in flight, and
// deleting the account itself.
const BLOCKED_WHEN_SUSPENDED = new Set(['role', 'team-add', 'team-remove', 'message-send', 'search-save',
  'reservation-confirm', 'reservation-release']);

module.exports = wrap(async (req, res) => {
  if (!db.configured()) throw httpErr(503, 'database not configured');
  const user = await requireUser(req);
  res.setHeader('Cache-Control', 'no-store');
  const what = (req.query && req.query.what) || 'listings';

  if (req.method === 'GET') {
    if (what === 'me') return res.json(await meView(db, user));
    if (what === 'company') return res.json(await companyView(db, user));
    await reconcile(user.uid).catch(e => log.warn('write_failed', { where: 'my', error: String((e && e.message) || e).slice(0, 120) })); // finish payments whose confirmation was interrupted
    await runLazy(db).catch(e => log.warn('write_failed', { where: 'my', error: String((e && e.message) || e).slice(0, 120) })); // a reservation whose week is up does not need a cron to be true
    if (what === 'listings') return res.json(await listingsView(db, user));
    if (what === 'reservations') return res.json(await reservationsView(db, user));
    if (what === 'admin-companies') return res.json(await adminCompanies(db, user));
    if (what === 'admin-flagged') return res.json(await adminFlagged(db, user));
    if (what === 'admin-review') return res.json(await adminReview(db, user));
    if (what === 'admin-payments') return res.json(await adminPayments(db, user));
    if (what === 'admin-users') return res.json(await adminUsers(db, user, req.query || {}));
    if (what === 'admin-audit') return res.json(await adminAudit(db, user, req.query || {}));
    if (what === 'admin-pending') return res.json(await adminPending(db, user));
    if (what === 'admin-overview') return res.json(await adminOverview(db, user));
    if (what === 'export') return res.json(await exportData(db, user));
    if (what === 'alerts') return res.json(await alerts(db, user));
    if (what === 'admin-funnel') return res.json(await funnel(db, user));
    if (what === 'threads') return res.json(await threadsView(db, user));
    if (what === 'messages') return res.json(await threadView(db, user, (req.query || {}).reservation_id));
    throw httpErr(400, 'unknown view');
  }

  if (req.method === 'POST') {
    const action = String((req.body || {}).action || '');
    if (BLOCKED_WHEN_SUSPENDED.has(action)) requireActive(user);
    if (action === 'role') return res.json(await setRole(db, user, req.body || {}));
    if (action === 'delete-account') return res.json(await deleteAccount(db, user, req.body || {}));
    if (action === 'team-add' || action === 'team-remove') return res.json(await team(db, user, req.body || {}));
    if (action === 'message-send') return res.json(await sendMessage(db, user, req.body || {}));
    if (action === 'messages-seen') return res.json(await markRead(db, user, req.body || {}));
    if (action === 'event') return res.json(await recordEvent(db, user, req.body || {}));
    if (action === 'search-save') return res.json(await saveSearch(db, user, req.body || {}));
    if (action === 'search-delete') return res.json(await deleteSearch(db, user, req.body || {}));
    if (action === 'search-seen') return res.json(await seen(db, user, req.body || {}));
    if (action === 'reservation-confirm' || action === 'reservation-release') return res.json(await reservationAction(db, user, req.body || {}));
    if (action === 'admin-listing-restore') return res.json(await listingDecision(db, user, req.body || {}, 'active'));
    if (action === 'admin-review-clear') return res.json(await reviewClear(db, user, req.body || {}));
    if (action === 'admin-listing-delete') return res.json(await listingDecision(db, user, req.body || {}, 'deleted'));
    if (action === 'admin-listing-publish') return res.json(await publishListing(db, user, req.body || {}));
    if (action === 'admin-payment-refunded') return res.json(await paymentRefunded(db, user, req.body || {}));
    if (action === 'admin-payment-refund-a2u') return res.json(await paymentRefundA2U(db, user, req.body || {}));
    if (action === 'admin-payment-retry') return res.json(await paymentRetry(db, user, req.body || {}));
    if (action === 'admin-incident-ack') return res.json(await adminAckIncident(db, user, req.body || {}));
    if (action === 'admin-company-verify') return res.json(await verify(db, user, req.body || {}));
    if (action === 'admin-company-unverify') return res.json(await unverify(db, user, req.body || {}));
    if (action === 'admin-user-suspend') return res.json(await suspendUser(db, user, req.body || {}));
    if (action === 'admin-user-unsuspend') return res.json(await unsuspendUser(db, user, req.body || {}));
    throw httpErr(400, 'unknown action');
  }

  throw httpErr(405, 'method not allowed');
});
