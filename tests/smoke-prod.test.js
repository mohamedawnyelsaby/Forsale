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
const PAGE = `<!doctype html><html><head><title>Forsale — The world's homes, in Pi</title>
<meta property="og:title" content="Forsale — The world's homes, in Pi">
<script src="https://sdk.minepi.com/pi-sdk.js" defer></script></head><body>ok</body></html>`;

function serve(overrides = {}) {
  const routes = {
    '/': { status: 200, body: PAGE, type: 'text/html' },
    '/privacy': { status: 200, body: PAGE, type: 'text/html' },
    '/terms': { status: 200, body: PAGE, type: 'text/html' },
    '/api/config': { status: 200, body: JSON.stringify({ db: true, sandbox: false, show_samples: true }), type: 'application/json' },
    '/api/listings': { status: 200, body: JSON.stringify({ listings: [], next: null }), type: 'application/json' },
    '/api/health': { status: 401, body: JSON.stringify({ error: 'key required' }), type: 'application/json' },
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
  assert.match(out.stdout, /8\/8 passed/);
  assert.equal(/FAIL/.test(out.stdout), false);
  assert.match(out.stdout, /the report-only policy names an endpoint|report-only CSP/, 'the header check ran');
});

test('a wrong database flag fails the run with a non-zero exit', async () => {
  const { server, port } = await serve({ '/api/config': { status: 200, body: JSON.stringify({ db: false, sandbox: false }), type: 'application/json' } });
  const out = await run(port);
  server.close();
  assert.equal(out.status, 1, 'a broken check must fail the run');
  assert.match(out.stdout, /FAIL.*\/api\/config/);
  assert.match(out.stdout, /7\/8 passed/);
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
