const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ai = require('../api/ai.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('a model answer never carries a field name to the page', () => {
  const out = ai.clean('The villa shows a price_per_m2_pi of 2.1 and a higher price_pi at 650 Pi.');
  assert.equal(/[_]/.test(out), false, out);
  assert.match(out, /price per m\u00b2 of 2\.1/);
  assert.match(out, /price at 650/);
});

test('a model answer never carries an Arabic-Indic digit to the page', () => {
  const out = ai.clean('\u0627\u0644\u0633\u0639\u0631 \u0666\u0665\u0660 \u0648\u0627\u0644\u0645\u0633\u0627\u062d\u0629 \u0663\u0661\u0660');
  assert.equal(/[\u0660-\u0669\u06f0-\u06f9]/.test(out), false, out);
  assert.match(out, /650/);
  assert.match(out, /310/);
});

test('the prompt names no column: every field handed to the model is a human label', () => {
  assert.equal(/[a-z]_[a-z]/i.test(ai.SYSTEM), false, ai.SYSTEM.match(/[a-z]_[a-z]+/i));
  const row = ai.toAi({ id: 7, title: 'A', city: 'B', type: 'apt', price_pi: 10, beds: 2, area: 40 });
  for (const k of Object.keys(row)) assert.equal(/_/.test(k), false, k);
  assert.deepEqual(row, { id: 7, name: 'A', city: 'B', kind: 'apartment', price: 10, bedrooms: 2, area: 40 });
});

test('the page uses one numeral rule: Western digits in Arabic too', () => {
  assert.equal(/toLocaleString\(lang==='ar'/.test(html), false);
  assert.equal(/toLocaleDateString\(lang==='ar'/.test(html), false);
  assert.match(html, /const fmt=n=>Number\(n\|\|0\)\.toLocaleString\('en-US'\)/);
});

test('the gallery counter and prices are direction-isolated', () => {
  assert.match(html, /class="cnt" id="cnt" dir="ltr"/);
  assert.match(html, /priceTag=x=>`<bdi dir="ltr">/);
  assert.match(html, /\.m,#take p\{unicode-bidi:plaintext/);
  assert.match(html, /const bdi=s=>s\.replace/);
});
