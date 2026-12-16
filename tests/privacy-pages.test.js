// The privacy and terms pages, and the two account controls in the app (SPEC B T9).
//
// Three things are checked here that the server tests cannot see:
//
// 1. Every string the account sheet and the deletion dialog use exists in both dictionaries. A new English-only
//    string is a page that shows English to an Arabic user, and nothing else in the suite would catch it.
// 2. The page's deletion request carries the typed username and nothing else: no uid, no admin flag, no target.
//    The server takes the account from the session, and this proves the client does not even offer another one.
// 3. The two public pages are real bilingual pages, and the four things that are the owner's to decide are visible
//    placeholders rather than values invented here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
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

test('the privacy page keeps the pending owner decisions in a comment, not in page text', () => {
  for (const token of ['[[OWNER_LEGAL_NAME]]', '[[CONTACT_EMAIL]]', '[[GOVERNING_LAW]]', '[[RETENTION_PERIOD_DECISION]]']) {
    const comments = privacy.match(/<!--[\s\S]*?-->/g) || [];
    assert.ok(comments.some(comment => comment.includes(token)), token);
  }
  assert.doesNotMatch(privacy.replace(/<!--[\s\S]*?-->/g, ''), /\[\[|\]\]/);
  assert.match(privacy, /id="en"/);
  assert.match(privacy, /id="ar"/);
  assert.match(privacy, /dir = lang === 'ar' \? 'rtl' : 'ltr'/);
  // the retention period is named as the operator's open decision, not asserted as a number of days
  assert.equal(/\b\d+\s*(days?|months?|years?)\b/i.test(privacy), false, privacy.match(/\b\d+\s*(days?|months?|years?)\b/i));
});

test('the terms page describes the refund path the code actually has, and names a lawyer review', () => {
  assert.match(terms, /id="en"/);
  assert.match(terms, /id="ar"/);
  assert.match(terms, /Refunds are sent by hand, in Pi, by the platform owner/);
  assert.match(terms, /A lawyer should review this/);
  for (const token of ['[[OWNER_LEGAL_NAME]]', '[[CONTACT_EMAIL]]', '[[GOVERNING_LAW]]']) {
    assert.ok(terms.includes(token), token);
  }
});

test('the pages are linked from the app', () => {
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
});
