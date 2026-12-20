// The logger is the one place that can turn a working request into a leaked secret, so its rules are tested
// rather than trusted: a redaction that is not asserted is a redaction that quietly stops happening.
const test = require('node:test');
const assert = require('node:assert');
const log = require('../api/_log');

function captureConsole(fn) {
  const lines = [];
  const logSpy = console.log, errSpy = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  try { fn(); } finally { console.log = logSpy; console.error = errSpy; }
  return lines;
}

test('a line is JSON with a time, a level and an event', () => {
  const line = log.info('something_happened', { route: '/api/x', status: 200 });
  assert.equal(line.level, 'info');
  assert.equal(line.event, 'something_happened');
  assert.equal(line.route, '/api/x');
  assert.ok(Date.parse(line.ts) > 0);
});

test('a field named like a credential is redacted, at any depth', () => {
  const out = log.clean({
    token: 'abc', apiKey: 'k', authorization: 'Bearer x', cookie: 'c', txid: 't', body: 'hello',
    nested: { SESSION_SECRET: 's', fine: 'kept' },
    ok: 1
  });
  for (const k of ['token', 'apiKey', 'authorization', 'cookie', 'txid', 'body']) assert.equal(out[k], '[redacted]', k);
  assert.equal(out.nested.SESSION_SECRET, '[redacted]');
  assert.equal(out.nested.fine, 'kept');
  assert.equal(out.ok, 1);
});

test('a credential-shaped string is cut out of a message, and long text is truncated', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
  const msg = log.clean({ error: { message: 'failed with ' + jwt + ' here' } });
  assert.ok(!msg.error.message.includes(jwt), 'the token must not survive');
  assert.ok(msg.error.message.includes('[redacted]'));
  assert.ok(log.clean({ s: 'x'.repeat(500) }).s.length <= 203);
});

test('a route is logged without its query string', () => {
  assert.equal(log.route({ url: '/api/health?key=supersecret&job=daily' }), '/api/health');
  assert.equal(log.route({ url: '/api/my' }), '/api/my');
  assert.equal(log.route({}), '/');
});

test('the request line carries id, method, route, status and duration', () => {
  const line = log.request({ requestId: 'abc123', req: { method: 'GET', url: '/api/listings?key=leak' }, res: { statusCode: 200 }, status: 200, ms: 12 });
  assert.equal(line.requestId, 'abc123');
  assert.equal(line.method, 'GET');
  assert.equal(line.route, '/api/listings');
  assert.equal(line.status, 200);
  assert.equal(line.ms, 12);
  assert.ok(!JSON.stringify(line).includes('leak'));
});

test('a 5xx is logged at error level and carries the error name, never a body', () => {
  const e = new Error('boom');
  const line = log.request({ requestId: 'r', req: { method: 'POST', url: '/api/my' }, res: {}, status: 500, ms: 3, err: e });
  assert.equal(line.level, 'error');
  assert.equal(line.error.name, 'Error');
  assert.equal(line.error.message, 'boom');
});

test('wrap returns the request id to the caller and logs one line for the request', async () => {
  const { wrap } = require('../api/_util');
  const res = {
    statusCode: 200, headersSent: false, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; this.headersSent = true; return this; }
  };
  let line;
  const lines = captureConsole(() => {});
  const handler = wrap(async () => { throw Object.assign(new Error('nope'), { status: 418 }); });
  const logs = [];
  const orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try { await handler({ method: 'GET', url: '/api/x?key=leak', headers: { 'x-vercel-id': 'abc-123' } }, res); }
  finally { console.error = orig; }
  assert.equal(res.headers['x-request-id'], 'abc-123');
  assert.equal(res.statusCode, 418);
  assert.deepEqual(res.body, { error: 'nope' });
  const parsed = JSON.parse(logs[logs.length - 1]);
  assert.equal(parsed.route, '/api/x');
  assert.equal(parsed.status, 418);
  assert.ok(!JSON.stringify(parsed).includes('leak'));
});

test('Sentry is a no-op when SENTRY_DSN is not set', () => {
  const saved = process.env.SENTRY_DSN;
  delete process.env.SENTRY_DSN;
  try {
    assert.equal(log.sentry(), null);
    assert.equal(log.capture(new Error('x'), { route: '/api/x' }), false);
  } finally { if (saved !== undefined) process.env.SENTRY_DSN = saved; }
});

/* ---------- N2: the redaction rule starts at the length keys are actually issued at ---------- */
test('N2: a provider key at its real length is redacted', () => {
  const out = log.clean({ error: 'invalid key sk_live_9f8a' });
  assert.equal(out.error, 'invalid key [redacted]', 'a twelve-character key is still a key');
});

test('N2: redaction does not mangle ordinary words and identifiers', () => {
  const kept = [
    'reserved_without_one_paid_reservation',
    'job_run_log_job_source_ran_at',
    'the reservation expired without an answer from the seller',
    'listings_live_newest',
    '/api/my?what=threads',
    'payments_unapplied'
  ];
  for (const s of kept) assert.equal(log.clean({ s }).s, s, s + ' is a word, not a secret');
});

test('N2: the other shapes a secret arrives in are cut too', () => {
  assert.equal(log.clean({ e: 'Bearer abcdef123456ghijkl' }).e, 'Bearer [redacted]');
  assert.equal(log.clean({ e: 'ghp_abcdefghij1234567890' }).e, '[redacted]');
  assert.equal(log.clean({ e: 'a bare hex secret 0123456789abcdef0123456789abcdef here' }).e, 'a bare hex secret [redacted] here');
});
