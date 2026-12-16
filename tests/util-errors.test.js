// What a 5xx says to the person who caused it.
//
// Every 5xx raised through httpErr is a sentence written for a person ("could not check what this account still
// holds, so nothing was deleted: try again in a moment"). The wrapper replaced all of them with "server error", so a
// deletion refused because a read failed told the user nothing while the reason sat in the server log. Only an error
// the app did not raise on purpose keeps the generic text.
const test = require('node:test');
const assert = require('node:assert');
process.env.SESSION_SECRET = 'test-secret-for-util-errors';
const { wrap, httpErr } = require('../api/_util.js');

const call = async (fn) => {
  const out = { status: 200, body: null };
  const res = {
    headersSent: false, statusCode: 200,
    setHeader() {}, getHeader() {},
    status(c) { out.status = c; this.statusCode = c; return this; },
    json(b) { out.body = b; this.headersSent = true; return this; }
  };
  await wrap(fn)({ method: 'GET', url: '/api/x', headers: {}, query: {} }, res);
  return out;
};

test('a 5xx the app raised keeps the sentence it was raised with', async () => {
  const out = await call(async () => { throw httpErr(503, 'could not check what this account still holds, so nothing was deleted: try again in a moment'); });
  assert.equal(out.status, 503);
  assert.match(out.body.error, /nothing was deleted/, 'the person is told what happened');
});

test('an unexpected throw still says nothing about internals', async () => {
  const out = await call(async () => { throw new TypeError('cannot read properties of undefined (reading "uid")'); });
  assert.equal(out.status, 500);
  assert.equal(out.body.error, 'server error', 'no stack, no message, no internals');
});

test('a 4xx keeps its own message', async () => {
  const out = await call(async () => { throw httpErr(409, 'this home has a confirmed reservation: release it before re-listing'); });
  assert.equal(out.status, 409);
  assert.match(out.body.error, /confirmed reservation/);
});
