// The photo pipeline (SPEC B T7, first half): every upload is decoded and re-encoded, so the orientation is baked
// into the pixels and the metadata - GPS included - never reaches storage.
const test = require('node:test');
const assert = require('node:assert');
const sharp = require('sharp');

process.env.SESSION_SECRET = 'test-secret-for-photos';
const { normalize } = require('../api/photos.js');

const jpeg = (w, h, extra = {}) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 120, g: 30, b: 60 } } }).jpeg().toBuffer();

test('a large photo comes back bounded and still a JPEG', async () => {
  const out = await normalize(await jpeg(3000, 2000));
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1600, 'the long edge is capped');
  assert.ok(out.length > 1000);
});

test('a small photo is not enlarged, only re-encoded', async () => {
  const out = await normalize(await jpeg(600, 400));
  const meta = await sharp(out).metadata();
  assert.equal(meta.width, 600);
});

test('EXIF is gone from the stored bytes, GPS included', async () => {
  const withExif = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 90, b: 30 } } })
    .withMetadata({ exif: { IFD0: { Copyright: 'someone', Software: 'a phone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 2/1 0/1' } } })
    .jpeg().toBuffer();
  assert.ok((await sharp(withExif).metadata()).exif, 'the fixture really carries EXIF');
  const meta = await sharp(await normalize(withExif)).metadata();
  assert.equal(meta.exif, undefined, 'nothing of it survives');
  assert.equal(meta.orientation, undefined, 'and the orientation was applied to the pixels, not left as a flag');
});

test('an EXIF rotation is baked into the pixels rather than dropped', async () => {
  const rotated = await sharp({ create: { width: 900, height: 300, channels: 3, background: { r: 5, g: 5, b: 5 } } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const meta = await sharp(await normalize(rotated)).metadata();
  assert.equal(meta.width, 300, 'a 90-degree flag becomes a 300px wide image');
  assert.equal(meta.height, 900);
});

test('PNG and WebP are accepted, and everything stored is JPEG', async () => {
  const png = await sharp({ create: { width: 700, height: 500, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
  const meta = await sharp(await normalize(png)).metadata();
  assert.equal(meta.format, 'jpeg');
  const webp = await sharp({ create: { width: 700, height: 500, channels: 3, background: { r: 1, g: 2, b: 3 } } }).webp().toBuffer();
  assert.equal((await sharp(await normalize(webp)).metadata()).format, 'jpeg');
});

test('a file that is not an image is refused, and a GIF is not accepted as a photo', async () => {
  await assert.rejects(() => normalize(Buffer.from('this is not a photo at all, just some bytes')), e => e.status === 400);
  const gif = await sharp({ create: { width: 100, height: 100, channels: 3, background: { r: 9, g: 9, b: 9 } } }).gif().toBuffer();
  await assert.rejects(() => normalize(gif), e => e.status === 400 && /JPEG, PNG or WebP/.test(e.message));
});

test('one upload yields a full image, a 400px thumbnail and a hash of the full one', async () => {
  const { variants } = require('../api/photos.js');
  const src = await jpeg(3000, 2000);
  const out = await variants(src);
  const full = await sharp(out.full).metadata(), thumb = await sharp(out.thumb).metadata();
  assert.equal(full.width, 1600);
  assert.equal(thumb.width, 400, 'the thumbnail is the 400px variant');
  assert.equal(thumb.height, 267);
  assert.match(out.hash, /^[0-9a-f]{64}$/, 'sha256 of the normalized image');
  const again = await variants(await jpeg(3000, 2000));
  assert.equal(again.hash, out.hash, 'the same image hashes the same, whatever the filename');
  const other = await variants(await jpeg(3001, 2000));
  assert.notEqual(other.hash, out.hash, 'a different image does not');
});

test('a transparent PNG comes back on white, not on black', async () => {
  // PNG is an accepted input and JPEG has no alpha, so a transparent logo arrived with a black box around it. Nothing
  // flattened the alpha before the re-encode; every pixel of a fully transparent image came out 0,0,0.
  const clear = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const out = await normalize(clear);
  const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[0], 255, 'red is white');
  assert.equal(data[1], 255, 'green is white');
  assert.equal(data[2], 255, 'blue is white');
  assert.equal((await sharp(out).metadata()).format, 'jpeg', 'and the output is a JPEG');
});
