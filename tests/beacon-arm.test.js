// The page has to be able to say that the bar failed to start.
//
// The owner ran the hand test on the live site, signed in, and saw nothing at all - no stripe, no error. Two of the ways
// that can happen are silent by construction: the beacon script never loaded (a cached index.html from before the arm
// call existed, or a blocked script), or arming threw. Both were caught and logged to a console he cannot see on a
// phone, which is the same as not being caught. This file drives the real page in jsdom and asserts that a failure to
// arm is visible to the person looking at the screen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const beacon = fs.readFileSync(path.join(root, 'public', 'beacon.js'), 'utf8');

// The page as deployed: Pi stubbed, the network stubbed, and the owner's answer a complete one. `withBeacon` decides
// whether the beacon script is there at all, which is the difference between the two cases.
function page({ withBeacon, answer = 200 }) {
  const calls = [];
  const dom = new JSDOM(html, {
    url: 'https://forsale-homes.vercel.app/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      w.fetch = async (url, opts = {}) => {
        const u = String(url);
        calls.push({ u, auth: Boolean(opts.headers && (opts.headers.Authorization || opts.headers.authorization)) });
        if (u.includes('/api/health?beacon=1')) {
          const nonce = (u.match(/nonce=([^&]+)/) || [])[1] || '';
          if (answer !== 200) return { status: answer, ok: false, json: async () => ({ error: 'no' }) };
          return { status: 200, ok: true, json: async () => ({ ok: true, schema_version: 1, nonce: decodeURIComponent(nonce), checks: { db: 'ok', jobs: 'ok', invariants: 'ok' } }) };
        }
        let body = {};
        if (u.includes('/api/config')) body = { db: true, fee: 1, reserve: 5, prices: {}, sandbox: false };
        else if (u.includes('/api/login')) body = { sessionToken: 'tok-owner-0123456789', user: { uid: 'u-owner', username: 'owner' } };
        else if (u.includes('what=me')) body = { profile: { role: 'admin' }, admin: true, company: null, memberships: [] };
        else if (u.includes('/api/')) body = { listings: [], reservations: [] };
        return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) };
      };
      w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789' }), createPayment() {} };
      w.console.warn = () => {};
    }
  });
  const w = dom.window;
  if (withBeacon) w.eval(beacon);
  return { w, calls };
}

const settle = ms => new Promise(r => setTimeout(r, ms));

test('the bar arms and turns green on a complete owner answer', async () => {
  const { w, calls } = page({ withBeacon: true });
  await settle(400);
  await w.connect(true);
  await settle(400);
  const el = w.document.getElementById('beacon');
  assert.equal(el.hasAttribute('hidden'), false, 'the bar is shown');
  assert.equal(el.getAttribute('data-state'), 'green');
  assert.equal(w.__beaconArmFailed, undefined, 'and nothing was reported as failed');
  assert.ok(calls.some(c => c.u.includes('/api/health?beacon=1') && c.auth), 'the beacon was asked with the session token');
});

test('when the beacon script never loaded, the page says so instead of showing nothing', async () => {
  // This is the cached-page case: an index.html from before the arm call, or a script that did not run. It used to be
  // silent - `window.ForsaleBeaconArm && ...` skipped and the console got a warning nobody on a phone can read.
  const { w } = page({ withBeacon: false });
  await settle(400);
  await w.connect(true);
  await settle(1800);
  assert.equal(typeof w.ForsaleBeaconArm, 'undefined', 'there is no arm function to call');
  assert.ok(String(w.__beaconArmFailed || '').length > 0, 'the failure is recorded on the page: ' + w.__beaconArmFailed);
  const toastText = (w.document.getElementById('toast') || {}).textContent || '';
  assert.match(toastText, /Health bar could not start/, 'and the person holding the phone is told: ' + toastText);
});

test('a beacon that answers 404 keeps the bar hidden, and one that answers 503 shows it red', async () => {
  const notOwner = page({ withBeacon: true, answer: 404 });
  await settle(400); await notOwner.w.connect(true); await settle(400);
  const el = notOwner.w.document.getElementById('beacon');
  assert.equal(el.hasAttribute('hidden'), true, 'not the owner: nothing on the page');

  const down = page({ withBeacon: true, answer: 503 });
  await settle(400); await down.w.connect(true); await settle(400);
  const el2 = down.w.document.getElementById('beacon');
  assert.equal(el2.hasAttribute('hidden'), false, 'a server that answered badly is still a reading');
  assert.equal(el2.getAttribute('data-state'), 'red');
});

test('the HTML is served no-store, so a stale page cannot hide the bar', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const forPath = src => (conf.headers || []).filter(h => h.source === src)
    .flatMap(h => h.headers || []).find(x => x.key.toLowerCase() === 'cache-control');
  // beacon.js too: a cached copy from before the arm function existed makes the page silent by construction, and the
  // arm call is `window.ForsaleBeaconArm && ...` - so the old script means no call and no message.
  for (const src of ['/', '/index.html', '/beacon.js', '/beacon.css']) {
    const h = forPath(src);
    assert.ok(h, 'a Cache-Control is set for ' + src);
    assert.match(h.value, /no-store/, src + ' must not be reusable from a cache: ' + h.value);
  }
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
