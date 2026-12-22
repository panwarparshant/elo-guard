/* Run before every release: node tools/stamp.js
 * Gives styles.css and each js file in index.html a version taken from its content (?v=1a2b3c4d), so a
 * browser holding last week's script can't pair it with today's page. Unchanged files keep their version.
 * With --check it changes nothing and fails if a version is out of date. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..'), page = path.join(root, 'index.html');
const html = fs.readFileSync(page, 'utf8');
const out = html.replace(/((?:src|href)=")((?:js\/[\w-]+\.js)|styles\.css)(?:\?v=\w+)?"/g, (m, attr, file) => {
  const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n'); // same on every system
  return attr + file + '?v=' + crypto.createHash('sha256').update(text).digest('hex').slice(0, 8) + '"';
});
if (process.argv.includes('--check')) {
  if (out !== html) { console.error('Out of date: run node tools/stamp.js'); process.exit(1); }
  console.log('Versions are up to date.');
} else if (out !== html) { fs.writeFileSync(page, out); console.log('index.html updated.'); } else console.log('Nothing changed.');
