// Served at /validation-key.txt (see vercel.json). Set PI_VALIDATION_KEY per Vercel project, so the testnet and
// mainnet apps (different domains, different keys) can share this code. The fallback is the current testnet key.
const FALLBACK = '5007b3b135b10d7e6191aaee66af30a89969e4b10e338a857ba2cb92863d99db60db782b5625c441e87bcfe054c7c0abcf643f4447da669861e218db09ac529f';
module.exports = (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(process.env.PI_VALIDATION_KEY || FALLBACK);
};
