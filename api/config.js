const { cfg } = require('./_data');
const db = require('./_db');
// Public settings. sandbox stays true until PI_SANDBOX=false (mainnet). show_samples hides the demo listings when false.
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ ...cfg(), sandbox: process.env.PI_SANDBOX !== 'false', db: db.configured(), show_samples: process.env.SHOW_SAMPLES !== 'false', contact_email: process.env.CONTACT_EMAIL || '', demo: process.env.VERCEL_ENV === 'preview' });
};
