// Release and Confirm on a reservation are two taps, and the second tap has to land on the button the first one
// armed. On a phone it did not: arming rewrote the button's label to the question, so the pill wrapped onto its own
// line and slid out from under the finger while the neighbouring Confirm button took its place, and the armed flag
// lived on the node, so a re-render of the dashboard (openDash runs on every route change and after most actions)
// replaced the button and dropped the decision. The tap then did nothing at all: no request, no toast, no change.
//
// These tests pin the properties that make the second tap reliable: the button does not move or change size, the
// armed decision survives a re-render, the question is shown somewhere fixed, and a visible toast cannot eat a tap.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  .replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

const LID = '11111111-1111-4111-8111-111111111111';
const RID = '55555555-5555-4555-8555-555555555555';

// One active listing with one paid reservation: the seller's row that draws Confirm and Release.
const listing = {
  id: LID, title: 'Nile Flat', city: 'Cairo, Egypt', type: 'apt', price_pi: 120, beds: 2, baths: 1, area: 90,
  description: '', amenities: [], photos: [], status: 'active', seller: 'sally',
  reservations: [{ id: RID, status: 'paid', buyer: 'stranger', created_at: '2026-12-10T00:00:00Z' }]
};

function page() {
  const calls = [];
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.fetch = async (u, o = {}) => {
      const url = new URL(u, 'https://x.test'), method = o.method || 'GET';
      calls.push({ path: url.pathname, method, body: o.body, query: url.search });
      const ok = d => ({ ok: true, status: 200, json: async () => d });
      if (url.pathname === '/api/login') return ok({ sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'sally' } });
      if (url.pathname === '/api/config') return ok({ db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, prices: {} });
      if (url.pathname === '/api/my' && (method === 'POST' || url.searchParams.get('what') === 'me')) {
        if (method === 'POST') return ok({ profile: { uid: 'u1', username: 'sally', account_role: 'seller' } });
        return ok({ profile: { uid: 'u1', username: 'sally', account_role: 'seller' }, company: null, memberships: [] });
      }
      if (url.pathname === '/api/listings') return ok({ listings: [] });
      if (url.pathname === '/api/my') return ok(url.searchParams.get('what') === 'reservations' ? { reservations: [] } : { listings: [listing] });
      return ok({});
    };
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: {} }), createPayment() {} };
  } }).window;
  return { w, d: w.document, calls, click: el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })) };
}

// the seller dashboard, the way a person arrives at it
async function dash(p) {
  await wait(300);
  p.click(p.d.getElementById('login'));
  await wait(150);
  p.w.location.hash = 'dash';
  await wait(300);
  return p.d.getElementById('dash');
}

const posts = p => p.calls.filter(c => c.path === '/api/my' && c.method === 'POST').map(c => JSON.parse(c.body));
const releaseBtn = dashEl => dashEl.querySelector('[data-act=resrelease]');

test('the first tap asks, and leaves the button exactly where it was', async () => {
  const p = page();
  const el = await dash(p);
  const b = releaseBtn(el);
  assert.ok(b, 'a paid reservation offers Release');
  assert.equal(b.textContent, 'Release it');
  p.click(b);
  await wait(60);
  assert.equal(b.textContent, 'Release it', 'the label is not rewritten: nothing reflows under the finger');
  const t = p.d.getElementById('toast');
  assert.match(t.textContent, /Release this reservation\?/, 'the question is shown');
  assert.equal(t.style.display, 'block', 'and it is visible');
  assert.equal(posts(p).length, 0, 'the first tap sends nothing');
});

test('the second tap inside the window sends the release', async () => {
  const p = page();
  const el = await dash(p);
  p.click(releaseBtn(el));
  await wait(60);
  p.click(releaseBtn(el));
  await wait(250);
  assert.deepEqual(posts(p).pop(), { action: 'reservation-release', id: RID });
});

test('a re-render of the dashboard between the taps does not disarm it', async () => {
  const p = page();
  const el = await dash(p);
  const first = releaseBtn(el);
  p.click(first);
  await wait(60);
  // the dashboard re-renders for its own reasons - a route change, a tap on the tab bar, an action that reloads it
  await p.w.eval('openDash()');
  await wait(300);
  const fresh = releaseBtn(p.d.getElementById('dash'));
  assert.ok(fresh, 'the row is drawn again');
  assert.notEqual(fresh, first, 'and it is a new button element');
  p.click(fresh);
  await wait(250);
  assert.deepEqual(posts(p).pop(), { action: 'reservation-release', id: RID }, 'the armed decision survived the re-render');
});

test('arming Release and then tapping Confirm does not confirm the sale', async () => {
  const p = page();
  const el = await dash(p);
  p.click(releaseBtn(el));
  await wait(60);
  p.click(el.querySelector('[data-act=resconfirm]'));
  await wait(250);
  assert.equal(posts(p).length, 0, 'a different decision is armed, nothing is sent');
});

test('a visible toast cannot swallow a tap', () => {
  // the toast is a fixed box over the page for three seconds: if it takes pointer events it eats the tap that
  // lands on it, and the page shows nothing at all
  const rule = /#toast\{[^}]*pointer-events:none[^}]*\}/.exec(html);
  assert.ok(rule, '#toast must not take pointer events');
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
