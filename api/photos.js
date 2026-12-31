const db = require('./_db');
const { requireUser, requireActive } = require('./_auth');
const { wrap, httpErr, enc } = require('./_util');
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
      // JPEG has no alpha: without this a transparent PNG (a company logo, most of them) is composited onto black.
      .flatten({ background: '#ffffff' })
      .resize({ width: FULL_W, withoutEnlargement: true })
      .jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer();
  } catch (e) { throw httpErr(400, 'that photo could not be processed'); }
}

// The two stored variants of one upload, plus the sha256 of the full image: the hash is what lets the same photo be
// recognised later, and it is computed from the normalized bytes so two identical photos taken on different phones
// hash the same.
async function variants(buf) {
  const full = await normalize(buf);
  const thumb = await sharp(full).resize({ width: THUMB_W, withoutEnlargement: true }).jpeg({ quality: QUALITY }).toBuffer();
  return { full, thumb, hash: crypto.createHash('sha256').update(full).digest('hex') };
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
  requireActive(user);   // a suspended account cannot upload photos
  if (!/^[\w-]{6,80}$/.test(user.uid)) throw httpErr(400, 'invalid user');
  if (!(await limit('photo:' + user.uid, UPLOADS_PER_HOUR, 3600, { failClosed: true }))) throw httpErr(429, 'too many uploads, try again later');
  const buf = await readBody(req);
  if (buf.length > MAX) throw httpErr(413, 'photo is too large');
  if (buf.length < 1000) throw httpErr(400, 'that photo is empty');
  // the stored bytes are the normalized ones, never the upload: nothing is written unless this succeeds
  const { full, thumb, hash } = await variants(buf);
  const stem = `${user.uid}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const url = await db.upload(stem + '.jpg', full, 'image/jpeg');
  const thumbUrl = await db.upload(stem + '-t.jpg', thumb, 'image/jpeg');
  // The same photo under another account is a signal, never a refusal: the upload stands and the caller is told, so
  // the listing it ends up on can be flagged for a human. A failure here never fails the upload, which has already
  // happened; it is logged and the photo keeps its URL.
  let duplicate = false;
  try {
    const seen = await db.rest('GET', 'photo_hashes', { query: `hash=eq.${hash}&owner_uid=neq.${enc(user.uid)}&select=hash&limit=1` });
    duplicate = seen.length > 0;
    // path is the object key of the full image, so a listing save can ask this table which photos it holds without
    // the browser telling it anything
    await db.rest('POST', 'photo_hashes', { body: { hash, owner_uid: user.uid, path: stem + '.jpg' }, prefer: 'resolution=ignore-duplicates' });
  } catch (e) {
    console.error('[photos] hash not recorded:', String(e && e.message).slice(0, 120));   // never the uid or the url
  }
  res.status(201).json({ url, thumb: thumbUrl, duplicate });
});

// for tests: the pipeline itself, without a request
module.exports.normalize = normalize;
module.exports.variants = variants;
