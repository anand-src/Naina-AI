import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');

export function resolvePythonExecutable(rootDir = ROOT_DIR) {
  const venvWin = path.join(rootDir, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venvWin)) {
    return { command: venvWin, isVenv: true, isBundledBinary: false };
  }
  const venvPosix = path.join(rootDir, '.venv', 'bin', 'python');
  if (fs.existsSync(venvPosix)) {
    return { command: venvPosix, isVenv: true, isBundledBinary: false };
  }
  return { command: 'python', isVenv: false, isBundledBinary: false };
}

export function resolveAgentCommand(options = {}) {
  const explicitExe =
    typeof options.agentExecutable === 'string' && options.agentExecutable.trim()
      ? path.resolve(options.agentExecutable.trim())
      : '';
  if (explicitExe) {
    return {
      command: explicitExe,
      args: [],
      cwd: path.dirname(explicitExe),
      isBundledBinary: true,
      isVenv: false,
      missingExecutable: !fs.existsSync(explicitExe),
    };
  }

  const rootDir = options.rootDir ?? ROOT_DIR;
  const candidateResources = [
    process.resourcesPath ? path.join(process.resourcesPath, 'agent', 'naina-agent.exe') : '',
    path.join(rootDir, 'resources', 'agent', 'naina-agent.exe'),
  ].filter(Boolean);

  for (const cand of candidateResources) {
    if (fs.existsSync(cand)) {
      return {
        command: cand,
        args: [],
        cwd: path.dirname(cand),
        isBundledBinary: true,
        isVenv: false,
      };
    }
  }

  const py = resolvePythonExecutable(rootDir);
  return {
    command: py.command,
    args: ['-u', '-m', 'agent.main'],
    cwd: rootDir,
    isBundledBinary: false,
    isVenv: py.isVenv,
  };
}

function makeCancelError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export class AgentBridge extends EventEmitter {
  constructor(options = {}) {
    super();
    this.rootDir = options.rootDir ?? ROOT_DIR;
    this.spawnImpl = options.spawnImpl ?? spawn;
    this.pythonCommandOverride = options.pythonCommand ?? null;
    this.agentExecutableOverride = options.agentExecutable ?? null;
    this.envOverrides = options.envOverrides ?? {};
    this.readyTimeoutMs = options.readyTimeoutMs ?? 8000;
    this.healthIntervalMs = options.healthIntervalMs ?? 20_000;
    this.maxRestartsInWindow = options.maxRestartsInWindow ?? 3;
    this.restartWindowMs = options.restartWindowMs ?? 60_000;

    this.status = 'offline'; // 'offline' | 'starting' | 'online' | 'error'
    this.statusMessage = 'Agent not started';
    this.deps = {};
    this.approvedLocations = {};
    this.hotkey = { registered: false, combo: 'Ctrl+Alt+Shift+X' };
    this.child = null;
    this.rl = null;
    this.startPromise = null;
    this.stopping = false;
    this.pendingRequests = new Map();
    this.dispatchQueue = [];
    this.dispatchBusy = false;
    this.nextId = 1;
    this.healthTimer = null;
    this.restartTimer = null;
    this.restartTimestamps = [];
  }

  getInfo() {
    return {
      status: this.status,
      message: this.statusMessage,
      deps: { ...this.deps },
      approvedLocations: { ...this.approvedLocations },
      hotkey: { ...this.hotkey },
      pid: this.child?.pid ?? null,
    };
  }

  setStatus(status, message) {
    this.status = status;
    this.statusMessage = message;
    this.emit('status', this.getInfo());
  }

  async start() {
    if (this.status === 'online' && this.child) {
      return this.getInfo();
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.stopping = false;
    this.startPromise = this._spawnAndWaitReady().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async _spawnAndWaitReady() {
    if (this.child) {
      return this.getInfo();
    }

    const resolved = this.pythonCommandOverride
      ? {
          command: this.pythonCommandOverride,
          args: ['-u', '-m', 'agent.main'],
          cwd: this.rootDir,
          isVenv: true,
          isBundledBinary: false,
          missingExecutable: false,
        }
      : resolveAgentCommand({
          rootDir: this.rootDir,
          agentExecutable: this.agentExecutableOverride,
        });

    if (resolved.missingExecutable) {
      const msg = `Bundled Windows agent (${path.basename(resolved.command)}) is missing. Voice conversation remains available without PC control.`;
      this.setStatus('error', msg);
      return this.getInfo();
    }

    this.setStatus('starting', 'Starting Windows local agent...');

    return new Promise((resolve) => {
      let settled = false;
      let proc;
      try {
        proc = this.spawnImpl(resolved.command, resolved.args, {
          cwd: resolved.cwd,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: {
            ...process.env,
            ...this.envOverrides,
            PYTHONUTF8: '1',
            PYTHONIOENCODING: 'utf-8',
          },
        });
      } catch (err) {
        const msg = `Failed to launch Windows agent (${path.basename(resolved.command)}): ${err.message}`;
        this.setStatus('error', msg);
        resolve(this.getInfo());
        return;
      }

      this.child = proc;

      const readyTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this._cleanupChildHandles(proc);
        this.setStatus('error', 'Windows agent readiness handshake timed out.');
        resolve(this.getInfo());
      }, this.readyTimeoutMs);

      const finishReady = (info) => {
        if (settled) return;
        settled = true;
        clearTimeout(readyTimer);
        resolve(info);
      };

      const rl = readline.createInterface({ input: proc.stdout });
      this.rl = rl;

      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }

        if (msg.type === 'emergency_hotkey') {
          this.cancelQueued('emergency_stopped');
          this.emit('emergency_hotkey', msg);
          return;
        }

        if (msg.type === 'wake_detected') {
          this.emit('wake_detected', msg);
          return;
        }

        if (msg.type === 'ready') {
          this.deps = msg.deps || {};
          this.approvedLocations = msg.approved_locations || {};
          if (msg.hotkey) {
            this.hotkey = msg.hotkey;
          }
          if (!msg.ok) {
            const missingList = Array.isArray(msg.missing) ? msg.missing.join(', ') : 'unknown';
            this.setStatus(
              'error',
              `Python agent missing required dependencies: ${missingList}. Run .venv setup from AGENT_SETUP.md.`
            );
            finishReady(this.getInfo());
            return;
          }
          this.setStatus('online', 'Agent Online');
          this._startHealthLoop();
          finishReady(this.getInfo());
          return;
        }

        if (msg.id !== undefined && this.pendingRequests.has(msg.id)) {
          const pending = this.pendingRequests.get(msg.id);
          this.pendingRequests.delete(msg.id);
          clearTimeout(pending.timer);
          if (pending.abortCleanup) pending.abortCleanup();

          if (msg.ok) {
            pending.resolve(msg.result);
          } else {
            const errMsg = msg.error?.message || 'Agent execution error';
            const err = new Error(errMsg);
            err.code = msg.error?.code || 'execution_error';
            pending.reject(err);
          }
        }
      });

      proc.stderr?.on('data', () => {
        // Keep stderr non-fatal and free of stdout framing corruption
      });

      proc.once('error', (err) => {
        const hint = resolved.isVenv
          ? err.message
          : 'Python virtual environment (.venv) or python executable was not found.';
        this._rejectPendingAll(new Error(`Agent process error: ${hint}`));
        this._cleanupChildHandles(proc);
        this.setStatus('error', `Agent unavailable: ${hint}`);
        finishReady(this.getInfo());
      });

      proc.once('exit', (code, signal) => {
        const wasExpected = this.stopping;
        this._rejectPendingAll(
          new Error(`Windows agent exited unexpectedly (code=${code}, signal=${signal}).`)
        );
        this._cleanupChildHandles(proc);

        if (wasExpected) {
          this.setStatus('offline', 'Agent Offline');
          finishReady(this.getInfo());
          return;
        }

        this.setStatus('offline', `Agent stopped unexpectedly (code ${code ?? signal}).`);
        finishReady(this.getInfo());
        this._scheduleRecovery();
      });
    });
  }

  _scheduleRecovery() {
    if (this.stopping || this.restartTimer) return;
    const now = Date.now();
    this.restartTimestamps = this.restartTimestamps.filter(
      (ts) => now - ts < this.restartWindowMs
    );

    if (this.restartTimestamps.length >= this.maxRestartsInWindow) {
      this.setStatus(
        'error',
        'Windows agent crashed repeatedly. Automatic recovery paused — check Python dependencies.'
      );
      return;
    }

    const attempt = this.restartTimestamps.length;
    this.restartTimestamps.push(now);
    const delayMs = [500, 1500, 3000][attempt] ?? 3000;

    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.stopping) {
        void this.start();
      }
    }, delayMs);
  }

  _startHealthLoop() {
    this._stopHealthLoop();
    if (this.healthIntervalMs <= 0) return;
    this.healthTimer = setInterval(() => {
      if (this.status !== 'online' || !this.child) return;
      void this._sendRequest({ type: 'ping' }, 4000).catch(() => {
        // Exit handler manages recovery if process died
      });
    }, this.healthIntervalMs);
  }

  _stopHealthLoop() {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  _cleanupChildHandles(proc) {
    this._stopHealthLoop();
    if (this.rl) {
      try {
        this.rl.close();
      } catch {
        // Ignore
      }
      this.rl = null;
    }
    if (this.child === proc) {
      this.child = null;
    }
  }

  _rejectPendingAll(err) {
    while (this.dispatchQueue.length > 0) {
      const item = this.dispatchQueue.shift();
      item?.abortCleanup?.();
      item?.reject(err);
    }
    for (const [id, pending] of this.pendingRequests.entries()) {
      clearTimeout(pending.timer);
      pending.abortCleanup?.();
      this.pendingRequests.delete(id);
      pending.reject(err);
    }
  }

  _sendCooperativeCancel(targetReqId) {
    if (!this.child || !this.child.stdin || this.child.stdin.destroyed) return;
    try {
      const cancelId = this.nextId++;
      this.child.stdin.write(
        JSON.stringify({ id: cancelId, type: 'cancel', target_id: targetReqId }) + '\n'
      );
    } catch {
      // Ignore write failures during shutdown
    }
  }

  _sendRequest(payload, timeoutMs = 15_000, execOptions = {}) {
    const { signal, canDispatch, onDispatch } = execOptions;

    if (signal?.aborted || (canDispatch && !canDispatch())) {
      return Promise.reject(
        makeCancelError('cancelled_before_dispatch', 'Action cancelled before dispatch.')
      );
    }

    if (!this.child || !this.child.stdin || this.child.stdin.destroyed) {
      return Promise.reject(new Error('Windows agent process is not running.'));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        this._sendCooperativeCancel(id);
        if (onAbort && signal) signal.removeEventListener('abort', onAbort);
        reject(
          new Error(
            `Agent request '${payload.tool || payload.type}' timed out after ${timeoutMs}ms.`
          )
        );
      }, timeoutMs);

      const onAbort = () => {
        this._sendCooperativeCancel(id);
      };

      const abortCleanup = () => {
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      // Final synchronous gate immediately before writing to worker stdin.
      if (signal?.aborted || (canDispatch && !canDispatch())) {
        clearTimeout(timer);
        abortCleanup();
        reject(
          makeCancelError('cancelled_before_dispatch', 'Action cancelled before worker dispatch.')
        );
        return;
      }

      onDispatch?.();
      this.pendingRequests.set(id, { resolve, reject, timer, abortCleanup });

      try {
        this.child.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
      } catch (err) {
        clearTimeout(timer);
        abortCleanup();
        this.pendingRequests.delete(id);
        reject(err);
      }
    });
  }

  async execute(tool, args = {}, timeoutMs = 15_000, execOptions = {}) {
    const { signal, canDispatch } = execOptions;
    if (signal?.aborted || (canDispatch && !canDispatch())) {
      throw makeCancelError('cancelled_before_dispatch', 'Action cancelled before dispatch.');
    }
    if (this.status !== 'online') {
      throw new Error(`Windows agent is ${this.status} (${this.statusMessage}).`);
    }

    // Serialize through dispatchQueue so queued actions can be cancelled cleanly before hitting stdin.
    return new Promise((resolve, reject) => {
      let settled = false;
      const item = {
        tool,
        args,
        timeoutMs,
        execOptions,
        resolve: (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        },
        abortCleanup: null,
      };

      if (signal) {
        const onQueuedAbort = () => {
          const idx = this.dispatchQueue.indexOf(item);
          if (idx !== -1) {
            this.dispatchQueue.splice(idx, 1);
            item.abortCleanup?.();
            item.reject(
              makeCancelError('cancelled_before_dispatch', 'Queued action cancelled before dispatch.')
            );
          }
        };
        signal.addEventListener('abort', onQueuedAbort, { once: true });
        item.abortCleanup = () => signal.removeEventListener('abort', onQueuedAbort);
      }

      this.dispatchQueue.push(item);
      void this._drainDispatchQueue();
    });
  }

  async _drainDispatchQueue() {
    if (this.dispatchBusy) return;
    this.dispatchBusy = true;
    try {
      while (this.dispatchQueue.length > 0) {
        const item = this.dispatchQueue.shift();
        if (!item) continue;
        item.abortCleanup?.();

        const { signal, canDispatch } = item.execOptions;
        if (signal?.aborted || (canDispatch && !canDispatch())) {
          item.reject(
            makeCancelError('cancelled_before_dispatch', 'Queued action cancelled before dispatch.')
          );
          continue;
        }
        if (this.status !== 'online') {
          item.reject(new Error(`Windows agent is ${this.status} (${this.statusMessage}).`));
          continue;
        }

        try {
          const result = await this._sendRequest(
            { type: 'execute', tool: item.tool, args: item.args },
            item.timeoutMs,
            item.execOptions
          );
          item.resolve(result);
        } catch (err) {
          item.reject(err);
        }
      }
    } finally {
      this.dispatchBusy = false;
    }
  }

  cancelQueued(reason = 'cancelled_before_dispatch') {
    const cancelledCount = this.dispatchQueue.length;
    while (this.dispatchQueue.length > 0) {
      const item = this.dispatchQueue.shift();
      item?.abortCleanup?.();
      item?.reject(makeCancelError(reason, 'Queued action cancelled by Emergency Stop.'));
    }
    return cancelledCount;
  }

  async getWakeStatus() {
    if (!this.child || this.status !== 'online') {
      return {
        available: false,
        engine: 'none',
        enModelPresent: false,
        hiModelPresent: false,
        loaded: false,
        enabled: false,
        missingReason: 'Windows local agent is offline.',
      };
    }
    return this._sendRequest({ type: 'wake_status' }, 4000);
  }

  async getCommandVoiceStatus() {
    if (!this.child || this.status !== 'online') return { available: false };
    return this._sendRequest({ type: 'command_voice_status' }, 3000);
  }

  async transcribeCommand(pcmBase64, language, signal, options = {}) {
    if (!this.child || this.status !== 'online') return { ok: false };
    const allowWhisperRecovery = options?.allowWhisperRecovery !== false;
    return this._sendRequest(
      { type: 'command_transcribe', pcmBase64, language, allowWhisperRecovery },
      18_000,
      { signal }
    );
  }

  async configureWake(options = {}) {
    if (!this.child || this.status !== 'online') {
      throw new Error('Windows local agent is offline.');
    }
    return this._sendRequest({ type: 'wake_configure', ...options }, 15_000);
  }

  feedWakePcm(pcmBase64, generation) {
    if (!this.child || this.status !== 'online') return false;
    if (!pcmBase64 || typeof pcmBase64 !== 'string') return false;
    try {
      this.child.stdin.write(
        `${JSON.stringify({ type: 'wake_feed', pcmBase64, generation })}\n`
      );
      return true;
    } catch {
      return false;
    }
  }

  async resetWake(generation) {
    if (!this.child || this.status !== 'online') return { ok: true };
    return this._sendRequest({ type: 'wake_reset', generation }, 3000);
  }

  async disableWake(unload = true) {
    if (!this.child || this.status !== 'online') return { ok: true };
    return this._sendRequest({ type: 'wake_disable', unload }, 3000);
  }

  async getEmbeddingStatus() {
    if (!this.child || this.status !== 'online') {
      return {
        ok: false,
        runtimeAvailable: false,
        activeModelId: null,
        verified: false,
        download: { active: false, status: 'idle', percent: 0, bytes_downloaded: 0, total_bytes: 0 },
        models: [],
        error: 'Windows local agent is offline.',
      };
    }
    return this._sendRequest({ type: 'embedding_status' }, 5000);
  }

  async downloadEmbeddingModel(modelId, sync = false) {
    if (!this.child || this.status !== 'online') {
      return { ok: false, error: 'Windows local agent is offline.' };
    }
    return this._sendRequest({ type: 'embedding_download', modelId, sync }, sync ? 300_000 : 8000);
  }

  async cancelEmbeddingDownload() {
    if (!this.child || this.status !== 'online') return { ok: false };
    return this._sendRequest({ type: 'embedding_cancel' }, 4000);
  }

  async loadEmbeddingModel(modelId) {
    if (!this.child || this.status !== 'online') {
      return { ok: false, error: 'Windows local agent is offline.', activeModelId: null };
    }
    return this._sendRequest({ type: 'embedding_load', modelId }, 30_000);
  }

  async unloadEmbeddingModel() {
    if (!this.child || this.status !== 'online') return { ok: true, activeModelId: null };
    return this._sendRequest({ type: 'embedding_unload' }, 5000);
  }

  async removeEmbeddingModel(modelId) {
    if (!this.child || this.status !== 'online') {
      return { ok: false, error: 'Windows local agent is offline.' };
    }
    return this._sendRequest({ type: 'embedding_remove', modelId }, 10_000);
  }

  async embedTexts(texts, kind = 'passage') {
    if (!this.child || this.status !== 'online') {
      return { ok: false, vectors: [], error: 'Windows local agent is offline.' };
    }
    return this._sendRequest({ type: 'embedding_embed', texts, kind }, 30_000);
  }

  async stop() {
    this.stopping = true;
    this.cancelQueued('cancelled_before_dispatch');
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this._stopHealthLoop();

    const proc = this.child;
    if (!proc) {
      this.setStatus('offline', 'Agent Offline');
      return;
    }

    try {
      await Promise.race([
        this._sendRequest({ type: 'shutdown' }, 1200).catch(() => {}),
        new Promise((r) => setTimeout(r, 1200)),
      ]);
    } catch {
      // Ignore
    }

    if (this.child === proc) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
      await new Promise((resolve) => {
        const forceTimer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // Ignore
          }
          resolve();
        }, 800);
        proc.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    }

    this._cleanupChildHandles(proc);
    this.setStatus('offline', 'Agent Offline');
  }
}
