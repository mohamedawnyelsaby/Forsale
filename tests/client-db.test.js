// The page in "database mode": real listings, photos, details, reservations, seller dashboard and editor.
const test = require('node:test'), assert = require('node:assert/strict');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so each test can close its own when it is done. A live jsdom window keeps
// the page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process
// alive after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const J = x => JSON.parse(JSON.stringify(x));   // objects created inside jsdom belong to another realm
const wait = ms => new Promise(r => setTimeout(r, ms));
const ID1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ID2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PHOTO = 'https://sb.test/storage/v1/object/public/listing-photos/u1/a.jpg';
const row = (id, over = {}) => ({ id, title: 'Palm Residence', city: 'Alexandria, Egypt', type: 'apt', price_pi: 150, beds: 2, baths: 1, area: 95,
  description: 'Nice flat\nSecond line', amenities: ['pool', 'sea'], photos: [PHOTO], status: 'active', seller: 'olivia', ...over });

function boot({ listings = [row(ID1), row(ID2, { title: 'Garden Villa', photos: [], type: 'villa', price_pi: 400 })], hash = '', samples = false, preview = false, mine = [], piInit } = {}) {
  const calls = [], payments = [];
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/' + hash, beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false }); w.confirm = () => true;
    w.fetch = async (u, o = {}) => {
      const url = new URL(u, 'https://x.test'), method = o.method || 'GET'; calls.push({ path: url.pathname, query: url.search, method, headers: o.headers || {}, body: o.body });
      const ok = d => ({ ok: true, status: 200, json: async () => d });
      if (url.pathname === '/api/login') return ok({ sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'sally' } });
      if (url.pathname === '/api/config') return ok({ db: true, show_samples: samples, demo: preview, reserve_pi: 5, listing_fee_pi: 1, sandbox: true, prices: {} });
      if (url.pathname === '/api/listings' && method === 'GET') { const id = url.searchParams.get('id'); return id ? ok(row(id, { title: 'Deep Link Home' })) : ok({ listings }); }
      if (url.pathname === '/api/listings' && method === 'POST') return ok({ id: ID1 });
      if (url.pathname === '/api/listings' && method === 'PATCH') return ok(row(url.searchParams.get('id')));
      if (url.pathname === '/api/photos') return ok({ url: PHOTO });
      if (url.pathname === '/api/my') return ok(url.searchParams.get('what') === 'reservations' ? { reservations: [] } : { listings: mine });
      return ok({});
    };
    w.Pi = { init: piInit || (() => {}), authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { uid: 'spoofed', username: 'mallory' } }), createPayment(p, cb) { payments.push(p); } };
  } }).window;
  return { w, d: w.document, calls, payments, click: el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })) };
}

test('shows database listings (no samples) and the real photo', async () => {
  const { d } = boot(); await wait(350);
  const cards = [...d.querySelectorAll('#grid .card')];
  assert.equal(cards.length, 2);
  assert.match(cards[0].textContent, /Palm Residence/); assert.doesNotMatch(cards[0].textContent, /Verified/);
  assert.equal(cards[0].querySelector('img').src, PHOTO);
  assert.equal(cards[1].querySelector('img'), null);   // no photo -> illustration
  assert.doesNotMatch(d.getElementById('grid').textContent, /Skyline|Nile View/);                   // samples hidden
});

test('details page for a database listing, then reserve with Pi', async () => {
  const { d, click, payments } = boot(); await wait(350);
  click(d.querySelector('#grid .card')); await wait(50);
  assert.equal(d.querySelector('#pg h1').textContent, 'Palm Residence');
  assert.match(d.querySelector('#pg .pgmain').textContent, /Second line/);                          // real description
  assert.equal(d.querySelectorAll('#pg .sl').length, 1);                                            // real photo gallery
  assert.match(d.querySelector('#pg .owner').textContent, /@olivia/);
  click(d.getElementById('login')); await wait(30);
  d.querySelector('.buybox .btn').dispatchEvent(new d.defaultView.MouseEvent('click', { bubbles: true }));
  assert.deepEqual(J(payments[0].metadata), { type: 'reserve', listingId: ID1 }); assert.equal(payments[0].amount, 5);
});

test('a link to a listing that is not in the first page still opens (fetched by id)', async () => {
  const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const { d, calls } = boot({ hash: '#p' + other }); await wait(400);
  assert.ok(calls.some(c => c.path === '/api/listings' && c.query.includes(other)));
  assert.equal(d.querySelector('#pg h1').textContent, 'Deep Link Home');
});

test('an opted-in preview with an empty database shows labelled sample fixtures', async () => {
  const { d } = boot({ listings: [], samples: true, preview: true }); await wait(400);
  const cards = [...d.querySelectorAll('#grid .card')];
  assert.equal(cards.length, 6, 'the six samples stand in');
  assert.match(d.getElementById('grid').textContent, /Sample/, 'and they say what they are');
  assert.match(d.querySelector('#browse .head').textContent, /Real properties are coming soon/);
  assert.equal(cards[0].querySelector('.buybox'), null);
});

test('when a real listing exists the samples step aside if samples are off', async () => {
  const { d } = boot({ listings: [row(ID1)], samples: false }); await wait(400);
  const cards = [...d.querySelectorAll('#grid .card')];
  assert.equal(cards.length, 1);
  assert.match(cards[0].textContent, /Palm Residence/);
  assert.doesNotMatch(d.getElementById('grid').textContent, /Skyline|Nile View/);
});

test('seller dashboard: statuses, buyers, pay to publish, hide/delete', async () => {
  const mine = [row(ID1, { reservations: [{ id: 'r1', buyer: 'bob', created_at: '2026-11-28T10:00:00Z' }] }), row(ID2, { status: 'pending_payment' })];
  const { d, click, payments, calls } = boot({ mine }); await wait(350);
  click(d.getElementById('login')); await wait(30);
  d.defaultView.location.hash = 'dash'; await wait(150);
  const rows = [...d.querySelectorAll('#dash .dl')];
  assert.equal(rows.length, 2); assert.match(rows[0].textContent, /@bob/); assert.match(rows[1].textContent, /Awaiting payment/);
  assert.ok(calls.some(c => c.path === '/api/my' && c.headers.Authorization === 'Bearer tok-0123456789abcdef'));
  click(rows[1].querySelector('[data-act=pay]'));
  assert.deepEqual(J(payments[0].metadata), { type: 'listing', listingId: ID2 }); assert.equal(payments[0].amount, 1);
  click(rows[0].querySelector('[data-act=hidden]')); await wait(60);
  const patch = calls.find(c => c.method === 'PATCH'); assert.equal(JSON.parse(patch.body).status, 'hidden');
  click(d.querySelector('#dash [data-act=deleted]')); await wait(60);
  assert.equal(JSON.parse(calls.filter(c => c.method === 'PATCH').pop().body).status, 'deleted');
});

test('editor: upload photo, create listing, then pay the 1 π fee', async () => {
  const { w, d, click, calls, payments } = boot(); await wait(350);
  w.toJpeg = async () => new w.Blob([new Uint8Array(2000)], { type: 'image/jpeg' });               // jsdom has no canvas
  click(d.getElementById('login')); await wait(30);
  d.getElementById('navSell').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); await wait(50);
  assert.ok(d.getElementById('selld').hasAttribute('open')); assert.equal(d.getElementById('sPhWrap').hidden, false);
  Object.defineProperty(d.getElementById('sPhIn'), 'files', { value: [new w.File([new Uint8Array(10)], 'a.png')], configurable: true });
  d.getElementById('sPhIn').dispatchEvent(new w.Event('change')); await wait(100);
  assert.equal(d.querySelectorAll('#sPhotos .pth').length, 1);
  d.getElementById('sT').value = 'My New Flat'; d.getElementById('sC').value = 'Cairo, Egypt'; d.getElementById('sP').value = '99';
  d.getElementById('sD').value = 'Bright'; d.querySelector('#sAm input[value=pool]').checked = true;
  click(d.getElementById('sGo')); await wait(100);
  const post = calls.find(c => c.method === 'POST' && c.path === '/api/listings'), b = JSON.parse(post.body);
  assert.deepEqual(J([b.title, b.price_pi, b.photos, b.amenities, b.description]), ['My New Flat', 99, [PHOTO], ['pool'], 'Bright']);
  assert.equal(calls.find(c => c.path === '/api/photos').headers.Authorization, 'Bearer tok-0123456789abcdef');
  assert.deepEqual(J(payments[0].metadata), { type: 'listing', listingId: ID1 }); assert.equal(payments[0].amount, 1);
});

test('signing out forgets the session', async () => {
  const { w, d, click } = boot(); await wait(350);
  click(d.getElementById('login')); await wait(30);
  assert.equal(w.localStorage.getItem('fs-auth'), '1');
  click(d.querySelector('[data-go=acct]')); assert.ok(d.getElementById('aMine'));                   // "My listings" appears when signed in
  click(d.getElementById('aOut'));
  assert.equal(d.getElementById('login').textContent, 'Connect Pi'); assert.equal(w.localStorage.getItem('fs-auth'), null);
  click(d.querySelector('[data-go=acct]')); assert.equal(d.getElementById('aMine'), null); assert.equal(d.getElementById('aOut'), null);
});

test('long Arabic/English texts with HTML are escaped everywhere', async () => {
  const evil = row(ID1, { title: '<img src=x onerror=alert(1)>', city: '"><script>x</script>', description: '<b onmouseover=1>hi</b>', seller: '<i>s</i>' });
  const { d, click } = boot({ listings: [evil] }); await wait(350);
  assert.equal(d.querySelectorAll('#grid img[src="x"]').length, 0); assert.equal(d.querySelectorAll('#grid script').length, 0);
  assert.match(d.querySelector('#grid .card h3').textContent, /<img src=x onerror=alert\(1\)>/);   // shown as text, not executed
  click(d.querySelector('#grid .card')); await wait(50);
    assert.doesNotMatch(d.getElementById('pg').innerHTML, /<img src=x|<script>x|<b onmouseover/);
});

test('sign-in exchanges the Pi accessToken once and trusts only the server-verified identity', async () => {
  const { d, click, calls } = boot(); await wait(350);
  click(d.getElementById('login')); await wait(60);
  const logins = calls.filter(c => c.path === '/api/login');
  assert.equal(logins.length, 1); assert.deepEqual(JSON.parse(logins[0].body), { accessToken: 'pi-access-0123456789' });
  assert.equal(d.getElementById('login').textContent, '@sally');                 // not the uid/username Pi.authenticate returned
});

test('a failed sign-in says which step failed', async () => {
  const { w, d, click } = boot(); await wait(350);
  w.Pi.authenticate = async () => { throw new Error('user denied'); };
  click(d.getElementById('login')); await wait(60);
  assert.match(d.getElementById('toast').textContent, /\[auth: user denied\]/);
  assert.equal(d.getElementById('login').textContent.includes('@'), false);
});

test('a Pi.init that never answers does not freeze sign-in', async () => {
  const { d, click } = boot({ piInit: () => new Promise(() => {}) });
  await wait(300); click(d.getElementById('login')); await wait(4600);
  assert.equal(d.getElementById('login').textContent, '@sally');
});

test('a sample listing never offers a payable reservation', async () => {
  const { d, click, payments } = boot({ samples: true, preview: true }); await wait(400);
  const card = [...d.querySelectorAll('#grid .card')].find(c => /Skyline Penthouse/.test(c.textContent));
  assert.ok(card, 'the sample card is shown');
  click(card); await wait(60);
  const btn = d.querySelector('.buybox .btn');
  assert.match(btn.textContent, /Sample listing/);          // not "Reserve in Pi"
  assert.doesNotMatch(btn.textContent, /Reserve/);
  click(btn); await wait(40);
  assert.equal(payments.length, 0);                         // Pi.createPayment was never called
  assert.match(d.getElementById('toast').textContent, /sample listing/i);
  d.defaultView.buy('1'); await wait(20);                   // and the direct call is refused too
  assert.equal(payments.length, 0);
});

test('an empty public catalogue offers the seller path and never renders a sample', async () => {
  const { w, d } = boot({ listings: [], samples: true });
  try {
    assert.equal(d.querySelectorAll('#grid .card').length, 0, 'before configuration has loaded');
    await wait(400);
    assert.equal(d.querySelectorAll('#grid .card').length, 0, 'a production response cannot enable samples');
    assert.equal(d.getElementById('emptyListings').hidden, false);
    assert.match(d.getElementById('emptyListings').textContent, /No homes listed in this area yet/);
    assert.ok(d.getElementById('emptySell'));
    d.getElementById('vMap').click();
    assert.equal(d.getElementById('map').hidden, false);
    assert.equal(d.querySelectorAll('#map .pin').length, 0);
  } finally { w.close(); }
});

test('property details keep working actions and do not offer unimplemented controls', async () => {
  const { w, d, click } = boot();
  try {
    await wait(350);
    click(d.querySelector('#grid .card'));
    await wait(50);
    const actions = [...d.querySelectorAll('#pg .buybox button')].map(b => b.textContent.trim());
    assert.ok(actions.some(text => /Reserve with Pi/.test(text)));
    assert.ok(actions.some(text => /Ask Marwan/.test(text)));
    assert.ok(!actions.some(text => /Make an offer|Contact owner/.test(text)), actions.join(', '));
  } finally { w.close(); }
});

test('similar listings prefer real photos and retain an illustration when there is no photo', async () => {
  const ID3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const { w, d, click } = boot({ listings: [row(ID1), row(ID2, { title: 'Photo Villa' }), row(ID3, { photos: [] })] });
  try {
    await wait(350);
    click(d.querySelector('#grid .card'));
    await wait(50);
    const image = d.querySelector(`#pg .sim [data-id="${ID2}"] img`);
    assert.equal(image?.src, PHOTO);
    image.dispatchEvent(new w.Event('error'));
    assert.ok(d.querySelector(`#pg .sim [data-id="${ID2}"] .ph svg`), 'a failed photo falls back to a scene');
    assert.ok(d.querySelector(`#pg .sim [data-id="${ID3}"] .ph svg`));
  } finally { w.close(); }
});

test('a real listing with missing details does not masquerade as a sample or invent a description', async () => {
  const { w, d, click } = boot({ listings:[row(ID1,{ seller:'', description:'', photos:[] })] });
  try {
    await wait(350); click(d.querySelector('#grid .card')); await wait(50);
    const details=d.getElementById('pg').textContent;
    assert.match(details,/Seller name not shown/);
    assert.match(details,/No listing photos yet/);
    assert.match(details,/No description was provided/);
    assert.doesNotMatch(details,/Sample owner|Bright 95/);
  } finally { w.close(); }
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
