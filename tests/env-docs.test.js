// Every environment variable the code reads is documented, or the build fails.
//
// The rule exists because the alternative is a variable that silently changes behaviour in production with nothing
// in .env.example to say what it does or what the default is. Platform variables (set by Vercel or Node, not by the
// owner) are allowlisted here rather than documented, because the owner cannot set them and listing them would only
// invite someone to try.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const PLATFORM = new Set([
  'NODE_ENV', 'VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'VERCEL_GIT_COMMIT_SHA', 'VERCEL_REGION', 'CI', 'PORT', 'TZ'
]);

function sources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sources(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = [...sources(path.join(root, 'api')), ...sources(path.join(root, 'scripts'))];
const read = new Set();
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/process\.env\.([A-Z0-9_]+)/g)) read.add(m[1]);
  // process.env['NAME'] and process.env[NAME] appear too; catch the literal form
  for (const m of text.matchAll(/process\.env\[['"]([A-Z0-9_]+)['"]\]/g)) read.add(m[1]);
}

const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');

test('the scan found the variables the code actually reads', () => {
  assert.ok(read.size >= 25, `expected a substantial set, found ${read.size}`);
  assert.ok(read.has('DATABASE_URL') && read.has('SESSION_SECRET'), 'the two that matter most are in the scan');
});

test('every variable the code reads is documented in .env.example', () => {
  const missing = [...read].filter(n => !PLATFORM.has(n) && !new RegExp(`\\b${n}\\b`).test(example)).sort();
  assert.deepEqual(missing, [], `undocumented: ${missing.join(', ')}`);
});

test('the AI caps are documented with the defaults the code uses', () => {
  const ai = fs.readFileSync(path.join(root, 'api/ai.js'), 'utf8');
  assert.match(ai, /AI_DAILY_CAP\)\s*\|\|\s*2000/, 'the code default is 2000');
  assert.match(ai, /AI_USER_DAILY_CAP\)\s*\|\|\s*30/, 'the code default is 30');
  assert.match(example, /AI_DAILY_CAP=2000/, '.env.example shows the same default');
  assert.match(example, /AI_USER_DAILY_CAP=30/, '.env.example shows the same default');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /AI_DAILY_CAP/, 'the README explains it');
  assert.match(readme, /AI_USER_DAILY_CAP/, 'the README explains it');
});

test('no variable is documented as required when the code treats it as optional', () => {
  // A required variable that is missing is a crash on boot; these are all optional by construction, so the file
  // must not tell anyone to set them. The check is narrow on purpose: only names the code reads with a fallback.
  for (const name of ['LOG_LEVEL', 'SHOW_SAMPLES', 'CONTACT_EMAIL', 'AI_DAILY_CAP', 'AI_USER_DAILY_CAP']) {
    const line = example.split('\n').find(l => l.includes(`${name}=`)) || '';
    assert.ok(line.trim().startsWith('#'), `${name} is shown commented out, because unset is a supported state`);
  }
});
