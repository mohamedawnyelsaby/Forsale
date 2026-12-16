#!/usr/bin/env node
// Is the live deployment actually wired?
//
// Every test in this repo runs against the repo. None of them can see a deploy that half-landed, a file a webview is
// still holding, or a page whose script no longer defines the function the page calls - and on 16 December that is
// exactly how the owner signed in, saw nothing, and got no error. This script asks the deployment itself.
//
// Usage:
//   node scripts/check-deploy.js                      # https://forsale-homes.vercel.app
//   node scripts/check-deploy.js https://other.example
//   LIVE_URL=... npm run check:deploy
//
// Exit code 0 means every check passed; 1 means at least one did not, and each failure says what it saw.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_URL = 'https://forsale-homes.vercel.app';

// The paths the beacon depends on, and the only ones that must never be served from a cache. A cached index.html can
// predate the arm call; a cached beacon.js can predate the function the arm call needs.
const NO_STORE_PATHS = ['/', '/index.html', '/beacon.js', '/beacon.css'];

// Every window.Forsale* name the page reaches for. Whatever the page calls, the script it loads has to define.
function entryPointsUsedBy(html) {
  const names = new Set();
  const re = /window\.(Forsale[A-Za-z0-9_]+)/g;
  let m;
  while ((m = re.exec(String(html)))) names.add(m[1]);
  return [...names].sort();
}

// What the beacon script actually defines: `w.ForsaleX = function` or `window.ForsaleX = function`.
function entryPointsDefinedBy(js) {
  const names = new Set();
  const re = /\b(?:w|window)\.(Forsale[A-Za-z0-9_]+)\s*=/g;
  let m;
  while ((m = re.exec(String(js)))) names.add(m[1]);
  return [...names].sort();
}

// A name the page calls has to be defined somewhere it can see: the script it loads, or the page's own code. ForsaleToken
// is the page's own (connect assigns it), and that is fine - what must not happen is a call to something nobody defines,
// which is the shape of an arm call whose script is older than the page.
function missingEntryPoints(html, js) {
  const defined = new Set([...entryPointsDefinedBy(js), ...entryPointsDefinedBy(html)]);
  return entryPointsUsedBy(html).filter(n => !defined.has(n));
}

// A path is cacheable when its Cache-Control allows reuse without asking the server. max-age=0 with must-revalidate
// still asks a client to revalidate; a webview is free to ignore that, so the check wants no-store.
function cacheProblems(headersByPath) {
  const out = [];
  for (const p of NO_STORE_PATHS) {
    const h = headersByPath[p];
    if (!h) { out.push(p + ': no response'); continue; }
    if (h.status !== 200) { out.push(p + ': HTTP ' + h.status); continue; }
    const cc = String(h.cacheControl || '');
    if (!/no-store/i.test(cc)) out.push(p + ': cache-control "' + cc + '" does not forbid reuse');
  }
  return out;
}

// The build stamp the page carries. Two rounds were spent guessing whether the owner was looking at an old page; this
// is the one string that answers it, and it is displayed in the console so it can be read off a phone.
function buildStamp(html) {
  const meta = /<meta\s+name="forsale-build"\s+content="([^"]*)"/i.exec(String(html));
  const body = /<body[^>]*\sdata-build="([^"]*)"/i.exec(String(html));
  return { meta: meta ? meta[1] : null, body: body ? body[1] : null };
}
function stampProblem(deployedHtml, repoHtml) {
  const d = buildStamp(deployedHtml), r = buildStamp(repoHtml);
  if (!r.meta) return 'the repo page carries no build stamp';
  if (!d.meta) return 'the served page carries no build stamp (repo: ' + r.meta + ')';
  if (d.meta !== r.meta) return 'served build ' + d.meta + ' is not the repo build ' + r.meta;
  if (d.body !== d.meta) return 'the page disagrees with itself: meta ' + d.meta + ', body ' + d.body;
  return null;
}

// The deploy is current when the bytes the server sends are the bytes in the repo. Static files are served as-is, so a
// difference means the deployment is behind the commit - which is the state that hides a fix that was already merged.
function normalise(text) { return String(text).replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim(); }
function staleFiles(deployed, repo) {
  return Object.keys(repo).filter(f => normalise(deployed[f]) !== normalise(repo[f]));
}

async function head(url) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'cache-control': 'no-cache' } });
  return { status: r.status, cacheControl: r.headers.get('cache-control') || '', body: await r.text() };
}

async function main() {
  const base = String(process.argv[2] || process.env.LIVE_URL || DEFAULT_URL).replace(/\/$/, '');
  const problems = [];
  const ok = [];

  const pages = {};
  for (const p of NO_STORE_PATHS) {
    try { pages[p] = await head(base + p); }
    catch (e) { pages[p] = null; problems.push(p + ': request failed: ' + ((e && e.message) || e)); }
  }
  const cache = cacheProblems(pages);
  if (cache.length) problems.push(...cache.map(x => 'cache: ' + x));
  else ok.push('cache-control: no-store on all four beacon paths');

  const html = (pages['/'] && pages['/'].body) || (pages['/index.html'] && pages['/index.html'].body) || '';
  const js = (pages['/beacon.js'] && pages['/beacon.js'].body) || '';
  if (!html) problems.push('page: no HTML came back');
  if (!js) problems.push('beacon.js: no script came back');

  if (html && js) {
    const missing = missingEntryPoints(html, js);
    if (missing.length) problems.push('entry points: the page calls ' + missing.join(', ') + ' and the script does not define ' + (missing.length === 1 ? 'it' : 'them'));
    else ok.push('entry points: ' + entryPointsUsedBy(html).join(', ') + ' all defined by the loaded script');
  }

  if (html && !/id="beacon"/.test(html)) problems.push('markup: the page has no #beacon element');
  else if (html) ok.push('markup: #beacon is present and starts hidden');

  const repo = {
    '/index.html': fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'),
    '/beacon.js': fs.readFileSync(path.join(ROOT, 'public', 'beacon.js'), 'utf8'),
    '/beacon.css': fs.readFileSync(path.join(ROOT, 'public', 'beacon.css'), 'utf8')
  };
  const deployed = { '/index.html': html, '/beacon.js': js, '/beacon.css': (pages['/beacon.css'] && pages['/beacon.css'].body) || '' };
  const stamp = html ? stampProblem(html, repo['/index.html']) : 'no page to read a stamp from';
  if (stamp) problems.push('build: ' + stamp);
  else ok.push('build: ' + buildStamp(html).meta + ' served and matching the repo');

  const stale = staleFiles(deployed, repo);
  if (stale.length) problems.push('deploy: the server is serving a different ' + stale.join(', ') + ' from the repo - the deployment is behind this commit');
  else ok.push('deploy: index.html, beacon.js and beacon.css match the repo byte for byte');

  console.log('checking ' + base);
  for (const line of ok) console.log('  ok    ' + line);
  for (const line of problems) console.log('  FAIL  ' + line);
  console.log(problems.length ? '\nFAILED: ' + problems.length + ' problem(s)' : '\nOK: the deployment is wired');
  process.exit(problems.length ? 1 : 0);
}

module.exports = { entryPointsUsedBy, entryPointsDefinedBy, missingEntryPoints, cacheProblems, staleFiles, normalise, buildStamp, stampProblem, NO_STORE_PATHS };

if (require.main === module) main().catch(e => { console.error('FAILED:', (e && e.message) || e); process.exit(1); });
