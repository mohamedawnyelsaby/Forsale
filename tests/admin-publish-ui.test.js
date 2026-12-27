// The publish queue in the page: what the owner sees, and the two taps that send it.
//
// The row is the same shape as the flagged queue beside it - photos, title, city, price, seller - because a decision
// about a listing is made by looking at the listing. The button is two-step like every other destructive decision in
// the console, and the reason comes from the row it belongs to.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const root = path.join(__dirname, '..');
const adminJs = fs.readFileSync(path.join(root, 'public/admin.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8')
  .replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '')
  .replace('</body>', '<script>' + adminJs + '</script></body>');
const wait = ms => new Promise(r => setTimeout(r, ms));

const NASTY = '<img src=x onerror="alert(1)">Flat';
const PENDING = '77777777-7777-4777-8777-777777777777';

function page(pending) {
  return new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.__asked = []; w.__posted = [];
    w.fetch = async (url, opts) => {
      const u = String(url);
      if (opts && opts.method === 'POST') w.__posted.push({ url: u, body: opts.body });
      w.__asked.push(u);
      let body = {};
      if (u.includes('api/login')) body = { sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } };
      else if (u.includes('api/config')) body = { db: true, fee: 1, reserve: 5, prices: { 1: 650 }, sandbox: false };
      else if (u.includes('what=me')) body = { profile: { account_role: 'seller' }, admin: true, company: null, memberships: [] };
      else if (u.includes('what=listings')) body = { listings: [] };
      else if (u.includes('what=reservations')) body = { reservations: [] };
      else if (u.includes('what=admin-flagged')) body = { listings: [] };
      else if (u.includes('what=admin-review')) body = { listings: [] };
      else if (u.includes('what=admin-pending')) body = { listings: pending };
      return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) };
    };
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }), createPayment() {} };
  } }).window;
}

const open = async (w, tab) => { w.eval(`location.hash = '#admin/${tab}'`); await wait(500); };

test('the pending listing is shown with its photos, city, price and seller, and its text stays text', async () => {
  const w = page([{ id: PENDING, title: NASTY, city: 'Cairo', price_pi: 100, owner: 'nile', created_at: '2026-12-20T00:00:00Z',
    photos: ['https://storage.test/listing-photos/u-seller/home.jpg'] }]);
  await wait(150); await open(w, 'reports');
  const d = w.document, t = (d.querySelector('#adm') || { textContent: '' }).textContent;
  assert.match(t, /Waiting for payment/, 'the queue has a name');
  assert.ok(t.includes(NASTY), 'the title is shown');
  assert.equal(d.querySelectorAll('#adm img[src="x"]').length, 0, 'and its markup made no element');
  assert.match(t, /Cairo/); assert.match(t, /100/); assert.match(t, /nile/);
  const imgs = [...d.querySelectorAll('#adm img')].map(i => i.getAttribute('src'));
  assert.deepEqual(imgs, ['https://storage.test/listing-photos/u-seller/home.jpg'], 'the photo comes from our own storage');
});

test('Publish is two-step: the first press asks, the second sends the decision with its reason', async () => {
  const w = page([{ id: PENDING, title: 'A flat', city: 'Cairo', price_pi: 100, owner: 'nile', photos: [] }]);
  await wait(150); await open(w, 'reports');
  const d = w.document;
  const btn = d.querySelector('#adm [data-aact="publish"]');
  assert.ok(btn, 'the row offers a publish button');
  assert.equal(btn.dataset.lid, PENDING);
  const note = d.querySelector('#adm .rnote');
  note.value = 'no fee was ever paid for this one';

  const sent = () => w.__posted.filter(p => /api\/my/.test(p.url));
  btn.click(); await wait(80);
  assert.deepEqual(sent(), [], 'one press sends nothing');
  assert.match(btn.textContent, /Confirm/, 'it asks first');

  btn.click(); await wait(200);
  assert.equal(sent().length, 1, 'the second press sends it');
  const body = JSON.parse(sent()[0].body);
  assert.equal(body.action, 'admin-listing-publish');
  assert.equal(body.id, PENDING);
  assert.match(body.note, /no fee was ever paid/);
});

test('a reason shorter than five characters is refused in the page, before anything is sent', async () => {
  const w = page([{ id: PENDING, title: 'A flat', city: 'Cairo', price_pi: 100, owner: 'nile', photos: [] }]);
  await wait(150); await open(w, 'reports');
  const d = w.document;
  d.querySelector('#adm .rnote').value = 'no';
  d.querySelector('#adm [data-aact="publish"]').click();
  await wait(120);
  assert.deepEqual(w.__posted.filter(p => /api\/my/.test(p.url)), [], 'nothing was sent');
  assert.match(d.getElementById('toast').textContent, /reason|reviewed|note/i, 'and the page says why');
});

test('the description is shown escaped, with every photo', async () => {
  const DESC = '<script>alert(1)</script> two rooms and a balcony';
  const photos = [
    'https://storage.test/listing-photos/u-seller/home.jpg',
    'https://storage.test/listing-photos/u-seller/kitchen.jpg',
    'https://storage.test/listing-photos/u-seller/balcony.jpg'
  ];
  const w = page([{ id: PENDING, title: 'A flat', city: 'Cairo', price_pi: 100, owner: 'nile', description: DESC, photos }]);
  await wait(150); await open(w, 'reports');
  const d = w.document, t = (d.querySelector('#adm') || { textContent: '' }).textContent;
  assert.ok(t.includes(DESC), 'the description is shown as text');
  assert.equal(d.querySelectorAll('#adm script').length, 0, 'and its markup is not parsed');
  const imgs = [...d.querySelectorAll('#adm img')].map(i => i.getAttribute('src'));
  assert.deepEqual(imgs, photos, 'every photo, in the order the listing holds them');
});

test('a long description is shown whole, so the owner reads all of it before publishing', async () => {
  const DESC = 'A flat with two rooms, a balcony and a sea view over the corniche. '
    + 'The building has a lift, a doorman and a shared roof. '
    + 'The kitchen was refitted last year and the bathroom has a window. '
    + 'Water and electricity are on the building meter, and the flat is empty now. '
    + 'The keys are with the concierge until the end of the month.';
  assert.ok(DESC.length > 140, 'the fixture is longer than the cut this test is about: ' + DESC.length);
  const w = page([{ id: PENDING, title: 'A flat', city: 'Cairo', price_pi: 100, owner: 'nile', description: DESC, photos: [] }]);
  await wait(150); await open(w, 'reports');
  const t = (w.document.querySelector('#adm') || { textContent: '' }).textContent;
  assert.ok(t.includes(DESC), 'the whole description is in the row, including its last words: ' + t.slice(-120));
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
