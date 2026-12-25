import { AudioPlayer } from './AudioPlayer';
import { AudioStreamer } from './AudioStreamer';
import { arrayBufferToBase64, base64ToArrayBuffer } from './audio/pcm';
import { createNainaError, StateManager } from './StateManager';
import type {
  AgentStatus,
  ClientControlMessage,
  HotkeyStatus,
  NainaError,
  ScreenShareConfig,
  ServerRelayMessage,
  SessionConfig,
} from './types';
import { ScreenShareManager } from './vision/ScreenShareManager';

export interface LiveTransport {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
}

export type TransportFactory = (url: string) => LiveTransport;

export interface LiveSessionDeps {
  stateManager?: StateManager;
  createStreamer?: () => AudioStreamer;
  createPlayer?: (callbacks: {
    onPlaybackStateChange: (isPlaying: boolean) => void;
    onPlaybackLevel: (rms: number) => void;
  }) => AudioPlayer;
  createScreenManager?: () => ScreenShareManager;
  transportFactory?: TransportFactory;
  setupTimeoutMs?: number;
  wsUrl?: string;
}

const DEFAULT_SETUP_TIMEOUT_MS = 15000;
export const IMAGE_BACKPRESSURE_LIMIT_BYTES = 64 * 1024;

export function getDefaultRelayWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:8787/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class LiveSession {
  readonly state: StateManager;
  private readonly createStreamer: () => AudioStreamer;
  private readonly createPlayer: LiveSessionDeps['createPlayer'];
  private readonly createScreenManager: () => ScreenShareManager;
  private readonly transportFactory: TransportFactory;
  private readonly setupTimeoutMs: number;
  private readonly wsUrl: string;

  private streamer: AudioStreamer | null = null;
  private player: AudioPlayer | null = null;
  private screenManager: ScreenShareManager | null = null;
  private socket: LiveTransport | null = null;
  private setupTimer: ReturnType<typeof setTimeout> | null = null;
  private setupConfirmed = false;
  private activeGeneration = 0;
  private lastUserSpeechAt: number | null = null;
  private awaitingFirstAudio = false;
  private unloadHandler: (() => void) | null = null;

  constructor(deps: LiveSessionDeps = {}) {
    this.state = deps.stateManager ?? new StateManager();
    this.createStreamer = deps.createStreamer ?? (() => new AudioStreamer());
    this.createPlayer =
      deps.createPlayer ?? ((callbacks) => new AudioPlayer(callbacks));
    this.createScreenManager =
      deps.createScreenManager ?? (() => new ScreenShareManager());
    this.transportFactory =
      deps.transportFactory ?? ((url) => new WebSocket(url) as unknown as LiveTransport);
    this.setupTimeoutMs = deps.setupTimeoutMs ?? DEFAULT_SETUP_TIMEOUT_MS;
    this.wsUrl = deps.wsUrl ?? getDefaultRelayWsUrl();
  }

  readonly readMouth = () => this.player?.readMouth?.();

  attachUnloadHandlers(): () => void {
    if (typeof window === 'undefined') return () => {};
    const onUnload = () => {
      void this.end();
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    this.unloadHandler = () => {
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
    };
    return this.unloadHandler;
  }

  async refreshAgentHealth(): Promise<void> {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) return;
      const data = (await res.json()) as {
        agent?: {
          status?: AgentStatus;
          message?: string;
          approvedLocations?: Record<string, string>;
          hotkey?: HotkeyStatus;
        };
      };
      if (data.agent?.status) {
        this.state.setAgentStatus(
          data.agent.status,
          data.agent.message || '',
          data.agent.approvedLocations,
          data.agent.hotkey
        );
      }
    } catch {
      this.state.setAgentStatus('offline', 'Local relay not reachable');
    }
  }

  setPcControlEnabled(enabled: boolean): void {
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.state.setPcControlPendingEnable(enabled);
      const msg: ClientControlMessage = {
        type: 'pc_control_state',
        enabled,
      };
      this.socket.send(JSON.stringify(msg));
    } else {
      this.state.setPcControlEnabled(false);
      if (this.state.getState().status === 'error') {
        this.state.setPcControlSyncStatus('connection_lost');
      }
    }
  }

  runPcControlDiagnostic(action: 'check' | 'test_notepad'): void {
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.state.setPcControlDiagnosticBusy(true);
      this.socket.send(
        JSON.stringify({
          type: 'pc_control_diagnostic',
          action,
        } satisfies ClientControlMessage)
      );
    } else {
      this.state.setPcControlDiagnostic({
        ok: false,
        action,
        summary: 'Backend permission not confirmed — start a live session first.',
        checks: {
          websocket: 'disconnected',
          pcControl: 'disabled',
          agent: this.state.getState().agentStatus,
          tools: 'unavailable',
          appLauncherTarget: 'skipped',
        },
        timestamp: Date.now(),
      });
    }
  }

  retrySilentOpenApp(appName: string, turnId: number): void {
    this.state.setSilentRetryCandidate(null);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.state.setPcControlDiagnosticBusy(true);
      this.socket.send(
        JSON.stringify({
          type: 'pc_control_diagnostic',
          action: 'retry_open_app',
          appName,
          turnId,
        } satisfies ClientControlMessage)
      );
    }
  }

  setAskBeforeOpeningApps(ask: boolean): void {
    // Preference never auto-enables PC Control.
    this.state.setAskBeforeOpeningApps(ask);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      const msg: ClientControlMessage = {
        type: 'ask_before_open_apps',
        ask,
      };
      this.socket.send(JSON.stringify(msg));
    }
  }

  setQuickControlsEnabled(enabled: boolean): void {
    if (!this.state.getState().pcControlEnabled) return;
    this.state.setQuickControlsEnabled(enabled);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      const msg: ClientControlMessage = {
        type: 'quick_controls_state',
        enabled,
      };
      this.socket.send(JSON.stringify(msg));
    }
  }

  setUiControlEnabled(enabled: boolean): void {
    if (!this.state.getState().pcControlEnabled && enabled) return;
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      const msg: ClientControlMessage = {
        type: 'ui_control_state',
        enabled,
      };
      this.socket.send(JSON.stringify(msg));
    } else {
      this.state.setUiControlState(false, null);
    }
  }

  refreshWindows(): void {
    if (!this.setupConfirmed || !this.socket || this.socket.readyState !== 1) return;
    this.socket.send(JSON.stringify({ type: 'list_windows' } satisfies ClientControlMessage));
  }

  selectTargetWindow(appName?: string, windowTitle?: string, windowId?: string): void {
    if (!this.setupConfirmed || !this.socket || this.socket.readyState !== 1) return;
    this.socket.send(
      JSON.stringify({
        type: 'select_target_window',
        ...(windowId ? { windowId } : {}),
        ...(appName ? { appName } : {}),
        ...(windowTitle ? { windowTitle } : {}),
      } satisfies ClientControlMessage)
    );
  }

  clearTargetWindow(): void {
    this.state.setUiControlState(false, null);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({ type: 'clear_target_window' } satisfies ClientControlMessage)
      );
    }
  }

  respondToToolApproval(
    callId: string,
    token: string,
    decision: 'allow_once' | 'cancel'
  ): void {
    if (!this.socket || this.socket.readyState !== 1) return;
    const msg: ClientControlMessage = {
      type: 'tool_approval_response',
      callId,
      token,
      decision,
    };
    this.socket.send(JSON.stringify(msg));
  }

  triggerEmergencyStop(): void {
    this.state.setPcControlEnabled(false);
    if (this.socket && this.socket.readyState === 1) {
      const msg: ClientControlMessage = { type: 'emergency_stop' };
      this.socket.send(JSON.stringify(msg));
    }
  }

  cancelActiveTool(callId: string): void {
    if (!callId || !this.setupConfirmed || !this.socket || this.socket.readyState !== 1) return;
    const msg: ClientControlMessage = { type: 'tool_cancel_active', callId };
    this.socket.send(JSON.stringify(msg));
  }

  clearActionHistory(): void {
    this.state.clearActionHistory();
  }

  async startMicTest(): Promise<void> {
    await this.teardownResources();
    const gen = this.state.nextGeneration();
    this.activeGeneration = gen;
    if (!this.state.startMicTest(gen)) return;

    const streamer = this.createStreamer();
    this.streamer = streamer;

    try {
      await streamer.start(
        {
          onLevel: (rms) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            this.state.setMicLevel(rms, gen);
          },
          onError: (err) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            void this.failAndCleanup(err, gen);
          },
          onEnded: () => {
            if (!this.state.isCurrentGeneration(gen)) return;
            void this.end();
          },
        },
        'test'
      );
    } catch {
      if (this.state.isCurrentGeneration(gen) && this.state.getState().status !== 'error') {
        await this.end();
      }
    }
  }

  async startConversation(config: SessionConfig): Promise<void> {
    await this.teardownResources();
    const gen = this.state.nextGeneration();
    this.activeGeneration = gen;
    this.setupConfirmed = false;
    this.lastUserSpeechAt = null;
    this.awaitingFirstAudio = false;
    this.state.setPcControlEnabled(false);

    if (!this.state.startConnecting(gen)) return;

    const player = this.createPlayer!({
      onPlaybackStateChange: (isPlaying) => {
        if (!this.state.isCurrentGeneration(gen)) return;
        this.state.setSpeaking(isPlaying, gen);
      },
      onPlaybackLevel: (rms) => {
        if (!this.state.isCurrentGeneration(gen)) return;
        this.state.setPlaybackLevel(rms, gen);
      },
    });
    this.player = player;

    try {
      await player.prime();
    } catch {
      // AudioContext resume may still succeed when audio chunks arrive
    }

    if (!this.state.isCurrentGeneration(gen)) {
      await this.teardownResources();
      return;
    }

    const streamer = this.createStreamer();
    this.streamer = streamer;

    try {
      await streamer.start(
        {
          onLevel: (rms) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            this.state.setMicLevel(rms, gen);
            if (rms > 0.03) {
              this.lastUserSpeechAt = performance.now();
              this.awaitingFirstAudio = true;
            }
          },
          onFrame: (pcm16Buffer) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            if (!this.setupConfirmed || !this.socket || this.socket.readyState !== 1) {
              return;
            }
            const msg: ClientControlMessage = {
              type: 'audio',
              mimeType: 'audio/pcm;rate=16000',
              data: arrayBufferToBase64(pcm16Buffer),
            };
            this.socket.send(JSON.stringify(msg));
          },
          onError: (err) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            void this.failAndCleanup(err, gen);
          },
          onEnded: () => {
            if (!this.state.isCurrentGeneration(gen)) return;
            void this.failAndCleanup(
              createNainaError('no_mic', 'Microphone stream ended unexpectedly.'),
              gen
            );
          },
        },
        'live'
      );
    } catch {
      return;
    }

    if (!this.state.isCurrentGeneration(gen)) {
      await this.teardownResources();
      return;
    }

    this.openSocket(config, gen);
  }

  async startScreenShare(screenConfig: ScreenShareConfig): Promise<boolean> {
    const gen = this.activeGeneration;
    if (!this.state.isCurrentGeneration(gen) || !this.setupConfirmed) {
      this.state.setScreenState(
        'error',
        {
          error: createNainaError(
            'screen_capture_error',
            'Start a live conversation before sharing your screen.'
          ),
        },
        gen
      );
      return false;
    }

    if (!this.screenManager) {
      this.screenManager = this.createScreenManager();
    }

    const manager = this.screenManager;
    let lastRelayScreenActive: boolean | null = null;

    return manager.start(screenConfig, {
      onStatusChange: (screenStatus, details) => {
        if (!this.state.isCurrentGeneration(gen)) return;
        this.state.setScreenState(screenStatus, details, gen);

        const active = screenStatus === 'active';
        if (
          active !== lastRelayScreenActive &&
          this.setupConfirmed &&
          this.socket &&
          this.socket.readyState === 1
        ) {
          lastRelayScreenActive = active;
          const stateMsg: ClientControlMessage = { type: 'screen_state', active };
          this.socket.send(JSON.stringify(stateMsg));
        }
      },
      onStatsChange: (stats) => {
        if (!this.state.isCurrentGeneration(gen)) return;
        this.state.updateScreenStats(stats, gen);
      },
      canSendFrame: () => {
        if (!this.state.isCurrentGeneration(gen)) return false;
        if (!this.setupConfirmed || !this.socket || this.socket.readyState !== 1) {
          return false;
        }
        return (this.socket.bufferedAmount ?? 0) <= IMAGE_BACKPRESSURE_LIMIT_BYTES;
      },
      onFrameReady: (frame) => {
        if (!this.state.isCurrentGeneration(gen)) return false;
        if (!this.setupConfirmed || !this.socket || this.socket.readyState !== 1) {
          return false;
        }
        if ((this.socket.bufferedAmount ?? 0) > IMAGE_BACKPRESSURE_LIMIT_BYTES) {
          return false;
        }
        const msg: ClientControlMessage = {
          type: 'image',
          mimeType: 'image/jpeg',
          data: frame.base64,
          width: frame.width,
          height: frame.height,
          capturedAt: frame.capturedAt,
        };
        this.socket.send(JSON.stringify(msg));
        return true;
      },
    });
  }

  stopScreenShare(): void {
    this.screenManager?.stop('stopped');
  }

  pauseScreenShare(): void {
    this.screenManager?.pause();
  }

  resumeScreenShare(): void {
    this.screenManager?.resume();
  }

  async changeScreenSource(): Promise<boolean> {
    if (!this.screenManager) return false;
    const changed = await this.screenManager.changeSource();
    if (changed) {
      this.state.setUiControlState(false, null, 'screen_source_changed');
      if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
        const msg: ClientControlMessage = { type: 'screen_source_changed' };
        this.socket.send(JSON.stringify(msg));
      }
    }
    return changed;
  }

  updateScreenConfig(next: Partial<ScreenShareConfig>): void {
    this.screenManager?.updateConfig(next);
  }

  getScreenStream(): MediaStream | null {
    return this.screenManager?.getStream() ?? null;
  }

  private openSocket(config: SessionConfig, gen: number): void {
    let socket: LiveTransport;
    try {
      socket = this.transportFactory(this.wsUrl);
    } catch {
      void this.failAndCleanup(
        createNainaError('relay_unreachable', 'Could not connect to the local Naina relay.'),
        gen
      );
      return;
    }

    this.socket = socket;

    this.setupTimer = setTimeout(() => {
      if (!this.state.isCurrentGeneration(gen) || this.setupConfirmed) return;
      void this.failAndCleanup(
        createNainaError('timeout', 'Timed out waiting for Gemini Live session setup.'),
        gen
      );
    }, this.setupTimeoutMs);

    socket.onopen = () => {
      if (!this.state.isCurrentGeneration(gen)) {
        socket.close(1000, 'stale');
        return;
      }
      const setupMsg: ClientControlMessage = {
        type: 'setup',
        language: config.language,
        voice: config.voice,
        captionsEnabled: config.captionsEnabled,
        askBeforeOpeningApps: this.state.getState().askBeforeOpeningApps,
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
      };
      socket.send(JSON.stringify(setupMsg));
    };

    socket.onmessage = (event) => {
      if (!this.state.isCurrentGeneration(gen)) return;
      let msg: ServerRelayMessage;
      try {
        msg = JSON.parse(event.data) as ServerRelayMessage;
      } catch {
        return;
      }
      this.handleRelayMessage(msg, gen);
    };

    socket.onerror = () => {
      if (!this.state.isCurrentGeneration(gen)) return;
      if (!this.setupConfirmed) {
        void this.failAndCleanup(
          createNainaError(
            'relay_unreachable',
            'Unable to reach the local Naina relay on 127.0.0.1.'
          ),
          gen
        );
      } else {
        void this.failAndCleanup(
          createNainaError('connection_dropped', 'Live connection encountered a network error.'),
          gen
        );
      }
    };

    socket.onclose = (event) => {
      if (!this.state.isCurrentGeneration(gen)) return;
      if (event.code === 1000) {
        void this.end();
        return;
      }
      void this.failAndCleanup(
        createNainaError(
          'connection_dropped',
          event.reason || `Connection closed (code ${event.code}).`
        ),
        gen
      );
    };
  }

  private handleRelayMessage(msg: ServerRelayMessage, gen: number): void {
    if (!this.state.isCurrentGeneration(gen)) return;

    switch (msg.type) {
      case 'setup_complete': {
        this.setupConfirmed = true;
        if (this.setupTimer) {
          clearTimeout(this.setupTimer);
          this.setupTimer = null;
        }
        this.state.markSetupReady(gen);
        // Sync user's Ask-before-opening-apps setting on reconnect when enabled (setup already passes the boolean; never auto-enables PC Control).
        if (this.state.getState().askBeforeOpeningApps && this.socket?.readyState === 1) {
          this.socket.send(
            JSON.stringify({
              type: 'ask_before_open_apps',
              ask: true,
            } satisfies ClientControlMessage)
          );
        }
        break;
      }
      case 'audio': {
        if (!this.setupConfirmed || !this.player) return;
        if (this.state.getState().quietModeActive) return;
        if (this.awaitingFirstAudio && this.lastUserSpeechAt !== null) {
          const latencyMs = Math.max(0, Math.round(performance.now() - this.lastUserSpeechAt));
          this.state.setLatency(latencyMs, gen);
          this.awaitingFirstAudio = false;
        }
        const buffer = base64ToArrayBuffer(msg.data);
        this.player.enqueuePcm16(buffer);
        break;
      }
      case 'interrupted': {
        this.player?.interrupt();
        this.state.setSpeaking(false, gen);
        break;
      }
      case 'turn_complete': {
        break;
      }
      case 'caption': {
        this.state.appendCaption(msg.speaker, msg.text, msg.final ?? true, gen);
        break;
      }
      case 'agent_status': {
        this.state.setAgentStatus(msg.status, msg.message, msg.approvedLocations, msg.hotkey);
        break;
      }
      case 'pc_control_state': {
        this.state.setPcControlEnabled(msg.enabled);
        break;
      }
      case 'pc_control_diagnostic_result': {
        this.state.setPcControlDiagnostic({
          ok: msg.ok,
          action: msg.action,
          summary: msg.summary,
          checks: msg.checks,
          timestamp: msg.timestamp,
        });
        break;
      }
      case 'context_sync_status': {
        this.state.setContextSyncState({
          status: msg.status,
          reasonCode: msg.reasonCode,
          ...(msg.message ? { message: msg.message } : {}),
          timestamp: msg.timestamp,
        });
        break;
      }
      case 'ask_before_open_apps': {
        this.state.setAskBeforeOpeningApps(msg.ask);
        break;
      }
      case 'quick_controls_state': {
        this.state.setQuickControlsEnabled(msg.enabled);
        break;
      }
      case 'ui_control_state': {
        this.state.setUiControlState(msg.enabled, msg.window, msg.reason);
        break;
      }
      case 'eligible_windows': {
        this.state.setEligibleWindows(msg.windows);
        break;
      }
      case 'target_window_selected': {
        this.state.setSelectedWindowTargets(msg.window, msg.targets);
        break;
      }
      case 'task_progress': {
        this.state.setTaskSteps(msg.steps);
        break;
      }
      case 'tool_approval_request': {
        this.state.enqueueApproval(msg.request, gen);
        break;
      }
      case 'tool_approval_cancelled': {
        this.state.cancelPendingApprovals(msg.ids, gen);
        break;
      }
      case 'tool_status': {
        this.state.recordToolStatus(msg, gen);
        break;
      }
      case 'error': {
        void this.failAndCleanup(createNainaError(msg.code, msg.message), gen);
        break;
      }
      case 'closed': {
        void this.end();
        break;
      }
      case 'quiet_mode_state': {
        if (msg.active) {
          this.player?.interrupt();
          this.state.setSpeaking(false, gen);
        }
        this.state.setQuietModeActive(msg.active, gen);
        break;
      }
      case 'memory_state': {
        this.state.setMemoryState(msg.state);
        break;
      }
      case 'memory_proposal': {
        this.state.setMemoryNotice(null);
        this.state.setPendingMemoryProposal(msg.proposal);
        break;
      }
      case 'memory_proposal_result': {
        this.state.setPendingMemoryProposal(null);
        if (msg.ok) {
          this.state.setMemoryNotice(
            msg.message ||
              (msg.kind === 'clear_all'
                ? 'All saved memories deleted locally.'
                : msg.kind === 'forget'
                  ? 'Memory deleted.'
                  : 'Memory saved.')
          );
        } else {
          this.state.setMemoryNotice(msg.error || 'Could not update memory.');
        }
        break;
      }
      case 'memory_proposal_cancelled': {
        this.state.setPendingMemoryProposal(null);
        this.state.setMemoryNotice('Memory proposal cancelled — nothing was saved.');
        break;
      }
      case 'memory_used': {
        this.state.setMemoryUsed(msg.items);
        break;
      }
      case 'memory_recall_local': {
        this.state.setMemoryLocalRecall({
          query: msg.query,
          items: msg.items,
          timestamp: Date.now(),
        });
        break;
      }
      case 'memory_error': {
        this.state.setMemoryNotice(msg.message);
        break;
      }
      case 'open_memory_review': {
        this.state.requestMemoryReview();
        break;
      }
    }
  }

  setMuted(muted: boolean): void {
    const gen = this.activeGeneration;
    if (!this.state.isCurrentGeneration(gen)) return;
    const status = this.state.getState().status;
    if (status !== 'listening' && status !== 'speaking') return;

    this.streamer?.setMuted(muted);
    this.state.setMuted(muted, gen);

    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      if (muted) {
        const msg: ClientControlMessage = { type: 'audio_stream_end' };
        this.socket.send(JSON.stringify(msg));
      }
      this.socket.send(
        JSON.stringify({ type: 'mic_muted_state', muted } satisfies ClientControlMessage)
      );
    }
  }

  setQuietMode(active: boolean): void {
    const gen = this.activeGeneration;
    if (active) {
      this.player?.interrupt();
      this.state.setSpeaking(false, gen);
    }
    this.state.setQuietModeActive(active, gen);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({ type: 'quiet_mode', active } satisfies ClientControlMessage)
      );
    }
  }

  confirmMemoryProposal(proposalId: string, selectedCandidateId?: string): void {
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({
          type: 'memory_confirm_proposal',
          proposalId,
          ...(selectedCandidateId ? { selectedCandidateId } : {}),
        } satisfies ClientControlMessage)
      );
    }
  }

  cancelMemoryProposal(proposalId?: string): void {
    this.state.setPendingMemoryProposal(null);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({
          type: 'memory_cancel_proposal',
          ...(proposalId ? { proposalId } : {}),
        } satisfies ClientControlMessage)
      );
    }
  }

  setPrivateSession(enabled: boolean): void {
    const cur = this.state.getState().memoryState;
    if (cur) {
      this.state.setMemoryState({
        ...cur,
        privateSession: enabled,
      });
    }
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({
          type: 'memory_private_session',
          enabled,
        } satisfies ClientControlMessage)
      );
    }
  }

  async startCleanSession(config: SessionConfig): Promise<void> {
    await this.end();
    await this.startConversation(config);
  }

  clearCaptions(): void {
    this.state.clearCaptions();
  }

  async end(): Promise<void> {
    const gen = this.state.nextGeneration();
    this.activeGeneration = gen;
    await this.teardownResources();
    this.state.disconnect(gen);
  }

  private async failAndCleanup(error: NainaError, gen: number): Promise<void> {
    if (!this.state.isCurrentGeneration(gen)) return;
    const nextGen = this.state.nextGeneration();
    this.activeGeneration = nextGen;
    await this.teardownResources();
    this.state.fail(error, nextGen);
  }

  private async teardownResources(): Promise<void> {
    this.setupConfirmed = false;
    this.awaitingFirstAudio = false;
    this.lastUserSpeechAt = null;

    if (this.setupTimer) {
      clearTimeout(this.setupTimer);
      this.setupTimer = null;
    }

    if (this.screenManager) {
      const sm = this.screenManager;
      this.screenManager = null;
      sm.stop('stopped');
    }

    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.onopen = null;
      s.onmessage = null;
      s.onerror = null;
      s.onclose = null;
      try {
        if (s.readyState === 1) {
          const endMsg: ClientControlMessage = { type: 'end' };
          s.send(JSON.stringify(endMsg));
        }
        s.close(1000, 'client_ended');
      } catch {
        // Ignore socket close error
      }
    }

    if (this.streamer) {
      const st = this.streamer;
      this.streamer = null;
      await st.stop();
    }

    if (this.player) {
      const pl = this.player;
      this.player = null;
      await pl.dispose();
    }
  }

  dispose(): void {
    this.unloadHandler?.();
    this.unloadHandler = null;
    void this.end();
  }
}
