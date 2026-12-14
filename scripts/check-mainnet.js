#!/usr/bin/env node
// The gate before mainnet: every [[PLACEHOLDER]] must be resolved.
//
//   npm run check:mainnet
//
// It scans the pages a visitor can read (public/*.html) and the documents that describe the service (README.md,
// docs/*.md), prints every remaining placeholder with its file and line, and exits non-zero while any remain. It is
// NOT part of npm test, on purpose: the suite has to stay green while the owner has not made a legal decision, and a
// red suite would train everyone to ignore it. This is the owner's gate, run when they are ready to move.
//
// A placeholder written inside backticks is a mention in a document ("`[[CONTACT_EMAIL]]` is still a placeholder"),
// not a live one, so inline code is stripped before the scan. That is the only exclusion, and it is why the documents
// can talk about the placeholders without failing their own check.
const fs = require('node:fs');
const path = require('node:path');

const PATTERN = /\[\[[A-Z][A-Z0-9_]*\]\]/g;

function files(root) {
  const out = [];
  const pub = path.join(root, 'public');
  for (const name of fs.readdirSync(pub)) if (name.endsWith('.html')) out.push(path.join(pub, name));
  const readme = path.join(root, 'README.md');
  if (fs.existsSync(readme)) out.push(readme);
  const docs = path.join(root, 'docs');
  if (fs.existsSync(docs)) for (const name of fs.readdirSync(docs)) if (name.endsWith('.md')) out.push(path.join(docs, name));
  return out;
}

function scan(root = path.join(__dirname, '..')) {
  const hits = [];
  for (const file of files(root)) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      // strip inline code spans first: a placeholder inside backticks is a mention, not a live value
      const stripped = line.replace(/`[^`]*`/g, '');
      for (const m of stripped.matchAll(PATTERN)) {
        hits.push({ file: path.relative(root, file), line: i + 1, placeholder: m[0], text: line.trim().slice(0, 120) });
      }
    });
  }
  return hits;
}

module.exports = { scan, files };

if (require.main === module) {
  const hits = scan();
  if (!hits.length) {
    console.log('no placeholders left: the pages a visitor reads are ready for the owner to review');
    process.exit(0);
  }
  console.log(`${hits.length} placeholder(s) still in the pages and documents:\n`);
  for (const h of hits) console.log(`  ${h.file}:${h.line}  ${h.placeholder}\n      ${h.text}`);
  const names = [...new Set(hits.map(h => h.placeholder))].sort();
  console.log(`\ndistinct: ${names.join(', ')}`);
  console.log('each one is a decision of the owner, not of the code: see docs/MAINNET.md section B');
  process.exit(1);
}
