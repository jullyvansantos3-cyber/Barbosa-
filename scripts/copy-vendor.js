// Copia hls.js e mpegts.js de node_modules para www/vendor (o app roda 100% offline).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'www', 'vendor');
fs.mkdirSync(outDir, { recursive: true });

const files = [
  ['hls.js/dist/hls.min.js', 'hls.min.js'],
  ['mpegts.js/dist/mpegts.js', 'mpegts.js'],
];

for (const [from, to] of files) {
  const src = path.join(root, 'node_modules', from);
  if (!fs.existsSync(src)) {
    console.warn('[vendor] não encontrado: ' + from + ' (rode "npm install" antes)');
    continue;
  }
  fs.copyFileSync(src, path.join(outDir, to));
  console.log('[vendor] ok -> www/vendor/' + to);
}
