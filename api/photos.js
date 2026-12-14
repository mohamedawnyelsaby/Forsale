const db = require('./_db');
const { requireUser } = require('./_auth');
const { wrap, httpErr } = require('./_util');
const crypto = require('crypto');
const { limit } = require('./_limit');
const sharp = require('sharp');

const MAX = 1.5 * 1024 * 1024;
// Every upload is decoded and re-encoded server-side: the EXIF orientation is applied to the pixels first, then all
// metadata (including GPS) is dropped, because sharp writes no metadata unless asked to. A photo that cannot be
// decoded is refused before anything is stored, so a failed resize never leaves a half-written file behind.
const FULL_W = 1600, THUMB_W = 400, QUALITY = 82;
const MAX_PIXELS = 40e6;                       // 40 megapixels: a real phone photo, not a decompression bomb
const INPUTS = ['jpeg', 'png', 'webp'];
// 60 uploads an hour per account, counted across every instance rather than in one process's memory
const UPLOADS_PER_HOUR = 60;

// Decode, rotate by EXIF, strip metadata, bound the size, and re-encode as JPEG.
async function normalize(buf) {
  let meta;
  try { meta = await sharp(buf, { limitInputPixels: MAX_PIXELS }).metadata(); }
  catch (e) { throw httpErr(400, 'that file is not a photo we can read'); }
  if (!INPUTS.includes(String(meta.format))) throw httpErr(400, 'only JPEG, PNG or WebP photos are accepted');
  try {
    return await sharp(buf, { limitInputPixels: MAX_PIXELS }).rotate()
      .resize({ width: FULL_W, withoutEnlargement: true })
      .jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer();
  } catch (e) { throw httpErr(400, 'that photo could not be processed'); }
}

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
  if (!(await limit('photo:' + user.uid, UPLOADS_PER_HOUR, 3600))) throw httpErr(429, 'too many uploads, try again later');
  const buf = await readBody(req);
  if (buf.length > MAX) throw httpErr(413, 'photo is too large');
  if (buf.length < 1000) throw httpErr(400, 'that photo is empty');
  // the stored bytes are the normalized ones, never the upload: nothing is written unless this succeeds
  const jpeg = await normalize(buf);
  const path = `${user.uid}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.jpg`;
  const url = await db.upload(path, jpeg, 'image/jpeg');
  res.status(201).json({ url });
});

// for tests: the pipeline itself, without a request
module.exports.normalize = normalize;
