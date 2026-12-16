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
