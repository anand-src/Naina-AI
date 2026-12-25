import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {
  createRelayServer,
  loadLocalEnv,
  type AgentBridgeLike,
  type RelayServerHandle,
} from '../server/relay.mjs';
import type { MemoryServiceLike } from '../server/memory/index.mjs';
import type { DesktopAgentSummary, DesktopRelayState } from './types.js';

export interface WorkerSupervisorOptions {
  rootDir: string;
  port?: number;
  devUrl?: string | null;
  enableAgent?: boolean;
  startupTimeoutMs?: number;
  memoryService?: MemoryServiceLike | null;
  getEnvApiKey?: () => string;
  agentOptions?: Record<string, unknown>;
}

export interface SupervisorSnapshot {
  relayState: DesktopRelayState;
  relayPort: number;
  hasConflict: boolean;
  conflictMessage: string | null;
  buildMissing: boolean;
  errorMessage: string | null;
  agent: DesktopAgentSummary;
}

function summarizeAgent(agentBridge: AgentBridgeLike | null, fallbackOfflineMsg: string): DesktopAgentSummary {
  if (!agentBridge) {
    return {
      status: 'offline',
      message: fallbackOfflineMsg,
      hotkeyRegistered: false,
    };
  }
  const info = agentBridge.getInfo();
  return {
    status: info.status,
    message: info.message || '',
    hotkeyRegistered: info.hotkey?.registered,
    hotkeyReason: info.hotkey?.reason,
  };
}

async function probeTcpPort(host: string, port: number, timeoutMs = 350): Promise<boolean> {
  if (!port || port <= 0) return false;
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (inUse: boolean) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // Ignore
      }
      resolve(inUse);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function probeExistingNainaHealth(port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: '/api/health',
        agent: false,
        headers: { Connection: 'close' },
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += String(chunk);
          if (body.length > 4096) res.destroy();
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve(Boolean(parsed && typeof parsed === 'object' && 'ok' in parsed && 'agent' in parsed));
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

export class DesktopWorkerSupervisor {
  private readonly rootDir: string;
  private readonly configuredPort: number;
  private readonly devUrl: string | null;
  private readonly enableAgent: boolean;
  private readonly startupTimeoutMs: number;
  private readonly sessionToken: string;
  private readonly memoryService: MemoryServiceLike | null;
  private readonly getEnvApiKey?: () => string;
  private readonly agentOptions?: Record<string, unknown>;
  private readonly listeners = new Set<(snap: SupervisorSnapshot) => void>();

  private relay: RelayServerHandle | null = null;
  private stopPromise: Promise<void> | null = null;
  private agentStatusHandler: (() => void) | null = null;
  private state: SupervisorSnapshot;

  constructor(options: WorkerSupervisorOptions) {
    this.rootDir = options.rootDir;
    this.configuredPort =
      options.port ?? Number(process.env.NAINA_DESKTOP_PORT ?? process.env.NAINA_RELAY_PORT ?? 8787);
    this.devUrl = options.devUrl ?? null;
    this.enableAgent =
      options.enableAgent ?? process.env.NAINA_DESKTOP_DISABLE_AGENT !== '1';
    this.startupTimeoutMs = options.startupTimeoutMs ?? 15_000;
    this.sessionToken = crypto.randomBytes(24).toString('hex');
    this.memoryService = options.memoryService ?? null;
    this.getEnvApiKey = options.getEnvApiKey;
    this.agentOptions = options.agentOptions;

    this.state = {
      relayState: 'starting',
      relayPort: this.configuredPort > 0 ? this.configuredPort : 0,
      hasConflict: false,
      conflictMessage: null,
      buildMissing: false,
      errorMessage: null,
      agent: {
        status: this.enableAgent ? 'starting' : 'offline',
        message: this.enableAgent ? 'Starting local Windows agent…' : 'Windows agent disabled for this run.',
      },
    };
  }

  getDesktopSessionToken(): string {
    return this.sessionToken;
  }

  getSnapshot(): SupervisorSnapshot {
    return {
      ...this.state,
      agent: { ...this.state.agent },
    };
  }

  subscribe(listener: (snap: SupervisorSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  async start(): Promise<SupervisorSnapshot> {
    if (this.relay) {
      return this.getSnapshot();
    }

    const distDir = path.join(this.rootDir, 'dist');
    const distIndex = path.join(distDir, 'index.html');
    if (!this.devUrl && !fs.existsSync(distIndex)) {
      this.state = {
        relayState: 'missing_build',
        relayPort: this.configuredPort,
        hasConflict: false,
        conflictMessage: null,
        buildMissing: true,
        errorMessage:
          'Built web UI (dist/index.html) is missing. Run "npm.cmd run desktop:build" before launching Naina.',
        agent: {
          status: 'offline',
          message: 'Desktop UI build is missing.',
          hotkeyRegistered: false,
        },
      };
      this.emit();
      return this.getSnapshot();
    }

    if (this.configuredPort > 0) {
      const inUse = await probeTcpPort('127.0.0.1', this.configuredPort);
      if (inUse) {
        const looksLikeNaina = await probeExistingNainaHealth(this.configuredPort);
        const conflictMessage = looksLikeNaina
          ? `Port 127.0.0.1:${this.configuredPort} is already used by an external Naina preview or server. Close that preview first so Naina Desktop owns the single relay, Python worker, and Ctrl+Alt+Shift+X hotkey.`
          : `Port 127.0.0.1:${this.configuredPort} is already occupied by another program. Free that port or set NAINA_DESKTOP_PORT, then click Retry.`;
        this.state = {
          relayState: 'port_conflict',
          relayPort: this.configuredPort,
          hasConflict: true,
          conflictMessage,
          buildMissing: false,
          errorMessage: conflictMessage,
          agent: {
            status: 'offline',
            message: 'Desktop startup paused to avoid a duplicate worker or hotkey listener.',
            hotkeyRegistered: false,
          },
        };
        this.emit();
        return this.getSnapshot();
      }
    }

    this.state = {
      relayState: 'starting',
      relayPort: this.configuredPort,
      hasConflict: false,
      conflictMessage: null,
      buildMissing: false,
      errorMessage: null,
      agent: {
        status: this.enableAgent ? 'starting' : 'offline',
        message: this.enableAgent ? 'Starting local Windows agent…' : 'Voice-only mode (agent disabled).',
      },
    };
    this.emit();

    loadLocalEnv(this.rootDir);

    const extraOrigins: string[] = [];
    if (this.devUrl) {
      try {
        extraOrigins.push(new URL(this.devUrl).origin);
      } catch {
        // Ignore invalid devUrl
      }
    }

    const relay = createRelayServer({
      port: this.configuredPort,
      serveDist: !this.devUrl,
      distDir,
      desktopSessionToken: this.sessionToken,
      enableAgent: this.enableAgent,
      extraOrigins,
      memoryService: this.memoryService,
      getEnvApiKey: this.getEnvApiKey,
      agentOptions: this.agentOptions,
    });

    this.relay = relay;
    this.stopPromise = null;

    const onAgentStatus = () => {
      if (!this.relay) return;
      const agent = summarizeAgent(relay.agentBridge, 'Windows agent unavailable.');
      const isOnline = agent.status === 'online';
      this.state = {
        ...this.state,
        relayState: isOnline ? 'ready' : 'degraded_voice_only',
        agent,
      };
      this.emit();
    };
    this.agentStatusHandler = onAgentStatus;
    relay.agentBridge.on('status', onAgentStatus);

    try {
      const bound = await Promise.race([
        relay.start(),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Desktop relay startup timed out.')), this.startupTimeoutMs);
        }),
      ]);

      const agent = summarizeAgent(relay.agentBridge, 'Windows agent unavailable.');
      const isOnline = agent.status === 'online';
      this.state = {
        relayState: isOnline ? 'ready' : 'degraded_voice_only',
        relayPort: bound.port,
        hasConflict: false,
        conflictMessage: null,
        buildMissing: false,
        errorMessage: null,
        agent,
      };
      this.emit();
      return this.getSnapshot();
    } catch (err) {
      const errCode = (err as NodeJS.ErrnoException)?.code;
      const rawMsg = err instanceof Error ? err.message : String(err || 'Startup failed');
      const isAddrInUse = errCode === 'EADDRINUSE';
      try {
        await relay.stop();
      } catch {
        // Ignore cleanup failure after partial start
      }
      if (this.agentStatusHandler) {
        relay.agentBridge.off('status', this.agentStatusHandler);
        this.agentStatusHandler = null;
      }
      this.relay = null;

      this.state = {
        relayState: isAddrInUse ? 'port_conflict' : 'error',
        relayPort: this.configuredPort,
        hasConflict: isAddrInUse,
        conflictMessage: isAddrInUse
          ? `Port 127.0.0.1:${this.configuredPort} became busy during startup. Close any existing Naina server and retry.`
          : null,
        buildMissing: false,
        errorMessage: isAddrInUse
          ? `Port 127.0.0.1:${this.configuredPort} is already in use.`
          : rawMsg,
        agent: {
          status: 'offline',
          message: 'Local agent did not start.',
          hotkeyRegistered: false,
        },
      };
      this.emit();
      return this.getSnapshot();
    }
  }

  triggerEmergencyStop(): string[] {
    if (!this.relay) return [];
    return this.relay.triggerEmergencyStop();
  }

  notifyMemoryChanged(reason = 'updated'): void {
    this.relay?.notifyMemoryChanged(reason);
  }

  async stop(): Promise<void> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    this.stopPromise = (async () => {
      const current = this.relay;
      this.relay = null;
      if (current) {
        try {
          current.triggerEmergencyStop();
        } catch {
          // Ignore
        }
        if (this.agentStatusHandler) {
          try {
            current.agentBridge.off('status', this.agentStatusHandler);
          } catch {
            // Ignore
          }
          this.agentStatusHandler = null;
        }
        try {
          await current.stop();
        } catch {
          // Ignore shutdown errors
        }
      }
      this.state = {
        ...this.state,
        relayState: 'stopped',
        agent: {
          status: 'offline',
          message: 'Desktop runtime stopped.',
          hotkeyRegistered: false,
        },
      };
      this.emit();
    })();
    return this.stopPromise;
  }
}
