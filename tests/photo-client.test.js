// The browser half of the photo pipeline: a phone photo is shrunk to a JPEG under the 1.5 MB body limit before it is
// posted, so a 3-6 MB photo from a phone is not rejected by the server. jsdom has no canvas, so the canvas and the
// bitmap decode are stubbed; the page's own sizing, quality ladder and limit check run for real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const html = fs.readFileSync(path.join(__dirname, '..', 'public/index.html'), 'utf8')
  .replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const LIMIT = 1.4 * 1024 * 1024;

// sizes: what the encoder "returns" at each quality step, so the ladder can be walked deterministically
function page(sizes, dims = { width: 4000, height: 3000 }) {
  const seen = [];
  return new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/',
    beforeParse(w) {
      w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
      w.Element.prototype.scrollIntoView = () => {};
      w.matchMedia = () => ({ matches: false });
      w.fetch = async () => ({ ok: true, json: async () => ({ text: 'ok' }) });
      w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 't' } }), createPayment() {} };
      w.createImageBitmap = async () => ({ width: dims.width, height: dims.height });
      w.HTMLCanvasElement.prototype.getContext = function () { return { drawImage() {} }; };
      w.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
        seen.push({ w: this.width, h: this.height, type, q });
        const size = typeof sizes === 'function' ? sizes(q, this.width, this.height) : sizes[String(q)];
        cb(size ? { size, type } : null);
      };
    }
  }).window;
}

test('a 4000x3000 phone photo is scaled to 1600 and encoded below the upload limit', async () => {
  const w = page({ '0.82': 3_000_000, '0.7': 2_000_000, '0.55': 900_000 });
  await new Promise(r => setTimeout(r, 50));
  const blob = await w.eval('toJpeg(new File([new Uint8Array(10)], "x.jpg", {type:"image/jpeg"}))');
  assert.equal(blob.type, 'image/jpeg');
  assert.ok(blob.size < LIMIT, 'the posted body is under the 1.5 MB server limit: ' + blob.size);
});

test('the canvas is sized to the 1600px long edge, keeping the aspect ratio', async () => {
  const w = page({ '0.82': 900_000 });
  await new Promise(r => setTimeout(r, 50));
  const sizes = [];
  w.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) { sizes.push([this.width, this.height, q]); cb({ size: 900_000, type }); };
  await w.eval('toJpeg(new File([new Uint8Array(10)], "x.jpg", {type:"image/jpeg"}))');
  assert.deepEqual(sizes[0].slice(0, 2), [1600, 1200], 'a 4:3 photo becomes 1600x1200');
});

test('the quality ladder walks down until the body fits, and gives up rather than posting something too large', async () => {
  const w = page({ '0.82': 3_000_000, '0.7': 2_000_000, '0.55': 1_300_000 });
  await new Promise(r => setTimeout(r, 50));
  const tried = [];
  w.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) { tried.push(q); cb({ size: { 0.82: 3_000_000, 0.7: 2_000_000, 0.55: 1_300_000 }[q], type }); };
  const blob = await w.eval('toJpeg(new File([new Uint8Array(10)], "x.jpg", {type:"image/jpeg"}))');
  assert.deepEqual(tried, [0.82, 0.7, 0.55], 'each quality is tried in order');
  assert.equal(blob.size, 1_300_000);

  // nothing fits: it throws instead of uploading an oversized photo the server would reject anyway
  const tooBig = page({ '0.82': 9e6, '0.7': 8e6, '0.55': 7e6 });
  await new Promise(r => setTimeout(r, 50));
  await assert.rejects(() => tooBig.eval('toJpeg(new File([new Uint8Array(10)], "x.jpg", {type:"image/jpeg"}))'));
});

test('uploadPhoto posts the shrunken JPEG, not the original file', async () => {
  const w = page({ '0.82': 800_000 });
  await new Promise(r => setTimeout(r, 50));
  // a real Blob, so the page's own api() sends it as the body rather than serialising it
  w.HTMLCanvasElement.prototype.toBlob = function (cb, type) { cb(new w.Blob([new Uint8Array(800_000)], { type })); };
  const sent = [];
  w.fetch = async (url, o) => { sent.push({ url: String(url), body: o && o.body }); return { ok: true, status: 201, json: async () => ({ url: 'https://cdn.test/u/x.jpg' }) }; };
  const out = await w.eval('uploadPhoto(new File([new Uint8Array(10)], "x.jpg", {type:"image/jpeg"}))');
  assert.equal(out, 'https://cdn.test/u/x.jpg');
  const post = sent.find(s => s.url.includes('/api/photos'));
  assert.ok(post, 'the photo goes to /api/photos');
  assert.equal(post.body.type, 'image/jpeg');
  assert.equal(post.body.size, 800_000, 'the re-encoded blob is the request body, never the raw file');
  assert.ok(post.body.size < 1.5 * 1024 * 1024, 'and it is inside the server limit');
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
