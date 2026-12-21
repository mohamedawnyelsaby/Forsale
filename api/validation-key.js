// Served at /validation-key.txt (see vercel.json). Set PI_VALIDATION_KEY per Vercel project, so the testnet and
// mainnet apps (different domains, different keys) can share this code. The fallback is the current testnet key.
//
// FALLBACK is exported because exactly one other file has to know it: scripts/validation-key-guard.js, which refuses a
// deployment that says it is on mainnet while serving this key. A second copy of the literal would drift from the key
// the app actually serves, and the guard would go on passing while it drifted.
const FALLBACK = '5007b3b135b10d7e6191aaee66af30a89969e4b10e338a857ba2cb92863d99db60db782b5625c441e87bcfe054c7c0abcf643f4447da669861e218db09ac529f';
const handler = (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(process.env.PI_VALIDATION_KEY || FALLBACK);
};
module.exports = handler;
module.exports.FALLBACK = FALLBACK;
