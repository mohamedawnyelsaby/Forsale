// The rule this file pins: a deployment that says it is on mainnet must not be handing Pi the testnet key.
//
// On 21 December production answered `/api/config` with `"sandbox":false` - the app telling Pi it is on mainnet - and
// `/validation-key.txt` with a value byte-identical to the FALLBACK in `api/validation-key.js`, whose own comment says
// that is the current testnet key. Pi's domain validation would have been answered by the wrong app's key, and nothing
// in the suite or in `scripts/smoke-prod.js` noticed.
//
// The guard is tested here without a network, in both directions, and against the key the app actually serves rather
// than a copy of the literal: if someone edits the constant in `api/validation-key.js`, these tests follow it.
const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/validation-key');
const { keyProblem, FALLBACK } = require('../scripts/validation-key-guard');

// What the handler itself sends, through its own send path, with PI_VALIDATION_KEY unset: the fallback as it is
// really served, not as this file remembers it.
function servedWithoutEnv() {
  const had = process.env.PI_VALIDATION_KEY;
  delete process.env.PI_VALIDATION_KEY;
  let body = '';
  const res = { setHeader() {}, status() { return { send(v) { body = String(v); } }; } };
  handler({}, res);
  if (had !== undefined) process.env.PI_VALIDATION_KEY = had;
  return body;
}

test('the guard reads the fallback from the handler, so the two cannot drift', () => {
  assert.equal(typeof FALLBACK, 'string');
  assert.ok(FALLBACK.length > 0, 'the fallback is not exported from api/validation-key.js');
  assert.equal(FALLBACK, servedWithoutEnv(), 'the exported fallback is not the key the app serves with nothing configured');
});

test('mainnet mode serving the testnet fallback is the failure', () => {
  const problem = keyProblem({ sandbox: false, key: servedWithoutEnv() });
  assert.equal(typeof problem, 'string', 'a mainnet deployment serving the testnet key must be refused');
  assert.match(problem, /testnet/i, 'the failure has to say which key was wrong');
  assert.match(problem, /PI_VALIDATION_KEY/, 'the failure has to name the variable that fixes it');
});

test('the same key with stray whitespace is still the fallback', () => {
  assert.equal(typeof keyProblem({ sandbox: false, key: `  ${FALLBACK}\n` }), 'string', 'a trailing newline is not a different key');
});

test('mainnet mode serving its own key is correct', () => {
  assert.equal(keyProblem({ sandbox: false, key: 'a'.repeat(128) }), null);
});

test('mainnet mode serving no key at all is a failure', () => {
  assert.equal(typeof keyProblem({ sandbox: false, key: '' }), 'string');
  assert.equal(typeof keyProblem({ sandbox: false, key: undefined }), 'string');
});

test('testnet mode serving the testnet fallback is correct and stays correct', () => {
  // This is production as it should be configured, and the whole point of not breaking it.
  assert.equal(keyProblem({ sandbox: true, key: servedWithoutEnv() }), null);
});

test('testnet mode serving its own key is also fine', () => {
  assert.equal(keyProblem({ sandbox: true, key: 'b'.repeat(128) }), null);
});
