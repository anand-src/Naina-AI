import { AudioPlayer } from './AudioPlayer';
import { AudioStreamer } from './AudioStreamer';
import { HandsFreeVad } from './audio/HandsFreeVad';
import { arrayBufferToBase64, base64ToArrayBuffer } from './audio/pcm';
import { desktopBridge } from './desktop/desktopBridge';
import { createNainaError, StateManager } from './StateManager';
import type {
  AgentStatus,
  ClientControlMessage,
  HotkeyStatus,
  NainaError,
  NainaState,
  PcPermissionMode,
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
  chatTimeoutMs?: number;
  wsUrl?: string;
  speakLocalText?: (
    text: string,
    options?: {
      lang?: string;
      requestId?: string | null;
      voiceName?: string | null;
      rate?: number;
      volume?: number;
      renderAudio?: boolean;
    }
  ) => Promise<{ ok: boolean; spoken: boolean; available: boolean; cancelled?: boolean; voiceName: string | null; reason?: string; audioWavBase64?: string }>;
  stopLocalSpeech?: (reason?: string) => Promise<boolean> | boolean;
}

const DEFAULT_SETUP_TIMEOUT_MS = 15000;
const DEFAULT_CHAT_TIMEOUT_MS = 12000;
export const IMAGE_BACKPRESSURE_LIMIT_BYTES = 64 * 1024;

export function getDefaultRelayWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:8787/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class LiveSession {
  readonly state: StateManager;
  private isTextCloudOrLocalEngine(engine: NainaState['activeEngine'] | undefined): boolean {
    return (
      engine === 'local' ||
      engine === 'openrouter' ||
      engine === 'meta' ||
      engine === 'omniroute' ||
      engine === 'freellmapi' ||
      engine === 'gateway'
    );
  }
  private readonly createStreamer: () => AudioStreamer;
  private readonly createPlayer: LiveSessionDeps['createPlayer'];
  private readonly createScreenManager: () => ScreenShareManager;
  private readonly transportFactory: TransportFactory;
  private readonly setupTimeoutMs: number;
  private readonly chatTimeoutMs: number;
  private readonly wsUrl: string;
  private readonly speakLocalText: NonNullable<LiveSessionDeps['speakLocalText']>;
  private readonly stopLocalSpeech: NonNullable<LiveSessionDeps['stopLocalSpeech']>;

  private streamer: AudioStreamer | null = null;
  private player: AudioPlayer | null = null;
  private screenManager: ScreenShareManager | null = null;
  private socket: LiveTransport | null = null;
  private handsFreeVad: HandsFreeVad | null = null;
  private setupTimer: ReturnType<typeof setTimeout> | null = null;
  private setupConfirmed = false;
  private speechEpoch = 0;
  private localCapture: {
    frames: ArrayBuffer[];
    bytes: number;
    startAt: number;
    ready: boolean;
    invalid: boolean;
  } | null = null;
  private activeGeneration = 0;
  private lastUserSpeechAt: number | null = null;
  private awaitingFirstAudio = false;
  private unloadHandler: (() => void) | null = null;
  private localPlayer: AudioPlayer | null = null;
  private pendingChatRequests = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>();
  private receivedLiveAudio = false;
  private pendingLiveReply: { turnKey: string; text: string } | null = null;
  private spokenTurnKeys = new Set<string>();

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
    this.chatTimeoutMs = deps.chatTimeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
    this.wsUrl = deps.wsUrl ?? getDefaultRelayWsUrl();
    this.speakLocalText =
      deps.speakLocalText ?? ((text, options) => desktopBridge.localTts.speak(text, options));
    this.stopLocalSpeech =
      deps.stopLocalSpeech ?? ((reason) => desktopBridge.localTts.stop(reason));
  }

  readonly readMouth = () => this.player?.readMouth?.() ?? this.localPlayer?.readMouth?.();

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
        onlineFirst?: boolean;
        agent?: {
          status?: AgentStatus;
          message?: string;
          approvedLocations?: Record<string, string>;
          hotkey?: HotkeyStatus;
        };
      };
      if (typeof data.onlineFirst === 'boolean') {
        this.state.setOnlineFirst(data.onlineFirst);
      }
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

  sendChatText(text: string): boolean {
    const trimmed = text.trim();
    if (!this.setupConfirmed || !this.socket || this.socket.readyState !== 1 || !trimmed || trimmed.length > 2000) {
      return false;
    }
    const gen = this.activeGeneration;
    const requestId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      this.socket.send(JSON.stringify({ type: 'chat_text', text: trimmed, requestId }));
      this.state.appendCaption('user', trimmed, true, gen, {
        requestId,
        turnKey: requestId,
        kind: 'chat',
      });
      const timer = setTimeout(() => {
        this.pendingChatRequests.delete(requestId);
        if (!this.state.isCurrentGeneration(gen)) return;
        this.state.appendCaption(
          'naina',
          'Jawab milne mein time lag gaya ya connection ruk gaya. Dobara try karein.',
          true,
          gen,
          {
            requestId,
            turnKey: `reply-${requestId}`,
            kind: 'error',
            retryText: trimmed,
          }
        );
      }, this.isTextCloudOrLocalEngine(this.state.getState().activeEngine) || /^\/ask\s/i.test(trimmed)
        ? Math.max(60_000, this.chatTimeoutMs) : this.chatTimeoutMs);
      this.pendingChatRequests.set(requestId, { text: trimmed, timer });
      return true;
    } catch {
      const pending = this.pendingChatRequests.get(requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingChatRequests.delete(requestId);
      }
      return false;
    }
  }

  private settleChatRequest(requestId?: string | null): void {
    if (requestId) {
      const entry = this.pendingChatRequests.get(requestId);
      if (entry) {
        clearTimeout(entry.timer);
        this.pendingChatRequests.delete(requestId);
      }
      return;
    }
    // Settle oldest open live Gemini text turn when provider starts replying without explicit requestId
    const oldest = this.pendingChatRequests.keys().next().value;
    if (oldest) {
      const entry = this.pendingChatRequests.get(oldest);
      if (entry) clearTimeout(entry.timer);
      this.pendingChatRequests.delete(oldest);
    }
  }

  private clearPendingChatRequests(): void {
    for (const entry of this.pendingChatRequests.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingChatRequests.clear();
  }

  private async maybeSpeakLocalRecall(params: {
    turnKey: string;
    text: string;
    lang?: string;
    requestId?: string | null;
    speakLocal?: boolean;
    ordinaryReply?: boolean;
    gen: number;
  }): Promise<void> {
    if (!params.speakLocal || !this.state.isCurrentGeneration(params.gen)) return;
    if (this.spokenTurnKeys.has(params.turnKey)) return;
    const st = this.state.getState();
    const mem = st.memoryState;
    // Memory readout is opt-in. Normal online replies follow speaker controls.
    if ((!params.ordinaryReply && !mem?.localTtsEnabled) || mem?.privateSession ||
        st.quietModeActive || st.outputMuted || st.emergencyStopLatched) {
      return;
    }
    if (/[A-Za-z]:\\|AIza[0-9A-Za-z_-]{8,}/i.test(params.text) || (!params.ordinaryReply && params.text.length > 240)) {
      return;
    }
    if (params.ordinaryReply && params.text.length > 240) {
      const excerpt = params.text.slice(0, 239);
      params = { ...params, text: excerpt.slice(0, excerpt.lastIndexOf(' ') > 120 ? excerpt.lastIndexOf(' ') : 239) + '…' };
    }
    if (this.spokenTurnKeys.size >= 64) {
      const oldest = this.spokenTurnKeys.values().next().value;
      if (oldest) this.spokenTurnKeys.delete(oldest);
    }
    this.spokenTurnKeys.add(params.turnKey);
    const epoch = ++this.speechEpoch;

    try {
      // Never play Gemini PCM and local SAPI/OneCore TTS simultaneously
      this.player?.interrupt();
      const scaledGain = this.player?.getVolumeGain?.() ?? 1.0;
      const effectiveTtsVolume = Math.min(100, Math.max(15, Math.round((mem?.localTtsVolume ?? 85) * scaledGain)));
      const targetPlayer = this.player || this.ensureLocalPlayer(params.gen);
      const wantRenderedWav = Boolean(targetPlayer?.enqueueWav);
      let res = await this.speakLocalText(params.text, {
        lang: params.lang || 'hinglish',
        requestId: params.requestId ?? params.turnKey,
        voiceName: mem?.localTtsVoice ?? null,
        rate: mem?.localTtsRate ?? 1.0,
        volume: effectiveTtsVolume,
        ...(wantRenderedWav ? { renderAudio: true } : {}),
      });
      if (!this.state.isCurrentGeneration(params.gen)) return;
      if (wantRenderedWav && res.available && !res.ok && !res.cancelled) {
        const current = this.state.getState();
        if (epoch !== this.speechEpoch || current.outputMuted || current.quietModeActive ||
            current.emergencyStopLatched || current.memoryState?.privateSession) return;
        res = await this.speakLocalText(params.text, {
          lang: params.lang || 'hinglish',
          requestId: params.requestId ?? params.turnKey,
          voiceName: mem?.localTtsVoice ?? null,
          rate: mem?.localTtsRate ?? 1.0,
          volume: effectiveTtsVolume,
        });
        if (!this.state.isCurrentGeneration(params.gen)) return;
      }
      if (res.audioWavBase64 && targetPlayer?.enqueueWav) {
        await targetPlayer.enqueueWav(base64ToArrayBuffer(res.audioWavBase64), () => {
          const current = this.state.getState();
          return this.state.isCurrentGeneration(params.gen) && this.speechEpoch === epoch &&
            !this.localCapture && !current.outputMuted && !current.quietModeActive && !current.emergencyStopLatched &&
            !current.memoryState?.privateSession;
        });
      }
      if ((!res.available || !res.ok) && !res.cancelled) {
        this.state.setLocalTtsStatus({
          available: false,
          engine: 'windows_sapi',
          voiceName: null,
          hindiSupported: false,
          hindiSetupRecommended: true,
          reason: res.reason || 'Local voice unavailable',
        });
        this.state.addActivityDiagnostic({
          title: 'Local voice unavailable',
          message: res.reason || 'On-device Windows voice unavailable.',
          target: 'Local TTS',
          state: 'failed',
          reasonCode: 'local_tts_unavailable',
        });
        if (params.ordinaryReply) return;
        this.state.appendCaption('naina', params.text, true, params.gen, {
          requestId: params.requestId ?? null,
          turnKey: params.turnKey,
          kind: 'memory_recall',
          localVoiceNote: 'Local voice abhi unavailable hai — jawab text mein dikhaya gaya hai.',
        });
      }
    } catch {
      // Non-fatal: keep text answer visible cleanly
    }
  }

  private ensureLocalPlayer(gen?: number): AudioPlayer | null {
    if (this.localPlayer) return this.localPlayer;
    if (!this.createPlayer) return null;
    const targetGen = gen ?? this.activeGeneration;
    const player = this.createPlayer({
      onPlaybackStateChange: (isPlaying) => {
        if (!this.state.isCurrentGeneration(targetGen)) return;
        if (!isPlaying) this.state.setPlaybackLevel(0, targetGen);
      },
      onPlaybackLevel: (rms) => {
        if (!this.state.isCurrentGeneration(targetGen)) return;
        this.state.setPlaybackLevel(rms, targetGen);
      },
    });
    player.setOutputMuted?.(this.state.getState().outputMuted);
    this.localPlayer = player;
    return player;
  }

  async speakOfflineLocalText(
    text: string,
    options: {
      lang?: 'hi' | 'en' | 'hinglish' | string;
      requestId?: string | null;
      voiceName?: string | null;
      rate?: number;
      volume?: number;
    } = {}
  ): Promise<{ ok: boolean; spoken: boolean; available: boolean; cancelled?: boolean; voiceName: string | null; reason?: string; audioWavBase64?: string }> {
    const gen = this.activeGeneration;
    const epoch = ++this.speechEpoch;
    const targetPlayer = this.player || this.ensureLocalPlayer(gen);
    targetPlayer?.interrupt?.();
    const wantWav = Boolean(targetPlayer?.enqueueWav);
    try {
      await targetPlayer?.prime?.();
    } catch {
      // ignore audio prime error
    }
    let res = await this.speakLocalText(text, {
      ...options,
      ...(wantWav ? { renderAudio: true } : {}),
    });
    if (wantWav && res.available && !res.ok && !res.cancelled) {
      res = await this.speakLocalText(text, options);
    }
    if (res.audioWavBase64 && targetPlayer?.enqueueWav) {
      await targetPlayer.enqueueWav(base64ToArrayBuffer(res.audioWavBase64), () => {
        const cur = this.state.getState();
        return this.state.isCurrentGeneration(gen) && this.speechEpoch === epoch &&
          !cur.outputMuted && !cur.quietModeActive && !cur.emergencyStopLatched && !cur.memoryState?.privateSession;
      });
    }
    return res;
  }

  setPcControlEnabled(enabled: boolean, options: { explicitResume?: boolean; persistPreference?: boolean } = {}): void {
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.state.setPcControlPendingEnable(enabled);
      const msg: ClientControlMessage = {
        type: 'pc_control_state',
        enabled,
        ...(options.explicitResume ? { explicitResume: true } : {}),
        ...(options.persistPreference !== undefined ? { persistPreference: options.persistPreference } : {}),
      };
      this.socket.send(JSON.stringify(msg));
    } else if (!this.state.getState().pcControlEnabled || !enabled) {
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

  setPermissionMode(mode: PcPermissionMode): void {
    // Preference never auto-enables PC Control.
    this.state.setLocalPermissionModePreference(mode);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      const msg: ClientControlMessage = {
        type: 'pc_control_mode',
        mode,
      };
      this.socket.send(JSON.stringify(msg));
    }
  }

  selectWindowToClose(appName: string, windowId: string, callId?: string): void {
    this.state.setCloseChoicePrompt(null);
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({
          type: 'close_selected_window',
          appName,
          windowId,
          ...(callId ? { callId } : {}),
        } satisfies ClientControlMessage)
      );
    }
  }

  dismissCloseChoice(): void {
    this.state.setCloseChoicePrompt(null);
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
    // Reserve the new state before yielding. A second click must not close a live call.
    if (!['disconnected','error'].includes(this.state.getState().status)) return;
    const gen = this.state.nextGeneration();
    this.activeGeneration = gen;
    if (!this.state.startMicTest(gen)) return;
    await this.teardownResources();
    if (!this.state.isCurrentGeneration(gen)) return;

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

  async startConversation(config: SessionConfig, captureMicrophone = true): Promise<void> {
    // Reserve the new state before yielding. A second click must not close a live call.
    if (!['disconnected','error'].includes(this.state.getState().status)) return;
    const gen = this.state.nextGeneration();
    this.activeGeneration = gen;
    this.setupConfirmed = false;
    this.lastUserSpeechAt = null;
    this.awaitingFirstAudio = false;
    if (typeof window === 'undefined' || !('nainaDesktop' in window)) {
      this.state.setPcControlEnabled(false);
    }

    if (!this.state.startConnecting(gen)) return;
    await this.teardownResources();
    if (!this.state.isCurrentGeneration(gen)) return;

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
    player.setOutputMuted?.(this.state.getState().outputMuted);
    this.player = player;

    try {
      await player.prime();
    } catch {
      // AudioContext resume may still succeed when audio chunks arrive
    }

    if (!this.state.isCurrentGeneration(gen)) return;

    if (!captureMicrophone) {
      this.handsFreeVad = null;
      this.openSocket(this.state.getState().onlineFirst ? { ...config, aiMode: config.aiMode === 'offline' ? 'automatic' : config.aiMode } : { ...config, aiMode: 'offline' }, gen);
      return;
    }
    this.handsFreeVad = new HandsFreeVad();
    const streamer = this.createStreamer();
    this.streamer = streamer;

    try {
      await streamer.start(
        {
          onLevel: (rms) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            this.state.setMicLevel(rms, gen);
            if (this.isTextCloudOrLocalEngine(this.state.getState().activeEngine)) return;
            if (rms > 0.03) {
              this.lastUserSpeechAt = performance.now();
              this.awaitingFirstAudio = true;
              void this.stopLocalSpeech('barge_in');
            }
          },
          onFrame: (pcm16Buffer, rms = 0) => {
            if (!this.state.isCurrentGeneration(gen)) return;
            const st = this.state.getState();
            const capture = this.localCapture;
            if (capture) {
              if (!capture.ready || capture.invalid) return;
              if (capture.bytes + pcm16Buffer.byteLength > 256_000 || performance.now() - capture.startAt > 8_000) {
                capture.frames = [];
                capture.invalid = true;
                return;
              }
              capture.frames.push(pcm16Buffer);
              capture.bytes += pcm16Buffer.byteLength;
              return;
            }
            if (!st.muted && !st.quietModeActive && !st.emergencyStopLatched && this.setupConfirmed && this.socket && this.socket.readyState === 1) {
              const socket = this.socket;
              this.handsFreeVad?.processFrame(
                pcm16Buffer,
                rms,
                performance.now(),
                { assistantSpeaking: st.status === 'speaking' || st.playbackLevel > 0.015 },
                {
                  onSpeechStart: (ev) => {
                    this.lastUserSpeechAt = performance.now();
                    if (ev.bargeIn) {
                      this.speechEpoch++;
                      this.cancelLocalReply();
                      this.player?.interrupt();
                      void this.stopLocalSpeech('barge_in');
                    }
                  },
                  onUtteranceEnd: (ev) => {
                    const cur = this.state.getState();
                    if (
                      !this.state.isCurrentGeneration(gen) ||
                      !this.setupConfirmed ||
                      socket.readyState !== 1 ||
                      this.localCapture ||
                      cur.muted ||
                      cur.quietModeActive ||
                      cur.emergencyStopLatched
                    ) {
                      return;
                    }
                    if (this.isTextCloudOrLocalEngine(cur.activeEngine)) {
                      if (!cur.offlineVoiceReady) return;
                      socket.send(
                        JSON.stringify({
                          type: 'local_voice_command',
                          data: arrayBufferToBase64(ev.pcmBuffer),
                          requestId: `hf-${crypto.randomUUID()}`,
                          endpointVerified: ev.endpointVerified,
                          source: 'hands_free',
                        } satisfies ClientControlMessage)
                      );
                      return;
                    }
                    if (
                      cur.activeEngine === 'gemini' &&
                      ev.endpointVerified &&
                      cur.offlineVoiceReady &&
                      cur.pcControlEnabled &&
                      ev.durationMs >= 260 &&
                      ev.durationMs <= 6500
                    ) {
                      socket.send(
                        JSON.stringify({
                          type: 'local_voice_probe',
                          data: arrayBufferToBase64(ev.pcmBuffer),
                          requestId: `probe-${crypto.randomUUID()}`,
                          endpointVerified: true,
                          bargeIn: ev.bargeIn,
                        } satisfies ClientControlMessage)
                      );
                    }
                  },
                }
              );
            }
            if (this.isTextCloudOrLocalEngine(st.activeEngine)) return;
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
      if (this.state.isCurrentGeneration(gen)) {
        await this.failAndCleanup(createNainaError('no_mic','Microphone could not start.'),gen);
      }
      return;
    }

    if (!this.state.isCurrentGeneration(gen)) return;

    this.openSocket(config, gen);
  }

  beginLocalCommand(): void {
    const state = this.state.getState();
    if (!this.setupConfirmed || !this.streamer || this.localCapture ||
        !state.offlineVoiceReady || state.muted || state.quietModeActive || state.emergencyStopLatched) return;
    const capture = { frames: [] as ArrayBuffer[], bytes: 0, startAt: performance.now(), ready: false, invalid: false };
    this.localCapture = capture;
    this.speechEpoch++;
    this.cancelLocalReply();
    this.player?.interrupt();
    void Promise.resolve(this.stopLocalSpeech('local_command')).finally(() => {
      if (this.localCapture === capture) capture.ready = true;
    }).catch(() => {});
  }

  cancelLocalReply(): void {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify({ type: 'cancel_local_reply' }));
  }

  finishLocalCommand(cancel = false): void {
    const capture = this.localCapture;
    this.localCapture = null;
    if (!capture || cancel || !this.socket || this.socket.readyState !== 1) return;
    const state = this.state.getState();
    if (state.muted || state.quietModeActive || state.emergencyStopLatched) return;
    if (capture.invalid || capture.bytes < 6400 || performance.now() - capture.startAt > 8_000) {
      this.state.appendCaption('naina', 'Hold the local command button, speak clearly, then release.', true);
      return;
    }
    const pcm = new Uint8Array(capture.bytes);
    let offset = 0;
    for (const frame of capture.frames) {
      pcm.set(new Uint8Array(frame), offset);
      offset += frame.byteLength;
    }
    this.socket.send(JSON.stringify({
      type: 'local_voice_command', data: arrayBufferToBase64(pcm.buffer), requestId: `voice-${crypto.randomUUID()}`,
    } satisfies ClientControlMessage));
  }

  async startScreenShare(screenConfig: ScreenShareConfig): Promise<boolean> {
    const gen = this.activeGeneration;
    if (!this.state.isCurrentGeneration(gen) || !this.setupConfirmed || this.state.getState().activeEngine === 'local') {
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
      const curState = this.state.getState();
      const setupMsg: ClientControlMessage = {
        type: 'setup',
        language: config.language,
        voice: config.voice,
        captionsEnabled: config.captionsEnabled,
        permissionMode: curState.permissionMode,
        askBeforeOpeningApps: curState.askBeforeOpeningApps,
        quickControlsEnabled: curState.quickControlsPreference,
        ...(config.aiMode && typeof window !== 'undefined' && 'nainaDesktop' in window ? { aiMode: config.aiMode } : {}),
        ...(config.aiProvider && typeof window !== 'undefined' && 'nainaDesktop' in window ? { aiProvider: config.aiProvider } : {}),
        ...(config.apiKey && config.aiMode !== 'offline' ? { apiKey: config.apiKey } : {}),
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
        if (typeof msg.onlineFirst === 'boolean') this.state.setOnlineFirst(msg.onlineFirst);
        if (msg.engine) this.state.setActiveEngine(msg.engine);
        if (msg.localModelStatus) this.state.setLocalModelStatus(msg.localModelStatus);
        if (this.setupTimer) {
          clearTimeout(this.setupTimer);
          this.setupTimer = null;
        }
        if (!this.state.getState().setupReady) this.state.markSetupReady(gen);
        if (!this.streamer) this.state.setMuted(true, gen);
        if (msg.engine === 'local' && this.screenManager) void this.stopScreenShare();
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
      case 'local_voice_status': {
        this.state.setOfflineVoiceReady(msg.ready);
        break;
      }
      case 'local_model_status': {
        this.state.setLocalModelStatus(msg.status);
        break;
      }
      case 'audio': {
        if (!this.setupConfirmed || !this.player || this.localCapture || this.state.getState().activeEngine === 'local') return;
        this.receivedLiveAudio = true;
        this.speechEpoch++;
        this.settleChatRequest(null);
        if (this.state.getState().quietModeActive || this.state.getState().outputMuted) return;
        // Stop any running local TTS so Gemini Live audio never overlaps local voice
        void this.stopLocalSpeech('gemini_audio');
        if (this.awaitingFirstAudio && this.lastUserSpeechAt !== null) {
          const latencyMs = Math.max(0, Math.round(performance.now() - this.lastUserSpeechAt));
          this.state.setLatency(latencyMs, gen);
          this.awaitingFirstAudio = false;
        }
        const buffer = base64ToArrayBuffer(msg.data);
        this.player.enqueuePcm16(buffer);
        break;
      }
      case 'interrupted':
      case 'audio_interrupt': {
        this.pendingLiveReply = null;
        this.receivedLiveAudio = false;
        this.speechEpoch++;
        this.player?.interrupt();
        void this.stopLocalSpeech(msg.type === 'audio_interrupt' ? 'provider_fallback' : 'barge_in');
        this.state.setSpeaking(false, gen);
        break;
      }
      case 'creative_result': {
        this.settleChatRequest(msg.requestId ?? null);
        if (msg.job) {
          this.state.pushCreativeJob(msg.job);
        }
        break;
      }
      case 'turn_complete': {
        // Wait for the entire turn. PCM often arrives after the final caption.
        const reply = this.pendingLiveReply;
        this.pendingLiveReply = null;
        const hadAudio = this.receivedLiveAudio;
        this.receivedLiveAudio = false;
        if (reply && !hadAudio) {
          void this.maybeSpeakLocalRecall({ ...reply, speakLocal: true, ordinaryReply: true, gen });
        }
        // Voice boundaries carry no typed request ID. Keep each request's own timeout.
        break;
      }
      case 'caption': {
        if (msg.speaker === 'naina' && (msg.final !== false || !this.isTextCloudOrLocalEngine(this.state.getState().activeEngine))) {
          this.settleChatRequest(msg.requestId ?? null);
        }
        const turnKey =
          msg.turnKey ||
          (msg.requestId ? (msg.speaker === 'naina' ? `reply-${msg.requestId}` : msg.requestId) : undefined);
        this.state.appendCaption(msg.speaker, msg.text, msg.final ?? true, gen, {
          requestId: msg.requestId ?? null,
          turnKey,
          ...(msg.kind ? { kind: msg.kind } : {}),
          ...(msg.sourceMeta !== undefined ? { sourceMeta: msg.sourceMeta } : {}),
          ...(msg.saveReceipt !== undefined ? { saveReceipt: msg.saveReceipt } : {}),
          ...(msg.retryText !== undefined ? { retryText: msg.retryText } : {}),
        });
        const ordinaryReply = this.state.getState().onlineFirst && (!msg.kind || msg.kind === 'chat');
        if (ordinaryReply && msg.liveTranscript && msg.speaker === 'naina' && turnKey && msg.final && msg.text.trim()) {
          this.pendingLiveReply = { turnKey, text: msg.text };
        }
        if (msg.speaker === 'naina' && msg.speakLocal && msg.final !== false && turnKey) {
          void this.maybeSpeakLocalRecall({
            turnKey,
            text: msg.text,
            lang: msg.speakLang,
            requestId: msg.requestId ?? null,
            speakLocal: true,
            ordinaryReply,
            gen,
          });
        }
        break;
      }
      case 'user_transcript': {
        if (msg.final && msg.text) {
          void this.stopLocalSpeech('barge_in');
          this.state.recordUserTranscript(msg.text, msg.turnId, gen);
        }
        break;
      }
      case 'agent_status': {
        this.state.setAgentStatus(msg.status, msg.message, msg.approvedLocations, msg.hotkey);
        break;
      }
      case 'pc_control_state': {
        this.state.setPcControlEnabled(msg.enabled);
        if ((msg as { emergencyLatched?: boolean }).emergencyLatched !== undefined) {
          this.state.setDesktopControlSnapshot({
            pcControlEnabled: msg.enabled,
            emergencyStopLatched: Boolean((msg as { emergencyLatched?: boolean }).emergencyLatched),
          });
        }
        break;
      }
      case 'pc_control_mode_state': {
        this.state.setBackendPermissionModeState({
          mode: msg.mode,
          askBeforeOpeningApps: msg.askBeforeOpeningApps,
          quickControlsPreference: msg.quickControlsPreference,
          quickControlsEnabled: msg.quickControlsEnabled,
          pcControlEnabled: msg.pcControlEnabled,
          backendSynced: msg.backendSynced,
        });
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
      case 'installed_apps_catalog': {
        if (Array.isArray(msg.apps)) {
          this.state.setInstalledApps(msg.apps);
        }
        break;
      }
      case 'tool_status': {
        if (msg.state === 'completed' || msg.state === 'failed' || msg.state === 'needs_user_choice') {
          this.settleChatRequest(null);
        }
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
          this.localPlayer?.interrupt();
          this.pendingLiveReply = null;
          this.speechEpoch++;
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
                  : msg.kind === 'undo'
                    ? 'Last saved memory removed.'
                    : 'Memory saved.'),
            msg.kind === 'save_direct' ? (msg.undoToken ?? null) : null,
            {
              memoryId: msg.memoryId ?? msg.item?.id ?? null,
              relPath: msg.relPath ?? msg.item?.relPath ?? null,
              canOpenNote: Boolean(msg.diskConfirmed && (msg.memoryId || msg.item?.id)),
              canConnectVault: Boolean(msg.canConnectVault),
              canExportToVault: Boolean(msg.canExportToVault && (msg.memoryId || msg.item?.id)),
            }
          );
        } else {
          this.state.setMemoryNotice(msg.error || 'Could not update memory.', null, {
            canConnectVault: Boolean(msg.canConnectVault),
          });
        }
        break;
      }
      case 'memory_status': {
        this.state.setMemoryNotice(msg.message, null, {
          memoryId: msg.memoryId ?? null,
          relPath: msg.relPath ?? null,
          canOpenNote: Boolean(msg.diskConfirmed && msg.memoryId),
          canConnectVault: !msg.vaultConnected || Boolean(msg.canConnectVault),
          canExportToVault: Boolean(msg.canExportToVault && msg.memoryId),
        });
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
        const turnKey = msg.turnKey || (msg.requestId ? `reply-${msg.requestId}` : `recall-${Date.now()}`);
        const answerText =
          msg.answerHint?.naturalText ||
          msg.answerHint?.text ||
          (msg.items?.[0] ? `${msg.items[0].displayValue}` : 'Iske baare mein koi saved memory nahi mili.');
        this.settleChatRequest(msg.requestId ?? null);
        const first = msg.items?.[0];
        this.state.appendCaption('naina', answerText, true, gen, {
          requestId: msg.requestId ?? null,
          turnKey,
          kind: 'memory_recall',
          sourceMeta: first
            ? {
                memoryId: first.id,
                label: first.relPath ? `Naina Brain/${first.relPath}` : 'Local SQLite',
                date: first.dayKey || msg.answerHint?.date || null,
                relPath: first.relPath || null,
                excerpt: first.displayValue,
                canOpenNote: Boolean(first.isMirrored && first.relPath),
              }
            : null,
        });
        if (msg.speakLocal) {
          void this.maybeSpeakLocalRecall({
            turnKey,
            text: answerText,
            lang: msg.speakLang,
            requestId: msg.requestId ?? null,
            speakLocal: true,
            gen,
          });
        }
        break;
      }
      case 'memory_error': {
        this.settleChatRequest(null);
        this.state.setMemoryNotice(msg.message);
        this.state.addActivityDiagnostic({
          title: 'Memory notice',
          message: msg.message,
          target: 'Memory & Privacy',
          state: 'failed',
          reasonCode: msg.code || 'memory_error',
        });
        break;
      }
      case 'open_memory_review': {
        this.settleChatRequest(null);
        this.state.requestMemoryReview();
        break;
      }
      case 'assistant_audio_control': {
        this.settleChatRequest(msg.requestId ?? null);
        if (this.player) {
          const nextGain = msg.action === 'reset' ? 1.0 : this.player.getVolumeGain() + (Number(msg.delta) || 0);
          this.player.setVolumeGain(nextGain);
        }
        break;
      }
      case 'skill_result': {
        this.settleChatRequest(null);
        if (msg.result?.skillId === 'study-recall') {
          const turnKey = msg.result.requestId ? `reply-${msg.result.requestId}` : `recall-${Date.now()}`;
          this.state.appendCaption('naina', msg.result.summary, true, gen, {
            requestId: msg.result.requestId ?? null,
            turnKey,
            kind: 'memory_recall',
          });
        } else {
          this.state.pushSkillResult(msg.result);
        }
        break;
      }
    }
  }

  setOutputMuted(outputMuted: boolean): void {
    const gen = this.activeGeneration;
    this.player?.setOutputMuted?.(outputMuted);
    this.localPlayer?.setOutputMuted?.(outputMuted);
    if (outputMuted) {
      this.speechEpoch++;
      this.pendingLiveReply = null;
      this.localPlayer?.interrupt();
      this.player?.interrupt();
      void this.stopLocalSpeech('output_muted');
    }
    this.state.setOutputMuted(outputMuted, gen);
  }

  refreshAppCatalog(): void {
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(JSON.stringify({ type: 'refresh_app_catalog' } satisfies ClientControlMessage));
    }
  }

  setMuted(muted: boolean): void {
    if (muted) {
      this.finishLocalCommand(true);
      this.handsFreeVad?.reset();
    }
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
      this.localPlayer?.interrupt();
      this.pendingLiveReply = null;
      this.speechEpoch++;
      this.player?.interrupt();
      void this.stopLocalSpeech('quiet_mode');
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

  undoLastMemorySave(undoToken?: string): void {
    if (this.setupConfirmed && this.socket && this.socket.readyState === 1) {
      this.socket.send(
        JSON.stringify({
          type: 'memory_undo_last',
          ...(undoToken ? { undoToken } : {}),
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
    this.clearPendingChatRequests();
    this.spokenTurnKeys.clear();
    void this.stopLocalSpeech('clear');
    this.state.clearCaptions();
  }

  async end(): Promise<void> {
    const gen = this.state.nextGeneration();
    this.activeGeneration = gen;
    this.clearPendingChatRequests();
    this.spokenTurnKeys.clear();
    void this.stopLocalSpeech('end');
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
    this.pendingLiveReply = null;
    this.receivedLiveAudio = false;
    this.speechEpoch++;
    this.finishLocalCommand(true);
    this.handsFreeVad?.reset();
    this.handsFreeVad = null;
    if (this.state.getState().activeEngine) this.state.setActiveEngine(null);
    this.awaitingFirstAudio = false;
    this.lastUserSpeechAt = null;
    this.clearPendingChatRequests();
    void this.stopLocalSpeech('teardown');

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

    // Detach all before awaiting so an older cleanup cannot dispose a newer player.
    const st=this.streamer;
    const pl=this.player;
    const lpl=this.localPlayer;
    this.streamer=null;
    this.player=null;
    this.localPlayer=null;
    try { if(st) await st.stop(); } finally {
      if(pl) await pl.dispose();
      if(lpl) await lpl.dispose();
    }
  }

  dispose(): void {
    this.unloadHandler?.();
    this.unloadHandler = null;
    void this.end();
  }
}
