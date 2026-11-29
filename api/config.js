const { cfg } = require('./_data');
// sandbox is true until you set PI_SANDBOX=false in Vercel (mainnet)
module.exports = (req, res) => { res.setHeader('Cache-Control', 'public, max-age=60'); res.json({ ...cfg(), sandbox: process.env.PI_SANDBOX !== 'false' }); };
