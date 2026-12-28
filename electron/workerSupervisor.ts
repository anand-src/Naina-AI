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
import type { ConversationServiceLike } from '../server/conversations/index.mjs';
import type { SkillDispatcherLike } from '../server/skills/index.mjs';
import type { DesktopAgentSummary, DesktopRelayState } from './types.js';

export interface WorkerSupervisorOptions {
  rootDir: string;
  port?: number;
  devUrl?: string | null;
  enableAgent?: boolean;
  nonBlockingAgentStart?: boolean;
  startupTimeoutMs?: number;
  onlineFirst?: boolean;
  memoryService?: MemoryServiceLike | null;
  conversationService?: ConversationServiceLike | null;
  skillDispatcher?: SkillDispatcherLike | null;
  getEnvApiKey?: () => string;
  openRouterKeyReader?: () => string;
  saveOpenRouterKey?: (apiKey: string) => { ok: boolean; error?: string; status?: unknown };
  removeOpenRouterKey?: () => { ok: boolean; status?: unknown };
  getOpenRouterSecretStatus?: () => unknown;
  openExternalUrl?: (url: string) => Promise<void> | void;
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
  private readonly nonBlockingAgentStart: boolean;
  private readonly startupTimeoutMs: number;
  private readonly onlineFirst: boolean;
  private readonly sessionToken: string;
  private readonly memoryService: MemoryServiceLike | null;
  private readonly conversationService: ConversationServiceLike | null;
  private readonly skillDispatcher: SkillDispatcherLike | null;
  private readonly getEnvApiKey?: () => string;
  private readonly openRouterKeyReader?: () => string;
  private readonly saveOpenRouterKey?: WorkerSupervisorOptions['saveOpenRouterKey'];
  private readonly removeOpenRouterKey?: WorkerSupervisorOptions['removeOpenRouterKey'];
  private readonly getOpenRouterSecretStatus?: WorkerSupervisorOptions['getOpenRouterSecretStatus'];
  private readonly openExternalUrl?: WorkerSupervisorOptions['openExternalUrl'];
  private readonly agentOptions?: Record<string, unknown>;
  private readonly listeners = new Set<(snap: SupervisorSnapshot) => void>();

  private relay: RelayServerHandle | null = null;
  private stopPromise: Promise<void> | null = null;
  private agentStatusHandler: (() => void) | null = null;
  private wakeDetectedHandler: ((evt: Record<string, unknown>) => void) | null = null;
  private wakeEventListeners = new Set<(evt: Record<string, unknown>) => void>();
  private activeP10Controllers = new Map<string, AbortController>();
  private state: SupervisorSnapshot;

  constructor(options: WorkerSupervisorOptions) {
    this.rootDir = options.rootDir;
    this.configuredPort =
      options.port ?? Number(process.env.NAINA_DESKTOP_PORT ?? process.env.NAINA_RELAY_PORT ?? 8787);
    this.devUrl = options.devUrl ?? null;
    this.enableAgent =
      options.enableAgent ?? process.env.NAINA_DESKTOP_DISABLE_AGENT !== '1';
    this.nonBlockingAgentStart = options.nonBlockingAgentStart ?? false;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 15_000;
    this.onlineFirst = options.onlineFirst ?? false;
    this.sessionToken = crypto.randomBytes(24).toString('hex');
    this.memoryService = options.memoryService ?? null;
    this.conversationService = options.conversationService ?? null;
    this.skillDispatcher = options.skillDispatcher ?? null;
    this.getEnvApiKey = options.getEnvApiKey;
    this.openRouterKeyReader = options.openRouterKeyReader;
    this.saveOpenRouterKey = options.saveOpenRouterKey;
    this.removeOpenRouterKey = options.removeOpenRouterKey;
    this.getOpenRouterSecretStatus = options.getOpenRouterSecretStatus;
    this.openExternalUrl = options.openExternalUrl;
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
      onlineFirst: this.onlineFirst,
      localAiDir: this.onlineFirst ? undefined : (process.env.NAINA_LOCAL_AI_DIR || undefined),
      allowDevelopmentProviders: Boolean(this.devUrl),
      enableAgent: this.enableAgent,
      nonBlockingAgentStart: this.nonBlockingAgentStart,
      extraOrigins,
      memoryService: this.memoryService,
      conversationService: this.conversationService,
      skillDispatcher: this.skillDispatcher,
      getEnvApiKey: this.getEnvApiKey,
      ...(this.openRouterKeyReader ? { openRouterKeyReader: this.openRouterKeyReader } : {}),
      ...(this.saveOpenRouterKey ? { saveOpenRouterKey: this.saveOpenRouterKey } : {}),
      ...(this.removeOpenRouterKey ? { removeOpenRouterKey: this.removeOpenRouterKey } : {}),
      ...(this.getOpenRouterSecretStatus ? { getOpenRouterSecretStatus: this.getOpenRouterSecretStatus } : {}),
      ...(this.openExternalUrl ? { openExternalUrl: this.openExternalUrl } : {}),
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

    const onWakeDetected = (evt: Record<string, unknown>) => {
      for (const listener of this.wakeEventListeners) {
        try {
          listener(evt);
        } catch {
          // Ignore listener errors
        }
      }
    };
    this.wakeDetectedHandler = onWakeDetected;
    relay.agentBridge.on('wake_detected', onWakeDetected);

    try {
      const bound = await Promise.race([
        relay.start(),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Desktop relay startup timed out.')), this.startupTimeoutMs);
        }),
      ]);

      const agent = summarizeAgent(relay.agentBridge, 'Windows agent unavailable.');
      const isOnline = agent.status === 'online';
      const isStarting = agent.status === 'starting';
      this.state = {
        relayState: isOnline ? 'ready' : isStarting ? 'starting' : 'degraded_voice_only',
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
    this.cancelP10Op();
    if (!this.relay) return [];
    return this.relay.triggerEmergencyStop();
  }

  notifyMemoryChanged(reason = 'updated'): void {
    this.relay?.notifyMemoryChanged(reason);
  }

  subscribeWakeDetected(listener: (evt: Record<string, unknown>) => void): () => void {
    this.wakeEventListeners.add(listener);
    return () => {
      this.wakeEventListeners.delete(listener);
    };
  }

  async getWakeStatus(): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.getWakeStatus) {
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
    if (this.state.agent.status === 'starting') {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.listeners.delete(onSnap);
          resolve();
        };
        const onSnap = (snap: SupervisorSnapshot) => {
          if (snap.agent.status !== 'starting') done();
        };
        const timer = setTimeout(done, 8_000);
        this.listeners.add(onSnap);
        if (this.state.agent.status !== 'starting') done();
      });
    }
    return this.relay.agentBridge.getWakeStatus();
  }

  async configureWake(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.configureWake) {
      return { ok: false, error: 'Windows local agent is offline.' };
    }
    return this.relay.agentBridge.configureWake(options);
  }

  feedWakePcm(pcmBase64: string, generation: number): boolean {
    if (!this.relay?.agentBridge.feedWakePcm) return false;
    return this.relay.agentBridge.feedWakePcm(pcmBase64, generation);
  }

  async resetWake(generation?: number): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.resetWake) return { ok: true };
    return this.relay.agentBridge.resetWake(generation);
  }

  async disableWake(unload = true): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.disableWake) return { ok: true };
    return this.relay.agentBridge.disableWake(unload);
  }

  async getEmbeddingStatus(): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.getEmbeddingStatus) {
      return { ok: false, runtimeAvailable: false, activeModelId: null, verified: false, models: [], download: { active: false, status: 'idle', percent: 0 } };
    }
    return this.relay.agentBridge.getEmbeddingStatus();
  }

  async downloadEmbeddingModel(modelId: string): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.downloadEmbeddingModel) {
      return { ok: false, error: 'Local Windows agent is unavailable.' };
    }
    return this.relay.agentBridge.downloadEmbeddingModel(modelId, false);
  }

  async cancelEmbeddingDownload(): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.cancelEmbeddingDownload) return { ok: false };
    return this.relay.agentBridge.cancelEmbeddingDownload();
  }

  async loadEmbeddingModel(modelId: string): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.loadEmbeddingModel) {
      return { ok: false, error: 'Local Windows agent is unavailable.', activeModelId: null };
    }
    return this.relay.agentBridge.loadEmbeddingModel(modelId);
  }

  async unloadEmbeddingModel(): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.unloadEmbeddingModel) return { ok: true, activeModelId: null };
    return this.relay.agentBridge.unloadEmbeddingModel();
  }

  async removeEmbeddingModel(modelId: string): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.removeEmbeddingModel) {
      return { ok: false, error: 'Local Windows agent is unavailable.' };
    }
    return this.relay.agentBridge.removeEmbeddingModel(modelId);
  }

  async embedTexts(texts: string[], kind: 'query' | 'passage' = 'passage'): Promise<Record<string, unknown>> {
    if (!this.relay?.agentBridge.embedTexts) {
      return { ok: false, vectors: [], error: 'Local Windows agent is unavailable.' };
    }
    return this.relay.agentBridge.embedTexts(texts, kind);
  }

  getPcControlState(): { activeSessions: number; anyEnabled: boolean } {
    if (!this.relay?.getPcControlState) {
      return { activeSessions: 0, anyEnabled: false };
    }
    return this.relay.getPcControlState();
  }

  getDesktopControlState(): {
    pcControlEnabled: boolean;
    persistentEnabled: boolean;
    emergencyStopLatched: boolean;
    statusLabel: string;
  } {
    if (!this.relay?.getDesktopControlState) {
      return {
        pcControlEnabled: false,
        persistentEnabled: true,
        emergencyStopLatched: false,
        statusLabel: this.state.agent.status === 'starting' ? 'Connecting' : 'Agent unavailable',
      };
    }
    const st = this.relay.getDesktopControlState();
    return {
      pcControlEnabled: Boolean(st.pcControlEnabled),
      persistentEnabled: Boolean(st.persistentEnabled),
      emergencyStopLatched: Boolean(st.emergencyStopLatched),
      statusLabel: st.statusLabel || 'Connecting',
    };
  }

  setDesktopControlState(enabled: boolean, explicitResume = false) {
    if (!this.relay?.setDesktopControlState) {
      return this.getDesktopControlState();
    }
    return this.relay.setDesktopControlState(enabled, {
      explicitResume,
      persistPreference: true,
    });
  }

  cancelP10Op(requestId?: string): { cancelled: number } {
    let cancelled = 0;
    if (requestId) {
      const ctrl = this.activeP10Controllers.get(requestId);
      if (ctrl) {
        ctrl.abort();
        this.activeP10Controllers.delete(requestId);
        cancelled = 1;
      }
      return { cancelled };
    }
    for (const [id, ctrl] of this.activeP10Controllers.entries()) {
      ctrl.abort();
      this.activeP10Controllers.delete(id);
      cancelled += 1;
    }
    return { cancelled };
  }

  async executeP10Tool(
    tool: string,
    args: Record<string, unknown> = {},
    options: { requestId?: string; timeoutMs?: number } = {}
  ): Promise<Record<string, unknown>> {
    const ALLOWED_P10 = new Set([
      'p10_authorize_root',
      'p10_revoke_root',
      'p10_search_files',
      'p10_find_duplicates',
      'p10_preview_organize',
      'p10_preview_batch',
      'p10_apply_plan',
      'p10_undo',
      'p10_clipboard_action',
      'p10_ocr_status',
      'p10_list_images',
      'p10_image_action',
      'p10_images_to_pdf',
    ]);
    if (!ALLOWED_P10.has(tool)) {
      throw new Error(`Disallowed Phase 10 tool: ${tool}`);
    }
    if (!this.relay?.agentBridge.execute) {
      return { ok: false, error: 'Local Python worker is unavailable.' };
    }
    const reqId = options.requestId || `p10_${crypto.randomBytes(6).toString('hex')}`;
    const timeoutMs =
      typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
        ? Math.max(2_000, Math.min(90_000, Math.floor(options.timeoutMs)))
        : tool === 'p10_image_action' || tool === 'p10_images_to_pdf'
          ? 45_000
          : 25_000;
    const ctrl = new AbortController();
    this.activeP10Controllers.set(reqId, ctrl);
    try {
      return await this.relay.agentBridge.execute(tool, args, timeoutMs, {
        signal: ctrl.signal,
        canDispatch: () => !ctrl.signal.aborted,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (ctrl.signal.aborted || code === 'cancelled_before_dispatch') {
        return { ok: false, cancelled: true, status: 'cancelled', error: 'Operation cancelled.' };
      }
      return {
        ok: false,
        status: 'execution_error',
        error: err instanceof Error ? err.message : String(err || 'Operation failed'),
      };
    } finally {
      this.activeP10Controllers.delete(reqId);
    }
  }

  async executeP11Tool(
    tool: string,
    args: Record<string, unknown> = {},
    options: { requestId?: string; timeoutMs?: number } = {}
  ): Promise<Record<string, unknown>> {
    const ALLOWED_P11 = new Set([
      'p11_open_external',
      'p11_open_tab',
      'p11_list_tabs',
      'p11_select_tab',
      'p11_close_tab',
      'p11_disconnect_all',
      'p11_summarize_tab',
      'p11_compare_tabs',
      'p11_research_sources',
      'p11_preview_download',
      'p11_preview_form_fill',
      'p11_bookmark_add',
      'p11_bookmark_list',
      'p11_bookmark_remove',
      'p11_monitor_configure',
      'p11_monitor_check',
      'p11_monitor_run_due',
      'p11_monitor_stop',
      'p11_monitor_list',
      'p11_export_report',
      'get_browser_capabilities',
      'set_default_browser',
      'list_website_catalog',
      'add_website_shortcut',
      'remove_website_shortcut',
      'open_browser',
      'close_browser_window',
      'open_website',
      'browser_tab_action',
      'browser_page_action',
      'browser_window_action',
      'web_search',
      'open_search_result',
      'understand_webpage',
      'compare_research_pages',
      'youtube_control',
      'inspect_web_form',
      'browser_bookmark_action',
      'browser_download_file',
      'browser_cancel_download',
      'disconnect_browser_bridge',
    ]);
    if (!ALLOWED_P11.has(tool)) {
      throw new Error(`Disallowed Phase 11 tool: ${tool}`);
    }
    if (!this.relay?.agentBridge.execute) {
      return { ok: false, error: 'Local Python worker is unavailable.' };
    }
    const reqId = options.requestId || `p11_${crypto.randomBytes(6).toString('hex')}`;
    const timeoutMs =
      typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
        ? Math.max(2_000, Math.min(60_000, Math.floor(options.timeoutMs)))
        : 25_000;
    const ctrl = new AbortController();
    this.activeP10Controllers.set(reqId, ctrl);
    try {
      return await this.relay.agentBridge.execute(tool, args, timeoutMs, {
        signal: ctrl.signal,
        canDispatch: () => !ctrl.signal.aborted,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (ctrl.signal.aborted || code === 'cancelled_before_dispatch') {
        return { ok: false, cancelled: true, status: 'cancelled', error: 'Browser request cancelled.' };
      }
      return {
        ok: false,
        status: 'execution_error',
        error: err instanceof Error ? err.message : String(err || 'Browser request failed'),
      };
    } finally {
      this.activeP10Controllers.delete(reqId);
    }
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
        if (this.wakeDetectedHandler) {
          try {
            current.agentBridge.off('wake_detected', this.wakeDetectedHandler);
          } catch {
            // Ignore
          }
          this.wakeDetectedHandler = null;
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
