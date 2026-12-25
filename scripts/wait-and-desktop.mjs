import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const devUrl = process.env.NAINA_DESKTOP_DEV_URL || 'http://127.0.0.1:5173';
const electronBin = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');
const entryJs = path.join(rootDir, 'dist-electron', 'main.js');

async function waitForUrl(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((resolve) => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(res.statusCode !== undefined && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(500, () => {
        req.destroy();
        resolve(false);
      });
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Vite dev server at ${url}`);
}

await waitForUrl(devUrl);

const child = spawn(electronBin, [entryJs], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    NAINA_DESKTOP_DEV_URL: devUrl,
  },
});

const stopChild = () => {
  if (!child.killed) {
    child.kill();
  }
};
process.on('SIGINT', stopChild);
process.on('SIGTERM', stopChild);

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
