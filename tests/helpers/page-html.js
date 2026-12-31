// index.html with the page's script put back inline, for the jsdom tests.
//
// Issue 6 stage 1 moved the script out of index.html into public/app.js so a script-src without 'unsafe-inline' can
// allow it. jsdom does not fetch an external script for a page it was handed as a string, so every jsdom test would
// have been testing a page with no behaviour in it. This helper reads the page and inlines the two files the page now
// loads, which keeps those tests exercising exactly the code the browser runs.
//
// It is a test helper and nothing else: production serves the files.
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');

module.exports = function pageHtml() {
  let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  for (const [tag, file] of [['<script src="/boot.js"></script>', 'boot.js'], ['<script src="/samples.js"></script>', 'samples.js'], ['<script src="/i18n.js"></script>', 'i18n.js'], ['<script src="/app.js"></script>', 'app.js']]) {
    const code = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
    if (html.includes(tag)) html = html.replace(tag, () => '<script>\n' + code + '\n</script>');
  }
  return html;
};
