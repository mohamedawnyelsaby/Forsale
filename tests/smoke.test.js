// Run with: npm install && npm test   (Node 20+, uses jsdom)
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM } = require('jsdom');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const fresh = m => { const p = path.join(root, m); delete require.cache[require.resolve(p)]; return require(p); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const res = () => { const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} }; return r; };

function page(store = {}, hash = '') {
  return new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/' + hash, beforeParse(w) {
    Object.entries(store).forEach(([k, v]) => w.localStorage.setItem(k, v));
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.fetch = async () => ({ ok: true, json: async () => ({ text: 'ok', sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } }) });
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
