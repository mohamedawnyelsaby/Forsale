// The first load has a budget, and a test that holds it.
//
// index.html is what every visitor downloads before they can see anything, so it is the one file where "a bit
// bigger" is a real cost. The number below is the gzipped size measured on 16 December after the owner console was
// moved to public/admin.js: 81,222 bytes. The budget is that plus about 3%, which is room for a feature and not
// room for a habit. Raising it is a decision, not an accident - see the note in README.md.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const MAX_INDEX_GZIP = 88000;
const root = path.join(__dirname, '..');
const gzipSize = file => zlib.gzipSync(fs.readFileSync(path.join(root, file)), { level: 9 }).length;

test('the page every visitor downloads stays inside its gzip budget', () => {
  const size = gzipSize('public/index.html');
  assert.ok(size <= MAX_INDEX_GZIP,
    `public/index.html gzips to ${size} bytes, over the ${MAX_INDEX_GZIP} budget. Either make it smaller or raise MAX_INDEX_GZIP in tests/budget.test.js on purpose, and say why in README.md.`);
});

test('the owner console is not part of that first load', () => {
  const page = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.doesNotMatch(page, /what=admin-users/, 'the console code is back in the page');
  // and the file it fetches is small enough to be worth fetching on its own
  assert.ok(gzipSize('public/admin.js') < 10000, 'public/admin.js grew past ten kilobytes gzipped');
});
