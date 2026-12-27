// The audit found one English string left in the Arabic interface ("Built on Pi Network" in the footer) and two
// links rendering in the browser's default blue because nothing set their colour. This test is the guard against
// the first one coming back: after switching to Arabic, the page's own chrome must not contain a run of Latin
// letters, except the handful of names that are Latin by design.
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
const BRANDS = new Set(['Forsale', 'F', 'Pi', 'AI', 'Marwan', 'EN', 'AR', 'm', 'OK', 'v2.0', 'FForsale']);  // 'F' is the logo mark and it touches the wordmark, so they match as one run

function boot() {
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false });
    w.fetch = async u => { const ok = d => ({ ok: true, status: 200, json: async () => d }); const p = String(u);
      if (p.includes('/api/config')) return ok({ db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, sandbox: true, prices: {} });
      if (p.includes('/api/listings')) return ok({ listings: [] });
      return ok({}); };
  } }).window;
  return { w, d: w.document };
}

const latinWords = text => (text.match(/[A-Za-z][A-Za-z.'-]*/g) || []).filter(x => !BRANDS.has(x));

test('the footer says "Built on Pi Network" in Arabic, not in English', async () => {
  const { d } = boot(); await wait(300);
  d.getElementById('lang').dispatchEvent(new d.defaultView.MouseEvent('click', { bubbles: true }));
  await wait(200);
  const footer = d.querySelector('footer').textContent;
  assert.match(footer, /مبني على شبكة Pi/);
  assert.deepEqual(latinWords(footer), [], 'footer still has English words in Arabic: ' + latinWords(footer).join(', '));
});

test('the footer and the account sheet links take the surrounding colour, not the browser default', async () => {
  const { d } = boot(); await wait(200);
  const links = [...d.querySelectorAll('footer a, #acc a')];
  assert.ok(links.length >= 2);
  for (const a of links) assert.match(a.getAttribute('style') || '', /color:\s*inherit/, a.getAttribute('href') + ' has no colour of its own');
});

test('every data-i key in the page exists in both languages', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const keys = [...new Set([...src.matchAll(/data-i="([a-zA-Z0-9_]+)"/g)].map(m => m[1]))];
  assert.ok(keys.length > 30, 'expected many data-i keys, found ' + keys.length);
  const en = src.slice(src.indexOf('en:{'), src.indexOf('ar:{'));
  const ar = src.slice(src.indexOf('ar:{'), src.indexOf('ar:{') + 40000);
  for (const k of keys) {
    assert.ok(new RegExp('(^|[,{])' + k + ':').test(en), 'missing in en: ' + k);
    assert.ok(new RegExp('(^|[,{])' + k + ':').test(ar), 'missing in ar: ' + k);
  }
});

test('every funnel event the server can store has a label in both languages', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const events = fs.readFileSync(path.join(__dirname, '../api/_events.js'), 'utf8');
  const names = (events.match(/const NAMES = \[([^\]]+)\]/) || [])[1];
  assert.ok(names, 'the allowlist is readable');
  const list = names.split(',').map(x => x.trim().replace(/^'|'$/g, '')).filter(Boolean);
  assert.ok(list.length >= 8);
  const en = src.slice(src.indexOf('en:{'), src.indexOf('ar:{'));
  const ar = src.slice(src.indexOf('ar:{'), src.indexOf('ar:{') + 40000);
  for (const n of list) {
    assert.ok(new RegExp('ev_' + n + ':').test(en), 'missing English label for ' + n);
    assert.ok(new RegExp('ev_' + n + ':').test(ar), 'missing Arabic label for ' + n);
  }
});

test('the budget options say "up to" in words, because a mirrored comparator inverts the meaning', async () => {
  const { d } = boot(); await wait(300);
  const opts = [...d.querySelectorAll('#p option')].map(o => o.textContent.trim());
  assert.equal(opts.length, 4);
  assert.ok(!opts.some(t => t.includes('\u2264')), 'no option may carry a mirrored comparator: ' + opts.join(' | '));
  d.getElementById('lang').dispatchEvent(new d.defaultView.MouseEvent('click', { bubbles: true }));
  await wait(250);
  const ar = [...d.querySelectorAll('#p option')].map(o => o.textContent.trim());
  assert.deepEqual(ar.slice(1), ['حتى 150 π', 'حتى 300 π', 'حتى 800 π']);
  assert.ok(!ar.some(t => /[≤≥<>]/.test(t)), 'no comparator of any kind in the Arabic options: ' + ar.join(' | '));
});

test('the saved-search toast has its own key, so it does not show the section header', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const en = src.slice(src.indexOf('en:{'), src.indexOf('ar:{'));
  const ar = src.slice(src.indexOf('ar:{'), src.indexOf('ar:{') + 40000);
  for (const dict of [en, ar]) {
    assert.equal((dict.match(/(?:^|[,{])savedSearch:'/g) || []).length, 1, 'savedSearch must be defined once');
    assert.equal((dict.match(/(?:^|[,{])savedSearchOk:'/g) || []).length, 1, 'savedSearchOk must exist');
  }
  assert.match(src, /toast\(r&&r\.saved\?T\('savedSearchOk'\):T\('savedSearchAgain'\)\)/);
});

test('the Pi memo follows the page language, because the payer reads it in their own wallet', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(src, /const payMemo=\(kind,extra\)=>lang==='ar'/, 'the memo must be language-aware');
  assert.equal(src.includes("pay(CFG.fee,'Listing fee'"), false, 'no fee payment may send an English memo regardless of language');
  assert.match(src, /pay\(CFG\.reserve,payMemo\('reserve',x\.t\[lang\]\|\|x\.t\.en\)/, 'the reservation memo carries the title in the page language');
});

test('the Arabic calls connecting a wallet connecting, not calling', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const ar = src.slice(src.indexOf('ar:{'), src.indexOf('ar:{') + 40000);
  assert.equal(/login:'اتصل/.test(ar), false, 'the primary button must not say "get in touch"');
  assert.match(ar, /login:'اربط/);
  assert.match(ar, /msgClosed:'[^']*انتهى الحجز/, 'الحجز is masculine');
});

test('every hardcoded aria-label is translated, and the deletion text names the marker the server really writes', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const literals = [...new Set([...src.matchAll(/aria-label="([^"$]+)"/g)].map(m => m[1]))];
  for (const l of literals) {
    const near = src.slice(src.indexOf('aria-label="' + l + '"'), src.indexOf('aria-label="' + l + '"') + 120);
    assert.match(near, /data-al="/, 'aria-label "' + l + '" has no translation key');
  }
  const server = fs.readFileSync(path.join(__dirname, '../api/_my_privacy.js'), 'utf8');
  const marker = (server.match(/const TOMBSTONE = '([^']+)'/) || [])[1];
  assert.ok(marker, 'the server names its tombstone');
  const ar = src.slice(src.indexOf('ar:{'), src.indexOf('ar:{') + 40000);
  // The Arabic value cannot quote the marker itself: a repo test forbids English words in an Arabic string, and
  // weakening that test to fit a sentence would be the wrong trade. So the Arabic describes the marker precisely
  // instead: a fixed deletion marker in square brackets, the same one the other party sees.
  assert.match(ar, /delL3:'[^']*علامة حذف ثابتة بين قوسين معقوفين/);
  assert.equal(/[A-Za-z]{4,}/.test((ar.match(/delL3:'([^']*)'/) || [])[1] || ''), false);
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
