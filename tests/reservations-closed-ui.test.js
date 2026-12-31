// A1 on the page: with reservations closed there is no buy button and no fee to read, on a phone or a desktop, in
// either language - and the seller conversation a buyer already has is still one tap away. The opposite case is
// asserted too, so the switch cannot quietly close reservations that were meant to stay open.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };

const root = path.join(__dirname, '..');
const html = require('./helpers/page-html.js')().replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

function page({ open = false, reservations = [] } = {}) {
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    const body = u => {
      if (u.includes('api/config')) return { db: true, fee: 1, reserve: 5, prices: {}, sandbox: true, reservations_open: open };
      if (u.includes('what=reservations')) return { reservations };
      if (u.includes('what=me')) return { profile: { account_role: 'buyer' }, admin: false, company: null, memberships: [] };
      if (u.includes('what=listings')) return { listings: [] };
      return {};
    };
    w.fetch = async url => { const j = body(String(url)); return { ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) }; };
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }), createPayment() {} };
  } }).window;
  return w;
}

const openListing = w => w.eval(`L.push({id:'L1',db:true,status:'active',seller:'seller1',
  t:{en:'Flat',ar:'شقة'},c:{en:'Cairo',ar:'القاهرة'},ty:'apt',pal:1,p:100,b:2,ba:1,a:80,desc:'',photos:[],am:[]});
  user={uid:'u1',username:'tester'};showPg('L1')`);

test('reservations closed: no buy button, no fee, and the closed state is said in words', async () => {
  const w = page({ open: false });
  await wait(120);
  openListing(w);

  assert.equal(w.document.querySelector('#pg [onclick*="buy("]'), null, 'no buy button anywhere on the page');
  assert.equal(w.document.querySelector('#pg .pgcta [onclick*="buy("]'), null, 'and none in the fixed bottom bar either');
  assert.equal(w.document.querySelector('#pg .pgcta #ctaMsg').hidden, true, 'the bar offers the seller conversation only if one exists');
  const box = w.document.querySelector('#pg .buybox');
  assert.ok(box, 'the buy box is rendered');
  assert.doesNotMatch(box.textContent, /Reservation fee/, 'the fee text is gone');
  assert.match(box.textContent, /Reservations are paused/, 'and the reason is written where the button was');
  const body = w.document.querySelector('#pg #pgClosed');
  assert.ok(body, 'the same reason is in the page body, because the buy box is hidden on a phone');
  assert.match(body.textContent, /Reservations are paused/);
  assert.equal(w.document.querySelector('#pg [id="ctaAsk"]') !== null || w.document.querySelector('#askBtn') !== null, true, 'Marwan is still there');
});

test('reservations closed: a buyer who already has a reservation can still message the seller', async () => {
  const w = page({ open: false, reservations: [{ id: 'R1', listing: { id: 'L1' }, status: 'paid' }] });
  await wait(120);
  openListing(w);
  await wait(60);

  const btn = w.document.querySelector('#pg #pgMsg');
  assert.ok(btn, 'the message button is in the buy box');
  assert.equal(btn.hidden, false, 'and it is shown once the buyer turns out to have a reservation here');
  btn.click();
  await wait(60);
  assert.equal(w.document.getElementById('msgd').hasAttribute('open'), true, 'it opens that conversation');
});

test('reservations open: the buy button and the fee are there, as before', async () => {
  const w = page({ open: true });
  await wait(120);
  openListing(w);

  // Issue 6 stage 1: the buy button's inline onclick became data-buy (a script-src without 'unsafe-inline' blocks the
  // attribute). The rest of this test - the wording, the fee, and that no message button is invented - is unchanged.
  const buy = w.document.querySelector('#pg [data-buy]');
  assert.ok(buy, 'the buy button is rendered');
  assert.match(buy.textContent, /Reserve with Pi/, 'with the same wording');
  assert.match(w.document.querySelector('#pg .buybox').textContent, /Reservation fee/, 'and the fee is shown');
  assert.equal(w.document.querySelector('#pg #pgMsg'), null, 'no message button is invented when nothing is closed');
  assert.equal(w.document.querySelector('#pg #pgClosed'), null, 'and no closed note either');
});

test.after(() => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } });
