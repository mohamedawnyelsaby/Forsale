// App-to-user refunds: the five rules that make it safe to move money, one test each.
//
// These run against a small model of the two tables (payments, payment_refunds) and a stand-in for Pi's SDK. The SQL
// itself - the primary key, the amount trigger, the claim statement - is proved against a real PostgreSQL in
// tests/integration/a2u-refund.test.js. Here the subject is the decisions: who may ask, what may be sent, where it
// goes, and what happens when Pi says no.
const test = require('node:test');
const assert = require('node:assert/strict');

const ADMIN = 'u-admin';
const BUYER = 'u-buyer-0123456789';
const PAYMENT = 'pay-refund-1';
const ADDRESS = 'G' + 'B'.repeat(55);
const OTHER = 'G' + 'C'.repeat(55);
const TXID = 'a'.repeat(64);
const SEED = 'S' + 'A'.repeat(55);

process.env.PI_API_KEY = 'test-pi-key';
process.env.PI_SANDBOX = 'true';
process.env.PI_WALLET_PRIVATE_SEED = SEED;
delete process.env.A2U_DAILY_CAP_PI;

/* ---------- the two tables, and the statements that touch them ---------- */
function fakeDb({ payments, refunds = [] } = {}) {
  const tables = { payments: [], payment_refunds: refunds, admin_audit: [], profiles: [] };
  if (payments) tables.payments = payments;
  if (!tables.payments.length) {
    tables.payments.push({ pi_payment_id: PAYMENT, uid: BUYER, amount: '5', status: 'refund_due', payer_address: ADDRESS, kind: 'reservation', created_at: new Date().toISOString() });
  }
  tables.profiles.push({ pi_uid: ADMIN, username: 'owner', role: 'admin' }, { pi_uid: BUYER, username: 'buyer', role: 'user' });
  const calls = [];
  const filters = q => String(q || '').split('&').filter(p => p && !/^(select|order|limit|on_conflict)=/.test(p)).map(part => {
    const i = part.indexOf('='), k = part.slice(0, i), v = decodeURIComponent(part.slice(i + 1));
    if (v.startsWith('in.(')) return [k, 'in', v.slice(4, -1).split(',')];
    if (v.startsWith('eq.')) return [k, 'eq', v.slice(3)];
    throw new Error('the fake database does not model this filter: ' + part);
  });
  const hit = (row, fs) => fs.every(([k, op, v]) => op === 'eq' ? String(row[k]) === String(v) : v.includes(String(row[k])));

  const rest = async (method, table, { query = '', body, prefer = '' } = {}) => {
    require('../api/_pg.js').validate(method, table, { query, body, prefer });   // the real translator decides what is valid
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const fs = filters(query);
    const rep = /return=representation/.test(prefer);
    if (method === 'GET') return rows.filter(r => hit(r, fs)).map(r => ({ ...r }));
    if (method === 'POST') { rows.push({ ...body }); return rep ? [{ ...body }] : undefined; }
    if (method === 'PATCH') {
      const out = rows.filter(r => hit(r, fs));
      out.forEach(r => Object.assign(r, body));
      return rep ? out.map(r => ({ ...r })) : undefined;
    }
    throw new Error('unsupported ' + method);
  };

  const raw = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    if (/pg_advisory_xact_lock/.test(q)) return [{}];
    if (/^select coalesce\(sum\(amount\)/.test(q)) {
      const today = new Date().toISOString().slice(0, 10);
      const total = tables.payment_refunds
        .filter(r => r.status !== 'failed' && String(r.created_at || '').slice(0, 10) === today)
        .reduce((a, r) => a + Number(r.amount), 0);
      return [{ total: String(total) }];
    }
    if (/^select payment_id, status, pi_payment_id, txid, updated_at from payment_refunds/.test(q)) {
      return tables.payment_refunds.filter(r => r.payment_id === params[0]).map(r => ({ ...r }));
    }
    if (/^insert into payment_refunds/.test(q)) {
      const [id, amount, admin, note] = params;
      const p = tables.payments.find(r => r.pi_payment_id === id);
      if (!p || !['unapplied', 'refund_due'].includes(String(p.status)) || !p.payer_address) return [];
      if (!(Number(amount) > 0) || Number(amount) > Number(p.amount)) return [];
      // the primary key: a second row for one payment is a unique violation, as it is in PostgreSQL
      if (tables.payment_refunds.some(r => r.payment_id === id)) throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
      const row = { payment_id: id, amount: Number(amount), destination: p.payer_address, status: 'claimed', admin_uid: admin, note, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      tables.payment_refunds.push(row);
      return [{ payment_id: row.payment_id, amount: row.amount, destination: row.destination }];
    }
    if (/^update payment_refunds r/.test(q)) {
      const [id, amount, admin, note] = params;
      const p = tables.payments.find(r => r.pi_payment_id === id);
      const row = tables.payment_refunds.find(r => r.payment_id === id);
      if (!p || !row || !['unapplied', 'refund_due'].includes(String(p.status)) || !p.payer_address) return [];
      if (!(Number(amount) > 0) || Number(amount) > Number(p.amount)) return [];
      const stale = row.status === 'claimed' && !row.pi_payment_id
        && Date.parse(row.updated_at || 0) < Date.now() - 15 * 60e3;
      if (row.status !== 'failed' && !stale) return [];
      // a failed attempt sent nothing, so it does not count toward what the payment took
      const other = tables.payment_refunds.filter(r => r.payment_id === id && r !== row && r.status !== 'failed')
        .reduce((a, r) => a + Number(r.amount), 0);
      if (other + Number(amount) > Number(p.amount)) return [];
      Object.assign(row, { status: 'claimed', pi_payment_id: null, txid: null, error: null, amount: Number(amount), destination: p.payer_address, admin_uid: admin, note, updated_at: new Date().toISOString() });
      return [{ payment_id: row.payment_id, amount: row.amount, destination: row.destination }];
    }
    if (/^select payment_id, status, pi_payment_id, txid from payment_refunds/.test(q)) {
      return tables.payment_refunds.filter(r => r.payment_id === params[0]).map(r => ({ ...r }));
    }
    if (/^select status, amount, payer_address from payments/.test(q)) {
      return tables.payments.filter(r => r.pi_payment_id === params[0]).map(r => ({ ...r }));
    }
    if (/^with refundable as/.test(q)) {
      const [id, txid, note] = params;
      const p = tables.payments.find(r => r.pi_payment_id === id);
      const row = tables.payment_refunds.find(r => r.payment_id === id);
      if (!p || !row || !['unapplied', 'refund_due'].includes(String(p.status)) || row.status !== 'submitted') return [{ refunds: 0, payments: 0 }];
      Object.assign(row, { status: 'completed', txid, completed_at: new Date().toISOString() });
      Object.assign(p, { status: 'refunded', refund_txid: txid, refunded_at: new Date().toISOString(), refund_note: note });
      return [{ refunds: 1, payments: 1 }];
    }
    throw new Error('the fake database does not model this statement: ' + q.slice(0, 90));
  };

  return { configured: () => true, rest, raw, tx: async fn => fn({ rest, raw }), tables, calls };
}

/* ---------- Pi's SDK, as the calls this code makes ---------- */
function fakeSdk({ dto = {}, errors = {}, create = 'pi-a2u-1', submit = TXID, open = [] } = {}) {
  const calls = [];
  const api = {
    createPayment: async args => { calls.push({ op: 'create', args }); if (errors.create) throw errors.create; return create; },
    getPayment: async id => {
      calls.push({ op: 'get', id });
      // getAfterSubmit models the one case that matters for a failed submit: the payment can be read before signing
      // and not after, so nothing can be concluded about whether the money moved.
      if (errors.get && (!errors.getAfterSubmit || calls.some(c => c.op === 'submit'))) throw errors.get;
      // Pi's record of the payment it just created: the amount asked for, the account it belongs to, and the wallet
      // it will pay. A test overrides any of it to model Pi disagreeing.
      const asked = (calls.filter(c => c.op === 'create').pop() || { args: {} }).args || {};
      return { identifier: id, user_uid: BUYER, amount: asked.amount, direction: 'app_to_user', to_address: ADDRESS, network: 'Pi Testnet', status: {}, ...dto };
    },
    submitPayment: async id => { calls.push({ op: 'submit', id }); if (errors.submit) throw errors.submit; return submit; },
    completePayment: async (id, txid) => { calls.push({ op: 'complete', id, txid }); if (errors.complete) throw errors.complete; return { identifier: id }; },
    cancelPayment: async id => { calls.push({ op: 'cancel', id }); return {}; },
    getIncompleteServerPayments: async () => { calls.push({ op: 'open' }); return open; }
  };
  function PiNetwork(apiKey, seed) { calls.push({ op: 'construct', apiKey, seed }); return api; }
  return { calls, module: { __esModule: true, default: PiNetwork } };
}

const logs = [];
function stub(sdkModule) {
  const put = (request, exports) => { const p = require.resolve(request); require.cache[p] = { id: p, filename: p, loaded: true, children: [], paths: [], exports }; };
  put('../api/_log.js', {
    info: (what, fields) => logs.push({ what, fields }), warn: (what, fields) => logs.push({ what, fields }),
    error: (what, fields) => logs.push({ what, fields }), debug: () => {}, capture: () => {}, request: () => {},
    requestId: () => 'r', route: () => '/'
  });
  put('pi-backend', sdkModule);
  delete require.cache[require.resolve('../api/_a2u.js')];
  delete require.cache[require.resolve('../api/_my_admin.js')];
  return { a2u: require('../api/_a2u.js'), admin: require('../api/_my_admin.js') };
}

const owner = { uid: ADMIN, username: 'owner' };
const status = async p => { try { await p; return 200; } catch (e) { return e.status || 500; } };
const message = async p => { try { await p; return ''; } catch (e) { return e.message; } };

/* ---------- 1. testnet only ---------- */
test('refuses on a mainnet deployment, before it reads anything or touches Pi', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  process.env.PI_SANDBOX = 'false';
  try {
    assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 403);
    assert.match(await message(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'x' })), /testnet only/);
    assert.deepEqual(sdk.calls, [], 'nothing reached Pi');
    assert.deepEqual(db.calls, [], 'and nothing was read or written');
    assert.equal(db.tables.payment_refunds.length, 0);
  } finally { process.env.PI_SANDBOX = 'true'; }
});

test('an unset PI_SANDBOX is testnet, which is the app\'s own convention', async () => {
  const db = fakeDb({});
  const { a2u } = stub(fakeSdk().module);
  delete process.env.PI_SANDBOX;
  try {
    const out = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' });
    assert.equal(out.payment.status, 'refunded');
  } finally { process.env.PI_SANDBOX = 'true'; }
});

/* ---------- 2. the wallet, and who may ask ---------- */
test('refuses without a wallet seed, and says which variable is missing', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  const saved = process.env.PI_WALLET_PRIVATE_SEED;
  delete process.env.PI_WALLET_PRIVATE_SEED;
  try {
    assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 503);
    assert.match(await message(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'x' })), /PI_WALLET_PRIVATE_SEED/);
    assert.deepEqual(sdk.calls, []);
  } finally { process.env.PI_WALLET_PRIVATE_SEED = saved; }
});

test('refuses a seed that is not a secret seed, so a public key cannot be pasted in by mistake', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  const saved = process.env.PI_WALLET_PRIVATE_SEED;
  process.env.PI_WALLET_PRIVATE_SEED = ADDRESS;   // a public key starts with G
  try {
    assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 503);
    assert.deepEqual(sdk.calls, []);
  } finally { process.env.PI_WALLET_PRIVATE_SEED = saved; }
});

test('an ordinary account cannot refund, and the refusal happens before any money is looked at', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { admin } = stub(sdk.module);
  const buyer = { uid: BUYER, username: 'buyer' };
  assert.equal(await status(admin.paymentRefundA2U(db, buyer, { pi_payment_id: PAYMENT, note: 'released reservation' })), 403);
  assert.deepEqual(sdk.calls, [], 'a non-admin never reaches Pi');
  assert.equal(db.tables.payment_refunds.length, 0);
});

test('the admin action needs a reason, like every other decision in the console', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { admin } = stub(sdk.module);
  assert.equal(await status(admin.paymentRefundA2U(db, owner, { pi_payment_id: PAYMENT, note: 'no' })), 400);
  assert.deepEqual(sdk.calls, []);
});

/* ---------- 3. what may be refunded, and how much ---------- */
test('an unknown payment is a 404 and a completed one is a 409: only money that is owed can be refunded', async () => {
  const { a2u } = stub(fakeSdk().module);
  assert.equal(await status(a2u.refund(fakeDb({}), owner, { pi_payment_id: 'pay-nope-1', note: 'released reservation' })), 404);

  const done = fakeDb({ payments: [{ pi_payment_id: PAYMENT, uid: BUYER, amount: '5', status: 'completed', payer_address: ADDRESS }] });
  assert.equal(await status(a2u.refund(done, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409);
  assert.equal(done.tables.payment_refunds.length, 0);
});

test('a payment Pi recorded no address for cannot be refunded, because there is nowhere to send it', async () => {
  const db = fakeDb({ payments: [{ pi_payment_id: PAYMENT, uid: BUYER, amount: '5', status: 'refund_due', payer_address: null }] });
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409);
  assert.deepEqual(sdk.calls, []);
});

test('the amount can never exceed what the payment took', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, amount: 6, note: 'released reservation' })), 400);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, amount: -1, note: 'released reservation' })), 400);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, amount: 'five', note: 'released reservation' })), 400);
  assert.deepEqual(sdk.calls, [], 'and nothing was sent');
  assert.equal(db.tables.payment_refunds.length, 0);
});

test('a partial refund sends the part, and the rest stays refundable only up to what the payment took', async () => {
  const db = fakeDb({});
  const { a2u } = stub(fakeSdk().module);
  const out = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, amount: 2, note: 'part of the reservation' });
  assert.equal(out.refund.amount, 2);
  assert.equal(db.tables.payment_refunds[0].amount, 2);
});

/* ---------- 4. the destination is never an input ---------- */
test('the destination is the address Pi recorded, and a request cannot change it', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  await a2u.refund(db, owner, { pi_payment_id: PAYMENT, destination: OTHER, to: OTHER, address: OTHER, note: 'released reservation' });
  assert.equal(db.tables.payment_refunds[0].destination, ADDRESS, 'the recorded address, not the one the request asked for');
  const create = sdk.calls.find(c => c.op === 'create');
  assert.equal(create.args.uid, BUYER, 'the refund goes to the account on the payment, not one the request named');
  assert.equal(create.args.amount, 5);
});

test('if Pi would pay a different wallet, the refund is cancelled before anything is signed', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk({ dto: { to_address: OTHER } });
  const { a2u } = stub(sdk.module);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409);
  assert.ok(sdk.calls.some(c => c.op === 'cancel'), 'Pi was told to cancel the payment it created');
  assert.ok(!sdk.calls.some(c => c.op === 'submit'), 'and no transaction was submitted');
  assert.equal(db.tables.payment_refunds[0].status, 'failed');
  assert.equal(db.tables.payments[0].status, 'refund_due', 'the payment is still owed');
});

test('a refund Pi attributes to someone else, or puts on the main network, is refused the same way', async () => {
  for (const dto of [{ user_uid: 'u-someone-else' }, { network: 'Pi Network' }, { direction: 'user_to_app' }, { amount: 50 }]) {
    const db = fakeDb({});
    const sdk = fakeSdk({ dto });
    const { a2u } = stub(sdk.module);
    assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409, JSON.stringify(dto));
    assert.ok(!sdk.calls.some(c => c.op === 'submit'), 'nothing was signed for ' + JSON.stringify(dto));
    assert.equal(db.tables.payment_refunds[0].status, 'failed');
  }
});

/* ---------- 5. one refund per payment ---------- */
test('a second attempt fails instead of sending again, and Pi is asked exactly once', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  const first = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' });
  assert.equal(first.payment.status, 'refunded');

  const second = await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' }));
  assert.equal(second, 409);
  assert.equal(sdk.calls.filter(c => c.op === 'create').length, 1, 'a second Pi payment was never created');
  assert.equal(db.tables.payment_refunds.length, 1, 'one refund row, by primary key');
});

test('two attempts at the same instant: one claim wins, the other is refused, and only one payment is created', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  const results = await Promise.allSettled([
    a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' }),
    a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, 'exactly one refund went through');
  assert.equal(db.tables.payment_refunds.length, 1);
  assert.equal(sdk.calls.filter(c => c.op === 'create').length, 1);
});

test('the daily cap refuses the refund that would pass it, and counts only today', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  process.env.A2U_DAILY_CAP_PI = '4';
  try {
    assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409);
    assert.deepEqual(sdk.calls, [], 'nothing was sent over the cap');
    assert.match(await message(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'x' })), /daily app-to-user cap/);
    assert.equal(db.tables.payment_refunds.length, 0);
  } finally { delete process.env.A2U_DAILY_CAP_PI; }
});

/* ---------- 6. what is written down, and what is not ---------- */
test('a refund that goes through records the payment, the destination, the amount, the txid and an audit row', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk();
  const { a2u } = stub(sdk.module);
  const out = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'the seller released the reservation' });

  assert.equal(out.payment.status, 'refunded');
  assert.equal(out.refund.txid, TXID);
  const row = db.tables.payment_refunds[0];
  assert.deepEqual(
    { status: row.status, amount: row.amount, destination: row.destination, txid: row.txid, pi_payment_id: row.pi_payment_id },
    { status: 'completed', amount: 5, destination: ADDRESS, txid: TXID, pi_payment_id: 'pi-a2u-1' }
  );
  const pay = db.tables.payments[0];
  assert.equal(pay.status, 'refunded');
  assert.equal(pay.refund_txid, TXID);
  assert.ok(pay.refunded_at, 'the buyer\'s page has a date to show');

  const audit = db.tables.admin_audit[0];
  assert.equal(audit.action, 'payment-refund-a2u');
  assert.equal(audit.target, PAYMENT);
  assert.equal(audit.admin_uid, ADMIN);
  assert.match(audit.note, /the seller released the reservation/);
  assert.match(audit.note, /5 π/);
  assert.ok(audit.note.includes(ADDRESS), 'the audit row says where the Pi went');

  // The order Pi documents: create, read it back, submit, complete. Reading it back before signing is the check
  // that makes the destination certain.
  assert.deepEqual(sdk.calls.map(c => c.op), ['construct', 'create', 'get', 'submit', 'complete']);
});

test('the wallet seed never reaches a log line or the audit row', async () => {
  const db = fakeDb({});
  const { a2u } = stub(fakeSdk().module);
  logs.length = 0;
  await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' });
  const written = JSON.stringify({ logs, audit: db.tables.admin_audit, refunds: db.tables.payment_refunds });
  assert.ok(!written.includes(SEED), 'the seed is nowhere in what this wrote');
});

/* ---------- 7. when Pi fails ---------- */
test('a failure before anything was signed is retryable on the same row, not a second refund', async () => {
  const db = fakeDb({});
  const failing = fakeSdk({ errors: { create: new Error('Payment service unavailable') } });
  let { a2u } = stub(failing.module);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 502);
  assert.equal(db.tables.payment_refunds[0].status, 'failed');
  assert.match(db.tables.payment_refunds[0].error, /Payment service unavailable/);
  assert.equal(db.tables.payments[0].status, 'refund_due', 'the money is still owed');

  const working = fakeSdk();
  ({ a2u } = stub(working.module));
  const out = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' });
  assert.equal(out.payment.status, 'refunded');
  assert.equal(db.tables.payment_refunds.length, 1, 'the retry reused the row the first attempt wrote');
  assert.equal(working.calls.filter(c => c.op === 'create').length, 1);
});

test('a failure after submitting leaves the refund saying a transaction may exist, and never claims success', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk({ errors: { complete: new Error('Pi did not confirm') } });
  const { a2u } = stub(sdk.module);
  const err = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' }).catch(e => e);
  assert.equal(err.status, 502);
  assert.match(err.message, /check payment/i);
  assert.equal(db.tables.payment_refunds[0].status, 'submitted');
  assert.equal(db.tables.payment_refunds[0].txid, TXID);
  assert.equal(db.tables.payments[0].status, 'refund_due', 'the ledger is not closed on an unconfirmed refund');

  // And a retry does not send a second time: the row is no longer claimable.
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409);
  assert.equal(sdk.calls.filter(c => c.op === 'create').length, 1);
});

test('a submit failure Pi confirms never happened is retryable, not a payment locked for ever', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk({ errors: { submit: new Error('transaction submit failed') } });
  let { a2u } = stub(sdk.module);
  const err = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' }).catch(e => e);
  assert.equal(err.status, 502);
  assert.match(err.message, /nothing was sent/);
  assert.equal(db.tables.payment_refunds[0].status, 'failed', 'Pi\'s record shows no transaction, so the attempt sent nothing');
  assert.equal(db.tables.payment_refunds[0].txid, undefined);

  const working = fakeSdk();
  ({ a2u } = stub(working.module));
  const out = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' });
  assert.equal(out.payment.status, 'refunded');
  assert.equal(db.tables.payment_refunds.length, 1, 'the retry reused the same row');
});

test('a submit failure Pi says did happen keeps the transaction id and refuses a retry', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk({ errors: { submit: new Error('timeout') }, dto: { transaction: { txid: TXID, verified: true } } });
  const { a2u } = stub(sdk.module);
  const err = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' }).catch(e => e);
  assert.equal(err.status, 502);
  assert.match(err.message, /check payment/i);
  assert.equal(db.tables.payment_refunds[0].status, 'submitted');
  assert.equal(db.tables.payment_refunds[0].txid, TXID, 'the txid Pi knows about is kept');
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 409);
  assert.equal(sdk.calls.filter(c => c.op === 'create').length, 1);
});

test('a submit failure Pi cannot be asked about stays locked, because a retry could send twice', async () => {
  const db = fakeDb({});
  const sdk = fakeSdk({ errors: { submit: new Error('timeout'), get: new Error('Pi unreachable'), getAfterSubmit: true } });
  const { a2u } = stub(sdk.module);
  const err = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' }).catch(e => e);
  assert.equal(err.status, 502);
  assert.equal(db.tables.payment_refunds[0].status, 'submitted');
});

test('an outstanding A2U payment that is ours is adopted instead of blocking the refund for ever', async () => {
  const db = fakeDb({});
  const ongoing = Object.assign(new Error('You need to complete the ongoing payment first'), {
    response: { data: { error: 'You need to complete the ongoing payment first to create a new one.' } }
  });
  const sdk = fakeSdk({ errors: { create: ongoing }, open: [{ identifier: 'pi-a2u-open', metadata: { type: 'refund', paymentId: PAYMENT } }] });
  const { a2u } = stub(sdk.module);
  const out = await a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' });
  assert.equal(out.refund.pi_payment_id, 'pi-a2u-open');
  assert.equal(out.payment.status, 'refunded');
});

test('an outstanding A2U payment that belongs to something else is not touched', async () => {
  const db = fakeDb({});
  const ongoing = Object.assign(new Error('You need to complete the ongoing payment first'), {
    response: { data: { error: 'You need to complete the ongoing payment first to create a new one.' } }
  });
  const sdk = fakeSdk({ errors: { create: ongoing }, open: [{ identifier: 'pi-someone-else', metadata: { type: 'refund', paymentId: 'pay-other-1' } }] });
  const { a2u } = stub(sdk.module);
  assert.equal(await status(a2u.refund(db, owner, { pi_payment_id: PAYMENT, note: 'released reservation' })), 502);
  assert.ok(!sdk.calls.some(c => c.op === 'submit'), 'nothing was signed');
  assert.ok(!sdk.calls.some(c => c.op === 'cancel'), 'and someone else\'s payment was left alone');
  assert.equal(db.tables.payment_refunds[0].status, 'failed');
});
