// Payment state transitions are atomic: the effect and the completion are one statement.
//
// Before B1, applyEffects wrote the effect and then the status, in that order, in two round trips. A crash between
// them, a timeout, or two callers racing left the state this file exists to make impossible: the listing published
// or the reservation inserted while the payment still said 'approved'. Everything below drives the real
// applyEffects and the real /api/pi/complete against a database that models the one-statement writes, and injects
// the failures that used to split them.
const test = require('node:test'), assert = require('node:assert/strict');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed

process.env.SESSION_SECRET = 'test-secret-for-pay-atomic';
process.env.PI_API_KEY = 'test-pi-key';

const LID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const BUYER = 'u-buyer', SELLER = 'u-seller';
const TXID = 'tx_atomic_1';

/* ---------- a database that models the statements, and can be made to fail ---------- */
function makeDb({ failRawTimes = 0, failRestAfterRaw = null, failAfterCommit = false } = {}) {
  const tables = { payments: [], listings: [], reservations: [], profiles: [] };
  const model = require('./helpers/pay-statements')(tables);
  const state = { rawCalls: [], rawFailures: failRawTimes, afterRaw: false };

  const parse = q => {
    const out = { filters: [], limit: null };
    for (const part of String(q || '').split('&')) {
      if (!part) continue;
      const i = part.indexOf('='), k = part.slice(0, i), v = part.slice(i + 1);
      if (['select', 'order'].includes(k)) continue;
      if (k === 'limit') { out.limit = Number(v); continue; }
      if (v.startsWith('in.(')) out.filters.push([k, 'in', v.slice(4, -1).split(',').map(decodeURIComponent)]);
      else if (v.startsWith('eq.')) out.filters.push([k, 'eq', decodeURIComponent(v.slice(3))]);
      else if (v.startsWith('lt.')) out.filters.push([k, 'lt', decodeURIComponent(v.slice(3))]);
      else throw new Error('filter not modelled: ' + part);
    }
    return out;
  };
  const hit = (row, filters) => filters.every(([k, op, v]) => op === 'eq' ? String(row[k]) === String(v)
    : op === 'lt' ? row[k] != null && String(row[k]) < String(v) : v.includes(String(row[k])));

  const rest = async (method, table, { query = '', body, prefer = '' } = {}) => {
    if (state.afterRaw && failRestAfterRaw && failRestAfterRaw(method, table, query)) {
      throw new Error('injected database failure after the statement');
    }
    const rows = tables[table] || (tables[table] = []);
    const { filters, limit } = parse(query);
    if (method === 'GET') { let out = rows.filter(r => hit(r, filters)); if (limit) out = out.slice(0, limit); return out.map(r => ({ ...r })); }
    if (method === 'POST') { rows.push({ ...body }); return /return=representation/.test(prefer) ? [{ ...body }] : undefined; }
    if (method === 'PATCH') { const out = rows.filter(r => hit(r, filters)); out.forEach(r => Object.assign(r, body)); return /return=representation/.test(prefer) ? out : undefined; }
    throw new Error('unsupported ' + method);
  };

  const raw = async (sql, params = []) => {
    state.rawCalls.push(String(sql));
    if (state.rawFailures > 0) { state.rawFailures--; throw new Error('injected database failure inside the statement'); }
    const out = await model(sql, params);
    if (out === undefined) throw new Error('unexpected raw statement: ' + String(sql).slice(0, 60));
    state.afterRaw = true;
    // The statement committed and the caller never heard: this is what a dropped connection looks like from here.
    if (failAfterCommit) throw new Error('injected: the connection dropped after the statement committed');
    return out;
  };

  // the admin console runs its writes through db.tx; here a transaction is just the same client
  const tx = async fn => fn({ rest, raw });
  return { configured: () => true, rest, raw, tx, tables, state };
}

const piCalls = [];
const piState = { payment: null };
const piPath = require.resolve('../api/_pi.js');
const pi = {
  validId: id => /^[A-Za-z0-9_-]{6,128}$/.test(String(id)),
  piKey: () => 'test-pi-key',
  piFetch: async (path, init = {}) => {
    piCalls.push({ path, method: init.method || 'GET' });
    if (init.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true }) };
    return piState.payment
      ? { ok: true, status: 200, json: async () => piState.payment }
      : { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' };
  }
};
require.cache[piPath] = { id: piPath, filename: piPath, loaded: true, children: [], paths: [], exports: pi };

const load = db => {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_pay.js', '../api/pi/complete.js', '../api/_my_admin.js', '../api/_jobs.js']) delete require.cache[require.resolve(m)];
  return { pay: require('../api/_pay.js'), complete: require('../api/pi/complete.js'), admin: require('../api/_my_admin.js'), jobs: require('../api/_jobs.js') };
};

const { issue } = require('../api/_session.js');
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });
const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const callComplete = async (handler, body, token) => {
  const r = res();
  await handler({ method: 'POST', headers: token ? { authorization: bearer(token) } : {}, body, query: {}, url: '/api/pi/complete' }, r);
  return r;
};

const seed = (db, { status = 'approved', withReservation = false } = {}) => {
  db.tables.listings.push({ id: LID, owner_uid: SELLER, status: withReservation ? 'reserved' : 'active' });
  db.tables.payments.push({
    pi_payment_id: 'pay-atomic-1', uid: BUYER, kind: 'reservation', listing_ref: LID, amount: 5, status,
    created_at: new Date(Date.now() - 120e3).toISOString()
  });
  if (withReservation) db.tables.reservations.push({ id: 'res-1', listing_id: LID, buyer_uid: BUYER, payment_id: 'pay-atomic-1', status: 'paid' });
  piState.payment = { amount: 5, user_uid: BUYER, status: { developer_approved: true }, metadata: { type: 'reserve', listingId: LID } };
  piCalls.length = 0;
};

const ledger = db => db.tables.payments.find(p => p.pi_payment_id === 'pay-atomic-1');

/* ===================================================================================== */

test('the effect and the completion are written by one statement, not two', async () => {
  const db = makeDb(); seed(db);
  const { pay } = load(db);
  const out = await pay.applyEffects(ledger(db), TXID);

  assert.deepEqual(out, { applied: true });
  assert.equal(db.state.rawCalls.length, 1, 'one round trip');
  const sql = db.state.rawCalls[0];
  assert.match(sql, /update listings set status = 'reserved'/, 'the listing leaves the market');
  assert.match(sql, /insert into reservations/, 'the reservation is inserted');
  assert.match(sql, /update payments set status = 'completed'/, 'and the payment is completed in the same statement');
  assert.match(sql, /status in \('approved','unapplied'\)/, 'guarded on the payment still being payable');
  assert.equal(ledger(db).status, 'completed');
  assert.equal(db.tables.listings[0].status, 'reserved');
  assert.equal(db.tables.reservations.length, 1);
});

test('a failure inside the statement leaves nothing half-written, and the retry applies it once', async () => {
  const db = makeDb({ failRawTimes: 1 }); seed(db);
  const { pay, complete } = load(db);

  await assert.rejects(() => pay.applyEffects(ledger(db), TXID), /injected/);
  assert.equal(ledger(db).status, 'approved', 'the payment is still payable');
  assert.equal(db.tables.listings[0].status, 'active', 'the listing did not move');
  assert.equal(db.tables.reservations.length, 0, 'and no reservation exists');

  const r = await callComplete(complete, { paymentId: 'pay-atomic-1', txid: TXID }, BUYER);
  assert.equal(r.c, 200);
  assert.equal(ledger(db).status, 'completed');
  assert.equal(db.tables.reservations.length, 1, 'exactly one reservation after the retry');
  assert.equal(db.tables.listings[0].status, 'reserved');
});

test('a crash after the statement leaves the payment completed, so the retry is an idempotent success', async () => {
  // The failure is injected in the read that follows the statement: the state is already whole when it hits.
  const db = makeDb({ failAfterCommit: true });
  seed(db);
  const { pay, complete } = load(db);

  await assert.rejects(() => pay.applyEffects(ledger(db), TXID), /injected/);
  assert.equal(ledger(db).status, 'completed', 'the effect and the completion landed together');
  assert.equal(db.tables.reservations.length, 1);

  const r = await callComplete(complete, { paymentId: 'pay-atomic-1', txid: TXID }, BUYER);
  assert.equal(r.c, 200);
  assert.deepEqual(r.body, { ok: true, already: true });
  assert.equal(db.tables.reservations.length, 1, 'and the retry created nothing new');
});

test('completing twice applies the effect once', async () => {
  const db = makeDb(); seed(db);
  const { complete } = load(db);

  const first = await callComplete(complete, { paymentId: 'pay-atomic-1', txid: TXID }, BUYER);
  const second = await callComplete(complete, { paymentId: 'pay-atomic-1', txid: TXID }, BUYER);
  assert.equal(first.c, 200);
  assert.deepEqual(first.body, { ok: true });
  assert.equal(second.c, 200);
  assert.deepEqual(second.body, { ok: true, already: true });
  assert.equal(db.state.rawCalls.length, 1, 'the statement ran once');
  assert.equal(db.tables.reservations.length, 1);
  assert.equal(db.tables.listings[0].status, 'reserved');
});

test('complete and reconcile running at the same time cannot both apply the effect', async () => {
  const db = makeDb(); seed(db);
  const { pay, complete } = load(db);

  const [r] = await Promise.all([
    callComplete(complete, { paymentId: 'pay-atomic-1', txid: TXID }, BUYER),
    pay.reconcile(BUYER)
  ]);

  assert.equal(r.c, 200);
  assert.equal(ledger(db).status, 'completed');
  assert.equal(db.tables.reservations.length, 1, 'one reservation, not two');
  assert.equal(db.tables.listings[0].status, 'reserved');
});

test('a reservation row with this payment id is finished, never called a refund', async () => {
  // The legacy partial state: the effect landed, the ledger never said so.
  const db = makeDb(); seed(db, { withReservation: true });
  const { pay } = load(db);
  const out = await pay.applyEffects(ledger(db), TXID);

  assert.deepEqual(out, { applied: true });
  assert.equal(ledger(db).status, 'completed', 'the money bought the home, so the row says so');
  assert.equal(db.tables.reservations.length, 1);
});

test('a home that went to someone else is a refund, and the ledger says so once', async () => {
  const db = makeDb();
  db.tables.listings.push({ id: LID, owner_uid: SELLER, status: 'reserved' });   // someone else got there first
  db.tables.payments.push({ pi_payment_id: 'pay-atomic-1', uid: BUYER, kind: 'reservation', listing_ref: LID, amount: 5, status: 'approved' });
  const { pay } = load(db);
  const out = await pay.applyEffects(ledger(db), TXID);

  assert.equal(out.applied, false);
  assert.equal(out.refund_due, true);
  assert.equal(ledger(db).status, 'refund_due');
  assert.match(ledger(db).note, /no longer available/);
});

test('a completed or refunded payment is never relabelled by a late unapplied or refund', async () => {
  const db = makeDb(); seed(db);
  const { pay } = load(db);
  await pay.applyEffects(ledger(db), TXID);
  assert.equal(ledger(db).status, 'completed');

  await pay.refundDue(db, ledger(db), 'a late duplicate');
  assert.equal(ledger(db).status, 'completed', 'refundDue does not touch a completed payment');

  const db2 = makeDb(); seed(db2, { status: 'refunded' });
  const second = load(db2);
  await second.pay.refundDue(db2, ledger(db2), 'a late duplicate');
  assert.equal(ledger(db2).status, 'refunded', 'nor a refunded one');
});

test('complete refuses a payment that is owed back, refunded or cancelled, and calls Pi for none of them', async () => {
  for (const status of ['refund_due', 'refunded', 'cancelled']) {
    const db = makeDb(); seed(db, { status });
    const { complete } = load(db);
    const r = await callComplete(complete, { paymentId: 'pay-atomic-1', txid: TXID }, BUYER);

    assert.equal(r.c, 409, 'answered as a conflict, with the reason: ' + status);
    assert.match(String(r.body.error), /payment|refund|released|no longer/i);
    assert.equal(piCalls.filter(c => c.method === 'POST').length, 0, 'Pi /complete was not called for ' + status);
    assert.equal(db.state.rawCalls.length, 0, 'and no effect was re-run for ' + status);
    assert.equal(db.tables.reservations.length, 0);
  }
});

/* =====================================================================================
   B4: unapplied is a human's decision, and the console has the one action that settles it
   ===================================================================================== */

const ADMIN = 'u-admin';
const seedUnapplied = db => {
  db.tables.profiles.push({ pi_uid: ADMIN, username: 'owner', role: 'admin' });
  db.tables.listings.push({ id: LID, owner_uid: SELLER, status: 'active' });
  db.tables.payments.push({ pi_payment_id: 'pay-atomic-1', uid: BUYER, kind: 'reservation', listing_ref: LID, amount: 5, status: 'unapplied', created_at: new Date(Date.now() - 7200e3).toISOString() });
  piState.payment = { amount: 5, user_uid: BUYER, status: { developer_approved: true, developer_completed: true }, transaction: { txid: TXID }, metadata: { type: 'reserve', listingId: LID } };
  piCalls.length = 0;
};

test('reconcileAll leaves an unapplied payment to a human and only touches approved ones', async () => {
  const db = makeDb();
  db.tables.listings.push({ id: LID, owner_uid: SELLER, status: 'active' });
  const old = new Date(Date.now() - 7200e3).toISOString();
  db.tables.payments.push(
    { pi_payment_id: 'pay-unapplied', uid: BUYER, kind: 'reservation', listing_ref: LID, status: 'unapplied', created_at: old },
    { pi_payment_id: 'pay-approved', uid: BUYER, kind: 'reservation', listing_ref: LID, status: 'approved', created_at: old }
  );
  const { jobs } = load(db);
  const seen = [];
  await jobs.reconcileAll(db, { limit: 10, piPaymentFn: async id => { seen.push(id); return { status: {} }; } });

  assert.deepEqual(seen, ['pay-approved'], 'the unapplied row is not retried by a job');
});

test('the admin retry refuses a payment that is not waiting for a human', async () => {
  const db = makeDb(); seed(db, { status: 'completed' });
  db.tables.profiles.push({ pi_uid: ADMIN, username: 'owner', role: 'admin' });
  const { admin } = load(db);

  await assert.rejects(
    () => admin.paymentRetry(db, { uid: ADMIN, username: 'owner' }, { pi_payment_id: 'pay-atomic-1', note: 'trying again after the fix' }),
    e => e.status === 400
  );
  assert.equal(db.state.rawCalls.length, 0, 'nothing was applied');
});

test('the admin retry refuses when Pi does not say the payment completed', async () => {
  const db = makeDb(); seedUnapplied(db);
  piState.payment = { ...piState.payment, status: { developer_approved: true } };
  const { admin } = load(db);

  await assert.rejects(
    () => admin.paymentRetry(db, { uid: ADMIN, username: 'owner' }, { pi_payment_id: 'pay-atomic-1', note: 'trying again after the fix' }),
    e => e.status === 409
  );
  assert.equal(ledger(db).status, 'unapplied', 'the row is untouched');
  assert.equal(db.state.rawCalls.length, 0);
});

test('the admin retry applies the effect once and records the decision', async () => {
  const db = makeDb(); seedUnapplied(db);
  const { admin } = load(db);
  const out = await admin.paymentRetry(db, { uid: ADMIN, username: 'owner' }, { pi_payment_id: 'pay-atomic-1', note: 'Pi has it, applying again after the scope fix' });

  assert.deepEqual(out, { payment: { pi_payment_id: 'pay-atomic-1', status: 'completed' } });
  assert.equal(ledger(db).status, 'completed');
  assert.equal(db.tables.reservations.length, 1, 'the effect landed once');
  assert.equal(db.state.rawCalls.length, 1, 'one statement');
  const audit = db.tables.admin_audit.find(a => a.action === 'payment-retry');
  assert.ok(audit, 'the retry is in the audit log');
  assert.equal(audit.target, 'pay-atomic-1');
  assert.match(audit.note, /scope fix/);
});

test('a payment whose own row and reservation cannot be read is left alone, never relabelled refund_due', async () => {
  // The bug this exists for: a failed payments re-read returned [], then a failed reservation lookup returned [], and
  // the function concluded the home was gone and told a human to refund Pi for a reservation the buyer actually holds.
  // An unread is not an answer: the payment stays approved and the reconciler tries again.
  const db = makeDb();
  db.tables.profiles.push({ pi_uid: BUYER, username: 'buyer', suspended_at: null });
  db.tables.listings.push({ id: LID, owner_uid: SELLER, status: 'active', title: 'x', city: 'Cairo', price_pi: 5 });
  db.tables.payments.push({ pi_payment_id: 'pay-unread', uid: BUYER, kind: 'reservation', listing_ref: LID, amount: 5, status: 'approved' });
  db.tables.reservations.push({ id: 'res-1', listing_id: LID, buyer_uid: BUYER, payment_id: 'pay-unread', status: 'paid' });

  const blind = {
    ...db,
    raw: async () => [],   // the atomic statement lands nothing, so the code has to decide why
    rest: async (method, table, opts) => {
      const q = String((opts && opts.query) || '');
      if (method === 'GET' && table === 'payments' && /select=pi_payment_id,status,note/.test(q)) throw new Error('payments unreadable');
      if (method === 'GET' && table === 'reservations' && /payment_id=eq\./.test(q)) throw new Error('reservations unreadable');
      return db.rest(method, table, opts);
    }
  };
  const { pay } = load(blind);

  const out = await pay.applyEffects(db.tables.payments[0], 'tx-unread');
  assert.equal(out.applied, false);
  assert.match(String(out.reason), /could not be read back|could not be looked up/, JSON.stringify(out));
  assert.equal(db.tables.payments[0].status, 'approved', 'nothing was relabelled');
  assert.notEqual(db.tables.payments[0].status, 'refund_due', 'and no human was told to send Pi back');
});
