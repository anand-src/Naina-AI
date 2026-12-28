import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import {
  LLAMA_DOWNLOAD_URL,
  LLAMA_ZIP_FILE,
  LLAMA_ZIP_SHA256,
  MODEL_DOWNLOAD_URL,
  MODEL_EXPECTED_BYTES,
  MODEL_EXPECTED_SHA256,
  MODEL_FILE,
  resolveLocalAiDirectory,
} from './LocalLlama.mjs';

const execFileAsync = promisify(execFile);
const MIN_REQUIRED_FREE_BYTES = Math.round(2.2 * 1024 ** 3); // 1.83 GB model + 27 MB zip + extraction headroom

async function hashFileSha256(filePath) {
  return await new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

async function defaultExtractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const psScript = `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    windowsHide: true,
    timeout: 90_000,
  });
}

/**
 * In-app verified downloader & corruption recovery manager for Naina's local LLM runtime and Qwen3-1.7B GGUF.
 * Supports disk space check, pause/resume (HTTP Range), SHA-256 verification, and atomic placement.
 */
export class LocalModelManager {
  #targetDir;
  #localModel;
  #fetchImpl;
  #extractZip;
  #runtimeUrl;
  #runtimeSha256;
  #modelUrl;
  #modelSha256;
  #modelExpectedBytes;
  #minFreeBytes;
  #onProgress;
  #abortController = null;
  #pauseRequested = false;

  #state = {
    phase: 'idle', // idle | downloading_runtime | extracting_runtime | downloading_model | verifying | paused | ready | error
    downloadedBytes: 0,
    totalBytes: MODEL_EXPECTED_BYTES,
    progressPercent: 0,
    speedBytesPerSec: 0,
    error: null,
    lastVerifiedAt: null,
  };

  /**
   * @param {{
   *   localModel?: any;
   *   targetDir?: string;
   *   fetchImpl?: typeof fetch;
   *   extractZip?: (zipPath: string, destDir: string) => Promise<void>;
   *   runtimeUrl?: string;
   *   runtimeSha256?: string;
   *   modelUrl?: string;
   *   modelSha256?: string;
   *   modelExpectedBytes?: number;
   *   minFreeBytes?: number;
   *   onProgress?: (state: any) => void;
   * }} [options]
   */
  constructor(options = {}) {
    const envDir = process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'NainaAI', 'local-ai')
      : path.join(process.cwd(), 'local-ai');
    this.#localModel = options.localModel || null;
    this.#targetDir = path.resolve(
      options.targetDir || this.#localModel?.directory || resolveLocalAiDirectory() || envDir
    );
    this.#fetchImpl = options.fetchImpl || fetch;
    this.#extractZip = options.extractZip || defaultExtractZip;
    this.#runtimeUrl = options.runtimeUrl || LLAMA_DOWNLOAD_URL;
    this.#runtimeSha256 = (options.runtimeSha256 ?? LLAMA_ZIP_SHA256).toLowerCase();
    this.#modelUrl = options.modelUrl || MODEL_DOWNLOAD_URL;
    this.#modelSha256 = (options.modelSha256 ?? MODEL_EXPECTED_SHA256).toLowerCase();
    this.#modelExpectedBytes = Number.isFinite(Number(options.modelExpectedBytes))
      ? Number(options.modelExpectedBytes)
      : MODEL_EXPECTED_BYTES;
    this.#minFreeBytes = Number.isFinite(Number(options.minFreeBytes))
      ? Number(options.minFreeBytes)
      : MIN_REQUIRED_FREE_BYTES;
    this.#onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  }

  get targetDir() {
    return this.#targetDir;
  }

  #emit() {
    if (!this.#onProgress) return;
    try {
      this.#onProgress(this.getState());
    } catch {
      // ignore UI listener errors
    }
  }

  checkDiskSpace() {
    const checkPath = fs.existsSync(this.#targetDir) ? this.#targetDir : path.dirname(this.#targetDir);
    fs.mkdirSync(checkPath, { recursive: true });
    try {
      const stats = fs.statfsSync(checkPath);
      const freeBytes = Number(stats.bavail) * Number(stats.bsize);
      const partialPath = path.join(this.#targetDir, `${MODEL_FILE}.part`);
      const partialBytes = fs.existsSync(partialPath) ? fs.statSync(partialPath).size : 0;
      const neededBytes = Math.max(0, this.#minFreeBytes - partialBytes);
      return {
        ok: freeBytes >= neededBytes,
        freeBytes,
        requiredBytes: neededBytes,
      };
    } catch {
      return { ok: true, freeBytes: null, requiredBytes: this.#minFreeBytes };
    }
  }

  getState() {
    const modelStatus = this.#localModel ? this.#localModel.status : (
      fs.existsSync(path.join(this.#targetDir, 'llama-server.exe')) &&
      fs.existsSync(path.join(this.#targetDir, MODEL_FILE))
        ? 'installed'
        : 'missing'
    );
    const partialModel = path.join(this.#targetDir, `${MODEL_FILE}.part`);
    const partialBytes = fs.existsSync(partialModel) ? fs.statSync(partialModel).size : 0;
    const disk = this.checkDiskSpace();
    return {
      modelStatus,
      targetDir: this.#targetDir,
      modelFile: MODEL_FILE,
      expectedBytes: this.#modelExpectedBytes,
      expectedSha256: this.#modelSha256,
      downloadSizeDisclosureMb: Math.round((this.#modelExpectedBytes + 27_446_602) / (1024 * 1024)),
      partialBytes,
      resumable: partialBytes > 0,
      freeDiskBytes: disk.freeBytes,
      requiredDiskBytes: disk.requiredBytes,
      hasEnoughDiskSpace: disk.ok,
      ...this.#state,
    };
  }

  async #downloadResumable({ url, destPartPath, expectedTotal = null, expectedSha256 = null, phaseLabel }) {
    fs.mkdirSync(path.dirname(destPartPath), { recursive: true });
    let existingBytes = fs.existsSync(destPartPath) ? fs.statSync(destPartPath).size : 0;
    const headers = {};
    if (existingBytes > 0) {
      headers.Range = `bytes=${existingBytes}-`;
    }

    const res = await this.#fetchImpl(url, {
      headers,
      signal: this.#abortController.signal,
    });

    if (res.status === 416 && expectedTotal && existingBytes === expectedTotal) {
      // Already completely downloaded in .part
    } else if (!res.ok && res.status !== 206) {
      throw new Error(`Download failed (${res.status}) for ${phaseLabel}`);
    } else {
      const append = res.status === 206 && existingBytes > 0;
      if (!append && existingBytes > 0) {
        // Server ignored Range and restarted from byte 0
        existingBytes = 0;
      }
      const contentLen = Number(res.headers.get('content-length') || 0);
      const totalBytes = expectedTotal || (append ? existingBytes + contentLen : contentLen) || this.#modelExpectedBytes;
      let downloaded = existingBytes;
      const startedAt = Date.now();
      let lastEmit = 0;

      const writeStream = fs.createWriteStream(destPartPath, { flags: append ? 'a' : 'w' });
      try {
        const body = res.body;
        if (!body) throw new Error('Empty response body during download.');
        const nodeStream = typeof body.getReader === 'function' ? Readable.fromWeb(body) : body;
        for await (const chunk of nodeStream) {
          if (this.#abortController.signal.aborted) {
            throw new Error(this.#pauseRequested ? 'Download paused.' : 'Download cancelled.');
          }
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (!writeStream.write(buf)) {
            await new Promise((r) => writeStream.once('drain', r));
          }
          downloaded += buf.length;
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
            const deltaBytes = downloaded - existingBytes;
            this.#state = {
              ...this.#state,
              phase: phaseLabel,
              downloadedBytes: downloaded,
              totalBytes,
              progressPercent: totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0,
              speedBytesPerSec: Math.round(deltaBytes / elapsedSec),
              error: null,
            };
            this.#emit();
          }
        }
      } finally {
        await new Promise((resolve) => writeStream.end(resolve));
      }
    }

    if (expectedSha256) {
      this.#state = { ...this.#state, phase: 'verifying', error: null };
      this.#emit();
      const digest = await hashFileSha256(destPartPath);
      if (digest !== expectedSha256.toLowerCase()) {
        try {
          fs.unlinkSync(destPartPath);
        } catch {}
        throw new Error(`SHA-256 verification failed for ${path.basename(destPartPath)}. Corrupt download was removed.`);
      }
    }
  }

  async installOrRepair() {
    if (this.#abortController && ['downloading_runtime', 'extracting_runtime', 'downloading_model', 'verifying'].includes(this.#state.phase)) {
      return this.getState();
    }
    const disk = this.checkDiskSpace();
    if (!disk.ok) {
      this.#state = {
        ...this.#state,
        phase: 'error',
        error: `Kam se kam ${Math.ceil(disk.requiredBytes / (1024 ** 2))} MB free disk space chahiye.`,
      };
      this.#emit();
      return this.getState();
    }

    this.#pauseRequested = false;
    this.#abortController = new AbortController();
    fs.mkdirSync(this.#targetDir, { recursive: true });

    const exePath = path.join(this.#targetDir, 'llama-server.exe');
    const modelPath = path.join(this.#targetDir, MODEL_FILE);
    const zipPartPath = path.join(this.#targetDir, `${LLAMA_ZIP_FILE}.part`);
    const zipFinalPath = path.join(this.#targetDir, LLAMA_ZIP_FILE);
    const modelPartPath = path.join(this.#targetDir, `${MODEL_FILE}.part`);

    try {
      // Remove corrupt installed GGUF before re-downloading
      if (fs.existsSync(modelPath)) {
        const sizeOk = fs.statSync(modelPath).size === this.#modelExpectedBytes;
        const hashOk = sizeOk && (await hashFileSha256(modelPath)) === this.#modelSha256;
        if (!hashOk) {
          fs.unlinkSync(modelPath);
        }
      }

      if (!fs.existsSync(exePath) || fs.statSync(exePath).size < 1024) {
        this.#state = { ...this.#state, phase: 'downloading_runtime', downloadedBytes: 0, totalBytes: 27_446_602, progressPercent: 0, error: null };
        this.#emit();
        await this.#downloadResumable({
          url: this.#runtimeUrl,
          destPartPath: zipPartPath,
          expectedSha256: this.#runtimeSha256 || null,
          phaseLabel: 'downloading_runtime',
        });
        fs.renameSync(zipPartPath, zipFinalPath);
        this.#state = { ...this.#state, phase: 'extracting_runtime', error: null };
        this.#emit();
        await this.#extractZip(zipFinalPath, this.#targetDir);
        try {
          fs.unlinkSync(zipFinalPath);
        } catch {}
        if (!fs.existsSync(exePath)) {
          throw new Error('llama-server.exe was missing after extracting runtime archive.');
        }
      }

      if (!fs.existsSync(modelPath)) {
        this.#state = {
          ...this.#state,
          phase: 'downloading_model',
          downloadedBytes: fs.existsSync(modelPartPath) ? fs.statSync(modelPartPath).size : 0,
          totalBytes: this.#modelExpectedBytes,
          progressPercent: 0,
          error: null,
        };
        this.#emit();
        await this.#downloadResumable({
          url: this.#modelUrl,
          destPartPath: modelPartPath,
          expectedTotal: this.#modelExpectedBytes,
          expectedSha256: this.#modelSha256 || null,
          phaseLabel: 'downloading_model',
        });
        const finalStat = fs.statSync(modelPartPath);
        if (finalStat.size !== this.#modelExpectedBytes) {
          fs.unlinkSync(modelPartPath);
          throw new Error(`Model size mismatch (${finalStat.size} vs expected ${this.#modelExpectedBytes}).`);
        }
        fs.renameSync(modelPartPath, modelPath);
      }

      this.#localModel?.setDirectory?.(this.#targetDir, { strict: true });
      this.#state = {
        phase: 'ready',
        downloadedBytes: this.#modelExpectedBytes,
        totalBytes: this.#modelExpectedBytes,
        progressPercent: 100,
        speedBytesPerSec: 0,
        error: null,
        lastVerifiedAt: Date.now(),
      };
      this.#emit();
    } catch (err) {
      if (this.#pauseRequested) {
        const partial = fs.existsSync(modelPartPath) ? fs.statSync(modelPartPath).size : 0;
        this.#state = {
          ...this.#state,
          phase: 'paused',
          downloadedBytes: partial,
          speedBytesPerSec: 0,
          error: null,
        };
      } else {
        this.#state = {
          ...this.#state,
          phase: 'error',
          speedBytesPerSec: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      this.#emit();
    } finally {
      this.#abortController = null;
      this.#pauseRequested = false;
    }
    return this.getState();
  }

  pause() {
    if (!this.#abortController) return this.getState();
    this.#pauseRequested = true;
    this.#abortController.abort();
    return this.getState();
  }

  cancel({ deletePartial = true } = {}) {
    this.#pauseRequested = false;
    if (this.#abortController) {
      this.#abortController.abort();
      this.#abortController = null;
    }
    if (deletePartial) {
      for (const part of [`${MODEL_FILE}.part`, `${LLAMA_ZIP_FILE}.part`]) {
        const p = path.join(this.#targetDir, part);
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {}
      }
    }
    this.#state = {
      phase: 'idle',
      downloadedBytes: 0,
      totalBytes: this.#modelExpectedBytes,
      progressPercent: 0,
      speedBytesPerSec: 0,
      error: null,
      lastVerifiedAt: this.#state.lastVerifiedAt,
    };
    this.#emit();
    return this.getState();
  }

  async verify() {
    if (!this.#localModel) {
      const modelPath = path.join(this.#targetDir, MODEL_FILE);
      if (!fs.existsSync(modelPath)) return { ok: false, status: 'missing' };
      const digest = await hashFileSha256(modelPath);
      const ok = digest === this.#modelSha256 && fs.statSync(modelPath).size === this.#modelExpectedBytes;
      return { ok, status: ok ? 'installed' : 'corrupt', sha256: digest };
    }
    return await this.#localModel.verifyIntegrity();
  }

  removeModel() {
    this.cancel({ deletePartial: true });
    this.#localModel?.close?.();
    const modelPath = path.join(this.#targetDir, MODEL_FILE);
    try {
      if (fs.existsSync(modelPath)) fs.unlinkSync(modelPath);
    } catch {}
    this.#localModel?.setDirectory?.(this.#targetDir, { strict: true });
    return this.getState();
  }
}
