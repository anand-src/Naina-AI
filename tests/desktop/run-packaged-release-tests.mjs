import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readAsarFileList(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const headerBuf = Buffer.alloc(16);
    fs.readSync(fd, headerBuf, 0, 16, 0);
    const jsonSize = headerBuf.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonSize);
    fs.readSync(fd, jsonBuf, 0, jsonSize, 16);
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const paths = [];
    const visit = (node, prefix = '') => {
      if (!node || typeof node !== 'object' || !node.files) return;
      for (const [name, child] of Object.entries(node.files)) {
        const rel = prefix ? `${prefix}/${name}` : name;
        if (child.files) visit(child, rel);
        else paths.push(rel);
      }
    };
    visit(tree);
    return paths;
  } finally {
    fs.closeSync(fd);
  }
}

// Public release configuration audit (verifies prior public v0.1.0 / v0.1.1 builds keep third-party assets excluded)
const rcRoot = path.join(rootDir, 'release-candidates');
assert.ok(fs.existsSync(rcRoot), 'Missing release-candidates/ directory.');
const publicDirs = fs
  .readdirSync(rcRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && /^v\d+\./.test(d.name))
  .map((d) => path.join(rcRoot, d.name))
  .filter((full) => fs.existsSync(path.join(full, 'win-unpacked', 'resources', 'app.asar')))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

assert.ok(publicDirs.length > 0, 'No public release candidate found to audit.');
const latestPublic = publicDirs[0];
const asarPath = path.join(latestPublic, 'win-unpacked', 'resources', 'app.asar');
const entries = readAsarFileList(asarPath).map((p) => p.replace(/\\/g, '/').toLowerCase());

for (const forbidden of ['.glb', '.gltf', '.blend', 'naina-hands.png', 'naina-room.png', 'avatars/', '.env']) {
  const hits = entries.filter((e) => e.includes(forbidden));
  assert.deepEqual(hits, [], `Public build ${path.basename(latestPublic)} leaked forbidden file(s): ${hits.join(', ')}`);
}
assert.equal(entries.some((e) => e === 'dist/naina.png'), false, 'Public build must exclude dist/naina.png');
console.log(`[public-release-audit] PASS (${path.basename(latestPublic)}: ${entries.length} ASAR entries clean, zero uncleared assets).`);
