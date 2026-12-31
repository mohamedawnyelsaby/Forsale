// The Pi policy, as a test that fails.
//
// Every rule here comes from Pi's own Mainnet Listing Requirements (docs/PI-POLICY-AUDIT.md records the sources
// and the line of code behind each one). A policy that is only written down in a document drifts; these checks
// run in `npm test`, so the day someone adds an outbound link, an email field, a dollar sign or a second login
// method, the suite says so.
//
// The checks are deliberately narrow. `<link>` tags for fonts and stylesheets are not links a person can follow,
// so they are not touched. `location.href` read as a value (a share link is built from it) is not a navigation,
// so only an assignment or an assign/replace call with a literal URL is a failure.
const test = require('node:test');
require('../api/_data.js').SETTINGS.reservations_open = true;   // the flows in this file need reservations open; the shipped default is closed
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const root = path.join(__dirname, '..');
// Issue 6 stage 1 moved the page's script to public/app.js. These checks are about what the interface contains, and
// the interface is now the page plus that script, so index.html is read with its script inlined - exactly what the
// browser runs. Every other page is read as it is.
const pageHtml = require('./helpers/page-html.js');
const pub = f => (f === 'index.html' ? pageHtml() : fs.readFileSync(path.join(root, 'public', f), 'utf8'));
const PAGES = ['index.html', 'terms.html', 'privacy.html'];

const dom = (file, { scripts = false } = {}) => {
  const html = pub(file).replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
  return new JSDOM(html, {
    url: 'https://x.test/', runScripts: scripts ? 'dangerously' : undefined, pretendToBeVisual: scripts,
    beforeParse(w) {
      if (!scripts) return;
      w.Element.prototype.scrollIntoView = () => {};
      w.Element.prototype.scrollTo = () => {};
      w.scrollTo = () => {};
      w.matchMedia = () => ({ matches: false });
      w.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' });
    }
  }).window;
};

// An href a person can follow off this site: an absolute URL or a protocol-relative one. `#section`, `/terms` and
// a bare relative path all stay inside the app.
const offOrigin = href => /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(href || ''));

test('no anchor in a public page points at another origin', () => {
  for (const file of PAGES) {
    const w = dom(file);
    const anchors = [...w.document.querySelectorAll('a[href]')];
    assert.ok(anchors.length > 0, file + ' has no anchors at all, which is suspicious in itself');
    for (const a of anchors) {
      const href = a.getAttribute('href');
      assert.ok(!offOrigin(href), `${file}: an anchor points off-origin (${href})`);
      assert.notEqual(String(a.getAttribute('target')).toLowerCase(), '_blank', `${file}: an anchor opens a new tab (${href})`);
    }
  }
});

test('nothing opens a new window or navigates off this origin', () => {
  const files = [...PAGES, ...fs.readdirSync(path.join(root, 'public')).filter(f => f.endsWith('.js'))];
  for (const file of files) {
    const src = pub(file);
    assert.doesNotMatch(src, /target\s*=\s*["']?_blank/i, file + ' opens a new tab');
    assert.doesNotMatch(src, /window\.open\s*\(/, file + ' calls window.open');
    assert.doesNotMatch(src, /location\.(?:href|assign|replace)\s*(?:=|\()\s*['"`]\s*(?:https?:)?\/\//i, file + ' navigates to a literal off-origin URL');
  }
});

test('Pi.authenticate asks for the username, payments and wallet scopes, and nothing else signs anyone in', () => {
  const src = pub('index.html');
  const calls = [...src.matchAll(/Pi\.authenticate\s*\(([^)]*)\)/g)].map(m => m[1]);
  assert.ok(calls.length > 0, 'the page never calls Pi.authenticate, so nobody can sign in');
  // The scope lists live in two named constants, and those lists are what is checked. wallet_address is required:
  // without the recipient's consent to it Pi answers an app-to-user refund with 401 missing_scope, and the refund it
  // will not resolve an address for is the one that pays a buyer back. The base pair is the fallback for a person
  // who declines the wallet prompt, so a refusal costs the app nothing but the refund it cannot send for them.
  const list = name => {
    const m = src.match(new RegExp('\\b' + name + '\\s*=\\s*(\\[[^\\]]*\\])'));
    assert.ok(m, 'the page has no ' + name + ' scope list');
    return m[1].replace(/\s+/g, '').replace(/"/g, "'");
  };
  assert.equal(list('SCOPES'), "['username','payments','wallet_address']", 'the scopes asked for first are not username, payments and wallet_address');
  assert.equal(list('SCOPES_BASE'), "['username','payments']", 'the fallback list is not exactly username and payments');
  for (const args of calls) {
    const arg = args.replace(/\s+/g, '').replace(/"/g, "'");
    assert.ok(/^(?:SCOPES|SCOPES_BASE)\s*,/.test(arg) || /^\['username','payments'(?:,'wallet_address')?\]\s*,/.test(arg),
      'Pi.authenticate is called with a scope list that is neither of the two the page names: ' + args);
  }
  // the only other way in is the preview fence, and that is checked against production below
  for (const file of PAGES) {
    assert.doesNotMatch(pub(file), /<input[^>]*\btype\s*=\s*["']?(?:email|tel)\b/i, file + ' asks for an email address or a phone number');
    assert.doesNotMatch(pub(file), /\btype\s*=\s*['"](?:email|tel)['"]/i, file + ' builds an email or phone field');
  }
});

// Currency words and symbols, other than Pi. `$` is left out of the code scan on purpose: in this project it is
// the alias for getElementById and the start of every template literal, so scanning source for it would report
// the whole file. It is scanned where it cannot be code: the visible text and the translation strings.
// The three-letter codes are matched in capitals only: "try" is an English verb, "SAR" is a currency.
const CODES = /\b(?:USD|EUR|GBP|EGP|SAR|AED|TRY|INR)\b/;
const WORDS = /\b(?:dollar|dollars|euro|euros|pound|pounds|fiat)\b/i;
const SYMBOLS = /[€£¥₹]/;
const ARABIC = /(جنيه|دولار|ريال|درهم|يورو)/;
const DOLLAR = /\$/;

const scan = (label, text, { dollar = false } = {}) => {
  const hit = [CODES.test(text) && 'a currency code', WORDS.test(text) && 'a currency word', SYMBOLS.test(text) && 'a currency symbol', ARABIC.test(text) && 'an Arabic currency word', dollar && DOLLAR.test(text) && 'a dollar sign'].filter(Boolean);
  assert.equal(hit.length, 0, label + ' mentions ' + hit.join(' and '));
};

test('no currency other than Pi appears in the interface, the terms, the privacy page, the OG meta or a payment memo', () => {
  // the visible text of every page: the markup only, never the scripts inside it
  for (const file of PAGES) {
    const w = dom(file);
    [...w.document.querySelectorAll('script, style, noscript')].forEach(e => e.remove());
    scan(file + ' (visible text)', w.document.body.textContent, { dollar: true });
  }

  // the translation table, which is where most of the interface's words actually live
  const w = dom('index.html', { scripts: true });
  const I = w.eval('I');
  for (const lang of Object.keys(I)) {
    for (const [key, value] of Object.entries(I[lang] || {})) scan(`index.html i18n ${lang}.${key}`, String(value), { dollar: true });
  }

  // the server-side strings a visitor can read: the share card, and the memo that shows in the payer's wallet.
  // Comments are stripped first: "this app never uses fiat" is a sentence about the rule, not a price.
  const noComments = src => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/[^\n]*/g, ' ');
  const serverFiles = ['api/_og.js', 'api/_pay.js', 'api/_data.js', 'api/pi/approve.js', 'api/pi/complete.js', 'api/pi/cancel.js'];
  for (const f of serverFiles) scan(f, noComments(fs.readFileSync(path.join(root, f), 'utf8')));
  // the memo the page sends with a payment is built in index.html beside the translation table
  const memo = pub('index.html').slice(pub('index.html').indexOf('const payMemo='));
  scan('the payment memo', memo.slice(0, memo.indexOf('\n')), { dollar: true });
});

test('the Marwan prompt is the only place allowed to name another currency, and it names them to forbid them', () => {
  // api/ai.js is excluded from the scan above because its system prompt lists the currencies the model must never
  // mention. That exclusion is one file, it is named here, and the reason is checked: the prompt forbids them.
  const src = fs.readFileSync(path.join(root, 'api/ai.js'), 'utf8');
  assert.match(src, /Never mention dollars, euros or any other currency/, 'api/ai.js no longer forbids other currencies, so the allowlist is stale');
});

test('user text is never turned into a link, and the places it is rendered escape it', () => {
  // The page and its one same-origin script: the owner console moved to public/admin.js so that nobody who is not an
  // admin downloads it, and the rule follows the rendering wherever it lives.
  const src = pub('index.html') + '\n' + pub('admin.js');
  // nothing in the page rewrites a URL inside text into an anchor: a listing description, a message or a report
  // note stays text, so nobody can make the app render a link that the app did not put there.
  assert.doesNotMatch(src, /linkify|autoLink/i, 'an auto-linker exists');
  assert.doesNotMatch(src, /replace\s*\(\s*\/[^/]*https\?[^/]*\/[a-z]*\s*,\s*['"`][^'"`]*<a/i, 'a URL in text is rewritten into an anchor');

  // the render sites that carry text a person typed, each one escaped. If someone drops an esc() here, the page
  // starts parsing markup a stranger wrote.
  const escaped = [
    ['a message body', /esc\(m\.body\)/],
    ['a listing title', /esc\(x\.t\[lang\]\)/],
    ['a listing description', /esc\(x\.desc\)/],
    ['a company name', /esc\([^)]*company_name/],
    ['a report note', /esc\([^)]*note/]
  ];
  for (const [what, re] of escaped) assert.match(src, re, what + ' is no longer escaped where it is rendered');
});

test('the map credit is text, and Leaflet cannot render a link of its own', () => {
  const src = pub('index.html');
  assert.match(src, /const TILE_ATTR='© OpenStreetMap contributors'/, 'the tile attribution is not the plain-text credit');
  assert.match(src, /setPrefix\(false\)/, "Leaflet's own attribution prefix, which is a link to leafletjs.com, is not switched off");
  assert.doesNotMatch(src, /openstreetmap\.org\/copyright/);
  const terms = pub('terms.html');
  assert.match(terms, /Map data[\s\S]{0,400}OpenStreetMap contributors/, 'the terms do not credit OpenStreetMap in English');
  assert.match(terms, /بيانات الخريطة[\s\S]{0,400}OpenStreetMap/, 'the terms do not credit OpenStreetMap in Arabic');
});

test('the demo sign-in is unreachable when this is a production deployment', async () => {
  const before = { ...process.env };
  process.env.SESSION_SECRET = 'test-secret-for-pi-policy';
  process.env.VERCEL_ENV = 'production';
  process.env.DATABASE_URL = 'postgres://example.invalid/db';
  try {
    const login = require('../api/login.js');
    assert.equal(login.demoEnabled(), false, 'the demo fence reports itself open in production');
    const res = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
    await login({ method: 'POST', url: '/api/login', body: { demo: 'seller' }, headers: {} }, res);
    assert.equal(res.c, 404, 'a demo sign-in answered something other than 404 in production');
    assert.ok(!/sessionToken/.test(JSON.stringify(res.body || {})), 'a demo sign-in handed out a session in production');
  } finally {
    process.env = before;
    delete require.cache[require.resolve('../api/login.js')];
  }
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
