// The site's own pictures: the icon, the touch icon, the share card, and the manifest that names them.
//
// Until this change the only mark was a data-URI SVG favicon. Nothing a crawler could fetch, no og:image, so a link
// shared into a chat rendered as a bare title. These are files now, and this test holds the things that are easy to
// get wrong by hand: a size claimed in one place and drawn in another, an icon that ships with an alpha channel and
// renders black on iOS, a page that points at an asset nobody committed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const PUB = path.join(__dirname, '..', 'public');
const read = p => fs.readFileSync(path.join(PUB, p));
const SHELL = read('index.html').toString('utf8');
const HEAD = SHELL.slice(0, SHELL.indexOf('</head>'));
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BRAND = [0xe5, 0x5b, 0x00];

async function png(file) {
  const buf = read(file);
  assert.ok(buf.subarray(0, 8).equals(PNG_SIG), `${file} is not a PNG`);
  const meta = await sharp(buf).metadata();
  assert.equal(meta.format, 'png', `${file} is ${meta.format}`);
  return meta;
}

const pixels = async file => {
  const { data, info } = await sharp(read(file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
};

const near = (a, b, slack = 6) => a.every((v, i) => Math.abs(v - b[i]) <= slack);

test('the icon is a 1024 square with no alpha channel, and it is the brand mark', async () => {
  const meta = await png('icon-1024.png');
  assert.equal(meta.width, 1024);
  assert.equal(meta.height, 1024);
  assert.equal(meta.hasAlpha, false, 'an icon with an alpha channel renders black behind iOS');

  const { data, channels } = await pixels('icon-1024.png');
  const at = (x, y) => Array.from(data.subarray((y * 1024 + x) * channels, (y * 1024 + x) * channels + 3));
  for (const [x, y] of [[0, 0], [1023, 0], [0, 1023], [1023, 1023]]) {
    assert.ok(near(at(x, y), BRAND), `corner ${x},${y} is ${at(x, y)}, not the brand orange`);
  }
  let white = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) white++;
  }
  const share = white / (1024 * 1024);
  assert.ok(share > 0.03 && share < 0.35, `the white F covers ${(share * 100).toFixed(1)}% of the tile`);
});

test('the touch icon and the manifest sizes are the sizes actually on disk', async () => {
  const sizes = { 'apple-touch-icon.png': [180, 180], 'icons/icon-192x192.png': [192, 192], 'icons/icon-512x512.png': [512, 512] };
  for (const [file, [w, h]] of Object.entries(sizes)) {
    const meta = await png(file);
    assert.equal(meta.width, w, `${file} is ${meta.width} wide`);
    assert.equal(meta.height, h, `${file} is ${meta.height} high`);
    assert.equal(meta.hasAlpha, false, `${file} carries an alpha channel`);
  }
  const ico = read('favicon.ico');
  assert.equal(ico.readUInt16LE(0), 0, 'favicon.ico is not an icon file');
  assert.equal(ico.readUInt16LE(2), 1, 'favicon.ico is not type 1 (icon)');
  assert.ok(ico.readUInt16LE(4) >= 2, 'favicon.ico holds fewer than two sizes');
});

test('the share card is 1200x630, opaque, and carries the brand behind the title', async () => {
  const meta = await png('og.png');
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 630);
  assert.equal(meta.hasAlpha, false);
  const { data, channels } = await pixels('og.png');
  const at = (x, y) => Array.from(data.subarray((y * 1200 + x) * channels, (y * 1200 + x) * channels + 3));
  assert.ok(near(at(2, 2), BRAND), `the top-left pixel is ${at(2, 2)}, not the brand orange`);
  let ink = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (data[i] > 240 && data[i + 1] > 235 && data[i + 2] > 225) ink++;
  }
  assert.ok(ink / (1200 * 630) > 0.02, 'there is no white type on the card');
});

test('the manifest names the icons it ships, at the sizes they are', async () => {
  const manifest = JSON.parse(read('manifest.webmanifest').toString('utf8'));
  assert.equal(manifest.name, "Forsale — The world's homes, in Pi");
  assert.ok(manifest.short_name && manifest.short_name.length <= 12, 'short_name does not fit under an icon');
  assert.equal(manifest.start_url, '/');
  assert.ok(['standalone', 'minimal-ui', 'fullscreen'].includes(manifest.display), `display is ${manifest.display}`);
  assert.match(manifest.theme_color, /^#[0-9A-Fa-f]{6}$/);
  assert.match(manifest.background_color, /^#[0-9A-Fa-f]{6}$/);
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'fewer than three icons');
  for (const icon of manifest.icons) {
    assert.equal(icon.type, 'image/png', `${icon.src} is not declared image/png`);
    assert.ok(icon.src.startsWith('/'), `${icon.src} is not a root-relative path`);
    const meta = await png(icon.src.slice(1));
    assert.equal(icon.sizes, `${meta.width}x${meta.height}`, `${icon.src} claims ${icon.sizes} and is ${meta.width}x${meta.height}`);
  }
  const declared = manifest.icons.map(i => i.sizes);
  for (const size of ['192x192', '512x512']) assert.ok(declared.includes(size), `the manifest has no ${size} icon`);
});

test("the page's head points at the files that exist", async () => {
  const icon = /<link rel="icon"[^>]*href="([^"]+)"/.exec(HEAD);
  assert.ok(icon, 'no rel=icon link');
  assert.match(HEAD, /<link rel="icon" type="image\/png" sizes="1024x1024" href="\/icon-1024\.png">/);
  assert.match(HEAD, /<link rel="icon" href="\/favicon\.ico" sizes="any">/);
  assert.match(HEAD, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  assert.match(HEAD, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(HEAD, /<meta name="twitter:card" content="summary_large_image">/);

  const image = /<meta property="og:image" content="([^"]+)"/.exec(HEAD);
  assert.ok(image, 'no og:image');
  const url = new URL(image[1]);
  assert.equal(url.protocol, 'https:', 'a scraper needs an absolute https image');
  assert.equal(url.host, 'forsale-homes.vercel.app', 'the card must point at the production host');
  assert.equal(url.pathname, '/og.png');

  // every local asset the head names is a file in public/
  for (const [, href] of HEAD.matchAll(/(?:href|content)="(\/[^"]+)"/g)) {
    const file = path.join(PUB, href.slice(1).split('?')[0]);
    assert.ok(fs.existsSync(file), `${href} is referenced but not in public/`);
  }
});

test('the tags that were already in the head are untouched', () => {
  for (const tag of [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="theme-color" content="#ffffff">',
    '<meta name="forsale-build" content="2026-12-16.4">',
    '<meta property="og:title" content="Forsale — The world\'s homes, in Pi">',
    '<meta property="og:type" content="website">',
    '<meta name="twitter:card"',
    '<title>Forsale — The world\'s homes, in Pi</title>',
    'https://sdk.minepi.com/pi-sdk.js',
    // the fonts moved to our own origin: this line used to be 'family=Fraunces', the Google Fonts URL. The guard is
    // the same shape - the page still loads the three families through a stylesheet the head names - and the two
    // assertions after the loop make it stricter than it was, because a Google host creeping back is now a failure.
    '<link rel="stylesheet" href="/fonts.css">'
  ]) {
    assert.ok(HEAD.includes(tag), `missing from the head: ${tag}`);
  }
  assert.equal((HEAD.match(/property="og:image"/g) || []).length, 1, 'two og:image tags is how a scraper picks the wrong one');
  assert.doesNotMatch(HEAD, /fonts\.googleapis\.com|fonts\.gstatic\.com/, 'the page sends visitors to Google for a font');
});

test('the shell advertises the site card, never a listing photo', () => {
  // A page for a listing that does not exist is the shell, and the shell's image is the site's own. It must never
  // become a URL on the storage host: that is where listing photos live, and one of those outlives the listing.
  const image = /<meta property="og:image" content="([^"]+)"/.exec(HEAD)[1];
  assert.doesNotMatch(image, /storage|neon\.tech/, 'the shell points at uploaded storage');
});
