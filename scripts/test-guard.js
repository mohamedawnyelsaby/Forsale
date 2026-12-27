#!/usr/bin/env node
'use strict';
// `npm test` runs the suite through this guard.
//
// The runner on its own cannot be trusted to say a run was complete: with --test-force-exit it printed a green
// summary while it had counted 22 of the 42 tests the file executed, and it exited 0. So the count is checked
// here, outside the runner: how many tests the files register (discovered) against how many the run reported
// (executed). Fewer executed than discovered is a dropped test, and that fails the run.
//
// The two numbers come from different places on purpose. Discovered is read from the test files themselves; a
// test that is registered is a line that registers one. Executed is read from the TAP the runner wrote, one
// `ok`/`not ok` line per test it reported. Deleting a test moves both numbers together, which is not this
// guard's business; a test that is registered and not reported moves only the second, which is.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const testsDir = path.join(root, 'tests');

// The same set the runner was always given: tests/*.test.js.
const files = fs.readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join('tests', name));

// A registration: test('...'), it('...'), test.skip(...), test.todo(...), test.only(...).
const REGISTRATION = /^\s*(?:test|it)(?:\.(?:skip|todo|only))?\s*\(/;

const discovered = new Map();
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  discovered.set(file, source.split('\n').filter((line) => REGISTRATION.test(line)).length);
}
const discoveredTotal = [...discovered.values()].reduce((sum, n) => sum + n, 0);

const tapFile = path.join(os.tmpdir(), `forsale-test-${process.pid}.tap`);
const args = [
  '--test',
  // The same TAP a reader of the CI log saw before, and the same TAP to a file so the count can be checked.
  '--test-reporter=tap', '--test-reporter-destination=stdout',
  '--test-reporter=tap', `--test-reporter-destination=${tapFile}`,
  ...files
];

const fail = (lines) => {
  process.stderr.write('\n' + lines.join('\n') + '\n');
  process.exitCode = 1;
};

const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });

// A suite that cannot exit on its own is a defect this guard reports instead of hanging CI until the job times out.
const cap = setTimeout(() => {
  child.kill('SIGKILL');
  fail([
    'test-guard: the run did not finish within 900s and was stopped.',
    'A test file is leaving a handle open (a jsdom window, a server, a timer) so the process cannot exit.'
  ]);
}, 900e3);
cap.unref();

child.on('error', (err) => {
  clearTimeout(cap);
  fail([`test-guard: could not start the runner: ${err.message}`]);
});

child.on('exit', (code, signal) => {
  clearTimeout(cap);

  let tap = '';
  try {
    tap = fs.readFileSync(tapFile, 'utf8');
  } catch (err) {
    fail([`test-guard: the runner wrote no TAP to read (${err.message}).`]);
    return;
  } finally {
    fs.rmSync(tapFile, { force: true });
  }

  const executed = tap.split('\n').filter((line) => /^(?:not ok|ok) \d+ - /.test(line)).length;
  const reported = Number((tap.match(/^# tests (\d+)$/m) || [])[1]);

  const summary = [
    `test-guard: ${discoveredTotal} tests discovered in ${files.length} files, ${executed} executed, ${reported} reported by the runner.`
  ];

  if (code !== 0) {
    // A failing or interrupted run is the runner's verdict, and it stands. The counts are printed for the record.
    process.stderr.write('\n' + summary.join('\n') + '\n');
    process.exitCode = code === null ? 1 : code;
    return;
  }

  if (signal) {
    fail([...summary, `test-guard: the runner was killed by ${signal}.`]);
    return;
  }

  if (executed !== reported) {
    fail([...summary, 'test-guard: the run reported a different number of tests than it printed, so its own summary cannot be trusted.']);
    return;
  }

  if (executed < discoveredTotal) {
    const missing = [...discovered.entries()]
      .filter(([, n]) => n > 0)
      .map(([file, n]) => `${file}: ${n} registered`);
    fail([
      ...summary,
      `test-guard: FAILED - ${discoveredTotal - executed} of ${discoveredTotal} tests were not executed.`,
      'The suite is green only because the missing tests never ran. Registered per file:',
      ...missing.map((line) => '  ' + line)
    ]);
    return;
  }

  if (executed > discoveredTotal) {
    fail([
      ...summary,
      'test-guard: FAILED - the run executed more tests than the files appear to register, so this guard can no longer',
      'count them. A test registered inside a loop or a helper needs the discovery rule in scripts/test-guard.js widened.'
    ]);
    return;
  }

  process.stdout.write('\n' + summary.join('\n') + '\n');
});
