// The one place that decides whether a deployment is serving the validation key its mode calls for.
//
// On 21 December production answered /api/config with "sandbox":false - the app telling Pi it is on mainnet - and
// /validation-key.txt with a value byte-identical to the FALLBACK in api/validation-key.js, whose own comment says that
// is the current testnet key. Pi's domain validation would have been answered by the wrong app's key, and the deploy
// was gated on a smoke run that passed anyway. The rule below is what that run now asks.
//
// The fallback is not copied here: it is the constant the handler itself serves, so a change to it moves both.
const { FALLBACK } = require('../api/validation-key');

// null when the deployment is consistent, or a sentence naming what is wrong.
// `sandbox` is the flag /api/config publishes (PI_SANDBOX !== 'false'): false is mainnet, anything else is testnet.
function keyProblem({ sandbox, key } = {}) {
  // A testnet deployment serving the testnet key is correct, and is the state the app should be in until a mainnet app
  // exists in the Developer Portal. Nothing is asked of it here.
  if (sandbox !== false) return null;
  const served = String(key == null ? '' : key).trim();
  if (!served) return 'the app says mainnet but /validation-key.txt serves no key at all';
  if (served === FALLBACK) {
    return 'the app says mainnet but /validation-key.txt serves the testnet fallback: set PI_VALIDATION_KEY to the '
      + "mainnet app's validation key, or unset PI_SANDBOX to go back to testnet";
  }
  return null;
}

module.exports = { keyProblem, FALLBACK };
