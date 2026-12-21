// The one place that decides whether a deployment is serving the validation key its mode calls for.
//
// On 21 December production answered /api/config with "sandbox":false - the app telling Pi it is on mainnet - and
// /validation-key.txt with a value byte-identical to the FALLBACK in api/validation-key.js, whose own comment says that
// is the current testnet key. Pi's domain validation would have been answered by the wrong app's key, and the deploy
// was gated on a smoke run that passed anyway. The rule below is what that run now asks.
//
// The fallback is not copied here: it is the constant the handler itself serves, so a change to it moves both.
const { FALLBACK } = require('../api/validation-key');

// Pi issues a validation key as 128 hex characters, which is what the portal shows and what the README's manual line
// asks for. A truncated paste or a stray value is not a key, and "not the fallback" alone would pass it.
const KEY = /^[0-9a-f]{128}$/i;

// How to describe what was served without quoting it back: the shape is the useful part in a log line.
function shapeOf(served) {
  if (!served) return 'no key at all';
  if (served.length !== 128) return `${served.length} characters`;
  return 'a value whose characters are not all hex';
}

// null when the deployment is consistent, or a sentence naming which of the two things is wrong.
// `sandbox` is the flag /api/config publishes (PI_SANDBOX !== 'false'): false is mainnet, anything else is testnet.
function keyProblem({ sandbox, key } = {}) {
  // A testnet deployment serving the testnet key is correct, and is the state the app should be in until a mainnet app
  // exists in the Developer Portal. Nothing is asked of it here, and this path stays exactly as it was.
  if (sandbox !== false) return null;
  const served = String(key == null ? '' : key).trim();
  if (served === FALLBACK) {
    return 'the app says mainnet but /validation-key.txt serves the testnet fallback: set PI_VALIDATION_KEY to the '
      + "mainnet app's validation key, or unset PI_SANDBOX to go back to testnet";
  }
  if (!KEY.test(served)) {
    return 'the app says mainnet but /validation-key.txt serves ' + shapeOf(served)
      + ', not a 128-character hex validation key: set PI_VALIDATION_KEY to the mainnet app\'s validation key';
  }
  return null;
}

module.exports = { keyProblem, FALLBACK };
