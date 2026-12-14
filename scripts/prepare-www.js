const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const wwwDir = path.join(root, 'www');
fs.mkdirSync(wwwDir, { recursive: true });

const files = [
  'index.html',
  'styles.css',
  'products.js',
  'niimbot-label.js',
  'alarm.js',
  'app.js',
];

for (const f of files) {
  const src = path.join(root, f);
  const dst = path.join(wwwDir, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`Copied ${f} -> www/${f}`);
  }
}
