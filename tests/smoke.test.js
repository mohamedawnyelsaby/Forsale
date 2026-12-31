// Run with: npm install && npm test   (Node 20+, uses jsdom)
const test = require('node:test'), assert = require('node:assert/strict');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const fresh = m => { const p = path.join(root, m); delete require.cache[require.resolve(p)]; return require(p); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const res = () => { const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} }; return r; };

function page(store = {}, hash = '', fetchImpl = null, pathname = '') {
  return new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test' + pathname + hash, beforeParse(w) {
    Object.entries(store).forEach(([k, v]) => w.localStorage.setItem(k, v));
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.fetch = fetchImpl || (async () => ({ ok: true, json: async () => ({ text: 'ok', demo: true, show_samples: true, sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } }) }));
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }), createPayment() {} };
  } }).window;
}

test('page listings match the server (prices, types, beds, area)', async () => {
  const { LISTINGS } = require('../api/_data.js'); const w = page(); await wait(200);
  const L = w.eval('L'), types = { apt: 'apartment', villa: 'villa', com: 'commercial', land: 'land' };
  for (const s of LISTINGS) { const c = L.find(x => x.id === s.id);
    assert.deepEqual([c.p, types[c.ty], c.b, c.a], [s.price_pi, s.type, s.beds, s.area], s.title); }
});

test('English and Arabic dictionaries have the same keys', async () => {
  const I = page().eval('I'); const en = Object.keys(I.en).sort(), ar = Object.keys(I.ar).sort();
  assert.deepEqual(en, ar);
});

test('every translation key used in the page exists', () => {
  const I = page().eval('I'), src = html;
  const used = new Set([...src.matchAll(/T\('(\w+)'\)/g)].map(m => m[1]));
  [...src.matchAll(/data-(?:i|ph)="(\w+)"/g)].forEach(m => used.add(m[1]));
  ['q1', 'q2', 'q3', 's_1', 's_2', 's_3', 'ph_ext', 'ph_liv', 'ph_kit', 'ph_bed', 'ph_bat', 'ph_view', 'ph_lobby', 'ph_aer', 'none', 'nosaved'].forEach(k => used.add(k));
  for (const k of used) assert.ok(k in I.en, 'missing key ' + k);
});

test('with no database a payment is never approved and Pi is never asked', async () => {
  process.env.PI_API_KEY = 'k'; delete process.env.RESERVATION_PI;
  for (const k of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY']) delete process.env[k];
  const seen = []; let pay;
  global.fetch = async u => { seen.push(String(u)); return String(u).endsWith('/approve') ? { status: 200, json: async () => ({}) } : { ok: true, json: async () => pay }; };
  const approve = fresh('api/pi/approve.js');
  const run = async p => { pay = p; const r = res(); await approve({ method: 'POST', body: { paymentId: 'abcdef123' } }, r); return r.c; };
  assert.equal(await run({ amount: 1, metadata: { type: 'listing', listingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } }), 503);
  assert.equal(await run({ amount: 5, metadata: { type: 'reserve', listingId: 3 } }), 503);
  assert.deepEqual(seen, []);   // Pi was never contacted, so no payment can be approved
});

test('stuck payments can be cancelled, but only by a signed-in caller', async () => {
  process.env.PI_API_KEY = 'k'; process.env.SESSION_SECRET = 'test-secret-for-smoke';
  let url; global.fetch = async u => { url = u; return { ok: true, status: 200, json: async () => ({ user_uid: 'u-1' }) }; };
  const { issue } = require('../api/_session.js');
  const token = 'Bearer ' + issue({ uid: 'u-1', username: 'one' });
  const cancel = fresh('api/pi/cancel.js');
  // no session: refused, and Pi is never contacted
  let r = res(); await cancel({ method: 'POST', headers: {}, body: { paymentId: 'abcdef123' } }, r);
  assert.equal(r.c, 401); assert.equal(url, undefined);
  // the owner: cancelled through Pi
  r = res(); await cancel({ method: 'POST', headers: { authorization: token }, body: { paymentId: 'abcdef123' } }, r);
  assert.equal(r.c, 200); assert.ok(url.endsWith('/payments/abcdef123/cancel'));
  r = res(); await cancel({ method: 'POST', headers: { authorization: token }, body: { paymentId: '../x' } }, r); assert.equal(r.c, 400);
});

test('AI fails over to the next provider and never leaks listing ids', async () => {
  Object.assign(process.env, { GEMINI_API_KEY: 'a', GROQ_API_KEY: 'b' }); delete process.env.ANTHROPIC_API_KEY; let prompt = '';
  global.fetch = async (u, o) => {
    if (u.includes('generativelanguage')) return u.includes('/models?') ? { json: async () => ({ models: [] }) } : { json: async () => ({ error: { code: 429, message: 'quota' } }) };
    if (u.endsWith('/models')) return { json: async () => ({ data: [{ id: 'openai/gpt-oss-20b' }] }) };
    prompt = JSON.parse(o.body).messages[1].content; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'from groq' } }] }) };
  };
  // Issue 8: the AI cost caps fail closed, so the endpoint needs a database that answers the shared counter.
  const dbPath = require.resolve('../api/_db.js');
  const counts = new Map();
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: {
    configured: () => true,
    rest: async () => [],
    raw: async (text, values = []) => { const k = String(values[0]) + '|' + String(values[1]); const n = (counts.get(k) || 0) + 1; counts.set(k, n); return [{ n }]; }
  } };
  delete require.cache[require.resolve(path.join(root, 'api/_limit.js'))];
  const ai = fresh('api/ai.js'), r = res();
  await ai({ method: 'POST', headers: { 'x-forwarded-for': 't1' }, body: { q: 'hi', listingId: 2, history: [{ r: 'user', t: 'before' }] } }, r);
  assert.equal(r.body.via, 'groq'); assert.ok(!/"id"\s*:/.test(prompt)); assert.match(prompt, /Conversation so far:\nUser: before/);
});

test('sign-out, saved homes and sorting work', async () => {
  const w = page(), d = w.document, click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await wait(200);
  click(d.getElementById('login')); await wait(30); assert.equal(d.getElementById('login').textContent, '@tester');
  click(d.querySelector('[data-go=acct]')); click(d.getElementById('aOut'));
  assert.notEqual(d.getElementById('login').textContent, '@tester'); assert.equal(w.localStorage.getItem('fs-auth'), null);
  const sel = d.getElementById('sort'); sel.value = 'pa'; sel.dispatchEvent(new w.Event('change'));
  assert.match(d.querySelector('#grid .card .price').textContent, /90/);
  click(d.querySelector('.heart')); assert.ok(JSON.parse(w.localStorage.getItem('fs-fav')).length === 1);
});

test('"New chat" clears the conversation and its memory', async () => {
  const w = page(), d = w.document, calls = []; await wait(200);
  w.fetch = async (u, o) => { if (!u.includes('config')) calls.push(JSON.parse(o.body)); return { json: async () => ({ text: 'answer' }) }; };
  const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  d.getElementById('aq').value = 'one'; click(d.getElementById('send')); await wait(40);
  d.getElementById('aq').value = 'two'; click(d.getElementById('send')); await wait(40);
  assert.equal(calls[1].history.length, 2);
  click(d.getElementById('chatNew')); assert.equal(d.querySelectorAll('#log .m').length, 1);
  d.getElementById('aq').value = 'three'; click(d.getElementById('send')); await wait(40);
  assert.equal(calls[2].history.length, 0);
});

test('the list reads a page from the server and appends the next one from the cursor it was given', async () => {
  const base = { owner_uid: 'seller_1', posted_by: 'seller_1', company_uid: null, city: 'Cairo', type: 'apt', price_pi: 10,
    beds: 1, baths: 1, area: 50, description: '', amenities: [], photos: [], status: 'active', created_at: '2026-12-01T00:00:00Z' };
  const one = { ...base, id: '11111111-1111-4111-8111-111111111111', title: 'First Flat' };
  const two = { ...base, id: '22222222-2222-4222-8222-222222222222', title: 'Second Flat' };
  const urls = [];
  const w = page({}, '', async url => {
    urls.push(String(url));
    if (/\/api\/config/.test(url)) return { ok: true, json: async () => ({ db: true, show_samples: false, reserve_pi: 1, listing_fee_pi: 1 }) };
    if (/cursor=/.test(url)) return { ok: true, json: async () => ({ listings: [two], next: null }) };
    if (/\/api\/listings/.test(url)) return { ok: true, json: async () => ({ listings: [one], next: 'CURSOR-A' }) };
    return { ok: true, json: async () => ({}) };
  });
  await wait(400);
  const doc = w.document;
  assert.equal(doc.querySelectorAll('#grid .card').length, 1, 'the first page is on the page');
  const more = doc.querySelector('#more');
  assert.ok(more, 'a page with more behind it offers the next one');
  more.click();
  await wait(300);
  assert.equal(doc.querySelectorAll('#grid .card').length, 2, 'the second page is appended, not swapped in');
  assert.ok(urls.some(u => /cursor=CURSOR-A/.test(u)), 'the cursor the server handed back is what the next request sends');
  assert.equal(doc.querySelector('#more'), null, 'the last page offers nothing more');
  assert.ok(!urls.some(u => /offset|page=/.test(u)), 'paging never falls back to an offset');
});

test('a shared /listing/<uuid> link opens that listing on load, without asking for a hash', async () => {
  const id = '44444444-4444-4444-8444-444444444444';
  const row = { id, owner_uid: 'seller_1', posted_by: 'seller_1', company_uid: null, title: 'Riverbank Duplex', city: 'Cairo',
    type: 'apt', price_pi: 480, beds: 3, baths: 2, area: 140, description: 'Over the river.', amenities: [], photos: [],
    status: 'active', created_at: '2026-12-01T00:00:00Z' };
  const w = page({}, '', async url => {
    if (/\/api\/config/.test(url)) return { ok: true, json: async () => ({ db: true, show_samples: false, reserve_pi: 1, listing_fee_pi: 1 }) };
    if (/\/api\/listings\?id=/.test(url)) return { ok: true, json: async () => row };
    if (/\/api\/listings/.test(url)) return { ok: true, json: async () => ({ listings: [row], next: null }) };
    return { ok: true, json: async () => ({}) };
  }, '/listing/' + id);
  await wait(400);
  const d = w.document;
  assert.equal(w.location.pathname, '/listing/' + id, 'the shared address is kept');
  assert.match(w.location.hash, /#p/, 'the router is handed the listing through the hash');
  assert.ok(d.getElementById('pg').classList.contains('on'), 'the listing page is open');
  assert.match(d.getElementById('pg').textContent, /Riverbank Duplex/);
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
