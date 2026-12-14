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
