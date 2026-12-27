// The page's payment path when the server says no, when the network is gone, and when finishing is slow.
//
// Before this, pay() ignored every answer: a refused approval closed the sheet on a generic "something went wrong",
// left the payment open at Pi, and a second tap could start another one. These four tests drive the real pay() in
// the real page, with a Pi SDK stub that hands the callbacks back to the test so each failure can be replayed.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

function page({ approve = 'ok', complete = 'ok' } = {}) {
  const calls = { approve: [], cancel: [], complete: [], created: [] };
  let completeAttempts = 0;
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    const body = u => {
      if (u.includes('api/login')) return { sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } };
      if (u.includes('api/config')) return { db: true, fee: 1, reserve: 5, prices: { 1: 650 }, sandbox: false };
      if (u.includes('what=me')) return { profile: { account_role: 'buyer' }, admin: false, company: null, memberships: [] };
      if (u.includes('what=listings')) return { listings: [] };
      if (u.includes('what=reservations')) return { reservations: [] };
      return {};
    };
    w.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/api/pi/approve')) {
        calls.approve.push(init.body);
        if (approve === 'network') throw new Error('network down');
        if (approve === 'refused') return { ok: false, status: 400, json: async () => ({ error: 'amount does not match the expected Pi amount' }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (u.includes('/api/pi/cancel')) { calls.cancel.push(init.body); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
      if (u.includes('/api/pi/complete')) {
        completeAttempts++;
        calls.complete.push(init.body);
        if (complete === 'fail-twice' && completeAttempts < 3) return { ok: false, status: 500, json: async () => ({ error: 'server error' }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      const j = body(u);
      return { ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) };
    };
    w.Pi = {
      init() {},
      authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }),
      createPayment(opts, cbs) { calls.created.push({ opts, cbs }); }
    };
  } }).window;
  return { w, calls, completeAttempts: () => completeAttempts };
}

const toast = w => w.document.getElementById('toast').textContent;
const startPayment = w => {
  w.eval("user={uid:'u1',username:'tester'};paying=false;window.__done=0;window.__fail=0");
  w.eval("pay(5,'Reservation',{type:'reserve',listingId:'l1'},()=>{window.__done++},()=>{window.__fail++})");
};

test('a refusal from the server is said out loud, cancelled at Pi, and the page can pay again', async () => {
  const { w, calls } = page({ approve: 'refused' });
  await wait(150);
  startPayment(w);
  assert.equal(calls.created.length, 1, 'the Pi sheet was opened once');

  await calls.created[0].cbs.onReadyForServerApproval('pay-refused-1');
  assert.match(toast(w), /amount does not match/, 'the server\'s own reason reaches the person');
  assert.equal(calls.cancel.length, 1, 'and the payment is cancelled at Pi, so it does not block the next one');
  assert.deepEqual(JSON.parse(calls.cancel[0]), { paymentId: 'pay-refused-1' });
  assert.equal(w.__fail, 1);

  startPayment(w);
  assert.equal(calls.created.length, 2, 'the page is usable again: the second attempt opens a second sheet');
});

test('a network error on approval does the same, in translated words', async () => {
  const { w, calls } = page({ approve: 'network' });
  await wait(150);
  startPayment(w);

  await calls.created[0].cbs.onReadyForServerApproval('pay-offline-1');
  assert.match(toast(w), /Could not reach the server/, 'a translated message, not a raw error');
  assert.equal(calls.cancel.length, 1, 'the payment is cancelled at Pi');
  assert.equal(w.__fail, 1);
});

test('a completion that fails is retried, and the person is told the payment was received', async () => {
  const { w, calls } = page({ complete: 'fail-twice' });
  await wait(150);
  startPayment(w);

  await calls.created[0].cbs.onReadyForServerCompletion('pay-slow-1', 'tx-1');
  assert.equal(calls.complete.length, 3, 'three attempts before it gave up');
  assert.match(toast(w), /Done/, 'the third one succeeded, so the person sees success');
  assert.equal(w.__done, 1);
});

test('a completion that never succeeds says the money was received and is being finished', async () => {
  const { w, calls } = page({ complete: 'fail-always' });
  await wait(150);
  startPayment(w);
  // every attempt fails
  w.fetch = (orig => async (url, init) => {
    if (String(url).includes('/api/pi/complete')) return { ok: false, status: 500, json: async () => ({ error: 'server error' }) };
    return orig(url, init);
  })(w.fetch);

  await calls.created[0].cbs.onReadyForServerCompletion('pay-stuck-1', 'tx-2');
  assert.match(toast(w), /Payment received/, 'never "it failed": Pi has the money');
  assert.equal(w.__fail, 1, 'the caller is told it did not finish, so the page does not pretend');
});

test('a double tap on reserve creates one payment, not two', async () => {
  const { w, calls } = page();
  await wait(150);
  startPayment(w);
  w.eval("pay(5,'Reservation',{type:'reserve',listingId:'l1'},()=>{},()=>{})");

  assert.equal(calls.created.length, 1, 'the second tap is the same payment, not another');
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
