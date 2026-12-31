// The page's CSS, wherever it lives.
//
// Issue 9 moved the page's one <style> block out of index.html into public/styles.css, so a test that reads a rule out
// of the page has to read the stylesheet too or it is testing a file the browser no longer paints from. This returns
// the inline style blocks index.html still carries followed by styles.css, which is the order the browser applies them.
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');

module.exports = function pageCss() {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const inline = [];
  const re = /<style>([\s\S]*?)<\/style>/g;
  let m;
  while ((m = re.exec(html))) inline.push(m[1]);
  const sheet = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  return inline.concat(sheet).join('\n');
};
