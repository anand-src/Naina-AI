import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createReadStream, existsSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { availableParallelism, freemem, totalmem } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OpenAiChat } from './OpenAiChat.mjs';

export const MODEL_FILE = 'Qwen3-1.7B-Q8_0.gguf';
export const MODEL_EXPECTED_BYTES = 1834426016;
export const MODEL_EXPECTED_SHA256 = '061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a';
export const LLAMA_ZIP_FILE = 'llama-b13368-bin-win-cpu-x64.zip';
export const LLAMA_ZIP_SHA256 = '6ddc1b22f4d41c191097cb1474e6ccc64d76f006c2b178cb04c61e64cddc103f';
export const LLAMA_DOWNLOAD_URL =
  'https://github.com/ggml-org/llama.cpp/releases/download/b13368/llama-b13368-bin-win-cpu-x64.zip';
export const MODEL_DOWNLOAD_URL =
  'https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/90862c4b9d2787eaed51d12237eafdfe7c5f6077/Qwen3-1.7B-Q8_0.gguf';

const GIB = 1024 ** 3;

export function getLocalAiSearchCandidates({ env = process.env, explicitDir = null } = {}) {
  const candidates = [];
  if (explicitDir && typeof explicitDir === 'string' && explicitDir.trim()) {
    candidates.push(path.resolve(explicitDir.trim()));
  }
  const envDir = typeof env.NAINA_LOCAL_AI_DIR === 'string' ? env.NAINA_LOCAL_AI_DIR.trim() : '';
  if (envDir) {
    candidates.push(path.resolve(envDir));
  }
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.trim()) {
    candidates.push(path.join(process.resourcesPath, 'local-ai'));
  }
  const localAppData = typeof env.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : '';
  if (localAppData) {
    candidates.push(path.join(localAppData, 'NainaLocalAI'));
    candidates.push(path.join(localAppData, 'NainaAI', 'local-ai'));
  }
  const appData = typeof env.APPDATA === 'string' ? env.APPDATA.trim() : '';
  if (appData) {
    candidates.push(path.join(appData, 'naina-voice', 'local-ai'));
  }
  return Array.from(new Set(candidates));
}

export function resolveLocalAiDirectory(explicitDir = null, { env = process.env, strictExplicit = false } = {}) {
  if (strictExplicit && explicitDir) {
    return path.resolve(explicitDir);
  }
  const candidates = getLocalAiSearchCandidates({ env, explicitDir });
  // First pass: prefer complete runtime + model directories
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'llama-server.exe')) && existsSync(path.join(dir, MODEL_FILE))) {
      return dir;
    }
  }
  // Second pass: surface partial/corrupt model installs so UI never falsely claims clean missing vs corrupt
  for (const dir of candidates) {
    if (existsSync(path.join(dir, MODEL_FILE)) || existsSync(path.join(dir, 'llama-server.exe'))) {
      return dir;
    }
  }
  return candidates[0] || null;
}

function isValidGgufHeader(filePath) {
  let fd = null;
  try {
    fd = openSync(filePath, 'r');
    const header = Buffer.alloc(4);
    const bytesRead = readSync(fd, header, 0, 4, 0);
    return bytesRead === 4 && header.toString('ascii') === 'GGUF';
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

export class LocalLlama {
  #child = null;
  #client = null;
  #idleTimer = null;
  #active = false;
  #cooldownUntil = 0;
  #loadingProgress = 0;
  #corruptReason = null;
  #lastError = null;
  #allowUnverifiedSize = false;
  #gpuLayers = 0;
  #onStatusChange = null;

  /**
   * @param {string | null} [directory]
   * @param {{ allowUnverifiedSize?: boolean; strictExplicit?: boolean; gpuLayers?: number; onStatusChange?: (snap: any) => void }} [options]
   */
  constructor(directory = null, options = {}) {
    this.#allowUnverifiedSize = Boolean(options.allowUnverifiedSize);
    this.#onStatusChange = typeof options.onStatusChange === 'function' ? options.onStatusChange : null;
    const rawGpu = options.gpuLayers ?? process.env.NAINA_LOCAL_GPU_LAYERS ?? 0;
    this.#gpuLayers = Number.isFinite(Number(rawGpu)) ? Math.max(0, Math.min(99, Math.trunc(Number(rawGpu)))) : 0;
    const resolved = resolveLocalAiDirectory(directory, { strictExplicit: Boolean(directory) || Boolean(options.strictExplicit) });
    this.directory = resolved;
    this.executable = resolved ? path.join(resolved, 'llama-server.exe') : null;
    this.modelFile = resolved ? path.join(resolved, MODEL_FILE) : null;
  }

  setDirectory(directory, { strict = true } = {}) {
    this.close();
    this.#corruptReason = null;
    this.#lastError = null;
    this.#cooldownUntil = 0;
    const resolved = resolveLocalAiDirectory(directory, { strictExplicit: strict });
    this.directory = resolved;
    this.executable = resolved ? path.join(resolved, 'llama-server.exe') : null;
    this.modelFile = resolved ? path.join(resolved, MODEL_FILE) : null;
    this.#emitStatus();
  }

  #emitStatus() {
    if (!this.#onStatusChange) return;
    try {
      this.#onStatusChange({
        status: this.status,
        loadingProgress: this.loadingProgress,
        corruptReason: this.#corruptReason,
        lastError: this.#lastError,
      });
    } catch {
      // ignore listener error
    }
  }

  get loadingProgress() {
    if (this.#client) return 100;
    if (this.#child) return this.#loadingProgress;
    return 0;
  }

  get status() {
    if (!this.executable || !this.modelFile || !existsSync(this.executable) || !existsSync(this.modelFile)) {
      return 'missing';
    }
    try {
      const exeStat = statSync(this.executable);
      const modelStat = statSync(this.modelFile);
      if (!exeStat.isFile() || exeStat.size < 1024 || !modelStat.isFile() || modelStat.size === 0) {
        this.#corruptReason = 'Empty or invalid binary/model file on disk.';
        return 'corrupt';
      }
      if (!this.#allowUnverifiedSize && (modelStat.size !== MODEL_EXPECTED_BYTES || !isValidGgufHeader(this.modelFile))) {
        this.#corruptReason =
          modelStat.size !== MODEL_EXPECTED_BYTES
            ? `Model size mismatch (${modelStat.size} vs expected ${MODEL_EXPECTED_BYTES} bytes).`
            : 'Invalid GGUF file header.';
        return 'corrupt';
      }
    } catch {
      return 'missing';
    }
    if (this.#corruptReason) return 'corrupt';
    if (this.#client) return 'ready';
    if (this.#child) return 'loading';
    if (Date.now() < this.#cooldownUntil) return 'unavailable';
    return 'installed';
  }

  getInfo() {
    const st = this.status;
    let modelBytes = 0;
    if (this.modelFile && existsSync(this.modelFile)) {
      try {
        modelBytes = statSync(this.modelFile).size;
      } catch {
        modelBytes = 0;
      }
    }
    return {
      status: st,
      loadingProgress: this.loadingProgress,
      directory: this.directory,
      executableExists: Boolean(this.executable && existsSync(this.executable)),
      modelExists: Boolean(this.modelFile && existsSync(this.modelFile)),
      modelFile: MODEL_FILE,
      modelBytes,
      expectedBytes: MODEL_EXPECTED_BYTES,
      expectedSha256: MODEL_EXPECTED_SHA256,
      gpuLayers: this.#gpuLayers,
      corruptReason: st === 'corrupt' ? this.#corruptReason : null,
      lastError: this.#lastError,
    };
  }

  async verifyIntegrity(signal = null) {
    if (!this.executable || !this.modelFile || !existsSync(this.executable) || !existsSync(this.modelFile)) {
      return { ok: false, status: 'missing', reason: 'Runtime executable or model file missing.' };
    }
    const modelStat = statSync(this.modelFile);
    if (!this.#allowUnverifiedSize && modelStat.size !== MODEL_EXPECTED_BYTES) {
      this.#corruptReason = `Expected ${MODEL_EXPECTED_BYTES} bytes, found ${modelStat.size} bytes.`;
      this.#emitStatus();
      return {
        ok: false,
        status: 'corrupt',
        actualBytes: modelStat.size,
        expectedBytes: MODEL_EXPECTED_BYTES,
        reason: this.#corruptReason,
      };
    }
    if (!isValidGgufHeader(this.modelFile)) {
      this.#corruptReason = 'Invalid GGUF header.';
      this.#emitStatus();
      return { ok: false, status: 'corrupt', reason: this.#corruptReason };
    }
    const sha256 = await new Promise((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = createReadStream(this.modelFile);
      const onAbort = () => {
        stream.destroy(new Error('Verification aborted'));
      };
      if (signal) {
        if (signal.aborted) return reject(new Error('Verification aborted'));
        signal.addEventListener('abort', onAbort, { once: true });
      }
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', (err) => {
        signal?.removeEventListener?.('abort', onAbort);
        reject(err);
      });
      stream.on('end', () => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve(hash.digest('hex'));
      });
    });
    if (!this.#allowUnverifiedSize && sha256.toLowerCase() !== MODEL_EXPECTED_SHA256) {
      this.#corruptReason = 'Model SHA-256 verification failed.';
      this.#emitStatus();
      return {
        ok: false,
        status: 'corrupt',
        sha256,
        expectedSha256: MODEL_EXPECTED_SHA256,
        reason: this.#corruptReason,
      };
    }
    this.#corruptReason = null;
    this.#emitStatus();
    return {
      ok: true,
      status: this.status,
      sha256,
      actualBytes: modelStat.size,
      expectedBytes: MODEL_EXPECTED_BYTES,
    };
  }

  async #start(signal) {
    if (this.#client) return this.#client;
    const st = this.status;
    if (st === 'corrupt') throw new Error(this.#corruptReason || 'Local model file is corrupt.');
    if (st !== 'installed' || freemem() < 1.25 * GIB) throw new Error('Local model unavailable.');
    const lowMemory = totalmem() < 8 * GIB || freemem() < 2.5 * GIB;
    const port = randomInt(20000, 61000);
    const key = randomBytes(32).toString('hex');
    const context = lowMemory ? 1536 : 3072;
    const gpuArgs = this.#gpuLayers > 0
      ? ['--n-gpu-layers', String(this.#gpuLayers)]
      : ['--device', 'none', '--n-gpu-layers', '0'];
    const args = [
      '--model', this.modelFile, '--alias', 'qwen3-1.7b', '--host', '127.0.0.1', '--port', String(port),
      '--api-key', key, '--offline', ...gpuArgs, '--no-webui', '--no-slots',
      '--parallel', '1', '--ctx-size', String(context), '--batch-size', '256',
      '--threads', String(Math.max(1, Math.min(6, availableParallelism() - 2))), '--reasoning', 'off',
    ];
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP'].map((name) => [name, process.env[name]]));
    this.#loadingProgress = 5;
    this.#lastError = null;
    const child = spawn(this.executable, args, {
      cwd: path.dirname(this.executable), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env,
    });
    this.#child = child;
    this.#emitStatus();

    let listening = false;
    let tail = '';
    child.stderr.on('data', (chunk) => {
      tail = (tail + chunk.toString()).slice(-4096);
      if (tail.includes('load_tensors:')) {
        this.#loadingProgress = Math.max(this.#loadingProgress, 45);
        this.#emitStatus();
      }
      if (tail.includes('kv_cache') || tail.includes('llama_init_from_model')) {
        this.#loadingProgress = Math.max(this.#loadingProgress, 75);
        this.#emitStatus();
      }
      if (tail.includes(`127.0.0.1:${port}`)) {
        listening = true;
        this.#loadingProgress = Math.max(this.#loadingProgress, 90);
        this.#emitStatus();
      }
    });
    const reset = () => {
      if (this.#child !== child) return;
      this.#child = null;
      this.#client = null;
      this.#loadingProgress = 0;
      this.#emitStatus();
    };
    child.once('error', reset);
    child.once('exit', reset);
    const client = new OpenAiChat({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: key, model: 'qwen3-1.7b' });
    while (this.#child === child && !signal.aborted) {
      if (listening) {
        const models = await client.listModels(signal).catch(() => []);
        if (this.#child === child && models.includes(client.model)) {
          this.#client = client;
          this.#loadingProgress = 100;
          this.#emitStatus();
          return client;
        }
      }
      await delay(200, undefined, { signal });
    }
    throw new Error(signal?.aborted ? 'Local runtime start cancelled.' : 'Local runtime did not start.');
  }

  async chat({ messages, signal, onDelta }) {
    if (this.#active) throw new Error('Local model busy.');
    this.#active = true;
    clearTimeout(this.#idleTimer);
    const deadline = AbortSignal.any([AbortSignal.timeout(55_000), ...(signal ? [signal] : [])]);
    try {
      const client = await this.#start(deadline);
      return await client.chat({
        messages, signal: deadline, onDelta, maxTokens: 180,
        options: { temperature: 0.3, chat_template_kwargs: { enable_thinking: false }, stream_options: { include_usage: true } },
      });
    } catch (error) {
      this.#lastError = error instanceof Error ? error.message : String(error);
      if (!signal?.aborted) this.#cooldownUntil = Date.now() + 10_000;
      this.close();
      throw error;
    } finally {
      this.#active = false;
      if (this.#child) {
        this.#idleTimer = setTimeout(() => this.close(), 120_000);
        this.#idleTimer.unref();
      }
    }
  }

  close() {
    clearTimeout(this.#idleTimer);
    const child = this.#child;
    this.#child = null;
    this.#client = null;
    this.#loadingProgress = 0;
    child?.kill();
    this.#emitStatus();
  }
}
