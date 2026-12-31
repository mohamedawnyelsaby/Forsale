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
  // The page plus its script: issue 6 moved the script to public/app.js, and ForsaleToken lives in it.
  const html = require('./helpers/page-html.js')();
  assert.match(html, /<div id="beacon" role="alert"/, 'the bar is markup, present before any script');
  assert.match(html, /id="beacon"[^>]*data-state="red"/, 'and it defaults to red');
  assert.match(html, /id="beacon"[^>]*hidden/, 'and it starts hidden: only the owner ever sees it');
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
    removeAttribute(k) { delete this.attrs[k]; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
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

test('without a session the bar stays hidden and unpainted', async () => {
  // It used to paint red "not checked yet" for a page with no session. Now a page with no session shows nothing at all:
  // the bar is the owner's, and a stranger's page does not get a stripe about our health.
  const doc = stubDoc('ar');
  doc.el.removeAttribute = function (k) { delete this.attrs[k]; };
  const out = await beacon.run({ doc, win: {}, token: null });
  assert.equal(out.green, false);
  assert.equal(doc.el.attrs['hidden'], '', 'it is hidden, not painted');
  assert.equal(doc.el.attrs['data-state'], undefined, 'and nothing was written to it');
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

test('H1: a 401 conceals the bar - a session that expired overnight is not a health reading', async () => {
  const doc = stubDoc();
  const out = await beacon.run({ doc, win: {}, token: 'stale', nonce: 'fixed', fetch: async () => ({ status: 401, json: async () => ({ ok: false, error: 'unauthorized' }) }) });
  assert.equal(out.green, false);
  assert.equal(doc.el.attrs['hidden'], '', 'concealed: an expired session learns nothing about our health');
  assert.equal(doc.el.attrs['data-state'], undefined, 'and nothing is painted on it');
});

test('H1: a 429 conceals the bar - tripping the rate limit is not a health reading', async () => {
  const doc = stubDoc();
  const out = await beacon.run({ doc, win: {}, token: 't', nonce: 'fixed', fetch: async () => ({ status: 429, json: async () => ({ error: 'too many requests' }) }) });
  assert.equal(out.green, false);
  assert.equal(doc.el.attrs['hidden'], '', 'concealed: the 60/min ceiling is not a reading, and the owner taps around his own console');
  assert.equal(doc.el.attrs['data-state'], undefined);
});

test('H1: a 500 still reveals and paints red - concealment is only for answers that are not readings', async () => {
  const doc = stubDoc();
  const out = await beacon.run({ doc, win: {}, token: 't', nonce: 'fixed', fetch: async () => ({ status: 500, json: async () => ({ error: 'boom' }) }) });
  assert.equal(out.green, false);
  assert.equal(doc.el.attrs['hidden'], undefined, 'a server that answered badly is a reading, and it is shown');
  assert.equal(doc.el.attrs['data-state'], 'red');
});

test('the bar sticks above the app\'s own screens, so it cannot scroll away or hide behind them', () => {
  // The owner was in the owner console - #adm, z-index 81, fixed and full-screen - where a static bar at the top of the
  // body is behind the overlay and therefore invisible. A health indicator that scrolls away or hides under a screen is
  // not an indicator.
  const css = read('beacon.css');
  assert.match(css, /#beacon \{[^}]*position:\s*fixed/, 'the bar is fixed to the viewport');
  assert.match(css, /#beacon \{[^}]*top:\s*0/, 'pinned to the top');
  const barZ = Number((/#beacon \{[^}]*z-index:\s*(\d+)/.exec(css) || [])[1]);
  // Issue 9 moved the page's style block into public/styles.css. These rules are read from the page's CSS wherever the
  // page keeps it now - the assertion below is unchanged, and it is still the page's own rules being compared.
  const pageCss = require('./helpers/page-css.js')();
  const overlayZ = ['#dash', '#pg', '#adm'].map(sel => {
    const m = new RegExp(sel + '\\{[^}]*z-index:(\\d+)').exec(pageCss);
    assert.ok(m, sel + ' still declares a z-index, so the comparison is real');
    return Number(m[1]);
  });
  const lbZ = Number((/#lb\{position:fixed;inset:0;z-index:(\d+)/.exec(pageCss) || [])[1]);
  assert.ok(barZ > Math.max(...overlayZ), 'the bar is above every full-screen overlay: ' + barZ + ' vs ' + overlayZ.join(','));
  // The lightbox used to sit above the bar, so the health indicator vanished exactly while the owner was looking at the
  // page. It is below the bar now, and padded by the bar's height, so it covers nothing.
  assert.ok(barZ > lbZ, 'the bar stays above the photo lightbox: ' + barZ + ' > ' + lbZ);
  assert.match(pageCss, /#lb\{position:fixed;inset:0;z-index:\d+;padding-block-start:var\(--beacon-h/, 'and the lightbox makes room for it');
  // and it costs nothing when hidden: the overlays are padded by its height, which is 0 unless the bar is shown
  assert.match(css, /--beacon-h:\s*0px/, 'the height variable starts at zero');
  assert.match(css, /#dash, #adm, #pg \{ padding-block-start: var\(--beacon-h/, 'the overlays make room for it');
  // and the page has to make room for it, or the bar covers the header's first row - which the first screenshot showed
  assert.match(css, /\.pgbar \{ top: var\(--beacon-h/, 'the sticky header is offset by the bar height');
  assert.match(css, /nav \{ top: var\(--beacon-h/, 'and so is the page\'s own fixed header');
  assert.match(css, /body \{ padding-block-start: var\(--beacon-h/, 'and the page itself is padded, so nothing is covered');
});

test('a page with no bar is not armed at all', () => {
  const doc = { getElementById: () => null, documentElement: { lang: 'en' }, addEventListener() {} };
  assert.equal(beacon.start({}, doc), false, 'start() reports that there is nothing to arm');
});

/* ---------- B2: the bar is armed where the token is born ---------- */
// The reviewer's finding: beacon.js runs at DOMContentLoaded, before any session exists, paints red "not checked yet"
// and returns. Nothing called ForsaleBeaconCheck() after login, so the owner saw a permanent red stripe on every
// visit and no incident row was ever written on a normal page load.
//
// This drives the real page: index.html in jsdom, the real connect() path through the app's own hash navigation, and
// the real beacon.js. The only stubs are the network and the Pi SDK.
const { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;
const wait = ms => new Promise(r => setTimeout(r, ms));
// The beacon script is inlined the way admin.js is inlined in the console tests: jsdom does not fetch external
// scripts, so a <script src> would never run and the test would pass by measuring nothing.
const indexHtml = require('./helpers/page-html.js')()
  .replace('<script src="/beacon.js"></script>', '<script>' + fs.readFileSync(path.join(root, 'beacon.js'), 'utf8') + '</script>');

function loadPage({ admin = true } = {}) {
  return new JSDOM(indexHtml, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/',
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false });
      w.scrollTo = () => {};
      w.Element.prototype.scrollIntoView = () => {};
      w.Element.prototype.scrollTo = () => {};
      w.__asked = [];
      w.fetch = async url => {
        const u = String(url);
        w.__asked.push(u);
        let body = {};
        if (u.includes('api/config')) body = { db: true, fee: 1, reserve: 5, prices: { 1: 650, 2: 480, 3: 120, 4: 250, 5: 720, 6: 90 }, sandbox: false };
        else if (u.includes('api/login')) body = { sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } };
        // Echo the nonce the page sent, the way the endpoint does: with '' the page rightly rejects the answer and the
        // bar goes amber, and a test asserting only "not red" would pass even if the beacon could never turn green.
        else if (u.includes('beacon=1')) {
          if (!admin) { return { status: 404, ok: false, json: async () => ({ error: 'not found' }), text: async () => '{"error":"not found"}' }; }
          body = { ok: true, schema_version: 1, nonce: (u.match(/nonce=([^&]*)/) || [])[1] || '', checks: { db: 'ok', jobs: 'ok', invariants: 'ok' }, jobs_reason: null };
        }
        else if (u.includes('what=me')) body = { profile: { account_role: 'seller' }, admin: true, company: null, memberships: [] };
        else if (u.includes('what=admin-overview')) body = { days: 14, totals: {}, per_day: [], invariants: { ok: true, total: 0, checks: {} }, jobs: { available: true, stale: [], jobs: {} }, incidents: { items: [], truncated: false } };
        // status matters: the page's verdict treats a missing status as a failed request, which is the point.
        return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) };
      };
      w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }), createPayment() {} };
    }
  }).window;
}

test('logging in arms the bar: the beacon is fetched and the stripe does not stay red', async () => {
  const w = loadPage();
  await wait(200);
  // Before login the bar is the markup: red, and not checked.
  assert.equal(w.document.getElementById('beacon').getAttribute('data-state'), 'red');

  // The app's own login path. connect() is the function the page calls when a person logs in; it is what sets the
  // token, and the fix is that the beacon is armed in the same breath.
  await w.eval("connect(false)");
  await wait(600);

  const asked = w.__asked.filter(u => /beacon=1/.test(u));
  assert.ok(asked.length >= 1, 'the beacon was fetched after login, not only on a tab switch: ' + w.__asked.join(', '));
  assert.equal(typeof w.ForsaleToken, 'function', 'and the token it needs was already there');
  assert.equal(w.document.getElementById('beacon').getAttribute('data-state'), 'green', 'the bar reached green on a normal load, with the nonce echoed');
});

test('the two ambers say different things: a job not yet due is not a check that could not be read', async () => {
  // One colour, two facts. If both read "some checks could not run", the owner learns the amber means nothing.
  const answer = body => async () => ({ status: 200, json: async () => body });
  const base = { ok: false, schema_version: 1, nonce: 'fixed', checks: { db: 'ok', jobs: 'unknown', invariants: 'ok' } };

  const graceDoc = stubDoc();
  await beacon.run({ doc: graceDoc, win: {}, token: 't', nonce: 'fixed', fetch: answer({ ...base, jobs_reason: 'grace' }) });
  const unreadDoc = stubDoc();
  await beacon.run({ doc: unreadDoc, win: {}, token: 't', nonce: 'fixed', fetch: answer({ ...base, jobs_reason: 'unreadable' }) });

  assert.equal(graceDoc.el.attrs['data-state'], 'amber');
  assert.equal(unreadDoc.el.attrs['data-state'], 'amber', 'the colour is the same');
  assert.notEqual(graceDoc.label.textContent, unreadDoc.label.textContent, 'the words are not');
  assert.equal(graceDoc.label.textContent, beacon.TEXT.en.amberGrace);
  assert.equal(unreadDoc.label.textContent, beacon.TEXT.en.amberUnreadable);
  // and the Arabic page says it in Arabic
  const arDoc = stubDoc('ar');
  await beacon.run({ doc: arDoc, win: {}, token: 't', nonce: 'fixed', fetch: answer({ ...base, jobs_reason: 'grace' }) });
  assert.equal(arDoc.label.textContent, beacon.TEXT.ar.amberGrace);
});

test('D9: an answer the page refuses on its own terms is red, not amber', async () => {
  // Every check says ok, but the nonce was not echoed (or the schema version is unknown). Nothing "could not run" -
  // the page simply will not accept this answer, and the old amber said "some checks could not run", which was false.
  const answer = body => async () => ({ status: 200, json: async () => body });
  const allOk = { ok: true, schema_version: 1, nonce: 'other', checks: { db: 'ok', jobs: 'ok', invariants: 'ok' } };
  const doc = stubDoc();
  const v = await beacon.run({ doc, win: {}, token: 't', nonce: 'fixed', fetch: answer(allOk) });
  assert.equal(v.green, false);
  assert.equal(doc.el.attrs['data-state'], 'red', 'a refused answer is not "could not run"');
});

test('a buyer never sees the bar, not even while the page is loading or after a refetch', async () => {
  // The server answers 404 to anyone who is not the owner, and the page keeps the bar hidden - so a buyer's page shows
  // no stripe at all, in any state, including during the round trip.
  const w = loadPage({ admin: false });
  await wait(200);
  assert.equal(w.document.getElementById('beacon').hasAttribute('hidden'), true, 'hidden before login');
  await w.eval("connect(false)");
  await wait(500);
  assert.equal(w.document.getElementById('beacon').hasAttribute('hidden'), true, 'and hidden after a buyer logs in');
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  await wait(300);
  assert.equal(w.document.getElementById('beacon').hasAttribute('hidden'), true, 'and after a refetch');
  // signing out leaves it hidden too
  await w.eval("signOut()");
  assert.equal(w.document.getElementById('beacon').hasAttribute('hidden'), true);
});

test('the owner sees the bar, in the same states', async () => {
  const w = loadPage({ admin: true });
  await wait(200);
  assert.equal(w.document.getElementById('beacon').hasAttribute('hidden'), true, 'hidden before login, for everyone');
  await w.eval("connect(false)");
  await wait(500);
  assert.equal(w.document.getElementById('beacon').hasAttribute('hidden'), false, 'revealed once the server answers as the owner');
  assert.equal(w.document.getElementById('beacon').getAttribute('data-state'), 'green');
});

test('revealing the bar publishes its height, and concealing it clears that height', async () => {
  // The overlays are padded by --beacon-h: a revealed bar must not cover the console's own header, and a hidden one
  // must not leave a gap behind it.
  const vars = {};
  const doc = {
    el: { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, offsetHeight: 34, querySelector() { return { textContent: '' }; } },
    getElementById: () => doc.el,
    documentElement: { lang: 'en', style: { setProperty(k, v) { vars[k] = v; } } },
    addEventListener() {}
  };
  const answer = { status: 200, json: async () => ({ ok: true, schema_version: 1, nonce: 'fixed', checks: { db: 'ok', jobs: 'ok', invariants: 'ok' } }) };
  await beacon.run({ doc, win: {}, token: 't', nonce: 'fixed', fetch: async () => answer });
  assert.equal(vars['--beacon-h'], '34px', 'the revealed height is published: ' + JSON.stringify(vars));

  const notOwner = { status: 404, json: async () => ({ error: 'not found' }) };
  await beacon.run({ doc, win: {}, token: 't', nonce: 'fixed', fetch: async () => notOwner });
  assert.equal(vars['--beacon-h'], '0px', 'and concealing it takes the height away: ' + JSON.stringify(vars));
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
