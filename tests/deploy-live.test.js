// The deployment check: does the live site actually carry the page and the script we think it does?
//
// Every other test here runs against the repo, and on 16 December that is exactly why nobody saw the failure: the owner
// signed in on the real site, the bar never appeared, and the whole suite was green. This file tests the checker that
// asks the deployment itself, and - when LIVE_URL is set - runs it against the live URL.
const test = require('node:test');
const assert = require('node:assert');
const { missingEntryPoints, cacheProblems, staleFiles, entryPointsUsedBy, buildStamp, stampProblem } = require('../scripts/check-deploy.js');

const PAGE = '<div id="beacon" hidden></div><script src="/beacon.js"></script>'
  + '<script>window.ForsaleToken=function(){return A.token||null};window.ForsaleBeaconArm&&window.ForsaleBeaconArm()</script>';
const SCRIPT = 'w.ForsaleBeaconArm = function () { return run(); };\nw.ForsaleBeaconDisarm = function () { return conceal(); };';

test('a page calling an entry point the loaded script does not define is caught', () => {
  // The failure that reached the owner: an older beacon.js, a page that calls Arm, and a call that is skipped silently.
  const oldScript = 'w.ForsaleBeaconCheck = function () { return run(); };';
  assert.deepEqual(missingEntryPoints(PAGE, SCRIPT), [], 'the current pair is wired');
  assert.deepEqual(missingEntryPoints(PAGE, oldScript), ['ForsaleBeaconArm'], 'the missing arm is named');
});

test('the page\'s own definitions count - ForsaleToken is assigned by connect, not by the beacon', () => {
  assert.ok(entryPointsUsedBy(PAGE).includes('ForsaleToken'));
  assert.deepEqual(missingEntryPoints(PAGE, SCRIPT), [], 'a name the page defines itself is not missing');
  const noToken = '<script>window.ForsaleBeaconArm&&window.ForsaleBeaconArm()</script>';
  assert.deepEqual(missingEntryPoints(noToken, SCRIPT), []);
});

test('a cacheable beacon asset is a problem, and no-store is not', () => {
  const good = {};
  for (const p of ['/', '/index.html', '/beacon.js', '/beacon.css']) good[p] = { status: 200, cacheControl: 'no-store, max-age=0, must-revalidate' };
  assert.deepEqual(cacheProblems(good), [], 'no-store everywhere is clean');

  const revalidateOnly = JSON.parse(JSON.stringify(good));
  revalidateOnly['/beacon.js'].cacheControl = 'public, max-age=0, must-revalidate';
  const problems = cacheProblems(revalidateOnly);
  assert.equal(problems.length, 1, JSON.stringify(problems));
  assert.match(problems[0], /\/beacon\.js/, 'the cacheable file is named');
  assert.match(problems[0], /does not forbid reuse/, 'and why it is a problem');

  const missing = JSON.parse(JSON.stringify(good));
  missing['/beacon.css'] = { status: 404, cacheControl: '' };
  assert.match(cacheProblems(missing)[0], /HTTP 404/);
});

test('a deployment behind the commit is caught by comparing bytes', () => {
  const repo = { '/index.html': '<p>new</p>\n', '/beacon.js': 'w.ForsaleBeaconArm = 1;\n' };
  const deployed = { '/index.html': '<p>old</p>\n', '/beacon.js': 'w.ForsaleBeaconArm = 1;\n' };
  assert.deepEqual(staleFiles(deployed, repo), ['/index.html'], 'the stale file is named');
  assert.deepEqual(staleFiles({ ...repo, '/index.html': '<p>new</p>\r\n' }, repo), [], 'line endings are not a difference');
});

test('the live deployment is wired', { skip: process.env.LIVE_URL ? false : 'set LIVE_URL (or run npm run check:deploy) to check the deployment itself; a deploy lags a push, so this is not part of the push gate' }, async () => {
  const { execFileSync } = require('child_process');
  const path = require('path');
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'check-deploy.js'), process.env.LIVE_URL], { encoding: 'utf8' });
  assert.match(out, /OK: the deployment is wired/, out);
});

test('the build stamp is how "nothing changed" becomes a number', () => {
  const fs = require('fs'), path = require('path');
  const repo = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const s = buildStamp(repo);
  assert.ok(s.meta, 'the repo page carries a stamp: ' + JSON.stringify(s));
  assert.equal(s.meta, s.body, 'and the body attribute agrees with the meta tag');
  assert.equal(stampProblem(repo, repo), null, 'the deployed page matching the repo has no problem');

  const older = repo
    .replace(/(<meta name="forsale-build" content=")[^"]*(")/, '$12026-01-01.1$2')
    .replace(/data-build="[^"]*"/, 'data-build="2026-01-01.1"');
  const problem = stampProblem(older, repo);
  assert.match(String(problem), /served build 2026-01-01\.1 is not the repo build/, 'an old deploy is named with both stamps: ' + problem);
  assert.match(String(stampProblem('<html></html>', repo)), /carries no build stamp/, 'a page with no stamp is a problem, not a pass');
});
