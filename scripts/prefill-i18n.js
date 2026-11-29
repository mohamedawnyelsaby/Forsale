// Writes the English text of every data-i / data-ph element into public/index.html so the page has real
// content before JavaScript runs (search engines, link previews, slow connections). Run after editing texts:
//   node scripts/prefill-i18n.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const file = path.join(__dirname, '..', 'public', 'index.html');
let html = fs.readFileSync(file, 'utf8');
const a = html.indexOf('const I={'), b = html.indexOf('\nconst ST=');
if (a < 0 || b < 0) throw new Error('dictionary not found');
const en = vm.runInNewContext('(' + html.slice(a + 'const I='.length, b).trim().replace(/;$/, '') + ')').en;
let filled = 0, ph = 0;
html = html.replace(/(<(\w+)\b[^>]*\bdata-i="(\w+)"[^>]*>)(\s*)(<\/\2>)/g, (m, open, tag, key, _s, close) => {
  if (!(key in en)) return m; filled++; return open + String(en[key]).replace(/&(?!#?\w+;)/g, '&amp;') + close;
});
html = html.replace(/\bdata-ph="(\w+)"(?![^>]*\bplaceholder=)/g, (m, key) => {
  if (!(key in en)) return m; ph++; return `${m} placeholder="${String(en[key]).replace(/"/g, '&quot;')}"`;
});
fs.writeFileSync(file, html);
console.log(`prefilled ${filled} text nodes and ${ph} placeholders`);
