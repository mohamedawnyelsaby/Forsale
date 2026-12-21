// scripts/smoke-prod.js has to fail when something is wrong, not just pass when everything is right.
//
// These tests run the real script against a local server that answers like the deployed app, then break one thing at
// a time. The point is the exit code: a smoke script that always exits 0 is worse than none, because a pipeline would
// trust it.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '../scripts/smoke-prod.js');
const { FALLBACK } = require('../api/validation-key');
// A key that is not the testnet fallback: what a mainnet deployment has to serve.
const MAINNET_KEY = 'c3d1'.repeat(32);
const PAGE = `<!doctype html><html><head><title>Forsale — The world's homes, in Pi</title>
<meta property="og:title" content="Forsale — The world's homes, in Pi">
<meta property="og:image" content="https://forsale-homes.vercel.app/og.png">
<script src="https://sdk.minepi.com/pi-sdk.js" defer></script></head><body>ok</body></html>`;

function serve(overrides = {}) {
  const routes = {
    '/': { status: 200, body: PAGE, type: 'text/html' },
    '/privacy': { status: 200, body: PAGE, type: 'text/html' },
    '/terms': { status: 200, body: PAGE, type: 'text/html' },
    '/api/config': { status: 200, body: JSON.stringify({ db: true, sandbox: false, show_samples: true }), type: 'application/json' },
    '/validation-key.txt': { status: 200, body: MAINNET_KEY, type: 'text/plain' },
    '/api/listings': { status: 200, body: JSON.stringify({ listings: [], next: null }), type: 'application/json' },
    '/api/health': { status: 401, body: JSON.stringify({ error: 'key required' }), type: 'application/json' },
    '/icon-1024.png': { status: 200, body: 'png', type: 'image/png' },
    '/apple-touch-icon.png': { status: 200, body: 'png', type: 'image/png' },
    '/og.png': { status: 200, body: 'png', type: 'image/png' },
    '/favicon.ico': { status: 200, body: 'ico', type: 'image/x-icon' },
    '/manifest.webmanifest': { status: 200, body: JSON.stringify({ icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' }] }), type: 'application/manifest+json' },
    ...overrides
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const route = routes[url.pathname] || (url.pathname.startsWith('/listing/')
      ? { status: 200, body: PAGE, type: 'text/html' }
      : { status: 404, body: 'not found', type: 'text/plain' });
    res.writeHead(route.status, {
      'content-type': route.type,
      'strict-transport-security': 'max-age=63072000; includeSubDomains',
      'x-content-type-options': 'nosniff',
      'content-security-policy-report-only': "default-src 'self'; report-uri /api/config?csp=1; report-to default",
      'reporting-endpoints': 'default="/api/config?csp=1"'
    });
    res.end(route.body);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

// Asynchronous on purpose: spawnSync would block this process's event loop, and the stub server lives in it, so the
// child would wait for an answer that can never be sent.
function run(port) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [SCRIPT, `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 20000);
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

test('every check passes against a healthy environment', async () => {
  const { server, port } = await serve();
  const out = await run(port);
  server.close();
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /10\/10 passed/);
  assert.equal(/FAIL/.test(out.stdout), false);
  assert.match(out.stdout, /the report-only policy names an endpoint|report-only CSP/, 'the header check ran');
});

test('a wrong database flag fails the run with a non-zero exit', async () => {
  const { server, port } = await serve({ '/api/config': { status: 200, body: JSON.stringify({ db: false, sandbox: false }), type: 'application/json' } });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 1, 'a broken check must fail the run');
  assert.match(out.stdout, /FAIL.*\/api\/config/);
  assert.match(out.stdout, /9\/10 passed/);
});

test('a listing page that advertises a storage photo fails the run', async () => {
  // The shell's own og.png is allowed; a photo on the upload host is a listing's image, and one of those outlives
  // the listing it belongs to.
  const photo = 'https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/forsale/u-seller/one.jpg';
  // one og:image in the page, as the server sends it: the listing's own replaces the site card
  const page = PAGE.replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${photo}">`);
  const { server, port } = await serve({ '/listing/00000000-0000-4000-8000-000000000000': { status: 200, body: page, type: 'text/html' } });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /FAIL.*\/listing/);
});

test('a missing security header fails the run', async () => {
  const { server, port } = await serve();
  // a second server that drops the report-only header on the page
  server.close();
  const s2 = http.createServer((req, res) => {
    const ok = req.url === '/' || req.url.startsWith('/listing/') || req.url === '/privacy' || req.url === '/terms';
    const body = req.url === '/api/config' ? JSON.stringify({ db: true, sandbox: false })
      : req.url === '/api/listings?limit=1' || req.url.startsWith('/api/listings') ? JSON.stringify({ listings: [], next: null })
        : req.url === '/api/health' ? JSON.stringify({ error: 'key required' }) : PAGE;
    const status = req.url === '/api/health' ? 401 : (ok || req.url.startsWith('/api/') ? 200 : 404);
    res.writeHead(status, {
      'content-type': req.url.startsWith('/api/') ? 'application/json' : 'text/html',
      'strict-transport-security': 'max-age=63072000',
      'x-content-type-options': 'nosniff'
    });
    res.end(body);
  });
  await new Promise(r => s2.listen(0, '127.0.0.1', r));
  const out = await run(s2.address().port);
  s2.close();
  assert.equal(out.status, 1);
  assert.match(out.stdout, /FAIL.*security headers/);
});

test('the script refuses to run without a base url', async () => {
  const out = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(out.status, 2);
  assert.match(out.stderr, /usage/);
});

test('an unauthenticated health answer that describes the deployment is a failure', async () => {
  const { server, port } = await serve({ '/api/health': { status: 200, body: JSON.stringify({ ai_ready: true, database: true, schema: {} }), type: 'application/json' } });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 1);
  assert.match(out.stdout, /FAIL.*\/api\/health is closed/);
});

// The defect of 21 December, reproduced: the deployment says mainnet and serves the testnet key. The smoke run has to
// fail on it, because the run is what a deploy is gated on and this is what it used to pass.
test('a mainnet deployment serving the testnet validation key fails the run', async () => {
  const { server, port } = await serve({
    '/api/config': { status: 200, body: JSON.stringify({ db: true, sandbox: false, show_samples: false }), type: 'application/json' },
    '/validation-key.txt': { status: 200, body: FALLBACK, type: 'text/plain' }
  });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /FAIL.*validation key/);
  assert.match(out.stdout, /9\/10 passed/);
});

// "Not the fallback" is not enough on mainnet: a truncated paste would pass it, and the manual line in README asks for
// 128 hex characters. The script has to carry that half of the rule too.
test('a mainnet deployment serving a truncated validation key fails the run', async () => {
  const { server, port } = await serve({
    '/api/config': { status: 200, body: JSON.stringify({ db: true, sandbox: false, show_samples: false }), type: 'application/json' },
    '/validation-key.txt': { status: 200, body: MAINNET_KEY.slice(0, 40), type: 'text/plain' }
  });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /FAIL.*validation key/);
  assert.match(out.stdout, /not a 128-character hex validation key/);
  assert.match(out.stdout, /9\/10 passed/);
});

// A testnet deployment serving the testnet key is correct, and is what production is once PI_SANDBOX is not 'false'.
test('a testnet deployment serving the testnet validation key passes', async () => {
  const { server, port } = await serve({
    '/api/config': { status: 200, body: JSON.stringify({ db: true, sandbox: true, show_samples: true }), type: 'application/json' },
    '/validation-key.txt': { status: 200, body: FALLBACK, type: 'text/plain' }
  });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /10\/10 passed/);
  assert.equal(/FAIL/.test(out.stdout), false);
});
