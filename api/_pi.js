const PI = 'https://api.minepi.com/v2';
// The app's Pi Platform key (server only). PI_NETWORK_API_KEY is the name Pi's docs use; PI_API_KEY is kept so existing setups keep working.
const piKey = () => process.env.PI_NETWORK_API_KEY || process.env.PI_API_KEY || '';
const headers = () => ({ Authorization: `Key ${piKey()}`, 'Content-Type': 'application/json' });
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(id);
module.exports = { PI, headers, validId, piKey };
