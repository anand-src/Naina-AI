import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(rootDir, 'electron');
const destDir = path.join(rootDir, 'dist-electron');

fs.mkdirSync(destDir, { recursive: true });
for (const file of ['picker.html', 'picker-renderer.js', 'startup-error.html', 'startup-error.js']) {
  fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
}
const iconSrc = path.join(rootDir, 'build', 'icon.png');
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(destDir, 'naina-icon.png'));
}
console.log('[desktop:build] Copied Electron modal, icon, and error assets to dist-electron.');
