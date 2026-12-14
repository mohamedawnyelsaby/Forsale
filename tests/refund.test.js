// Manual refunds, recorded properly (T3).
//
// The money here moves by hand: Pi has no refund path for this app, so the owner sends Pi from a wallet and writes
// down what they sent. Three things make that safe enough to rely on - the address comes from Pi's own record of the
// payment and never from the browser, the row the owner reads carries everything needed to send it, and marking it
// sent stores the transaction id, the reason, the time and an audit row in one go.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-refunds';
process.env.PI_API_KEY = 'test-pi-key';
const { issue } = require('../api/_session.js');

const ADMIN = 'u-admin', BUYER = 'u-buyer-0123456789', LISTING = '77777777-7777-4777-8777-777777777777';
const ADDRESS = 'G' + 'B'.repeat(55);
const TXID = 'a'.repeat(64);

/* ---------- a small database ---------- */
function fake({ failAudit = false, noNewColumns = false } = {}) {
  const tables = { payments: [], profiles: [], listings: [], reservations: [], admin_audit: [] };
  const filter = (row, qs) => {
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      if (noNewColumns && ['payer_address', 'refund_txid', 'refunded_at'].includes(k)) continue;
      const i = v.indexOf('.');
      const op = v.slice(0, i), val = v.slice(i + 1);
      const cell = String(row[k] == null ? '' : row[k]);
      if (op === 'eq' && cell !== val) return false;
      if (op === 'lt' && !(cell < val)) return false;
      if (op === 'in') {
        const list = val.replace(/^\(|\)$/g, '').split(',').map(decodeURIComponent);
        if (!list.includes(cell)) return false;
      }
    }
    return true;
  };
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    if (noNewColumns && /select=[^&]*(payer_address|refund_txid|refunded_at)/.test(query)) {
      throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42703' });
    }
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') {
      let out = rows.filter(r => filter(r, qs));
      // a database without the new columns cannot return them, so neither does this
      if (noNewColumns) out = out.map(r => { const c = { ...r }; for (const k of ['payer_address', 'refund_txid', 'refunded_at']) delete c[k]; return c; });
      const lim = qs.get('limit');
      return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') {
      if (table === 'admin_audit' && failAudit) throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42P01' });
      rows.push({ ...body });
      return rep ? [body] : undefined;
    }
    if (method === 'PATCH') {
      const out = rows.filter(r => filter(r, qs));
      out.forEach(r => Object.assign(r, body));
      return rep ? out : undefined;
    }
    throw new Error('unsupported ' + method);
  };
  const tx = async fn => {
    const before = JSON.parse(JSON.stringify(tables));
    try { return await fn({ rest, raw: async () => { throw new Error('the console does not use raw'); } }); }
    catch (e) { for (const k of Object.keys(tables)) delete tables[k]; Object.assign(tables, before); throw e; }
  };
  // applyEffects writes its effect and the payment's completion in one statement through db.raw; the helper models
  // that statement on these tables, so a completion here is the real one and not a stub.
  const model = require('./helpers/pay-statements')(tables);
  const raw = async (sql, params) => {
    const out = await model(sql, params);
    if (out !== undefined) return out;
    throw new Error('unexpected raw statement: ' + String(sql).slice(0, 60));
  };
  return { configured: () => true, rest, tx, tables, raw };
}

const fresh = (db, pi) => {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  const piPath = require.resolve('../api/_pi.js');
  require.cache[piPath] = {
    id: piPath, filename: piPath, loaded: true, children: [], paths: [],
    exports: { validId: id => /^[A-Za-z0-9_-]{6,128}$/.test(String(id)), piKey: () => 'test-pi-key', piFetch: pi.fetch }
  };
  for (const m of ['../api/_pay.js', '../api/_my_admin.js', '../api/_my_reservations.js', '../api/pi/complete.js']) {
    delete require.cache[require.resolve(m)];
  }
  return {
    pay: require('../api/_pay.js'),
    admin: require('../api/_my_admin.js'),
    reservations: require('../api/_my_reservations.js'),
    complete: require('../api/pi/complete.js')
  };
};

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const admin = { uid: ADMIN, username: 'owner' };

const paymentDto = extra => ({
  identifier: 'pay-test-1', user_uid: 'u-buyer-0123456789', amount: 1, metadata: { type: 'listing', listingId: LISTING },
  status: { developer_approved: true, developer_completed: true, transaction_verified: true, cancelled: false, user_cancelled: false },
  transaction: { txid: 'b'.repeat(64), verified: true }, ...extra
});

const piStub = (dto, { completeOk = true } = {}) => {
  const calls = [];
  return {
    calls,
    fetch: async (path, init = {}) => {
      calls.push({ path, method: init.method || 'GET' });
      if (init.method === 'POST') return { ok: completeOk, status: completeOk ? 200 : 400, json: async () => ({ ok: completeOk }) };
      return { ok: true, status: 200, json: async () => dto };
    }
  };
};

const seed = db => {
  db.tables.profiles.push({ pi_uid: ADMIN, username: 'owner', role: 'admin' }, { pi_uid: BUYER, username: 'buyer', role: 'user' });
  db.tables.listings.push({ id: LISTING, title: 'Nile View Residence', owner_uid: BUYER, status: 'pending_payment' });
  db.tables.payments.push({ pi_payment_id: 'pay-test-1', uid: BUYER, kind: 'listing_fee', listing_ref: LISTING, amount: 1, status: 'approved', created_at: new Date().toISOString() });
};

/* ---------- (a) the address comes from Pi, and only from Pi ---------- */

test('the payer address is taken from Pi\'s own record of the payment', async () => {
  const db = fake(); seed(db);
  const pi = piStub(paymentDto({ from_address: ADDRESS, direction: 'user_to_app' }));
  const m = fresh(db, pi);
  const r = res();
  await m.complete({ method: 'POST', headers: { authorization: 'Bearer ' + issue({ uid: BUYER, username: 'buyer' }) }, body: { paymentId: 'pay-test-1', txid: 'b'.repeat(64) }, query: {} }, r);
  assert.equal(r.c, 200);
  const row = db.tables.payments.find(p => p.pi_payment_id === 'pay-test-1');
  assert.equal(row.payer_address, ADDRESS, 'the address Pi recorded is stored');
  assert.equal(row.status, 'completed', 'and the payment still completes');
});

test('an address the browser sends is ignored: only Pi\'s record counts', async () => {
  const db = fake(); seed(db);
  const pi = piStub(paymentDto({}));
  const m = fresh(db, pi);
  const r = res();
  await m.complete({
    method: 'POST', headers: { authorization: 'Bearer ' + issue({ uid: BUYER, username: 'buyer' }) },
    body: { paymentId: 'pay-test-1', txid: 'b'.repeat(64), payer_address: 'G' + 'Z'.repeat(55), from_address: 'G' + 'Z'.repeat(55) }, query: {}
  }, r);
  assert.equal(r.c, 200);
  const row = db.tables.payments.find(p => p.pi_payment_id === 'pay-test-1');
  assert.equal(row.payer_address, null, 'a claimed address is not stored, and the missing one is null');
});

test('a payment with no address, or a shape that is not one, still completes', async () => {
  for (const from_address of [undefined, '', 'not-an-address', 'G' + 'b'.repeat(55)]) {
    const db = fake(); seed(db);
    const m = fresh(db, piStub(paymentDto({ from_address })));
    const r = res();
    await m.complete({ method: 'POST', headers: { authorization: 'Bearer ' + issue({ uid: BUYER, username: 'buyer' }) }, body: { paymentId: 'pay-test-1', txid: 'b'.repeat(64) }, query: {} }, r);
    assert.equal(r.c, 200, 'a missing address must never block a payment: ' + String(from_address));
    const row = db.tables.payments.find(p => p.pi_payment_id === 'pay-test-1');
    assert.equal(row.status, 'completed');
    assert.equal(row.payer_address, null, 'nothing that is not an address is stored: ' + String(from_address));
  }
});

test('an app-to-user payment never stores an address: this app does not make them', async () => {
  const db = fake();
  const m = fresh(db, piStub(paymentDto({})));
  assert.equal(m.pay.payerOf({ from_address: ADDRESS, direction: 'app_to_user' }), null);
  assert.equal(m.pay.payerOf({ from_address: ADDRESS, direction: 'user_to_app' }), ADDRESS);
  assert.equal(m.pay.payerOf({ from_address: ADDRESS }), ADDRESS, 'no direction stated is treated as the only kind this app takes');
});

/* ---------- (b) the money view ---------- */

const withMoney = (opts = {}) => {
  const db = fake(opts);
  db.tables.profiles.push({ pi_uid: ADMIN, username: 'owner', role: 'admin' }, { pi_uid: BUYER, username: 'buyer' });
  db.tables.listings.push({ id: LISTING, title: 'Nile View Residence', owner_uid: BUYER, status: 'active' });
  const old = new Date(Date.now() - 3 * 3600e3).toISOString();
  const older = new Date(Date.now() - 5 * 3600e3).toISOString();
  db.tables.payments.push(
    { pi_payment_id: 'pay-refund', uid: BUYER, kind: 'reservation', listing_ref: LISTING, amount: 5, status: 'refund_due', note: 'the seller released the reservation', created_at: older, payer_address: ADDRESS },
    { pi_payment_id: 'pay-stuck', uid: 'u-ghost-9999', kind: 'reservation', listing_ref: LISTING, amount: 5, status: 'approved', created_at: old },
    { pi_payment_id: 'pay-new', uid: BUYER, kind: 'listing_fee', listing_ref: LISTING, amount: 1, status: 'unapplied', note: 'no listing attached', created_at: new Date().toISOString() },
    { pi_payment_id: 'pay-fine', uid: BUYER, kind: 'reservation', listing_ref: LISTING, amount: 5, status: 'completed', created_at: new Date().toISOString() }
  );
  return db;
};

test('the money view says who paid, what for, and carries the address to refund to', async () => {
  const db = withMoney();
  const m = fresh(db, piStub(paymentDto({})));
  const out = await m.admin.adminPayments(db, admin);
  const ids = out.payments.map(p => p.pi_payment_id);
  assert.deepEqual(ids, ['pay-refund', 'pay-stuck', 'pay-new'], 'oldest first, and a completed payment is not in the list');
  const refund = out.payments.find(p => p.pi_payment_id === 'pay-refund');
  assert.equal(refund.payer, 'buyer', 'the username is resolved, not left as a uid');
  assert.equal(refund.uid, BUYER.slice(0, 8), 'the uid is shortened');
  assert.equal(refund.listing_id, LISTING);
  assert.equal(refund.listing_title, 'Nile View Residence');
  assert.equal(refund.payer_address, ADDRESS);
  assert.equal(refund.stuck, false);
  const stuck = out.payments.find(p => p.pi_payment_id === 'pay-stuck');
  assert.equal(stuck.stuck, true, 'an approved payment older than an hour is labelled stuck');
  assert.equal(stuck.payer, 'u-ghost-', 'an account with no username is still identified, never empty');
  assert.equal(stuck.has_username, false);
});

test('the money view is admin only', async () => {
  const db = withMoney();
  const m = fresh(db, piStub(paymentDto({})));
  await assert.rejects(() => m.admin.adminPayments(db, { uid: BUYER, username: 'buyer' }), e => e.status === 403);
});

test('a database without the new columns still shows the money, and says the migration is missing', async () => {
  const db = withMoney({ noNewColumns: true });
  const m = fresh(db, piStub(paymentDto({})));
  const out = await m.admin.adminPayments(db, admin);
  assert.equal(out.migrated, false);
  assert.equal(out.payments.length, 3, 'the list still arrives');
  assert.equal(out.payments[0].payer_address, null, 'with no address to show');
});

/* ---------- (c) marking a refund sent ---------- */

test('a refund is recorded with its transaction id, its reason and its time', async () => {
  const db = withMoney();
  const m = fresh(db, piStub(paymentDto({})));
  const out = await m.admin.paymentRefunded(db, admin, { pi_payment_id: 'pay-refund', note: 'sent back in Pi today', refund_txid: TXID });
  assert.equal(out.payment.status, 'refunded');
  assert.equal(out.payment.refund_txid, TXID);
  const row = db.tables.payments.find(p => p.pi_payment_id === 'pay-refund');
  assert.equal(row.status, 'refunded');
  assert.equal(row.refund_txid, TXID);
  assert.ok(row.refunded_at, 'the time it was sent is recorded, so the buyer sees a date');
  const audit = db.tables.admin_audit.find(a => a.action === 'payment-refunded');
  assert.ok(audit, 'and it is in the audit log');
  assert.match(audit.note, /sent back in Pi today/);
  assert.match(audit.note, new RegExp(TXID), 'the audit row carries the transaction id too');
});

test('a refund without a transaction id is still allowed, and a made-up one is not', async () => {
  const db = withMoney();
  const m = fresh(db, piStub(paymentDto({})));
  const ok = await m.admin.paymentRefunded(db, admin, { pi_payment_id: 'pay-refund', note: 'sent back, txid not to hand' });
  assert.equal(ok.payment.refund_txid, null);

  for (const bad of ['not-a-txid', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64)]) {
    await assert.rejects(
      () => m.admin.paymentRefunded(db, admin, { pi_payment_id: 'pay-new', note: 'sent back in Pi', refund_txid: bad }),
      e => e.status === 400, 'a transaction id of the wrong shape is refused: ' + bad
    );
  }
  assert.equal(db.tables.payments.find(p => p.pi_payment_id === 'pay-new').status, 'unapplied', 'and nothing was marked');
});

test('a refund that cannot be audited leaves the payment unrefunded', async () => {
  const db = withMoney({ failAudit: true });
  const m = fresh(db, piStub(paymentDto({})));
  await assert.rejects(() => m.admin.paymentRefunded(db, admin, { pi_payment_id: 'pay-refund', note: 'sent back in Pi today' }), e => e.status === 503);
  assert.equal(db.tables.payments.find(p => p.pi_payment_id === 'pay-refund').status, 'refund_due', 'the payment is untouched');
});

/* ---------- (d) the buyer sees that the money came back ---------- */

test('the buyer\'s own page says the refund was sent, with the date', async () => {
  const db = withMoney();
  const m = fresh(db, piStub(paymentDto({})));
  db.tables.reservations.push({ id: '99999999-9999-4999-8999-999999999999', buyer_uid: BUYER, listing_id: LISTING, payment_id: 'pay-refund', status: 'cancelled', created_at: new Date().toISOString() });
  await m.admin.paymentRefunded(db, admin, { pi_payment_id: 'pay-refund', note: 'sent back in Pi today', refund_txid: TXID });
  const view = await m.reservations.reservationsView(db, { uid: BUYER });
  const r = view.reservations[0];
  assert.equal(r.refund_sent, true);
  assert.ok(r.refund_sent_at, 'the date the refund was sent');
  assert.equal(r.refund_pending, false, 'it is no longer pending');
});

test('before the refund is sent, the buyer is told it is owed instead', async () => {
  const db = withMoney();
  const m = fresh(db, piStub(paymentDto({})));
  db.tables.reservations.push({ id: '99999999-9999-4999-8999-999999999999', buyer_uid: BUYER, listing_id: LISTING, payment_id: 'pay-refund', status: 'cancelled', created_at: new Date().toISOString() });
  const view = await m.reservations.reservationsView(db, { uid: BUYER });
  assert.equal(view.reservations[0].refund_pending, true);
  assert.equal(view.reservations[0].refund_sent, false);
  assert.equal(view.reservations[0].refund_sent_at, null);
});
