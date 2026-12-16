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
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const admin = fs.readFileSync(path.join(root, 'admin.js'), 'utf8');

test('A: the sell dialog scrolls, and its submit row stays at the bottom', () => {
  const rule = /dialog\{([^}]*)\}/.exec(html);
  assert.ok(rule, 'the dialog rule is there');
  assert.match(rule[1], /overflow-y:\s*auto/, 'the dialog scrolls: overflow:hidden made 1187px of form unreachable in an 806px box');
  assert.doesNotMatch(rule[1], /overflow:\s*hidden/, 'and it is not clipped');
  assert.match(rule[1], /max-height:\s*calc\(100dvh - 38px\)/, 'it takes the height the UA gives a modal, and no more');
  assert.match(html, /#sGo\{position:sticky;bottom:0/, 'the button that finishes the job is stuck to the bottom');
});

test('B: a toast raised inside a dialog is moved into it, so the top layer cannot hide it', () => {
  const fn = /const toast=m=>\{[\s\S]*?\};/.exec(html);
  assert.ok(fn, 'the toast function is there');
  assert.match(fn[0], /querySelector\('dialog\[open\]'\)/, 'it looks for the open dialog');
  assert.match(fn[0], /appendChild\(e\)/, 'and moves itself into it');
});

test('C: the dashboard and the console load with a loading text, not the AI advisor thinking', () => {
  for (const dict of ['en', 'ar']) {
    const re = new RegExp(dict + ":\\{[^}]*?loading:'([^']+)'");
    assert.ok(re.test(html), dict + ' has a loading key');
  }
  assert.match(html, /<p>\$\{T\('loading'\)\}<\/p>/, 'the dashboard uses it');
  assert.match(admin, /T\('loading'\)/, 'and so does the owner console');
  assert.doesNotMatch(admin, /T\('thinking'\)/, 'the console no longer says the advisor is thinking');
});

test('D: the sample-listings line hides once a real listing is on screen', () => {
  assert.match(html, /id="featp"/, 'the line has an id to hide');
  assert.match(html, /fp\.hidden=L\.some\(x=>x&&x\.db\)/, 'and the render hides it when the list holds a real listing');
});

test('F: sending a message is guarded against a double tap', () => {
  const fn = /msgSendEl\.onclick=async\(\)=>\{[\s\S]*?\n\};/.exec(html);
  assert.ok(fn, 'the send handler is there');
  assert.match(fn[0], /dataset\.busy==='1'/, 'it refuses while a send is in flight');
  assert.match(fn[0], /msgSendEl\.disabled=true/, 'and disables the button for the request');
});

test('N: the photo lightbox no longer covers the owner\'s health bar', () => {
  const lb = /#lb\{position:fixed;inset:0;z-index:(\d+)/.exec(html);
  const beacon = /#beacon \{[^}]*z-index:\s*(\d+)/.exec(fs.readFileSync(path.join(root, 'beacon.css'), 'utf8'));
  assert.ok(lb && beacon, 'both z-indexes are declared');
  assert.ok(Number(beacon[1]) > Number(lb[1]), 'the bar is above the lightbox: ' + beacon[1] + ' > ' + lb[1]);
});

test('E: a suspended seller keeps the reason on the dashboard, and is told who to write to', () => {
  const dash = /function renderDash\(\)\{[\s\S]*?\n\}/.exec(html);
  assert.ok(dash, 'the dashboard render is there');
  assert.doesNotMatch(dash[0], /el\.innerHTML=susBanner\(\)/, 'the banner is not painted before a render that replaces it');
  assert.match(dash[0], /renderSeller\(el,ls,rs\);[\s\S]*insertAdjacentHTML\('afterbegin',banner\)/, 'it goes in after the role render');
  assert.match(html, /CFG&&CFG\.contact\)/, 'the contact address is read from where CFG actually keeps it');
  assert.doesNotMatch(html, /CFG\.contact_email/, 'and not from a field CFG never sets');
});
