const db = require('./_db');
const { requireUser } = require('./_auth');
const { wrap, httpErr } = require('./_util');
const crypto = require('crypto');

const MAX = 1.5 * 1024 * 1024;
const hits = new Map();
const limited = uid => { const now = Date.now(), h = (hits.get(uid) || []).filter(t => now - t < 3600e3); if (h.length >= 60) { hits.set(uid, h); return true; } h.push(now); hits.set(uid, h); return false; };

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX) throw httpErr(413, 'photo is too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}

// Accepts ONE JPEG (the page compresses photos to JPEG before sending) and stores it under the user's own folder.
module.exports = wrap(async (req, res) => {
  if (!db.configured()) throw httpErr(503, 'database not configured');
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  const user = await requireUser(req);
  if (!/^[\w-]{6,80}$/.test(user.uid)) throw httpErr(400, 'invalid user');
  if (limited(user.uid)) throw httpErr(429, 'too many uploads, try again later');
  const buf = await readBody(req);
  if (buf.length > MAX) throw httpErr(413, 'photo is too large');
  if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw httpErr(400, 'only JPEG photos are accepted');
  const path = `${user.uid}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.jpg`;
  const url = await db.upload(path, buf, 'image/jpeg');
  res.status(201).json({ url });
});
