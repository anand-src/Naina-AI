// @vitest-environment node
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalLlama, MODEL_FILE } from '../../server/providers/LocalLlama.mjs';
import { LocalModelManager } from '../../server/providers/LocalModelManager.mjs';
import { createRelayServer } from '../../server/relay.mjs';

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

describe('Phase 15.1 LocalLlama corruption detection & LocalModelManager', () => {
  it('never reports installed or ready when GGUF or runtime is missing or corrupt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-llm-corrupt-'));
    try {
      const llm = new LocalLlama(dir, { strictExplicit: true });
      expect(llm.status).toBe('missing');

      fs.writeFileSync(path.join(dir, 'llama-server.exe'), Buffer.alloc(4096, 0x4d));
      fs.writeFileSync(path.join(dir, MODEL_FILE), Buffer.from('BAD_FILE_NOT_GGUF'));
      expect(llm.status).toBe('corrupt');
      expect((await llm.verifyIntegrity()).ok).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports resumable download, SHA-256 verification, corrupt recovery, and relay HTTP APIs', async () => {
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-mgr-'));
    const zipBytes = Buffer.from('FAKE_ZIP_ARCHIVE_CONTENT_WITH_SUFFICIENT_SIZE'.repeat(60));
    const modelBytes = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(64 * 1024, 0x2a)]);
    const zipSha = sha256Hex(zipBytes);
    const modelSha = sha256Hex(modelBytes);
    let rangeRequests = 0;

    const server = createServer((req, res) => {
      if (req.url === '/runtime.zip') {
        res.writeHead(200, { 'Content-Length': String(zipBytes.length) }).end(zipBytes);
        return;
      }
      if (req.url === '/model.gguf') {
        const range = req.headers.range;
        if (range && typeof range === 'string') {
          rangeRequests += 1;
          const m = range.match(/bytes=(\d+)-/);
          const start = m ? Number(m[1]) : 0;
          const slice = modelBytes.subarray(start);
          res.writeHead(206, {
            'Content-Length': String(slice.length),
            'Content-Range': `bytes ${start}-${modelBytes.length - 1}/${modelBytes.length}`,
          });
          res.end(slice);
          return;
        }
        res.writeHead(200, { 'Content-Length': String(modelBytes.length) });
        res.end(modelBytes);
        return;
      }
      res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('HTTP mock bind failed');
    const base = `http://127.0.0.1:${addr.port}`;

    // Pre-seed a half-downloaded .part file to exercise Range resume recovery
    fs.writeFileSync(path.join(targetDir, `${MODEL_FILE}.part`), modelBytes.subarray(0, 16384));

    const localModel = new LocalLlama(targetDir, { strictExplicit: true, allowUnverifiedSize: true });
    const manager = new LocalModelManager({
      localModel,
      targetDir,
      runtimeUrl: `${base}/runtime.zip`,
      runtimeSha256: zipSha,
      modelUrl: `${base}/model.gguf`,
      modelSha256: modelSha,
      modelExpectedBytes: modelBytes.length,
      minFreeBytes: 1024,
      extractZip: async (_zipPath: string, dest: string) => {
        fs.writeFileSync(path.join(dest, 'llama-server.exe'), Buffer.alloc(4096, 0x4d));
      },
    });

    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      enableAgent: false,
      localAiDir: targetDir,
      localModelOptions: { strictExplicit: true, allowUnverifiedSize: true },
      localModelManager: manager,
      getEnvApiKey: () => '',
    });

    try {
      const { port } = await relay.start();
      expect(manager.getState().resumable).toBe(true);
      await manager.installOrRepair();
      expect(rangeRequests).toBeGreaterThanOrEqual(1);
      expect(manager.getState().phase).toBe('ready');

      const stRes = await fetch(`http://127.0.0.1:${port}/api/local-ai/status`, {
        headers: { 'x-naina-desktop-session': 'test-session' },
      });
      expect(stRes.status).toBe(200);
      const stJson = (await stRes.json()) as { runtime: { status: string }; manager: { phase: string } };
      expect(stJson.runtime.status).toBe('installed');
      expect(stJson.manager.phase).toBe('ready');

      const verRes = await fetch(`http://127.0.0.1:${port}/api/local-ai/verify`, {
        method: 'POST',
        headers: { 'x-naina-desktop-session': 'test-session' },
      });
      expect(((await verRes.json()) as { ok: boolean }).ok).toBe(true);

      // Simulate corrupt installed model -> verify detects corruption cleanly
      fs.writeFileSync(path.join(targetDir, MODEL_FILE), Buffer.from('CORRUPTED'));
      const badVer = await manager.verify();
      expect(badVer.ok).toBe(false);
    } finally {
      await relay.stop();
      server.close();
      server.closeAllConnections();
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  });
});
