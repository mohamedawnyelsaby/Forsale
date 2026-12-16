// The CI files are configuration, and configuration is exactly what rots without a test: a workflow that
// quietly stops running the suite looks identical to one that runs it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('the workflow runs the whole suite on push and on pull request', () => {
  const yml = read('.github/workflows/ci.yml');
  assert.match(yml, /on:/);
  assert.match(yml, /push:/);
  assert.match(yml, /pull_request:/);
  assert.match(yml, /npm ci/);
  assert.match(yml, /run: npm test/);
});

test('the workflow takes its node version from package.json and cannot hang forever', () => {
  const yml = read('.github/workflows/ci.yml');
  assert.match(yml, /node-version-file: package\.json/);
  assert.match(yml, /timeout-minutes:/);
  const pkg = JSON.parse(read('package.json'));
  assert.match(String(pkg.engines.node), /^\d+/);
});

test('the workflow only needs read access to the repository', () => {
  assert.match(read('.github/workflows/ci.yml'), /contents: read/);
});

test('dependabot watches both npm and the actions, weekly, grouped', () => {
  const yml = read('.github/dependabot.yml');
  assert.match(yml, /package-ecosystem: npm/);
  assert.match(yml, /package-ecosystem: github-actions/);
  assert.match(yml, /interval: weekly/);
  assert.match(yml, /groups:/);
});

test('the real-database job runs against a postgres service container, never a real environment', () => {
  const yml = read('.github/workflows/ci.yml');
  assert.match(yml, /integration:/);
  assert.match(yml, /image: postgres:16/);
  assert.match(yml, /TEST_DATABASE_URL: postgresql:\/\/postgres:postgres@127\.0\.0\.1:5432\/forsale_test/);
  assert.match(yml, /run: npm run test:integration/);
  // the service container is the only database the job may use
  assert.equal((yml.match(/TEST_DATABASE_URL/g) || []).length, 1, 'one database URL, set from the service container');
  assert.doesNotMatch(yml, /neon\.tech/, 'the integration job must not point at a hosted database');
  assert.doesNotMatch(yml, /^\s+DATABASE_URL:/m, 'the app URL is never set from CI: the tests use TEST_DATABASE_URL only');
});

test('the integration suite exists and is skipped, not failed, without a database', () => {
  const fs = require('fs');
  const dir = path.join(root, 'tests', 'integration');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.js'));
  assert.ok(files.length >= 2, 'expected the schema and money suites, found ' + files.join(', '));
  const helpers = fs.readFileSync(path.join(dir, 'helpers.js'), 'utf8');
  assert.match(helpers, /TEST_DATABASE_URL is not set/, 'a skipped run has to say what is missing');
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['test:integration'], /tests\/integration\/\*\.test\.js/);
  // one at a time: every test starts from an empty schema, and two of them doing DDL at once deadlocked on the first
  // CI run. Concurrency here is not a speed setting, it is correctness.
  assert.match(pkg.scripts['test:integration'], /--test-concurrency=1/);
  assert.doesNotMatch(pkg.scripts.test, /integration/, 'plain npm test stays green without a database');
});

test('T8: the owner hand test exists, is bilingual, and marks what only he can prove', () => {
  // The file is part of the product: if it disappears, the only proof for four things disappears with it.
  const fs = require('fs'), path = require('path');
  const md = fs.readFileSync(path.join(__dirname, '..', 'docs', 'beacon-hand-test.md'), 'utf8');
  assert.match(md, /الدليل الوحيد/, 'it marks the steps only he can prove, in Arabic');
  assert.match(md, /only proof/, 'and in English');
  for (const word of ['forsale-homes.vercel.app', 'لوحة المالك', 'Owner console', 'اطّلعت عليه', 'Acknowledge']) {
    assert.ok(md.includes(word), 'the script names: ' + word);
  }
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /beacon-hand-test\.md/, 'and the README points at it, so it is found');
});

test('a missing TEST_DATABASE_URL in CI fails loudly instead of skipping green', () => {
  // A green CI run that never touched a database is the failure this rule exists for. The decision is made from the
  // environment, not from the URL being absent, so a developer's laptop still skips politely and CI does not.
  const saved = process.env.TEST_DATABASE_URL;
  process.env.TEST_DATABASE_URL = 'postgresql://placeholder/for-module-load';
  try {
    const { skipReason } = require('./integration/helpers.js');
    assert.equal(skipReason({ TEST_DATABASE_URL: 'postgresql://real' }), false, 'a URL means the tests run');
    assert.match(String(skipReason({})), /TEST_DATABASE_URL is not set/, 'a laptop skips with a reason that says so');
    assert.throws(() => skipReason({ CI: 'true' }), /looks like CI/, 'CI with no URL is an error, not a skip');
    assert.throws(() => skipReason({ GITHUB_ACTIONS: 'true' }), /looks like CI/);
    assert.throws(() => skipReason({ CONTINUOUS_INTEGRATION: 'true' }), /looks like CI/);
    assert.match(String(skipReason({ CI: 'false' })), /TEST_DATABASE_URL is not set/, 'CI=false is not CI');
  } finally {
    if (saved == null) delete process.env.TEST_DATABASE_URL; else process.env.TEST_DATABASE_URL = saved;
  }
});

test('H6: every hand-test step is one a person can perform and pass or fail on a phone', () => {
  // The review's five defects, each one now an assertion so a later edit cannot quietly undo the correction:
  // a stale year, no signed-in non-owner case, a refresh step that passed either way, an acknowledge step that needs an
  // incident a healthy system does not have, and a CI-only step inside a numbered list the owner is meant to perform.
  const md = fs.readFileSync(path.join(__dirname, '..', 'docs', 'beacon-hand-test.md'), 'utf8');

  const m = md.match(/(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})/);
  assert.ok(m, 'the document carries a date');
  const age = Math.abs(Date.now() - new Date(`${m[2]} ${m[1]}, ${m[3]}`).getTime());
  assert.ok(age < 120 * 864e5, 'the date is not stale - a hand test four months old describes a page that may have moved: ' + m[0]);

  assert.match(md, /second Pi account/, 'the signed-in non-owner case is a step, not an assumption');
  assert.match(md, /signed-in\s+non-owner|حساب مسجّل الدخول ليس المالك/, 'and it says what that account must see');
  assert.match(md, /time \*\*moved\*\*/i, 'the refresh step proves something: the recorded time must advance');
  // E1: the one step that proves the feature was unreachable as written - "sign in with your own account" never said
  // where, and Pi sign-in does not work in an ordinary browser. Pi Browser has to be named in the header, in step 1 and
  // in step 2, in both languages, or the owner is stuck at the step that matters.
  assert.match(md, /need \*\*Pi Browser\*\* installed|تحتاج \*\*Pi Browser\*\*/i, 'the header says Pi Browser is needed');
  const stepBlocks = md.split(/^## /m);
  const step1 = stepBlocks.find(b => /^1\./.test(b)) || '';
  const step2 = stepBlocks.find(b => /^2\./.test(b)) || '';
  assert.ok((step1.match(/Pi Browser/g) || []).length >= 2, 'step 1 names Pi Browser in both languages');
  assert.ok((step2.match(/Pi Browser/g) || []).length >= 2, 'step 2 names Pi Browser in both languages');
  assert.match(step2, /Connect Pi|اربط Pi/, 'and says to tap Connect Pi inside it');
  assert.match(step2, /does not work in an ordinary\s+browser/, 'and why: Pi sign-in needs Pi Browser');
  assert.match(step2, /لا يعمل في متصفح\s+عادي/, 'and says it in Arabic too');
  assert.match(md, /send me a screenshot straight away/i, 'D2: a red or amber bar tells him what to do, not only what it means');
  assert.match(md, /أرسل لي لقطة شاشة/, 'and says it in Arabic too');
  assert.match(md, /stays pinned to the top of the screen/i, 'the hand test says the bar must survive a scroll');
  assert.match(md, /الشريط يبقى ملتصقًا/, 'and says it in Arabic');
  assert.match(md, /Do not create an incident by hand/, 'the acknowledge step says what to do when there is no incident');
  assert.match(md, /لا تُنشئ بلاغًا بيدك/, 'and says it in Arabic too');

  const steps = md.split(/^## /m).filter(b => /^\d\./.test(b));
  assert.ok(steps.length >= 7, 'the numbered phone steps are all there: ' + steps.length);
  for (const step of steps) {
    assert.doesNotMatch(step, /runs in CI only|CI only|تُجرَّب في CI فقط/, 'a numbered step must be performable on a phone: ' + step.slice(0, 50));
  }
  assert.match(md, /## ما تغطيه الاختبارات وحدها/, 'and the automated-only coverage sits in its own section, outside the steps');
});
