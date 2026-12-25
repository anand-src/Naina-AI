import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svgPath = path.join(rootDir, 'public', 'naina-mark.svg');
const buildDir = path.join(rootDir, 'build');
const distElectronDir = path.join(rootDir, 'dist-electron');

async function launchBrowser() {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // try next
    }
  }
  return chromium.launch({ headless: true });
}

/**
 * Build a multi-resolution Windows .ico containing PNG-compressed frames (standard since Windows Vista+).
 */
function buildIcoFromPngBuffers(frames) {
  // ICONDIR header (6 bytes) + ICONDIRENTRY (16 bytes each)
  const headerSize = 6 + frames.length * 16;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(frames.length, 4);

  const entries = [];
  let offset = headerSize;
  for (const { size, buf } of frames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // 0 encodes 256
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // color palette count
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += buf.length;
  }
  return Buffer.concat([header, ...entries, ...frames.map((f) => f.buf)]);
}

async function main() {
  const svgRaw = fs.readFileSync(svgPath, 'utf8');
  const svgDataUrl = 'data:image/svg+xml;base64,' + Buffer.from(svgRaw, 'utf8').toString('base64');

  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(distElectronDir, { recursive: true });

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 300, height: 300 } });
    const sizes = [16, 32, 48, 256];
    const frames = [];

    for (const size of sizes) {
      const dataUrl = await page.evaluate(
        async ({ svgDataUrl, size }) => {
          const img = new Image();
          await new Promise((res, rej) => {
            img.onload = res;
            img.onerror = rej;
            img.src = svgDataUrl;
          });
          const c = document.createElement('canvas');
          c.width = size;
          c.height = size;
          const ctx = c.getContext('2d');
          const r = size * 0.22;
          ctx.beginPath();
          ctx.moveTo(r, 0);
          ctx.lineTo(size - r, 0);
          ctx.quadraticCurveTo(size, 0, size, r);
          ctx.lineTo(size, size - r);
          ctx.quadraticCurveTo(size, size, size - r, size);
          ctx.lineTo(r, size);
          ctx.quadraticCurveTo(0, size, 0, size - r);
          ctx.lineTo(0, r);
          ctx.quadraticCurveTo(0, 0, r, 0);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, 0, size, size);
          grad.addColorStop(0, '#191736');
          grad.addColorStop(1, '#2b2056');
          ctx.fillStyle = grad;
          ctx.fill();

          const pad = size * 0.16;
          ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
          return c.toDataURL('image/png');
        },
        { svgDataUrl, size }
      );
      const buf = Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
      frames.push({ size, buf });
    }

    const icon256 = frames.find((f) => f.size === 256).buf;
    const icoBuf = buildIcoFromPngBuffers(frames);

    fs.writeFileSync(path.join(buildDir, 'icon.png'), icon256);
    fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuf);
    fs.writeFileSync(path.join(distElectronDir, 'naina-icon.png'), icon256);
    console.log('[release:icon] Generated cleared build/icon.png, build/icon.ico, and dist-electron/naina-icon.png');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[release:icon] Failed:', err);
  process.exit(1);
});
