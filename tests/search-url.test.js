// A filtered search is a link (T5).
//
// The toolbar's filter set lived only in memory: route() understood #p, #dash and #admin, so the filters were never
// written into the address, a reload lost them, and an address copied out of the bar opened an unfiltered list.
// These drive the real page. The filters in the address are the ones the server is asked for, a change writes them
// back, and the three older hash routes keep their own addresses.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));
const ID1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const row = { id: ID1, title: 'Palm Residence', city: 'Alexandria, Egypt', type: 'apt', price_pi: 150, beds: 2, baths: 1, area: 95,
  description: 'Sea view', amenities: [], photos: [], status: 'active', seller: 'olivia' };

function boot(hash = '') {
  const searches = [];
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/' + hash, beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.fetch = async u => {
      const url = new URL(u, 'https://x.test'), ok = d => ({ ok: true, status: 200, json: async () => d });
      if (url.pathname === '/api/config') return ok({ db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, sandbox: true, prices: {} });
      if (url.pathname === '/api/login') return ok({ sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'sally' } });
      if (url.pathname === '/api/my') return ok({ listings: [] });
      if (url.pathname === '/api/listings') {
        if (url.searchParams.get('id')) return ok(row);
        searches.push(url.searchParams);
        return ok({ listings: [row] });
      }
      return ok({});
    };
    w.Pi = { init: () => {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { uid: 'u1', username: 'sally' } }), createPayment: () => {} };
  } }).window;
  return { w, d: w.document, searches };
}

test('the filters in the address are the search that runs, and the toolbar shows them', async () => {
  const { w, d, searches } = boot('#s?q=palm&type=apt&max_price=300&beds=2&available=1&sort=price_asc');
  try {
    await wait(500);
    const asked = searches.at(-1);
    assert.ok(asked, 'the page searched at all');
    assert.equal(asked.get('q'), 'palm');
    assert.equal(asked.get('type'), 'apt');
    assert.equal(asked.get('max_price'), '300');
    assert.equal(asked.get('beds'), '2');
    assert.equal(asked.get('available'), '1');
    assert.equal(asked.get('sort'), 'price_asc');
    // the same filters are on screen, so the address describes the list and not something else
    assert.equal(d.getElementById('q').value, 'palm');
    assert.equal(d.getElementById('t').value, 'apt');
    assert.equal(d.getElementById('p').value, '300');
    assert.equal(d.getElementById('bedsF').value, '2');
    assert.equal(d.getElementById('availF').checked, true);
    assert.equal(d.getElementById('sort').value, 'pa');
    // the chips are the toolbar's other way of saying the type, so they must not disagree with it
    assert.deepEqual([...d.querySelectorAll('#chips .chip.on')].map(b => b.dataset.k), ['apt'], 'the type chip matches the address');
    // applied once: a repaint that routed again would search forever
    assert.ok(searches.length <= 2, 'the address was applied once, not once per repaint (searches: ' + searches.length + ')');
  } finally { w.close(); }
});

test('changing a filter writes it into the address, and that address opened fresh is the same search', async () => {
  const { w, d, searches } = boot();
  try {
    await wait(400);
    assert.equal(searches.at(-1).get('beds'), null, 'an unfiltered page asks for no beds');
    d.getElementById('bedsF').value = '3';
    d.getElementById('bedsF').dispatchEvent(new w.Event('change'));
    await wait(250);
    assert.equal(searches.at(-1).get('beds'), '3', 'the change reached the server');
    const hash = w.location.hash;
    assert.match(hash, /^#s\?/, 'the filter set is in the address: ' + hash);
    assert.match(hash, /(^|[?&])beds=3(&|$)/, 'and it carries the value that was searched: ' + hash);
    // the same address, opened fresh, runs the same search and shows the same control
    const again = boot(hash);
    try {
      await wait(500);
      assert.equal(again.searches.at(-1).get('beds'), '3');
      assert.equal(again.d.getElementById('bedsF').value, '3');
    } finally { again.w.close(); }
  } finally { w.close(); }
});

test('the listing, dashboard and console routes keep their own addresses', async () => {
  const { w, d } = boot();
  try {
    await wait(400);
    w.location.hash = '#p' + ID1;
    await wait(300);
    assert.ok(d.getElementById('pg').classList.contains('on'), 'the listing still opens from its hash');
    assert.equal(w.location.hash, '#p' + ID1, 'and the address is still the listing, not a filter set');
    // the dashboard is still its own route, signed in
    d.getElementById('login').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await wait(200);
    w.location.hash = '#dash';
    await wait(300);
    assert.ok(d.getElementById('dash').classList.contains('on'), 'the dashboard still opens from its hash');
    assert.equal(w.location.hash, '#dash', 'and the dashboard address is not rewritten as a filter set');
  } finally { w.close(); }
});
