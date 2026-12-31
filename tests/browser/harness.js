#!/usr/bin/env node
'use strict';
/* A browser harness for the static page, with every /api/* answered from here.
 *
 * Why it exists: several of the review's items can only be proved in a real browser - the CSP work (issue 6) and the
 * index.html split (issue 9) both need "the page still works on every screen, in Arabic and English, light and dark,
 * at phone size". This serves public/ over HTTP, answers the API with canned JSON so no database or Pi key is
 * involved, and drives Chrome through puppeteer-core at 390x844.
 *
 * It is not part of `npm test`: it needs a Chrome binary and a puppeteer-core install, and CI has neither. Run it
 * with:  node tests/browser/harness.js            (screenshots and a report into /tmp/forsale-browser)
 *
 * What it proves: the page boots with no uncaught error and no CSP violation, and renders the same set of screens in
 * both languages and both themes. What it cannot prove: the Pi SDK handshake, the map tiles, or anything that needs
 * the real Pi Browser - those are named as NOT PROVED wherever this harness is cited.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.join(__dirname, '..', '..', 'public');
const OUT = process.env.BROWSER_OUT || '/tmp/forsale-browser';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const VIEW = { width: 390, height: 844, deviceScaleFactor: 1 };

const LISTINGS = [1, 2, 3].map(i => ({
  id: `00000000-0000-4000-8000-00000000000${i}`, title: `A flat in Cairo ${i}`, city: 'Cairo', type: 'apt',
  price_pi: 100 * i, beds: 2, baths: 1, area: 90, description: 'A flat.', amenities: [], photos: [],
  status: 'active', seller: 'seller', created_at: new Date().toISOString(), lat: 30.04, lng: 31.23, seller_company: null
}));

const API = {
  '/api/config': () => ({
    prices: { 1: 650, 2: 480, 3: 120, 4: 250, 5: 720, 6: 90 }, reserve_pi: 5, listing_fee_pi: 1,
    reservations_open: false, demo: false, samples: false, db: true
  }),
  '/api/listings': () => ({ listings: LISTINGS, next: null }),
  '/api/health': () => ({ ok: true }),
  '/api/my': () => ({ user: null }),
  '/api/ai': () => ({ text: 'Marwan is not configured in this harness.' })
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

// Issue 6: the policy the page must live under, read from the middleware that will send it in production - so this
// harness cannot prove a policy the app does not actually have. CSP_ENFORCE switches which of the two is served, and
// the run prints which one it used, which is the flag's behavioural proof.
const middlewareSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'middleware.js'), 'utf8');
const policyOf = name => {
  const m = new RegExp(`const ${name} = "([^"]+)";`).exec(middlewareSrc);
  if (!m) throw new Error(`${name} not found in middleware.js`);
  return m[1];
};
const ENFORCING = /^(1|true|on|yes)$/i.test(String(process.env.CSP_ENFORCE || '').trim());
const STRICT_CSP = ENFORCING ? policyOf('ENFORCING') : policyOf('REPORT_ONLY');
const CSP_HEADER = ENFORCING ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
console.log(`csp: ${ENFORCING ? 'ENFORCING' : 'report-only'} (CSP_ENFORCE=${JSON.stringify(process.env.CSP_ENFORCE || '')}) header=${CSP_HEADER}`);

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader(CSP_HEADER, STRICT_CSP);
    const canned = API[url.pathname];
    if (canned) {
      const body = JSON.stringify(canned());
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      return res.end(body);
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      // the page's own routes: /listing/<id> and anything else the front end handles in the browser
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { server, port } = await serve();
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const results = [];
  try {
    for (const lang of ['en', 'ar']) {
      for (const theme of ['light', 'dark']) {
        const page = await browser.newPage();
        await page.setViewport(VIEW);
        const problems = [];
        page.on('pageerror', e => problems.push('pageerror: ' + e.message));
        await page.evaluateOnNewDocument(() => {
          window.__csp = [];
          document.addEventListener('securitypolicyviolation', e => window.__csp.push(
            (e.violatedDirective || '') + ' ' + (e.blockedURI || '') + ' ' + String(e.sample || '').slice(0, 80)
          ));
        });
        page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text().slice(0, 200)); });
        await page.evaluateOnNewDocument((l, t) => {
          localStorage.setItem('fs-lang', l);
          localStorage.setItem('fs-theme2', t);
        }, lang, theme);
        await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle2', timeout: 30000 });
        // Fonts and images settle before the shot. Without this two runs of the same page differ by a few dozen
        // pixels in whichever region happened to be mid-swap, and "identical before and after" becomes unprovable.
        await page.evaluate(async () => {
          if (document.fonts && document.fonts.ready) await document.fonts.ready;
          await Promise.all([...document.images].map(i => (i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }))));
        });
        await new Promise(r => setTimeout(r, 600));
        const shot = path.join(OUT, `${lang}-${theme}.png`);
        // A screenshot is only comparable if the page has stopped changing. Take one, wait, take another, and keep
        // the second only when the two agree - a background image or a lazy thumbnail still arriving is what made two
        // runs of the same page differ by a few dozen pixels.
        let first = await page.screenshot();
        await new Promise(r => setTimeout(r, 500));
        let second = await page.screenshot();
        for (let tries = 0; tries < 3 && !first.equals(second); tries++) {
          await new Promise(r => setTimeout(r, 800));
          first = second;
          second = await page.screenshot();
        }
        fs.writeFileSync(shot, second);
        const violations = await page.evaluate(() => window.__csp || []);
        for (const v of violations) problems.push('csp: ' + v);
        const facts = await page.evaluate(() => ({
          lang: document.documentElement.lang, dir: document.documentElement.dir, theme: document.documentElement.dataset.theme,
          cards: document.querySelectorAll('#grid > *').length,
          title: document.title
        }));
        results.push({ lang, theme, shot, facts, problems });
        await page.close();
      }
    }
  } finally {
    // closed after the flows below
  }
  // ---- the four flows the index.html split has to keep working -------------------------------------------------
  // Issue 9 is "split the page into modules with no behaviour change". That is only a claim if something measures the
  // behaviour before and after, so these run against the page as it is today and must keep passing unchanged.
  const flows = [];
  const flow = async (name, lang, run) => {
    const page = await browser.newPage();
    await page.setViewport(VIEW);
    const requests = [];
    page.on('request', r => requests.push(r.url()));
    const problems = [];
    page.on('pageerror', e => problems.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(l => {
      localStorage.setItem('fs-lang', l); localStorage.setItem('fs-theme2', 'light');
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', e => window.__csp.push(
        (e.violatedDirective || '') + ' ' + (e.blockedURI || '') + ' ' + String(e.sample || '').slice(0, 80)
      ));
    }, lang);
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle2', timeout: 30000 });
    await new Promise(r => setTimeout(r, 400));
    let out;
    try { out = await run(page, requests); } catch (e) { out = { ok: false, why: e.message.slice(0, 200) }; }
    for (const v of (await page.evaluate(() => window.__csp || []))) problems.push('csp: ' + v);
    flows.push({ name, lang, ok: out.ok && problems.length === 0, why: out.why || '', problems });
    await page.close();
  };

  await flow('search sends the term and keeps a grid', 'en', async (page, requests) => {
    // clicked from inside the page: these controls sit below the fold at 390x844, and a click that has to scroll is
    // a click that tests the harness, not the page
    await page.evaluate(() => { const el = document.querySelector('#sT'); el.scrollIntoView(); el.focus(); el.value = 'Cairo'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => document.querySelector('#sGo').click());
    await new Promise(r => setTimeout(r, 500));
    const asked = requests.some(u => /\/api\/listings/.test(u));
    const cards = await page.$$eval('#grid > *', els => els.length);
    return { ok: asked && cards > 0, why: `asked=${asked} cards=${cards}` };
  });

  await flow('a card opens the listing', 'en', async page => {
    const before = page.url();
    await page.evaluate(() => document.querySelector('#grid > *').click());
    await new Promise(r => setTimeout(r, 700));
    const shown = await page.evaluate(() => {
      const el = document.querySelector('#pg');
      if (!el) return false;
      const s = getComputedStyle(el);
      return el.hasAttribute('open') || (s.display !== 'none' && s.visibility !== 'hidden' && el.offsetParent !== null);
    });
    const moved = page.url() !== before;
    return { ok: shown || moved, why: `listing view visible=${shown} url changed=${moved}` };
  });

  await flow('the sell path answers a click', 'en', async page => {
    await page.evaluate(() => document.querySelector('#navSell').click());
    await new Promise(r => setTimeout(r, 500));
    // A visitor who is not signed in is routed to the sign-in prompt rather than the form, which is the page's rule
    // and not a failure: either answer is "the control works".
    const state = await page.evaluate(() => ({
      form: Boolean(document.querySelector('#selld[open]')),
      login: Boolean(document.querySelector('#login[open]')) || Boolean(document.querySelector('#login') && getComputedStyle(document.querySelector('#login')).display !== 'none')
    }));
    return { ok: state.form || state.login, why: `form=${state.form} login=${state.login}` };
  });

  await flow('the language toggle flips the document', 'en', async page => {
    const before = await page.evaluate(() => document.documentElement.lang);
    await page.evaluate(() => document.querySelector('#lang').click());
    await new Promise(r => setTimeout(r, 300));
    const after = await page.evaluate(() => document.documentElement.lang);
    return { ok: before === 'en' && after === 'ar', why: `${before} -> ${after}` };
  });

  await flow('the theme toggle flips the document', 'en', async page => {
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.evaluate(() => document.querySelector('#theme').click());
    await new Promise(r => setTimeout(r, 300));
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    return { ok: before === 'light' && after === 'dark', why: `${before} -> ${after}` };
  });

  await flow('the Arabic page renders its cards', 'ar', async page => {
    const cards = await page.$$eval('#grid > *', els => els.length);
    const dir = await page.evaluate(() => document.documentElement.dir);
    return { ok: cards > 0 && dir === 'rtl', why: `cards=${cards} dir=${dir}` };
  });

  for (const f of flows) console.log(`flow ${f.name} [${f.lang}]: ${f.ok ? 'PASS' : 'FAIL'} (${f.why})${f.problems.length ? ' problems: ' + f.problems.join(' | ') : ''}`);
  fs.writeFileSync(path.join(OUT, 'flows.json'), JSON.stringify(flows, null, 2));
  if (flows.some(f => !f.ok)) process.exitCode = 1;

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));
  await browser.close();
  server.close();
  for (const r of results) {
    console.log(`${r.lang}/${r.theme}: lang=${r.facts.lang} dir=${r.facts.dir} theme=${r.facts.theme} cards=${r.facts.cards} problems=${r.problems.length}`);
    for (const p of r.problems.slice(0, 4)) console.log('   ' + p);
  }
  console.log('screenshots and report in ' + OUT);
  process.exitCode = results.some(r => r.problems.length) ? 1 : 0;
})().catch(e => { console.error('harness failed:', e.message); process.exit(2); });
