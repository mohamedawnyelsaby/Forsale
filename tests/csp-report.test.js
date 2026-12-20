// CSP reports have to reach us, or "one clean week of report-only" is a claim nobody can check.
//
// The policy is still report-only and still not enforcing. What changed is that the header now names an endpoint and
// /api/config accepts a report there, logs one line and answers 204. Nothing is stored, nothing is echoed, and the
// GET body is untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dbPath = require.resolve('../api/_db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { configured: () => true }, children: [], paths: [] };
delete require.cache[require.resolve('../api/config.js')];
const config = require('../api/config.js');

const res = () => ({
  c: 200, body: null, ended: false, headers: {},
  status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; },
  end() { this.ended = true; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }
});

function capture() {
  const lines = [];
  const real = console.log;
  console.log = (...a) => { lines.push(a.join(' ')); };
  return { lines, restore: () => { console.log = real; } };
}
const parsed = lines => lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);

const legacy = {
  'csp-report': {
    'document-uri': 'https://forsale-homes.vercel.app/listing/abc?key=SECRET',
    'effective-directive': 'img-src',
    'blocked-uri': 'https://evil.example.net/track.gif?u=person@example.com'
  }
};
const reporting = [{
  type: 'csp-violation',
  body: { documentURL: 'https://forsale-homes.vercel.app/#dash?x=1', effectiveDirective: 'script-src', blockedURL: 'inline' }
}];

test('a legacy csp-report logs one line, with the query strings stripped', async () => {
  const cap = capture();
  const r = res();
  await config({ method: 'POST', url: '/api/config?csp=1', query: { csp: '1' }, headers: { 'content-type': 'application/csp-report', 'x-forwarded-for': '203.0.113.9' }, body: legacy }, r);
  cap.restore();
  assert.equal(r.c, 204, 'a browser must always see 204');
  assert.equal(r.headers['cache-control'], 'no-store');
  const ev = parsed(cap.lines).filter(l => l.event === 'csp_violation');
  assert.equal(ev.length, 1, 'exactly one line');
  assert.equal(ev[0].directive, 'img-src');
  assert.equal(ev[0].blocked, 'https://evil.example.net/track.gif', 'origin and path only');
  assert.equal(ev[0].document, '/listing/abc', 'the path only');
  const line = JSON.stringify(ev[0]);
  assert.equal(/SECRET|person@example\.com|u=person/.test(line), false, 'no query string, no address, in the line');
});

test('the Reporting API shape is understood too', async () => {
  const cap = capture();
  const r = res();
  await config({ method: 'POST', url: '/api/config?csp=1', query: { csp: '1' }, headers: { 'content-type': 'application/reports+json' }, body: reporting }, r);
  cap.restore();
  assert.equal(r.c, 204);
  const ev = parsed(cap.lines).filter(l => l.event === 'csp_violation');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].directive, 'script-src');
  assert.equal(ev[0].blocked, 'inline');
  assert.equal(ev[0].document, '/');
});

test('a body over 8 KB is dropped and still answered 204', async () => {
  const cap = capture();
  const r = res();
  const huge = { 'csp-report': { 'document-uri': 'https://x.test/', 'effective-directive': 'img-src', 'blocked-uri': 'https://a.test/' + 'x'.repeat(9000) } };
  await config({ method: 'POST', url: '/api/config?csp=1', query: { csp: '1' }, headers: { 'content-type': 'application/json' }, body: JSON.stringify(huge) }, r);
  cap.restore();
  assert.equal(r.c, 204);
  assert.equal(parsed(cap.lines).filter(l => l.event === 'csp_violation').length, 0, 'nothing logged for an oversized report');
});

test('a content type we do not accept is answered 204 and not parsed', async () => {
  const cap = capture();
  const r = res();
  await config({ method: 'POST', url: '/api/config?csp=1', query: { csp: '1' }, headers: { 'content-type': 'text/plain' }, body: legacy }, r);
  cap.restore();
  assert.equal(r.c, 204);
  assert.equal(parsed(cap.lines).filter(l => l.event === 'csp_violation').length, 0);
});

test('GET /api/config is exactly what it was: same body, same cache header', async () => {
  const r = res();
  await config({ method: 'GET', url: '/api/config', query: {}, headers: {} }, r);
  assert.equal(r.c, 200);
  assert.equal(r.headers['cache-control'], 'public, max-age=60');
  for (const k of ['sandbox', 'db', 'show_samples', 'contact_email', 'demo']) assert.equal(k in r.body, true, `${k} is still in the body`);
  assert.equal('schema' in r.body, false, 'no health data leaked into the public settings');
});

test('the header names the endpoint, and the policy is still report-only', () => {
  const v = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8'));
  // The catch-all block by name, not by position: the beacon's no-store rules are their own entries above it, and
  // indexing headers[0] made this test fail the moment they were added - which is the test doing its job badly.
  const block = v.headers.find(h => h.source === '/(.*)');
  assert.ok(block, 'the catch-all header block is still there');
  const headers = block.headers;
  const ro = headers.find(h => h.key === 'Content-Security-Policy-Report-Only');
  assert.ok(ro, 'the report-only policy is still there');
  assert.match(ro.value, /report-uri \/api\/config\?csp=1/, 'it names our endpoint');
  assert.match(ro.value, /report-to default/, 'and the modern form of the same thing');
  assert.match(ro.value, /default-src 'self'/, 'the policy itself is unchanged');
  const endpoints = headers.find(h => h.key === 'Reporting-Endpoints');
  assert.ok(endpoints, 'Reporting-Endpoints is present');
  assert.match(endpoints.value, /default="\/api\/config\?csp=1"/);
  const enforcing = headers.find(h => h.key === 'Content-Security-Policy');
  assert.equal(/default-src/.test(enforcing.value), false, 'the enforcing policy was NOT widened or switched on');
  for (const k of ['X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Strict-Transport-Security']) {
    assert.ok(headers.some(h => h.key === k), `${k} is still there`);
  }
});

/* ---------- N3: the ceiling comes before the body ---------- */
test('N3: a caller over the limit is answered before its body is read', async () => {
  const limitPath = require.resolve('../api/_limit.js');
  const cfgPath = require.resolve('../api/config.js');
  const hadLimit = require.cache[limitPath];
  require.cache[limitPath] = { id: limitPath, filename: limitPath, loaded: true, children: [], paths: [], exports: { limit: async () => false } };
  delete require.cache[cfgPath];
  const gated = require('../api/config.js');
  const reads = [];
  const req = {
    method: 'POST', url: '/api/config?csp=1', query: { csp: '1' },
    headers: { 'content-type': 'application/csp-report', 'x-forwarded-for': '203.0.113.9' },
    on(ev, fn) { reads.push(ev); if (ev === 'end') setImmediate(fn); }
  };
  const r = res();
  try { await gated(req, r); } finally {
    delete require.cache[cfgPath];
    if (hadLimit) require.cache[limitPath] = hadLimit; else delete require.cache[limitPath];
  }
  assert.equal(r.c, 204, 'a browser still sees 204');
  assert.deepEqual(reads, [], 'the body was not read for a caller over the limit: ' + reads.join(','));
});
