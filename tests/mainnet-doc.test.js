// The checklist and the gate are two different files, and they disagreed.
//
// `scripts/check-mainnet.js` refuses on four distinct placeholders; `docs/MAINNET.md` section B named three. That
// meant section B could be ticked green, in good faith, while `npm run check:mainnet` was still red - which is worse
// than a red gate, because it is a gate nobody trusts. This test is what keeps them equal from now on: every
// placeholder the gate refuses on is named in section B, and section B invents none that the gate no longer refuses
// on. `docs/RUNBOOK.md` section 12 keeps the same list of open owner decisions, so it is held to the same rule.
//
// The gate strips inline code spans before it scans, so a placeholder written in backticks in a document is a
// mention and not a live value. That is what lets the documents name them at all.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const { scan } = require('../scripts/check-mainnet.js');

const TOKEN = /\[\[[A-Z][A-Z0-9_]*\]\]/g;
const named = text => [...new Set([...text.matchAll(TOKEN)].map(m => m[0]))].sort();
const gate = () => [...new Set(scan(root).map(h => h.placeholder))].sort();

// Section B of MAINNET.md, from its heading to the next one. Bounded on purpose: a placeholder named anywhere in the
// file is not the same as one named where a person ticks it.
function sectionB() {
  const md = read('docs/MAINNET.md');
  const start = md.indexOf('## B.');
  assert.notEqual(start, -1, 'docs/MAINNET.md still has a section B');
  const next = md.indexOf('\n## ', start + 1);
  return md.slice(start, next === -1 ? undefined : next);
}

test('section B names every placeholder the gate refuses on', () => {
  // While the gate refuses on something, section B has to name it: otherwise B could be ticked green while the gate
  // was red. Once the owner has resolved all four, the gate refuses on nothing and there is nothing left to name, so
  // the comparison holds on an empty list by design rather than being skipped.
  const refusing = gate();
  const missing = refusing.filter(p => !named(sectionB()).includes(p));
  assert.deepEqual(missing, [],
    `docs/MAINNET.md section B does not name ${missing.join(', ')} - the gate refuses on them, so B cannot be ticked`);
});

test('section B names no placeholder the gate has stopped refusing on', () => {
  const refusing = gate();
  const extra = named(sectionB()).filter(p => !refusing.includes(p));
  assert.deepEqual(extra, [],
    `docs/MAINNET.md section B names ${extra.join(', ')}, which the gate no longer refuses on - one of the two is stale`);
});

test('the runbook lists the same open placeholders as the gate', () => {
  const missing = gate().filter(p => !named(read('docs/RUNBOOK.md')).includes(p));
  assert.deepEqual(missing, [],
    `docs/RUNBOOK.md section 12 does not name ${missing.join(', ')} among the owner decisions still open`);
});
