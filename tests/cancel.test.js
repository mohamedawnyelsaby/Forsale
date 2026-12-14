// /api/pi/cancel must only cancel the caller's own payment.
//
// The hole this covers: a payment id alone used to be enough, so anyone who saw an id could cancel someone
// else's payment. The route now requires a session and checks the payment's owner in the ledger, falling back
// to Pi's own record when we have no row for it.
const test = require('node:test'), assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-cancel';
process.env.PI_API_KEY = 'test-pi-key';
const { issue } = require('../api/_session.js');
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });

const LEDGER = [{ pi_payment_id: 'pay-owner-1', uid: 'u-owner', amount: 1, status: 'approved' }];
const piCalls = [];
const piState = { user_uid: 'u-owner', cancelStatus: 200 };

// stub the data layer
const dbPath = require.resolve('../api/_db.js');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true, children: [], paths: [],
  exports: {
    configured: () => true,
    rest: async (method, table, { query = '', body } = {}) => {
      if (table !== 'payments') return [];
      const id = /pi_payment_id=eq\.([^&]+)/.exec(query);
      const row = id && LEDGER.find(r => r.pi_payment_id === decodeURIComponent(id[1]));
      if (method === 'GET') return row ? [{ uid: row.uid }] : [];
      if (method === 'PATCH') { if (row && body) Object.assign(row, body); return []; }
      return [];
    }
  }
};
// stub Pi
const piPath = require.resolve('../api/_pi.js');
const realPi = require('../api/_pi.js');
require.cache[piPath] = {
  id: piPath, filename: piPath, loaded: true, children: [], paths: [],
  exports: {
    validId: id => /^[A-Za-z0-9_-]{6,128}$/.test(String(id)),
    piKey: () => 'test-pi-key',
    piFetch: async (path, init = {}) => {
      piCalls.push({ path, method: init.method || 'GET' });
      if (init.method === 'POST') return { ok: piState.cancelStatus === 200, status: piState.cancelStatus, json: async () => ({ cancelled: true }) };
      return { ok: true, status: 200, json: async () => ({ user_uid: piState.user_uid }) };
    }
  }
};
delete require.cache[require.resolve('../api/pi/cancel.js')];
const cancel = require('../api/pi/cancel.js');

const res = () => {
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
  return r;
};
const call = async (body, token) => {
  const headers = token ? { authorization: token } : {};
  const r = res();
  await cancel({ method: 'POST', headers, body, query: {} }, r);
  return r;
};

test('no session is refused with 401 and never reaches Pi', async () => {
  piCalls.length = 0;
  const r = await call({ paymentId: 'pay-owner-1' });
  assert.equal(r.c, 401);
  assert.equal(piCalls.length, 0, 'Pi was not called');
});

test("someone else's payment is refused with 403", async () => {
  piCalls.length = 0;
  const r = await call({ paymentId: 'pay-owner-1' }, bearer('u-stranger'));
  assert.equal(r.c, 403);
  assert.equal(piCalls.some(c => c.method === 'POST'), false, 'the payment was not cancelled');
});

test('the owner can cancel, and the ledger row follows', async () => {
  piCalls.length = 0;
  const r = await call({ paymentId: 'pay-owner-1' }, bearer('u-owner'));
  assert.equal(r.c, 200);
  assert.equal(piCalls.some(c => c.method === 'POST'), true, 'Pi cancel was called');
  assert.equal(LEDGER[0].status, 'cancelled');
});

test('a payment we have no row for is checked against Pi and refused when it is not the caller', async () => {
  piCalls.length = 0;
  piState.user_uid = 'u-other';
  const r = await call({ paymentId: 'pay-unknown-9' }, bearer('u-owner'));
  assert.equal(r.c, 403);
  assert.equal(piCalls.some(c => c.method === 'POST'), false);
});

test('a payment Pi attributes to the caller is cancelled', async () => {
  piCalls.length = 0;
  piState.user_uid = 'u-owner';
  const r = await call({ paymentId: 'pay-unknown-9' }, bearer('u-owner'));
  assert.equal(r.c, 200);
  assert.equal(piCalls.some(c => c.method === 'POST'), true);
});

test('a demo payment is only cancellable by the demo account it belongs to', async () => {
  piCalls.length = 0;
  process.env.VERCEL_ENV = 'preview';
  delete require.cache[require.resolve('../api/pi/cancel.js')];
  const demoCancel = require('../api/pi/cancel.js');
  const run = async token => {
    const r = res();
    await demoCancel({ method: 'POST', headers: token ? { authorization: token } : {}, body: { paymentId: 'demo_abcdef' }, query: {} }, r);
    return r;
  };
  const stranger = await run(bearer('u-owner'));
  assert.equal(stranger.c, 404, 'a non-demo account cannot cancel a demo payment');
  assert.equal(piCalls.length, 0, 'Pi is never called for a demo payment');
  delete process.env.VERCEL_ENV;
});
