// A read-only smoke test for a deployed environment.
//
//   npm run smoke:prod -- https://forsale-homes.vercel.app
//
// It sends GETs and reads what comes back. No key, no session, no write, nothing that changes state: it is safe to
// run against production while people are using it. Every check prints its own timing, anything slower than two
// seconds is flagged (a cold start is worth seeing, a slow page is worth knowing about), and the exit code is
// non-zero if any check failed, so a deploy pipeline can gate on it.
//
// The README's manual smoke set and this script are the same list; when one changes, change both.
const { keyProblem } = require('./validation-key-guard');

const WARN_MS = 2000;
const TIMEOUT_MS = 15000;

const base = String(process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+/i.test(base)) {
  console.error('usage: npm run smoke:prod -- <base-url>');
  console.error('  e.g. npm run smoke:prod -- https://forsale-homes.vercel.app');
  process.exit(2);
}

const results = [];
let slow = 0;

async function get(path) {
  const t0 = Date.now();
  const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, ms: Date.now() - t0 };
}

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    if (ms > WARN_MS) slow++;
    results.push({ ok: true, name, ms, detail: detail == null ? '' : String(detail) });
  } catch (e) {
    results.push({ ok: false, name, ms: Date.now() - t0, detail: String(e.message || e) });
  }
}

const must = (cond, message) => { if (!cond) throw new Error(message); };
const json = text => { try { return JSON.parse(text); } catch (e) { throw new Error('not JSON'); } };

(async () => {
  await check('/ answers 200', async () => {
    const r = await get('/');
    must(r.status === 200, `status ${r.status}`);
    return `${r.ms} ms, ${r.text.length} bytes`;
  });

  await check('the page loads the Pi SDK', async () => {
    const r = await get('/');
    must(/sdk\.minepi\.com\/pi-sdk\.js/.test(r.text), 'the Pi SDK script tag is missing');
    return 'pi-sdk.js referenced';
  });

  await check('/api/config is JSON with the database on', async () => {
    const r = await get('/api/config');
    must(r.status === 200, `status ${r.status}`);
    const c = json(r.text);
    must(c && typeof c === 'object', 'not an object');
    must(c.db === true, `db is ${JSON.stringify(c.db)}, expected true`);
    must(typeof c.sandbox === 'boolean', 'sandbox flag missing');
    return `db true, sandbox ${c.sandbox}`;
  });

  // The failure this check exists for: on 21 December production published "sandbox":false and served a validation
  // key byte-identical to the testnet fallback, so Pi would have been told mainnet and answered with the wrong app's
  // key. Both halves are read from the deployment itself; the rule lives in scripts/validation-key-guard.js, which
  // takes the fallback from the handler rather than keeping a copy of it.
  await check('mainnet mode is not served the testnet validation key', async () => {
    const c = await get('/api/config');
    must(c.status === 200, `status ${c.status}`);
    const config = json(c.text);
    if (config.sandbox !== false) return 'testnet mode: the fallback key is this deployment\'s own';
    const k = await get('/validation-key.txt');
    must(k.status === 200, `/validation-key.txt is ${k.status} on a deployment that says mainnet`);
    const problem = keyProblem({ sandbox: config.sandbox, key: k.text });
    must(!problem, problem);
    return 'mainnet mode: a key that is not the testnet fallback is served';
  });

  await check('/api/listings?limit=1 has the expected shape', async () => {
    const r = await get('/api/listings?limit=1');
    must(r.status === 200, `status ${r.status}`);
    const d = json(r.text);
    must(Array.isArray(d.listings), 'listings is not an array');
    must(d.listings.length <= 1, `asked for 1, got ${d.listings.length}`);
    must('next' in d, 'no next cursor field');
    return `${d.listings.length} listing(s), next ${d.next === null ? 'null' : 'a cursor'}`;
  });

  await check('/listing/<unknown id> serves the shell with no listing data', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const r = await get('/listing/' + id);
    must(r.status === 200, `status ${r.status}`);
    const title = (/<meta property="og:title" content="([^"]*)"/.exec(r.text) || [])[1] || '';
    must(title.length > 0, 'no og:title');
    must(!/π/.test(title) && !/\d{2,}/.test(title), `og:title carries listing data: ${title}`);
    // The shell carries the site's own share card now. What a page for a listing that does not exist must never
    // carry is that listing's photo, so the only image allowed here is /og.png.
    const image = (/<meta property="og:image" content="([^"]*)"/.exec(r.text) || [])[1] || '';
    must(!image || /^https:\/\/[^/]+\/og\.png$/.test(image), `a listing that does not exist advertises an image: ${image}`);
    return `og:title "${title.slice(0, 40)}", image ${image || 'none'}`;
  });

  await check('the icon, the touch icon, the share card and the manifest are served', async () => {
    const files = [['/icon-1024.png', 'image/png'], ['/apple-touch-icon.png', 'image/png'], ['/og.png', 'image/png'], ['/favicon.ico', 'image/']];
    for (const [p, type] of files) {
      const r = await get(p);
      must(r.status === 200, `${p} is ${r.status}`);
      const ct = String(r.headers.get('content-type') || '');
      must(ct.startsWith(type), `${p} is served as ${ct || 'no content type'}`);
    }
    const m = await get('/manifest.webmanifest');
    must(m.status === 200, `/manifest.webmanifest is ${m.status}`);
    const manifest = json(m.text);
    must(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'the manifest names no icons');
    return `${files.length} images, ${manifest.icons.length} manifest icons`;
  });

  await check('/privacy and /terms answer 200', async () => {
    const [p, t] = await Promise.all([get('/privacy'), get('/terms')]);
    must(p.status === 200, `privacy ${p.status}`);
    must(t.status === 200, `terms ${t.status}`);
    return 'both 200';
  });

  await check('/api/health is closed without a key', async () => {
    const r = await get('/api/health');
    // 404 when HEALTH_KEY is unset, 401 when it is set and the caller has no key: both are the door being shut.
    must(r.status === 401 || r.status === 404, `status ${r.status}, expected 401 or 404`);
    must(!/ai_ready|database|schema|runtime/.test(r.text), 'the body describes the deployment to an unauthenticated caller');
    return `${r.status} (${r.status === 401 ? 'key set, none given' : 'no key configured'})`;
  });

  await check('the security headers are present', async () => {
    const r = await get('/');
    const h = r.headers;
    const hsts = h.get('strict-transport-security') || '';
    must(/max-age=\d{6,}/.test(hsts), 'HSTS missing or too short');
    must((h.get('x-content-type-options') || '').toLowerCase() === 'nosniff', 'nosniff missing');
    const csp = h.get('content-security-policy-report-only') || '';
    must(/default-src 'self'/.test(csp), 'the report-only policy is missing');
    must(/report-uri \/api\/config\?csp=1/.test(csp), 'the report-only policy names no report endpoint');
    const endpoints = h.get('reporting-endpoints') || '';
    return endpoints ? 'HSTS, nosniff, report-only CSP with an endpoint' : 'HSTS, nosniff, report-only CSP (no Reporting-Endpoints header on this deployment)';
  });

  const width = Math.max(...results.map(r => r.name.length));
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    const flag = r.ok ? (r.ms > WARN_MS ? 'PASS (slow)' : 'PASS') : 'FAIL';
    console.log(`${flag.padEnd(11)}  ${r.name.padEnd(width)}  ${String(r.ms).padStart(5)} ms  ${r.detail}`);
  }
  console.log(`\n${results.length - failed}/${results.length} passed against ${base}${slow ? `, ${slow} slower than ${WARN_MS} ms` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('smoke:prod crashed:', e.message); process.exit(1); });
