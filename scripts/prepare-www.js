const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const wwwDir = path.join(root, 'www');
fs.mkdirSync(wwwDir, { recursive: true });

const files = [
  'index.html',
  'styles.css',
  'manifest.json',
  'products.js',
  'niimbot-label.js',
  'alarm.js',
  'drive-sync.js',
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

// Copy web icons
const iconsSrc = path.join(root, 'icons');
const iconsDst = path.join(wwwDir, 'icons');
fs.mkdirSync(iconsDst, { recursive: true });
for (const name of ['app-icon-1024.png', 'icon-512.png', 'icon-192.png', 'apple-touch-icon.png', 'favicon-32.png']) {
  const s = path.join(iconsSrc, name);
  if (fs.existsSync(s)) {
    fs.copyFileSync(s, path.join(iconsDst, name));
    console.log(`Copied icons/${name} -> www/icons/${name}`);
  }
}
