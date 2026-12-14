// A failed load and an empty catalogue must not look the same. The page keeps its sample listings in both cases
// (a brand-new site has nothing else to show), but a failed fetch now says so, and the two states differ in the DOM.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

function boot(listingsResponse) {
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false });
    w.Pi = { init: () => {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { uid: 'u1', username: 'sally' } }), createPayment: () => {} };
    w.fetch = async u => {
      const p = String(u), ok = d => ({ ok: true, status: 200, json: async () => d });
      if (p.includes('/api/config')) return ok({ db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, sandbox: true, prices: {} });
      if (p.includes('/api/listings')) return listingsResponse(ok);
      return ok({});
    };
  } }).window;
  return w;
}

test('a failed load says so, while an empty catalogue keeps the sample-listing note', async () => {
  const failed = boot(() => ({ ok: false, status: 500, json: async () => ({ error: 'server error' }) }));
  await wait(500);
  const noteFail = failed.document.getElementById('listNote');
  assert.ok(noteFail, 'the failure note exists');
  assert.equal(noteFail.hidden, false, 'a failed load must show the note');
  assert.match(noteFail.textContent, /Could not load/);

  const empty = boot(ok => ok({ listings: [] }));
  await wait(500);
  const noteEmpty = empty.document.getElementById('listNote');
  assert.equal(noteEmpty.hidden, true, 'an empty catalogue is not a failure and must not show the note');

  // the two states are not the same page
  assert.notEqual(failed.document.querySelector('.grid, #grid').innerHTML, '');
  assert.notDeepEqual(
    failed.document.getElementById('listNote').outerHTML,
    empty.document.getElementById('listNote').outerHTML,
    'the two states must be distinguishable in the DOM'
  );
});

test('the note is translated, not English in the Arabic build', async () => {
  const w = boot(() => ({ ok: false, status: 500, json: async () => ({ error: 'server error' }) }));
  await wait(400);
  w.document.getElementById('lang').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(300);
  const note = w.document.getElementById('listNote');
  assert.equal(note.hidden, false);
  assert.doesNotMatch(note.textContent, /Could not load/);
  assert.match(note.textContent, /تعذّر التحميل/);
});
