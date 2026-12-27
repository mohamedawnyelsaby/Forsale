// What sign-in asks for, and what a returning visitor's stored session does.
//
// The app needs the wallet_address scope: Pi will not resolve a person's wallet address without their consent, so an
// app-to-user refund for someone who never granted it is refused with 401 missing_scope and nothing is sent. These
// tests pin the three scopes, the fallback that keeps a refusal from locking anyone out, and the version key that
// makes a session stored before the scopes changed ask again once instead of restoring quietly.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const wait = ms => new Promise(r => setTimeout(r, ms));

function boot({ stored = {}, authenticate } = {}) {
  const seen = [], calls = [];
  const w = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/',
    beforeParse(w) {
      w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
      w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
      w.matchMedia = () => ({ matches: false }); w.confirm = () => true;
      for (const [k, v] of Object.entries(stored)) w.localStorage.setItem(k, v);
      w.fetch = async (u, o = {}) => {
        const url = new URL(u, 'https://x.test'), method = o.method || 'GET';
        calls.push({ path: url.pathname, method, body: o.body });
        const ok = d => ({ ok: true, status: 200, json: async () => d });
        if (url.pathname === '/api/login') return ok({ sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'sally' } });
        if (url.pathname === '/api/config') return ok({ db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, sandbox: true, prices: {} });
        if (url.pathname === '/api/listings') return ok({ listings: [] });
        if (url.pathname === '/api/my') return ok({ profile: { uid: 'u1', username: 'sally', account_role: 'buyer' }, listings: [], reservations: [] });
        return ok({});
      };
      w.Pi = {
        init() {},
        authenticate: async scopes => {
          seen.push([...scopes]);
          return authenticate ? authenticate(scopes) : { accessToken: 'pi-access-0123456789', user: { username: 'sally' } };
        },
        createPayment() {}
      };
    }
  }).window;
  return { w, d: w.document, seen, calls, click: el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })) };
}

test('sign-in asks for the wallet scope beside username and payments', async () => {
  const { d, seen, click } = boot();
  await wait(150);
  click(d.getElementById('login'));
  await wait(200);
  assert.deepEqual(seen[0], ['username', 'payments', 'wallet_address']);
  assert.equal(seen.length, 1, 'the wallet scope was granted, so nothing needed a second attempt');
  assert.equal(d.getElementById('login').textContent, '@sally');
});

test('a person who refuses the wallet prompt still signs in', async () => {
  const { d, seen, calls, click } = boot({
    authenticate: scopes => {
      if (scopes.includes('wallet_address')) throw new Error('the user declined the wallet permission');
      return { accessToken: 'pi-access-0123456789', user: { username: 'sally' } };
    }
  });
  await wait(150);
  click(d.getElementById('login'));
  await wait(250);
  assert.deepEqual(seen[0], ['username', 'payments', 'wallet_address'], 'the wallet scope is asked for first');
  assert.deepEqual(seen[1], ['username', 'payments'], 'and the refusal falls back to the scopes the app needs');
  assert.equal(d.getElementById('login').textContent, '@sally', 'the refusal did not lock them out');
  assert.ok(calls.some(c => c.path === '/api/login' && c.method === 'POST'), 'the session was exchanged');
});

test('a session stored before the scopes changed signs in once, visibly; a current one restores quietly', async () => {
  // before this change the page stored only 'fs-auth', so an older session has no version beside it: it is asked
  // again, and it happens where the person can see the prompt
  const older = boot({ stored: { 'fs-auth': '1' } });
  await wait(300);
  assert.equal(older.d.getElementById('toast').textContent, '@sally', 'the stored session signed in visibly');
  const version = older.w.eval('SCOPE_V');
  assert.ok(version, 'the page names a scope version');
  assert.equal(older.w.localStorage.getItem('fs-auth-v'), version, 'and stores it with the signed-in flag');
  assert.deepEqual(older.seen[0], ['username', 'payments', 'wallet_address']);

  // the next load carries the version, so it restores without a word - and still asks for the same three scopes
  const current = boot({ stored: { 'fs-auth': '1', 'fs-auth-v': version } });
  await wait(300);
  assert.equal(current.d.getElementById('toast').textContent, '', 'the restore was quiet');
  assert.equal(current.d.getElementById('login').textContent, '@sally');
  assert.deepEqual(current.seen[0], ['username', 'payments', 'wallet_address']);
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
