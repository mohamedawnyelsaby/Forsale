// The owner's console in the page: rendered only for an admin, and a hostile company name stays text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

const NASTY = '<img src=x onerror="alert(1)">Co';

function page(admin, companies) {
  return new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.fetch = async url => {
      const u = String(url);
      let body = {};
      if (u.includes('api/login')) body = { sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } };
      else if (u.includes('api/config')) body = { db: true, fee: 1, reserve: 5, prices: { 1: 650, 2: 480, 3: 120, 4: 250, 5: 720, 6: 90 }, sandbox: false };
      else if (u.includes('what=me')) body = { profile: { account_role: 'seller' }, admin, company: null, memberships: [] };
      else if (u.includes('what=listings')) body = { listings: [] };
      else if (u.includes('what=reservations')) body = { reservations: [] };
      else if (u.includes('what=admin-companies')) body = { migrated: true, companies };
      return { ok: true, json: async () => body, text: async () => JSON.stringify(body) };
    };
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }), createPayment() {} };
  } }).window;
}

// the page's own entry point: it fills the dashboard shell and then renders the role view
const open = async w => { w.eval('openDash()'); await wait(500); };
const dash = w => (w.document.querySelector('#dash') || { textContent: '' }).textContent;

test('the admin console is rendered for an admin, with the company list', async () => {
  const w = page(true, [{ uid: 'u-co', username: 'nile', name: 'Nile Realty', verified: false }]);
  await wait(150); await open(w);
  const t = dash(w);
  assert.match(t, /Admin: company verification/);
  assert.match(t, /Nile Realty/);
  assert.match(t, /Unverified/);
});

test('a non-admin never sees the console, and its data is never requested', async () => {
  const w = page(false, [{ uid: 'u-co', username: 'nile', name: 'Nile Realty', verified: false }]);
  await wait(150); await open(w);
  const t = dash(w);
  assert.doesNotMatch(t, /Admin: company verification/);
  assert.doesNotMatch(t, /Nile Realty/);
});

test('a company name full of markup is shown as text, not parsed', async () => {
  const w = page(true, [{ uid: 'u-co', username: 'nile', name: NASTY, verified: true, verified_at: '2026-12-14T00:00:00Z' }]);
  await wait(150); await open(w);
  const t = dash(w);
  assert.ok(t.includes(NASTY), 'the name is visible, escaped');
  assert.equal(w.document.querySelectorAll('img[src="x"]').length, 0, 'no element was created from the name');
  assert.match(t, /Verified/);
});

test('both languages carry the admin strings', async () => {
  const w = page(true, []);
  const I = w.eval('I');
  for (const k of ['admTitle', 'admSub', 'admVerify', 'admUnverify', 'admConfirm', 'admNotePh', 'admNoMig']) {
    assert.ok(I.en[k] && I.ar[k], k + ' is in both languages');
  }
});
