// Issue 6 stage 2: the enforcement flag, and the two policies it chooses between.
//
// The middleware cannot be executed here - it runs in Vercel's edge runtime - so this test does what it can without
// pretending: it reads the file and holds it to the header the project sends today, to the flag's default, and to the
// directives that must survive enforcement. The behavioural proof of the flag is the harness run with the variable
// unset and set, which prints the header it served in both states.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'middleware.js'), 'utf8');
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

const policy = name => {
  const m = new RegExp(`const ${name} = "([^"]+)";`).exec(src);
  assert.ok(m, `${name} is declared in middleware.js`);
  return m[1];
};

test('the middleware is the project\'s only one, and it is configured for every path', () => {
  const files = fs.readdirSync(root).filter(f => /^middleware\.(js|ts|mjs)$/.test(f));
  assert.deepEqual(files, ['middleware.js'], 'exactly one middleware file: Hobby allows one');
  assert.match(src, /export const config = \{ matcher: '\/\(\.\*\)' \}/, 'it runs on every path');
});

test('the report-only policy it sends is the one vercel.json sends today', () => {
  const block = vercel.headers.find(h => h.source === '/(.*)');
  const sent = block.headers.find(h => h.key === 'Content-Security-Policy-Report-Only').value;
  assert.equal(policy('REPORT_ONLY'), sent, 'the two cannot drift apart');
});

test('enforcement keeps every directive the page needs, and adds no unsafe-inline to scripts', () => {
  const enforcing = policy('ENFORCING');
  assert.doesNotMatch(enforcing, /script-src[^;]*'unsafe-inline'/, 'script-src does not allow inline scripts');
  assert.match(enforcing, /script-src 'self' https:\/\/sdk\.minepi\.com/, 'the Pi SDK is allowed, it is required');
  assert.match(enforcing, /frame-ancestors[^;]*socialchain\.app/, 'Pi Browser embeds the app');
  assert.match(enforcing, /frame-ancestors[^;]*\*\.minepi\.com/, 'and so does the Pi platform');
  assert.match(enforcing, /connect-src[^;]*https:\/\/api\.minepi\.com/, 'payments still reach Pi');
  assert.match(enforcing, /img-src[^;]*tile\.openstreetmap\.org/, 'the map tiles still load');
  assert.match(enforcing, /style-src[^;]*'unsafe-inline'/, 'style attributes are still allowed: that is not this stage');
});

test('the flag defaults to report-only, and only one word turns it on', () => {
  assert.match(src, /process\.env\.CSP_ENFORCE/, 'the flag is an environment variable, so it needs no deploy');
  assert.match(src, /const ON = \/\^\(1\|true\|on\|yes\)\$\/i;/, 'the words that turn it on are named');
  assert.match(src, /const enforce = ON\.test\(String\(process\.env\.CSP_ENFORCE \|\| ''\)\.trim\(\)\)/, 'unset is off');
  assert.match(src, /headers\.set\('Content-Security-Policy-Report-Only', REPORT_ONLY\)/, 'report-only is always sent');
  assert.match(src, /if \(enforce\) headers\.set\('Content-Security-Policy', ENFORCING\)/, 'enforcement is the only conditional');
});
