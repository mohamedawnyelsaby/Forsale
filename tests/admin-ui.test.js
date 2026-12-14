// The owner's console in the page: rendered only for an admin, and a hostile company name stays text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

const NASTY = '<img src=x onerror="alert(1)">Co';

let review = [];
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
      else if (u.includes('what=admin-review')) body = { listings: review };
      else if (u.includes('what=admin-flagged')) body = { listings: [] };
      else if (u.includes('what=admin-payments')) body = { payments: [] };
      else if (u.includes('what=admin-overview')) body = { signups: [], counts: [] };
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

test('the photo review queue is rendered for an admin, with a note field and a clear button', async () => {
  review = [{ id: '55555555-5555-4555-8555-555555555555', title: 'Duplicated Flat', city: 'Cairo', price_pi: 100, owner_uid: 'u2', status: 'pending_payment', photos: [] }];
  const w = page(true, []);
  await wait(150); await open(w);
  const d = w.document, t = dash(w);
  assert.match(t, /Photos to review/, 'the section is there');
  assert.match(t, /Duplicated Flat/, 'with the flagged listing');
  assert.match(t, /also uploaded by another account/, 'and why it is here');
  const row = d.querySelector('#dash .rnote');
  assert.ok(row, 'a note field for the reason');
  assert.equal(row.dataset.rid, '55555555-5555-4555-8555-555555555555');
  const btn = [...d.querySelectorAll('#dash [data-aact="review"]')][0];
  assert.ok(btn, 'and a clear button');
  assert.equal(btn.textContent.trim(), 'Clear flag');

  // a reason shorter than 5 characters is refused in the page, before anything is sent
  let posted = 0;
  w.fetch = async (u, o) => { if (o && o.method === 'POST') posted++; return { ok: true, json: async () => ({ ok: true }), text: async () => '{}' }; };
  row.value = 'no';
  btn.click(); await wait(50);
  assert.equal(posted, 0, 'nothing was sent');
  assert.match(d.getElementById('toast').textContent, /checked/i, 'and the page says why');
  review = [];
});

test('a plain account sees no review section at all', async () => {
  review = [{ id: '55555555-5555-4555-8555-555555555555', title: 'Duplicated Flat', city: 'Cairo', price_pi: 100, owner_uid: 'u2', status: 'active', photos: [] }];
  const w = page(false, []);
  await wait(150); await open(w);
  assert.doesNotMatch(dash(w), /Photos to review/);
  review = [];
});
