// A failed catalogue load and an empty catalogue are different: both hide previews in production,
// but only the successful empty response offers the seller path.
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
      if (p.includes('/api/listings')) return listingsResponse(ok, new URL(p, w.location.origin).searchParams);
      return ok({});
    };
  } }).window;
  return w;
}

test('a failed load says so, while an empty catalogue offers the seller path', async () => {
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
  assert.equal(failed.document.getElementById('emptyListings').hidden, true);
  assert.equal(empty.document.getElementById('emptyListings').hidden, false);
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

test('search sends general text, renders a description match and reopens legacy city searches', async () => {
  const requests = [];
  const match = { id: 'matching-listing', title: 'Riverbank Duplex', city: 'Cairo', description: 'Private courtyard',
    type: 'apt', price_pi: 120, beds: 2, baths: 1, area: 90, status: 'active', photos: [] };
  const w = boot((ok, query) => {
    requests.push(query);
    return ok({ listings: query.get('q') === 'private courtyard' ? [match] : [] });
  });
  try {
    await wait(100);
    const input = w.document.getElementById('q');
    input.value = 'private courtyard';
    input.dispatchEvent(new w.Event('input'));
    w.document.getElementById('go').click();
    await wait(100);
    assert.equal(requests.at(-1).get('q'), 'private courtyard');
    assert.equal(requests.at(-1).has('city'), false);
    assert.match(w.document.getElementById('grid').textContent, /Riverbank Duplex/);
    assert.equal(w.currentFilters().q, 'private courtyard');

    w.applyFilters({ city: 'cair' });
    await wait(100);
    assert.equal(requests.at(-1).get('city'), 'cair');
    assert.equal(requests.at(-1).has('q'), false);
    assert.equal(w.currentFilters().city, 'cair');
  } finally { w.close(); }
});
