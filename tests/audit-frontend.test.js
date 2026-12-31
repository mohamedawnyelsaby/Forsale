// The frontend batch's blockers, as checks that fail on the page before the fix.
//
// A seller could not publish anything at all: the dialog capped its height and clipped its overflow, so the button that
// pays and publishes sat below an unreachable edge. And every message raised inside a dialog was invisible, because a
// modal dialog is in the top layer and the toast was a z-index in the body underneath it. jsdom has no layout, so the
// scroll assertion is made against the CSS that governs it; the screenshots in the report are the visual proof.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'public');
const html = require('./helpers/page-html.js')();
const admin = fs.readFileSync(path.join(root, 'admin.js'), 'utf8');
// Issue 6 stage 1 moved the page's script out of index.html into public/app.js. Every assertion below is unchanged;
// what changed is the haystack, which is now the page plus its script.
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const page = html + '\n' + app;

test('A: the sell dialog scrolls, and its submit row stays at the bottom', () => {
  const rule = /dialog\{([^}]*)\}/.exec(page);
  assert.ok(rule, 'the dialog rule is there');
  assert.match(rule[1], /overflow-y:\s*auto/, 'the dialog scrolls: overflow:hidden made 1187px of form unreachable in an 806px box');
  assert.doesNotMatch(rule[1], /overflow:\s*hidden/, 'and it is not clipped');
  assert.match(rule[1], /max-height:\s*calc\(100dvh - 38px\)/, 'it takes the height the UA gives a modal, and no more');
  assert.match(page, /#sGo\{position:sticky;bottom:0/, 'the button that finishes the job is stuck to the bottom');
});

test('B: a toast raised inside a dialog is moved into it, so the top layer cannot hide it', () => {
  const fn = /const toast=\(?[^)]*\)?=>\{[\s\S]*?\};/.exec(page);
  assert.ok(fn, 'the toast function is there');
  assert.match(fn[0], /querySelector\('dialog\[open\]'\)/, 'it looks for the open dialog');
  assert.match(fn[0], /appendChild\(e\)/, 'and moves itself into it');
});

test('C: the dashboard and the console load with a loading text, not the AI advisor thinking', () => {
  for (const dict of ['en', 'ar']) {
    const re = new RegExp(dict + ":\\{[^}]*?loading:'([^']+)'");
    assert.ok(re.test(page), dict + ' has a loading key');
  }
  assert.match(page, /<p>\$\{T\('loading'\)\}<\/p>/, 'the dashboard uses it');
  assert.match(admin, /T\('loading'\)/, 'and so does the owner console');
  assert.doesNotMatch(admin, /T\('thinking'\)/, 'the console no longer says the advisor is thinking');
});

test('D: the sample-listings line hides once a real listing is on screen', () => {
  assert.match(page, /id="featp"/, 'the line has an id to hide');
  assert.match(page, /fp\.hidden=!CFG\.samples\|\|L\.some\(x=>x&&x\.db\)/, 'and the render hides it when the list holds a real listing');
});

test('F: sending a message is guarded against a double tap', () => {
  const fn = /msgSendEl\.onclick=async\(\)=>\{[\s\S]*?\n\};/.exec(page);
  assert.ok(fn, 'the send handler is there');
  assert.match(fn[0], /dataset\.busy==='1'/, 'it refuses while a send is in flight');
  assert.match(fn[0], /msgSendEl\.disabled=true/, 'and disables the button for the request');
});

test('N: the photo lightbox no longer covers the owner\'s health bar', () => {
  const lb = /#lb\{position:fixed;inset:0;z-index:(\d+)/.exec(page);
  const beacon = /#beacon \{[^}]*z-index:\s*(\d+)/.exec(fs.readFileSync(path.join(root, 'beacon.css'), 'utf8'));
  assert.ok(lb && beacon, 'both z-indexes are declared');
  assert.ok(Number(beacon[1]) > Number(lb[1]), 'the bar is above the lightbox: ' + beacon[1] + ' > ' + lb[1]);
});

test('E: a suspended seller keeps the reason on the dashboard, and is told who to write to', () => {
  const dash = /function renderDash\(\)\{[\s\S]*?\n\}/.exec(page);
  assert.ok(dash, 'the dashboard render is there');
  assert.doesNotMatch(dash[0], /el\.innerHTML=susBanner\(\)/, 'the banner is not painted before a render that replaces it');
  assert.match(dash[0], /renderSeller\(el,ls,rs\);[\s\S]*insertAdjacentHTML\('afterbegin',banner\)/, 'it goes in after the role render');
  assert.match(page, /CFG&&CFG\.contact\)/, 'the contact address is read from where CFG actually keeps it');
  assert.doesNotMatch(page, /CFG\.contact_email/, 'and not from a field CFG never sets');
});

test('G: the full-screen panels hold focus, and Escape closes them', () => {
  assert.match(page, /function overlayOpen\(\)/, 'there is one notion of "which panel is open"');
  assert.match(page, /el\.inert=!!ov/, 'everything else on the page is inert while a panel is open');
  assert.match(page, /e\.key==='Escape'[\s\S]{0,400}\$\('pgBack'\)/, 'Escape closes the property page through its own back control, so the URL does not stay on a listing that is no longer shown');
  assert.match(page, /e\.key!=='Tab'\)return/, 'and Tab is the only other key it handles');
  assert.match(page, /new MutationObserver\(syncOverlay\)/, 'the router can keep driving the panels: the observer notices');
  assert.match(page, /addEventListener\('keydown',overlayKeys,true\)/, 'captured before the page sees it');
});

test('J: a photo that will not load falls back instead of leaving a blank slide', () => {
  assert.match(page, /function imgFail\(el\)/, 'there is a fallback');
  // Issue 6 stage 1 removed the inline onerror attributes: a script-src without 'unsafe-inline' blocks them. The
  // fallback is the same function, reached from one capture-phase listener instead of from the markup, so the intent
  // of this test - a photo that will not load falls back rather than leaving a blank slide - is unchanged.
  assert.match(page, /addEventListener\('error'/, 'one listener catches a photo that will not load');
  assert.doesNotMatch(page, /onerror="/, 'and no inline handler is left for the policy to block');
  assert.match(page, /data-cov="\$\{i\}"/, 'the sell-form strip still marks its cover photo');
  assert.match(page, /\.phfallback\{/, 'with a style of its own');
});

test('I: a share that fails shows the link instead of doing nothing', () => {
  assert.match(page, /function showLink\(u\)/, 'there is a dialog for it');
  // a long URL was clipped at the end of a one-line field: it wraps now, and reads left to right inside an RTL page
  assert.match(page, /<textarea id="linkIn" readonly rows="2" dir="ltr"[^>]*word-break:break-all/, 'the link wraps instead of being cut off');
  assert.doesNotMatch(page, /<input id="linkIn"/, 'and it is no longer a single-line field');
  assert.match(page, /catch\(e\)\{showLink\(u\)\}/, 'and the share failure path reaches it');
  assert.doesNotMatch(page, /navigator\.clipboard\.writeText\(u\);toast\(T\('copied'\)\)\}catch\(e\)\{\}\}/, 'the empty catch is gone');
});

test('H: the reserved badge is not on the side of the save heart', () => {
  assert.doesNotMatch(page, /inset-inline-start:auto;inset-inline-end:12px/, 'the reserved badge no longer sits where the heart is');
  assert.match(page, /x\.status==='reserved'\?`<span class="badge" style="top:14px">/, 'it sits on the start side');
});

test('K: the dashboard title is readable at 390', () => {
  // Scoped by id on purpose: the base .pgbar b rule comes later in the sheet, so a bare .pgbar b inside the media query
  // lost the cascade and the title stayed nowrap. The browser check is what caught it; this is what keeps it caught.
  assert.match(page, /@media\(max-width:430px\)[\s\S]*?#dash \.pgbar b[^}]*font-size:14px;white-space:normal/, 'it wraps instead of ellipsising to "Seller ..."');
  const base = page.indexOf('.pgbar b{flex:1;overflow:hidden');
  const media = page.indexOf('#dash .pgbar b,');
  assert.ok(base >= 0 && media >= 0, 'both rules are present');
  assert.ok(media < base, 'and the narrow-screen rule wins by specificity, not by position');
});

test('L: the photo-remove control is at least 32px', () => {
  const rule = /\.pth button\{([^}]*)\}/.exec(page);
  assert.ok(rule, 'the rule is there');
  const w = Number(/width:(\d+)px/.exec(rule[1])[1]), h = Number(/height:(\d+)px/.exec(rule[1])[1]);
  assert.ok(w >= 32 && h >= 32, 'the only control that deletes a photo is ' + w + 'x' + h);
});

test('O: deleting a saved search asks twice', () => {
  assert.match(page, /del\.dataset\.armed!=='1'/, 'the first tap arms it');
  assert.match(page, /delete del\.dataset\.armed;/, 'the second one deletes');
});
