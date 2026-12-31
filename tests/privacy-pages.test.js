// The privacy and terms pages, and the two account controls in the app (SPEC B T9).
//
// Three things are checked here that the server tests cannot see:
//
// 1. Every string the account sheet and the deletion dialog use exists in both dictionaries. A new English-only
//    string is a page that shows English to an Arabic user, and nothing else in the suite would catch it.
// 2. The page's deletion request carries the typed username and nothing else: no uid, no admin flag, no target.
//    The server takes the account from the session, and this proves the client does not even offer another one.
// 3. The two public pages are real bilingual pages, and the four things that are the owner's to decide - the legal
//    name, the contact address, the governing law and the retention period - are the values he gave, stated in both
//    languages rather than left as tokens or invented here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
// Issue 6 stage 1 moved the page's script, and its dictionaries, to public/app.js: the page is read with the script
// inlined so these checks see the same strings the browser does.
const html = require('./helpers/page-html.js')();
const privacy = fs.readFileSync(path.join(root, 'public', 'privacy.html'), 'utf8');
const terms = fs.readFileSync(path.join(root, 'public', 'terms.html'), 'utf8');

// Read one object literal out of the page by matching its braces, so a comma inside a translated sentence cannot
// split it and a quote inside a value cannot end it early.
function objectAfter(src, marker) {
  const at = src.indexOf(marker);
  assert.notEqual(at, -1, `missing ${marker}`);
  let i = src.indexOf('{', at), depth = 0, quote = null;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (quote) {
      if (c === '\\') j++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return src.slice(i, j + 1);
    }
  }
  throw new Error(`unterminated object after ${marker}`);
}

const dict = marker => new Function('return (' + objectAfter(html, marker) + ')')();
const en = dict('en:{');
const ar = dict('ar:{');

test('every string in the account sheet and the deletion dialog exists in Arabic too', () => {
  const keys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(ar).sort(), keys);
  const added = ['expBtn', 'expOk', 'expErr', 'delBtn', 'delTitle', 'delSub', 'delL1', 'delL2', 'delL3', 'delPh',
    'delGo', 'delNeed', 'delBlocked', 'delFail', 'delOk', 'delBusy', 'cancelB'];
  for (const k of added) {
    assert.equal(typeof en[k], 'string', k);
    assert.ok(en[k].length > 0, k);
    assert.equal(typeof ar[k], 'string', k);
    assert.ok(ar[k].length > 0, k);
    assert.notEqual(ar[k], en[k], `${k} was not translated`);
    assert.equal(/[A-Za-z]{4}/.test(ar[k]), false, `${k} still reads as English: ${ar[k]}`);
  }
});

test('the deletion request carries the typed username and no other account', () => {
  const at = html.indexOf("action:'delete-account'");
  assert.notEqual(at, -1);
  const call = html.slice(at, html.indexOf('}', at) + 1);
  assert.match(call, /confirm:typed/);
  assert.equal(/uid|username:|admin|target/i.test(call), false, call);
});

test('deletion asks the person to type their own username, and blocks the button until it matches', () => {
  assert.match(html, /id="deld"/);
  assert.match(html, /id="delIn"/);
  assert.match(html, /typed!==want/);
  assert.match(html, /const want=String\(\(user&&user\.username\)\|\|''\)/);
});

test('a refusal from the server is shown as a reason, not as a silent failure', () => {
  assert.match(html, /e\.status===409\?T\('delBlocked'\)/);
  assert.match(html, /e\.status===400\?T\('delNeed'\)/);
});

test('the account sheet offers the export and the deletion, both only for a signed-in account', () => {
  assert.match(html, /id="aExport"/);
  assert.match(html, /id="aDelete"/);
  assert.match(html, /api\/my\?what=export/);
});

// Occurrences, so "in both languages" is a check rather than a hope. Each value appears once in the English section
// and once in the Arabic one.
const count = (src, needle) => src.split(needle).length - 1;
const OWNER = 'Mohamed Awny Elsaby';
const EMAIL = 'mohamed.awny.00000@gmail.com';

test('the privacy page states the legal name, contact address, governing law and retention period in both languages', () => {
  // The owner confirmed all four on 21 December 2026. A token on a page a visitor reads tells them nothing, and a
  // value in one language only is the same defect as an untranslated string.
  assert.doesNotMatch(privacy, /\[\[|\]\]/);
  assert.equal(count(privacy, OWNER), 2, 'the legal name, once per language');
  assert.equal(count(privacy, EMAIL), 2, 'the contact address, once per language');
  assert.match(privacy, /governed by the law of Egypt/);
  assert.match(privacy, /وتخضع هذه السياسة لقانون مصر/);
  // the retention period is a period in both languages, not a sentence saying it is undecided
  assert.match(privacy, /24 months from the account's last activity/);
  assert.match(privacy, /24 شهرًا من آخر نشاط على الحساب/);
  assert.doesNotMatch(privacy, /not yet (specified|published)/);
  assert.match(privacy, /id="en"/);
  assert.match(privacy, /id="ar"/);
  assert.match(privacy, /dir = lang === 'ar' \? 'rtl' : 'ltr'/);
});

test('the terms page names the operator, the contact address and the governing law in both languages, and still asks for a lawyer', () => {
  assert.doesNotMatch(terms, /\[\[|\]\]/);
  assert.equal(count(terms, OWNER), 2, 'the operator, once per language');
  assert.equal(count(terms, EMAIL), 2, 'the contact address, once per language');
  assert.match(terms, /These terms are governed by the law of Egypt/);
  assert.match(terms, /تخضع هذه الشروط لقانون مصر/);
  assert.match(terms, /id="en"/);
  assert.match(terms, /id="ar"/);
  // the wording still follows the code, not a lawyer's draft, and the review is still asked for
  assert.match(terms, /Refunds are sent by hand, in Pi, by the platform owner/);
  assert.match(terms, /A lawyer should review this/);
});

test('the pages are linked from the app', () => {
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
});
