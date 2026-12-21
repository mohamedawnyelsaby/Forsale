// docs/CSP-DECISION.md quotes the two policy headers verbatim, because the point of the file is what is actually
// sent. A quoted header is a copy, and a copy drifts: the document could go on describing a policy that vercel.json
// no longer sends, which is the same failure this branch exists to fix in docs/MAINNET.md - a document that disagrees
// with the thing it describes and nobody notices. This test holds the two together. It fails if either header in
// vercel.json changes and the document is not updated with it, and it fails if the document stops quoting a header.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

// The catch-all block by name, not by position, for the same reason tests/csp-report.test.js does it that way.
function sent() {
  const v = JSON.parse(read('vercel.json'));
  const block = v.headers.find(h => h.source === '/(.*)');
  assert.ok(block, 'vercel.json still has its catch-all header block');
  const value = key => {
    const h = block.headers.find(x => x.key === key);
    assert.ok(h, `vercel.json still sends ${key}`);
    return h.value;
  };
  return { enforcing: value('Content-Security-Policy'), reportOnly: value('Content-Security-Policy-Report-Only') };
}

// The document writes each header on its own line, `Name: value`, inside a fenced block.
function quoted(name) {
  const line = read('docs/CSP-DECISION.md').split('\n').find(l => l.startsWith(`${name}: `));
  assert.ok(line, `docs/CSP-DECISION.md still quotes ${name} verbatim`);
  return line.slice(name.length + 2).trim();
}

test('the enforcing policy quoted in the doc is the one vercel.json sends', () => {
  assert.equal(quoted('Content-Security-Policy'), sent().enforcing);
});

test('the report-only policy quoted in the doc is the one vercel.json sends', () => {
  assert.equal(quoted('Content-Security-Policy-Report-Only'), sent().reportOnly);
});
