// T5: the bar in the page, and the rule that it is only where a check is possible.
//
// The bar is markup, not JavaScript: it is red in the HTML, so it is red when the script never runs. A page with no
// session has no bar at all - a permanently red stripe on the legal pages would train the owner to ignore the one that
// matters - and the coverage test asserts that absence explicitly so nobody adds one later thinking it is thorough.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const beacon = require('../public/beacon.js');

test('the page that can check carries the bar, the stylesheet and the script', () => {
  const html = read('index.html');
  assert.match(html, /<div id="beacon" role="alert"/, 'the bar is markup, present before any script');
  assert.match(html, /id="beacon"[^>]*data-state="red"/, 'and it defaults to red');
  assert.match(html, /href="\/beacon\.css"/, 'its stylesheet is linked');
  assert.match(html, /src="\/beacon\.js"/, 'and the beacon script is loaded');
  assert.match(html, /ForsaleToken/, 'the page exposes its live session token to the beacon, and only that');
});

test('the pages that cannot check carry no bar at all', () => {
  // Explicit, not incidental: a red bar on a page that will never be able to check is noise that teaches the owner to
  // ignore the bar. The honest statement of that gap belongs in the blind-spot list, not in a stripe.
  for (const page of ['privacy.html', 'terms.html']) {
    const html = read(page);
    assert.doesNotMatch(html, /id="beacon"/, page + ' must not carry the bar');
    assert.doesNotMatch(html, /beacon\.js/, page + ' must not load the beacon');
    assert.doesNotMatch(html, /beacon\.css/, page + ' must not load the beacon styles');
  }
});

test('the stylesheet is logical, dark-aware and readable at 380px', () => {
  const css = read('beacon.css');
  assert.match(css, /padding-inline/, 'logical properties, so RTL needs no separate rule');
  assert.doesNotMatch(css, /(^|[^-])padding-left\s*:/, 'no physical left/right padding');
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /max-width:\s*380px/);
  assert.match(css, /data-state="green"/, 'green is a state the stylesheet knows');
});

/* ---------- a hand-written stub DOM: no package, no jsdom ---------- */
function stubDoc(lang = 'en') {
  const label = { textContent: '' };
  const el = {
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector() { return label; }
  };
  return {
    el, label,
    getElementById: id => (id === 'beacon' ? el : null),
    documentElement: { lang },
    addEventListener() {},
    visibilityState: 'visible'
  };
}

test('the bar is red when the beacon never runs, because the markup says so', () => {
  const doc = stubDoc();
  // nothing calls run() or start(): the state is whatever the HTML says, and the HTML says red
  assert.equal(doc.el.attrs['data-state'], undefined, 'the stub starts with no state set by script');
  const html = read('index.html');
  assert.match(html, /data-state="red"/, 'the only reason it is red before any script is the markup');
});

test('without a session the bar stays red and says it was not checked', async () => {
  const doc = stubDoc('ar');
  const out = await beacon.run({ doc, win: {}, token: null });
  assert.equal(out.green, false);
  assert.equal(doc.el.attrs['data-state'], 'red');
  assert.equal(doc.label.textContent, beacon.TEXT.ar.unchecked, 'and it says so in the page language');
});

test('a good answer turns it green, a dead database leaves it red, and unknown alone is amber', async () => {
  const good = { ok: true, schema_version: 1, nonce: 'fixed', checks: { db: 'ok', jobs: 'ok', invariants: 'ok' } };
  const answer = (status, body) => async () => ({ status, json: async () => body });

  const greenDoc = stubDoc();
  const green = await beacon.run({ doc: greenDoc, win: {}, token: 't', nonce: 'fixed', fetch: answer(200, good) });
  assert.equal(green.green, true, JSON.stringify(green.reasons));
  assert.equal(greenDoc.el.attrs['data-state'], 'green');

  const deadDoc = stubDoc();
  const dead = await beacon.run({ doc: deadDoc, win: {}, token: 't', nonce: 'fixed', fetch: answer(503, { ok: false, schema_version: 1, nonce: 'fixed', checks: { db: 'fail', jobs: 'unknown', invariants: 'unknown' } }) });
  assert.equal(dead.green, false);
  assert.equal(deadDoc.el.attrs['data-state'], 'red');

  const unknownDoc = stubDoc();
  await beacon.run({ doc: unknownDoc, win: {}, token: 't', nonce: 'fixed', fetch: answer(200, { ok: false, schema_version: 1, nonce: 'fixed', checks: { db: 'ok', jobs: 'unknown', invariants: 'ok' } }) });
  assert.equal(unknownDoc.el.attrs['data-state'], 'amber', 'not green, and visibly not the same as a failure');

  const downDoc = stubDoc();
  const down = await beacon.run({ doc: downDoc, win: {}, token: 't', nonce: 'fixed', fetch: async () => { throw new Error('offline'); } });
  assert.equal(down.green, false);
  assert.equal(downDoc.el.attrs['data-state'], 'red', 'a beacon that cannot be reached is not green either');
});

test('a page with no bar is not armed at all', () => {
  const doc = { getElementById: () => null, documentElement: { lang: 'en' }, addEventListener() {} };
  assert.equal(beacon.start({}, doc), false, 'start() reports that there is nothing to arm');
});
