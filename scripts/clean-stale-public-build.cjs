const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const generatedFiles = [
  'public/index.html',
  'public/.peergold-vite-manifest.json',
  'public/assets/index-D4NRZ2B6.js',
  'public/assets/index-CmPc_f3v.css',
];

for (const relativePath of generatedFiles) {
  const absolutePath = path.join(root, relativePath);
  if (fs.existsSync(absolutePath)) {
    fs.rmSync(absolutePath, { force: true });
    process.stdout.write(`Removed stale generated file: ${relativePath}\n`);
  }
}

const assetsDir = path.join(root, 'public', 'assets');
if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length === 0) {
  fs.rmdirSync(assetsDir);
  process.stdout.write('Removed empty public/assets directory.\n');
}
