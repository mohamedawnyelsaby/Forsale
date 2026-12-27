// A1, the shipped default. Nothing in this file touches SETTINGS: it proves what a deploy of this branch does to
// reservations that nobody configured, in a process that never opened them. It exists because the first version of
// this PR shipped the setting as open, which meant that merging it closed nothing at all on mainnet - the switch was
// there, but in the position that changes nothing. A default is a decision, so it is asserted, not assumed.
const test = require('node:test'), assert = require('node:assert/strict');
const piMock = require('./helpers/pi-mock');
const { makeDb } = require('./helpers/fake-db');

process.env.SESSION_SECRET = 'test-secret-for-reservations-default';
process.env.PI_API_KEY = 'test-pi-key';
const { issue } = require('../api/_session.js');
const bearer = uid => 'Bearer ' + issue({ uid, username: uid });
const data = require('../api/_data.js');

const LID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const BUYER = 'u-buyer', SELLER = 'u-seller';

const res = () => ({ statusCode: 200, headersSent: false, c: 200, body: null, status(c) { this.c = this.statusCode = c; return this; }, json(j) { this.body = j; this.headersSent = true; return this; }, setHeader() {} });
const call = async (handler, body, token) => {
  const r = res();
  await handler({ method: 'POST', headers: token ? { authorization: token } : {}, body, query: {}, url: '/api/pi/x' }, r);
  return r;
};
function load(db, base) {
  process.env.PI_API_BASE = base;
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_pi.js', '../api/_pay.js', '../api/_jobs.js', '../api/pi/approve.js', '../api/pi/complete.js']) delete require.cache[require.resolve(m)];
  return { approve: require('../api/pi/approve.js'), complete: require('../api/pi/complete.js') };
}

const listing = (over = {}) => ({ id: LID, owner_uid: SELLER, status: 'active', title: 'Flat', city: 'Cairo', price_pi: 10, photos: [], ...over });
const reservePayment = over => ({ identifier: 'pay-res-1', user_uid: BUYER, amount: 5, metadata: { type: 'reserve', listingId: LID }, ...over });
const feePayment = over => ({ identifier: 'pay-fee-1', user_uid: BUYER, amount: 1, metadata: { type: 'listing', listingId: LID }, ...over });

test('the shipped default is closed: reservations_open is false, in the setting and in the public config', () => {
  assert.equal(data.SETTINGS.reservations_open, false, 'a deploy of this branch does not take new reservations');
  assert.equal(data.cfg().reservations_open, false, 'and /api/config tells the page so, so it offers none');
});

test('with nothing configured, a new reservation is refused and a listing fee still goes through', async () => {
  const mock = await piMock.start({ payments: [reservePayment(), feePayment({ identifier: 'pay-fee-1' })] });
  try {
    const db = makeDb({ listings: [listing({ status: 'pending_payment', owner_uid: BUYER })] });
    const api = load(db, mock.url);

    const r = await call(api.approve, { paymentId: 'pay-res-1' }, bearer(BUYER));
    assert.equal(r.c, 409, 'the reservation is refused out of the box');
    assert.match(r.body.error, /reservations are closed/);
    assert.equal(mock.calls().filter(c => /\/approve$/.test(c.path)).length, 0, 'Pi was never asked to approve it');
    assert.equal(db.tables.payments.length, 0, 'and nothing was written');

    // The same default must not touch publishing: a listing fee is money already owed, and refusing it would strand it.
    const f = await call(api.approve, { paymentId: 'pay-fee-1' }, bearer(BUYER));
    assert.equal(f.c, 200, 'a listing fee is still approved with reservations closed');
    assert.equal(db.tables.payments.find(p => p.pi_payment_id === 'pay-fee-1').status, 'approved');
  } finally {
    await mock.close();
  }
});
