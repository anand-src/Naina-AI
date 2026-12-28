import type {
  ActionHistoryItem,
  AgentStatus,
  CaptionEntry,
  CloseWindowCandidate,
  CloseWindowChoicePrompt,
  ContextSyncState,
  CreativeJobSnapshot,
  EligibleWindow,
  ErrorCode,
  HotkeyStatus,
  MemoryItemSummary,
  MemoryLocalRecall,
  MemoryProposal,
  MemoryPublicState,
  NainaError,
  NainaState,
  PcControlDiagnosticResult,
  PcControlSyncStatus,
  PcPermissionMode,
  ProactiveSuggestion,
  ScreenShareStats,
  ScreenShareStatus,
  SessionStatus,
  SilentRetryCandidate,
  SkillResult,
  TaskStepItem,
  ToolApprovalRequest,
  ToolExecutionState,
  ToolTelemetry,
  UITargetSummary,
} from './types';

export const PC_MODE_STORAGE_KEY = 'naina.pc.permissionMode.v1';
export const PC_CUSTOM_ASK_STORAGE_KEY = 'naina.pc.customAsk.v1';
export const PC_CUSTOM_QUICK_STORAGE_KEY = 'naina.pc.customQuick.v1';

export function deriveModeFromFlags(ask: boolean, quick: boolean): PcPermissionMode {
  if (!ask && quick) return 'smart';
  if (ask && !quick) return 'ask';
  return 'custom';
}

export function loadSavedPermissionPreferences(): {
  permissionMode: PcPermissionMode;
  askBeforeOpeningApps: boolean;
  quickControlsPreference: boolean;
} {
  try {
    if (typeof localStorage === 'undefined') {
      return { permissionMode: 'smart', askBeforeOpeningApps: false, quickControlsPreference: true };
    }
    // Reset old Ask / Custom defaults once for the personal release. Respect subsequent choices.
    if (import.meta.env.VITE_NAINA_PERSONAL_DIRECT === '1' && typeof window !== 'undefined' &&
        window.nainaDesktop?.isDesktop && !localStorage.getItem('naina.smart.initialized.v29')) {
      savePermissionPreferences('smart',false,true);
      localStorage.setItem('naina.smart.initialized.v29','1');
    }
    const rawMode = localStorage.getItem(PC_MODE_STORAGE_KEY);
    if (rawMode === 'smart') {
      return { permissionMode: 'smart', askBeforeOpeningApps: false, quickControlsPreference: true };
    }
    if (rawMode === 'ask') {
      return { permissionMode: 'ask', askBeforeOpeningApps: true, quickControlsPreference: false };
    }
    if (rawMode === 'custom') {
      const ask = localStorage.getItem(PC_CUSTOM_ASK_STORAGE_KEY) === 'true';
      const quick = localStorage.getItem(PC_CUSTOM_QUICK_STORAGE_KEY) !== 'false';
      return {
        permissionMode: deriveModeFromFlags(ask, quick),
        askBeforeOpeningApps: ask,
        quickControlsPreference: quick,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { permissionMode: 'smart', askBeforeOpeningApps: false, quickControlsPreference: true };
}

export function savePermissionPreferences(
  mode: PcPermissionMode,
  ask: boolean,
  quick: boolean
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    // Persist ONLY the selected preference — NEVER live PC Control authorization!
    localStorage.setItem(PC_MODE_STORAGE_KEY, mode);
    localStorage.setItem(PC_CUSTOM_ASK_STORAGE_KEY, String(Boolean(ask)));
    localStorage.setItem(PC_CUSTOM_QUICK_STORAGE_KEY, String(Boolean(quick)));
  } catch {
    // ignore storage errors
  }
}

export type StateListener = (state: NainaState) => void;

export function createEmptyScreenStats(): ScreenShareStats {
  return {
    framesCaptured: 0,
    framesSent: 0,
    framesSkippedDuplicate: 0,
    framesDroppedBackpressure: 0,
    lastFrameBytes: 0,
    lastFrameWidth: 0,
    lastFrameHeight: 0,
    lastAdaptiveQuality: 0,
  };
}

const ERROR_COPY: Record<ErrorCode, { title: string; action: string }> = {
  missing_key: {
    title: 'Gemini API key needed',
    action: 'Open Settings to save a DPAPI-protected desktop key, set GEMINI_API_KEY, or enter a session-only key.',
  },
  invalid_key: {
    title: 'Invalid Gemini API key',
    action: 'Open Settings to replace or remove your saved Gemini API key, or check GEMINI_API_KEY.',
  },
  offline: {
    title: 'You appear to be offline',
    action: 'Reconnect Windows Wi-Fi or Ethernet, then click Start conversation again.',
  },
  mic_denied: {
    title: 'Microphone permission denied',
    action: 'Enable microphone access in Windows Privacy Settings → Microphone (or browser site settings), then retry.',
  },
  no_mic: {
    title: 'No microphone detected',
    action: 'Connect or enable a Windows input device and test your mic first.',
  },
  unsupported_browser: {
    title: 'Browser audio unsupported',
    action: 'Use a current version of Microsoft Edge or Google Chrome on localhost.',
  },
  model_unavailable: {
    title: 'Gemini Live model unavailable',
    action: 'Check GEMINI_MODEL in .env.local (default: gemini-live-1) or try again.',
  },
  quota_exceeded: {
    title: 'Gemini quota or rate limit reached',
    action: 'Wait a moment or check your Google AI Studio quota before reconnecting.',
  },
  connection_dropped: {
    title: 'Connection dropped',
    action: 'Check your internet connection and click Start conversation to reconnect.',
  },
  timeout: {
    title: 'Connection timed out',
    action: 'The Gemini Live server took too long to respond. Please try again.',
  },
  relay_unreachable: {
    title: 'Local relay not reachable',
    action: 'Restart Naina Desktop (or verify the local server is running on 127.0.0.1).',
  },
  screen_denied: {
    title: 'Screen sharing permission denied',
    action: 'Click Start Screen Share and choose a screen, window, or tab to share.',
  },
  screen_unsupported: {
    title: 'Screen sharing unsupported',
    action: 'Use a current version of Microsoft Edge or Google Chrome on localhost.',
  },
  screen_capture_error: {
    title: 'Screen capture error',
    action: 'Try selecting another screen, window, or browser tab.',
  },
  unknown: {
    title: 'Something went wrong',
    action: 'End and start a fresh conversation.',
  },
};

export function createNainaError(code: ErrorCode, message: string): NainaError {
  const copy = ERROR_COPY[code] ?? ERROR_COPY.unknown;
  return {
    code,
    title: copy.title,
    message,
    action: copy.action,
  };
}

const TERMINAL_TOOL_STATES = new Set<ToolExecutionState>([
  'completed',
  'verified',
  'needs_user_choice',
  'partial',
  'failed',
  'cancelled',
]);

export class StateManager {
  private state: NainaState;
  private listeners = new Set<StateListener>();
  private audioLevelListeners = new Set<(lv: { micLevel: number; playbackLevel: number }) => void>();
  private lastAudioLevelEmitAt = 0;
  private generation = 0;
  private isDesktopMode = false;

  constructor() {
    const saved = loadSavedPermissionPreferences();
    this.state = {
      status: 'disconnected',
      onlineFirst: typeof import.meta !== 'undefined' && Boolean((import.meta as { env?: Record<string, string> }).env?.VITE_NAINA_ONLINE_ONLY === '1'),
      creativeJobs: [],
      muted: false,
      outputMuted: false,
      localTtsStatus: null,
      installedApps: [],
      setupReady: false,
      micLevel: 0,
      playbackLevel: 0,
      error: null,
      captions: [],
      lastUserTranscript: null,
      lastLatencyMs: null,
      screenStatus: 'off',
      screenError: null,
      screenLabel: null,
      screenStats: createEmptyScreenStats(),
      agentStatus: 'offline',
      agentMessage: 'Agent status unknown',
      approvedLocations: {},
      hotkeyStatus: null,
      pcControlEnabled: false,
      emergencyStopLatched: false,
      pcControlSyncStatus: 'disabled',
      permissionMode: saved.permissionMode,
      quickControlsPreference: saved.quickControlsPreference,
      backendModeSynced: false,
      closeChoicePrompt: null,
      contextSyncState: null,
      silentRetryCandidate: null,
      pcControlDiagnostic: null,
      pcControlDiagnosticBusy: false,
      quickControlsEnabled: false,
      askBeforeOpeningApps: saved.askBeforeOpeningApps,
      uiControlEnabled: false,
      eligibleWindows: [],
      selectedTargetWindow: null,
      windowTargets: [],
      toolState: 'idle',
      toolStatusMessage: null,
      executingCallId: null,
      uiSelectionNotice: null,
      approvalQueue: [],
      actionHistory: [],
      taskSteps: [],
      quietModeActive: false,
      memoryState: null,
      pendingMemoryProposal: null,
      memoryUsed: [],
      memoryLocalRecall: null,
      memoryNotice: null,
      memoryUndoToken: null,
      memoryNoticeMeta: null,
      memoryReviewRequestedAt: null,
      proactiveSuggestion: null,
      skillResults: [],
    };
  }

  getState(): NainaState {
    return {
      ...this.state,
      captions: [...this.state.captions],
      installedApps: [...this.state.installedApps],
      screenStats: { ...this.state.screenStats },
      approvedLocations: { ...this.state.approvedLocations },
      eligibleWindows: [...this.state.eligibleWindows],
      windowTargets: [...this.state.windowTargets],
      approvalQueue: [...this.state.approvalQueue],
      actionHistory: [...this.state.actionHistory],
      taskSteps: [...this.state.taskSteps],
      memoryUsed: [...this.state.memoryUsed],
      skillResults: [...this.state.skillResults],
      creativeJobs: [...(this.state.creativeJobs || [])],
    };
  }

  getGeneration(): number {
    return this.generation;
  }

  nextGeneration(): number {
    this.generation += 1;
    return this.generation;
  }

  isCurrentGeneration(gen: number): boolean {
    return gen === this.generation;
  }

  setDesktopControlSnapshot(snap: {
    pcControlEnabled: boolean;
    emergencyStopLatched?: boolean;
  }): void {
    this.isDesktopMode = true;
    const latched = Boolean(snap.emergencyStopLatched);
    const enabled = !latched && Boolean(snap.pcControlEnabled);
    this.update({
      pcControlEnabled: enabled,
      emergencyStopLatched: latched,
      pcControlSyncStatus: enabled
        ? this.state.agentStatus === 'online'
          ? 'enabled'
          : 'agent_unavailable'
        : 'disabled',
      quickControlsEnabled: enabled ? this.state.quickControlsPreference : false,
    });
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeAudioLevels(listener: (lv: { micLevel: number; playbackLevel: number }) => void): () => void {
    this.audioLevelListeners.add(listener);
    listener({ micLevel: this.state.micLevel, playbackLevel: this.state.playbackLevel });
    return () => {
      this.audioLevelListeners.delete(listener);
    };
  }

  private emitAudioLevels(force = false): void {
    if (this.audioLevelListeners.size === 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this.lastAudioLevelEmitAt < 28) return;
    this.lastAudioLevelEmitAt = now;
    const lv = { micLevel: this.state.micLevel, playbackLevel: this.state.playbackLevel };
    for (const listener of this.audioLevelListeners) {
      listener(lv);
    }
  }

  private update(patch: Partial<NainaState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  setActiveEngine(engine: NainaState['activeEngine']): void {
    this.update({ activeEngine: engine, ...(engine === null ? { offlineVoiceReady: false } : {}) });
  }

  setOnlineFirst(onlineFirst: boolean): void {
    this.update({ onlineFirst });
  }

  pushCreativeJob(job: CreativeJobSnapshot): void {
    const prev = this.state.creativeJobs || [];
    const next = job.jobId
      ? [...prev.filter((j) => j.jobId !== job.jobId), job]
      : [...prev, job];
    this.update({ creativeJobs: next.slice(-6) });
  }

  dismissCreativeJob(jobId: string | number): void {
    const prev = this.state.creativeJobs || [];
    if (typeof jobId === 'number') {
      this.update({ creativeJobs: prev.filter((_, idx) => idx !== jobId) });
      return;
    }
    this.update({ creativeJobs: prev.filter((j) => j.jobId !== jobId) });
  }

  setOfflineVoiceReady(offlineVoiceReady: boolean): void {
    this.update({ offlineVoiceReady });
  }

  setLocalModelStatus(localModelStatus: NainaState['localModelStatus']): void {
    this.update({ localModelStatus });
  }

  startMicTest(gen: number): boolean {
    if (!this.isCurrentGeneration(gen)) return false;
    if (this.state.status !== 'disconnected' && this.state.status !== 'error') {
      return false;
    }
    this.update({
      status: 'mic_testing',
      muted: false,
      setupReady: false,
      micLevel: 0,
      playbackLevel: 0,
      error: null,
    });
    return true;
  }

  startConnecting(gen: number): boolean {
    if (!this.isCurrentGeneration(gen)) return false;
    if (this.state.status !== 'disconnected' && this.state.status !== 'error') {
      return false;
    }
    this.update({
      status: 'connecting',
      muted: false,
      setupReady: false,
      micLevel: 0,
      playbackLevel: 0,
      error: null,
      ...(this.isDesktopMode
        ? {}
        : {
            pcControlEnabled: false,
            pcControlSyncStatus: 'disabled' as PcControlSyncStatus,
          }),
      contextSyncState: null,
      silentRetryCandidate: null,
      pcControlDiagnosticBusy: false,
      uiControlEnabled: false,
      selectedTargetWindow: null,
      windowTargets: [],
      executingCallId: null,
      uiSelectionNotice: null,
      approvalQueue: [],
      toolState: 'idle',
      toolStatusMessage: null,
      taskSteps: [],
      quietModeActive: false,
      pendingMemoryProposal: null,
      memoryUsed: [],
      memoryLocalRecall: null,
      memoryNotice: null,
      memoryUndoToken: null,
      proactiveSuggestion: null,
    });
    return true;
  }

  markSetupReady(gen: number): boolean {
    if (!this.isCurrentGeneration(gen)) return false;
    if (this.state.status !== 'connecting') return false;
    this.update({
      status: 'listening',
      setupReady: true,
    });
    return true;
  }

  setSpeaking(speaking: boolean, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    const status: SessionStatus = this.state.status;
    if (status !== 'listening' && status !== 'speaking') return;
    const nextStatus: SessionStatus = speaking ? 'speaking' : 'listening';
    if (nextStatus !== status || (!speaking && this.state.playbackLevel !== 0)) {
      this.update({
        status: nextStatus,
        playbackLevel: speaking ? this.state.playbackLevel : 0,
      });
    }
  }

  setMuted(muted: boolean, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    if (this.state.status !== 'listening' && this.state.status !== 'speaking') return;
    this.update({
      muted,
      micLevel: muted ? 0 : this.state.micLevel,
    });
  }

  setOutputMuted(outputMuted: boolean, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    this.update({ outputMuted: Boolean(outputMuted) });
  }

  setLocalTtsStatus(localTtsStatus: NainaState['localTtsStatus']): void {
    this.update({ localTtsStatus });
  }

  setInstalledApps(installedApps: NainaState['installedApps']): void {
    this.update({ installedApps: [...installedApps] });
  }

  setMicLevel(level: number, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    const clamped = Math.max(0, Math.min(1, level));
    if (this.state.muted) return;
    this.state.micLevel = clamped;
    this.emitAudioLevels(clamped === 0);
  }

  setPlaybackLevel(level: number, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    const clamped = Math.max(0, Math.min(1, level));
    this.state.playbackLevel = clamped;
    this.emitAudioLevels(clamped === 0);
  }

  setLatency(ms: number | null, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    this.update({ lastLatencyMs: ms });
  }

  setScreenState(
    screenStatus: ScreenShareStatus,
    options?: { error?: NainaError | null; label?: string | null; resetStats?: boolean },
    gen?: number
  ): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    this.update({
      screenStatus,
      screenError: options?.error !== undefined ? options.error : null,
      screenLabel:
        options?.label !== undefined
          ? options.label
          : screenStatus === 'off' || screenStatus === 'stopped' || screenStatus === 'denied'
            ? null
            : this.state.screenLabel,
      screenStats: options?.resetStats ? createEmptyScreenStats() : this.state.screenStats,
    });
  }

  updateScreenStats(stats: ScreenShareStats, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    this.update({ screenStats: { ...stats } });
  }

  setAgentStatus(
    agentStatus: AgentStatus,
    agentMessage: string,
    approvedLocations?: Record<string, string>,
    hotkeyStatus?: HotkeyStatus
  ): void {
    const nextSync: PcControlSyncStatus = this.state.pcControlEnabled
      ? agentStatus === 'online'
        ? 'enabled'
        : 'agent_unavailable'
      : this.state.pcControlSyncStatus;
    this.update({
      agentStatus,
      agentMessage,
      pcControlSyncStatus: nextSync,
      ...(approvedLocations ? { approvedLocations } : {}),
      ...(hotkeyStatus ? { hotkeyStatus } : {}),
    });
  }

  setPcControlPendingEnable(requested: boolean): void {
    if (!requested) {
      this.setPcControlEnabled(false);
      return;
    }
    this.update({
      pcControlSyncStatus: 'enabling',
    });
  }

  setPcControlSyncStatus(pcControlSyncStatus: PcControlSyncStatus): void {
    this.update({ pcControlSyncStatus });
  }

  setPcControlDiagnosticBusy(busy: boolean): void {
    this.update({ pcControlDiagnosticBusy: busy });
  }

  setPcControlDiagnostic(result: PcControlDiagnosticResult | null): void {
    this.update({
      pcControlDiagnostic: result,
      pcControlDiagnosticBusy: false,
    });
  }

  setContextSyncState(contextSyncState: ContextSyncState | null): void {
    this.update({ contextSyncState });
  }

  setSilentRetryCandidate(silentRetryCandidate: SilentRetryCandidate | null): void {
    this.update({ silentRetryCandidate });
  }

  setPcControlEnabled(enabled: boolean): void {
    const pcControlSyncStatus: PcControlSyncStatus = enabled
      ? this.state.agentStatus === 'online'
        ? 'enabled'
        : 'agent_unavailable'
      : 'disabled';
    this.update({
      pcControlEnabled: enabled,
      pcControlSyncStatus,
      quickControlsEnabled: enabled ? this.state.quickControlsPreference : false,
      ...(enabled
        ? {}
        : {
            approvalQueue: [],
            closeChoicePrompt: null,
            silentRetryCandidate: null,
            uiControlEnabled: false,
            selectedTargetWindow: null,
            windowTargets: [],
          }),
    });
  }

  setLocalPermissionModePreference(mode: PcPermissionMode): void {
    const ask = mode === 'ask' ? true : mode === 'smart' ? false : this.state.askBeforeOpeningApps;
    const quick = mode === 'ask' ? false : mode === 'smart' ? true : this.state.quickControlsPreference;
    savePermissionPreferences(mode, ask, quick);
    this.update({
      permissionMode: mode,
      askBeforeOpeningApps: ask,
      quickControlsPreference: quick,
      quickControlsEnabled: this.state.pcControlEnabled ? quick : false,
      backendModeSynced: false,
    });
  }

  setBackendPermissionModeState(payload: {
    mode: PcPermissionMode;
    askBeforeOpeningApps: boolean;
    quickControlsPreference: boolean;
    quickControlsEnabled: boolean;
    pcControlEnabled: boolean;
    backendSynced: boolean;
  }): void {
    savePermissionPreferences(
      payload.mode,
      payload.askBeforeOpeningApps,
      payload.quickControlsPreference
    );
    this.update({
      permissionMode: payload.mode,
      askBeforeOpeningApps: payload.askBeforeOpeningApps,
      quickControlsPreference: payload.quickControlsPreference,
      quickControlsEnabled: payload.pcControlEnabled ? payload.quickControlsEnabled : false,
      pcControlEnabled: payload.pcControlEnabled,
      backendModeSynced: payload.backendSynced,
    });
  }

  setCloseChoicePrompt(prompt: CloseWindowChoicePrompt | null): void {
    this.update({ closeChoicePrompt: prompt });
  }

  setQuickControlsEnabled(enabled: boolean): void {
    const quickPref = Boolean(enabled);
    const nextMode = deriveModeFromFlags(this.state.askBeforeOpeningApps, quickPref);
    savePermissionPreferences(nextMode, this.state.askBeforeOpeningApps, quickPref);
    this.update({
      permissionMode: nextMode,
      quickControlsPreference: quickPref,
      quickControlsEnabled: this.state.pcControlEnabled ? quickPref : false,
    });
  }

  setAskBeforeOpeningApps(ask: boolean): void {
    const nextAsk = Boolean(ask);
    const nextMode = deriveModeFromFlags(nextAsk, this.state.quickControlsPreference);
    savePermissionPreferences(nextMode, nextAsk, this.state.quickControlsPreference);
    this.update({
      permissionMode: nextMode,
      askBeforeOpeningApps: nextAsk,
    });
  }

  setUiControlState(enabled: boolean, selectedWindow: EligibleWindow | null, reason?: string): void {
    let uiSelectionNotice = this.state.uiSelectionNotice;
    if (enabled && selectedWindow) {
      uiSelectionNotice = null;
    } else if (!enabled) {
      if (reason === 'screen_share_inactive') {
        uiSelectionNotice = 'Screen sharing stopped or paused — UI window authorization cleared. Select a target window again when needed.';
      } else if (reason === 'screen_source_changed') {
        uiSelectionNotice = 'Screen share source changed — please re-select your Target Window for UI Automation.';
      } else if (reason === 'target_reselection_required' || reason === 'target_lost') {
        uiSelectionNotice = 'Selected window is unavailable or changed — please pick the target window again.';
      } else if (reason === 'user_cleared' || reason === 'pc_control_disabled' || reason === 'emergency_stop') {
        uiSelectionNotice = null;
      }
    }
    this.update({
      uiControlEnabled: enabled,
      selectedTargetWindow: selectedWindow,
      uiSelectionNotice,
      ...(enabled ? {} : { windowTargets: [] }),
    });
  }

  setEligibleWindows(windows: EligibleWindow[]): void {
    this.update({ eligibleWindows: [...windows] });
  }

  setSelectedWindowTargets(
    selectedWindow: EligibleWindow | null,
    targets: UITargetSummary[]
  ): void {
    this.update({
      uiControlEnabled: Boolean(selectedWindow),
      selectedTargetWindow: selectedWindow,
      uiSelectionNotice: null,
      windowTargets: [...targets],
    });
  }

  setTaskSteps(steps: TaskStepItem[]): void {
    this.update({ taskSteps: [...steps] });
  }

  enqueueApproval(request: ToolApprovalRequest, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    if (this.state.approvalQueue.some((item) => item.callId === request.callId)) {
      return;
    }
    const nextQueue = [...this.state.approvalQueue, request];
    this.update({
      approvalQueue: nextQueue,
      toolState: 'waiting_approval',
      toolStatusMessage: `Waiting for approval: ${nextQueue[0].title} (${nextQueue[0].target})`,
    });
  }

  cancelPendingApprovals(ids: string[], gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    const idSet = new Set(ids);
    const nextQueue = this.state.approvalQueue.filter((item) => !idSet.has(item.callId));
    const changed = nextQueue.length !== this.state.approvalQueue.length;
    if (!changed) return;

    this.update({
      approvalQueue: nextQueue,
      toolState: nextQueue.length > 0 ? 'waiting_approval' : 'cancelled',
      toolStatusMessage:
        nextQueue.length > 0
          ? `Waiting for approval: ${nextQueue[0].title} (${nextQueue[0].target})`
          : 'Request cancelled.',
    });
  }

  recordToolStatus(
    update: {
      callId: string;
      tool: string;
      title: string;
      target: string;
      state: ToolExecutionState;
      message: string;
      hinglishReason?: string;
      telemetry?: ToolTelemetry;
      directLaunch?: boolean;
      directAction?: boolean;
      result?: unknown;
    },
    gen?: number
  ): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;

    const nextQueue =
      update.state !== 'waiting_approval'
        ? this.state.approvalQueue.filter((item) => item.callId !== update.callId)
        : this.state.approvalQueue;

    const nextExecutingCallId =
      update.state === 'executing'
        ? update.callId
        : this.state.executingCallId === update.callId && TERMINAL_TOOL_STATES.has(update.state)
          ? null
          : this.state.executingCallId;

    let history = [...this.state.actionHistory];
    if (TERMINAL_TOOL_STATES.has(update.state) && !update.telemetry?.suppressHistory) {
      const item: ActionHistoryItem = {
        id: `${update.callId}-${update.state}-${Date.now()}`,
        callId: update.callId,
        tool: update.tool,
        title: update.title,
        // Never persist typed text content in action history
        target: update.tool === 'type_text' ? 'Approved editor' : update.target,
        state: update.state,
        message: update.message,
        ...(update.hinglishReason ? { hinglishReason: update.hinglishReason } : {}),
        ...(update.telemetry ? { telemetry: update.telemetry } : {}),
        ...(update.directLaunch ? { directLaunch: true } : {}),
        ...(update.directAction ? { directAction: true } : {}),
        timestamp: Date.now(),
      };
      history = [item, ...history].slice(0, 20);
    }

    // Track multi-step task progress cleanly when tools execute sequentially
    const taskSteps = [...this.state.taskSteps];
    if (taskSteps.length > 0) {
      const activeIdx = taskSteps.findIndex((s) => s.status === 'in_progress' || s.status === 'pending');
      if (activeIdx !== -1) {
        if (update.state === 'executing') {
          taskSteps[activeIdx] = { ...taskSteps[activeIdx], status: 'in_progress' };
        } else if (update.state === 'completed' || update.state === 'verified') {
          taskSteps[activeIdx] = { ...taskSteps[activeIdx], status: 'completed' };
        } else if (update.state === 'needs_user_choice') {
          taskSteps[activeIdx] = { ...taskSteps[activeIdx], status: 'needs_user_choice' };
        } else if (update.state === 'cancelled') {
          taskSteps[activeIdx] = { ...taskSteps[activeIdx], status: 'cancelled' };
        } else if (update.state === 'failed' || update.state === 'partial') {
          taskSteps[activeIdx] = { ...taskSteps[activeIdx], status: 'failed' };
        }
      }
    }

    const resObj =
      update.result && typeof update.result === 'object'
        ? (update.result as Record<string, unknown>)
        : null;
    let nextCloseChoice = this.state.closeChoicePrompt;
    if (
      update.tool === 'close_app' &&
      update.state === 'needs_user_choice' &&
      resObj?.action === 'choose_window_to_close' &&
      Array.isArray(resObj.candidates) &&
      resObj.candidates.length > 0
    ) {
      nextCloseChoice = {
        callId: update.callId,
        app: String(resObj.app || ''),
        displayName: String(resObj.display_name || resObj.app || 'Application'),
        message: String(resObj.message || 'Kaunsi window band karni hai?'),
        candidates: resObj.candidates as CloseWindowCandidate[],
      };
    } else if (
      update.tool === 'close_app' &&
      ['verified', 'completed', 'failed', 'cancelled'].includes(update.state)
    ) {
      nextCloseChoice = null;
    }

    let nextRetryCandidate = this.state.silentRetryCandidate;
    if (
      resObj?.status === 'silent_model_turn_no_tool' &&
      typeof resObj.retryApp === 'string' &&
      typeof resObj.turnId === 'number'
    ) {
      nextRetryCandidate = { app: resObj.retryApp, turnId: resObj.turnId };
    } else if (
      update.tool === 'open_app' &&
      (update.state === 'completed' || update.state === 'cancelled')
    ) {
      nextRetryCandidate = null;
    }

    this.update({
      toolState: nextQueue.length > 0 && update.state === 'cancelled' ? 'waiting_approval' : update.state,
      toolStatusMessage: update.message,
      executingCallId: nextExecutingCallId,
      closeChoicePrompt: nextCloseChoice,
      silentRetryCandidate: nextRetryCandidate,
      approvalQueue: nextQueue,
      actionHistory: history,
      taskSteps,
    });
  }

  clearActionHistory(): void {
    this.update({ actionHistory: [] });
  }

  addActivityDiagnostic(params: {
    title: string;
    message: string;
    target?: string;
    state?: ToolExecutionState;
    reasonCode?: string;
  }): void {
    const diagId = `diag-${Date.now()}`;
    const item: ActionHistoryItem = {
      id: `${diagId}-${Math.random().toString(36).slice(2, 6)}`,
      callId: diagId,
      tool: 'memory_diagnostic',
      title: params.title,
      target: params.target || 'Memory & Voice',
      state: params.state || 'completed',
      message: params.message,
      hinglishReason: params.message,
      diagnostic: true,
      ...(params.reasonCode
        ? {
            telemetry: {
              callId: diagId,
              utteranceId: 'diag',
              askMode: false,
              transcriptAvailable: true,
              transcriptState: 'final',
              turnState: 'closed',
              classification: 'memory_diagnostic',
              tool: 'memory_diagnostic',
              decision: 'auto',
              resultState: params.state || 'completed',
              reasonCode: params.reasonCode,
            },
          }
        : {}),
      timestamp: Date.now(),
    };
    this.update({ actionHistory: [item, ...this.state.actionHistory].slice(0, 30) });
  }

  appendCaption(
    speaker: 'user' | 'naina',
    text: string,
    final = true,
    gen?: number,
    meta?: {
      requestId?: string | null;
      turnKey?: string | null;
      kind?: CaptionEntry['kind'];
      sourceMeta?: CaptionEntry['sourceMeta'];
      saveReceipt?: CaptionEntry['saveReceipt'];
      retryText?: string | null;
      localVoiceNote?: string | null;
    }
  ): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    const current = [...this.state.captions];
    const matchKey = meta?.turnKey || (meta?.requestId ? `${speaker}:${meta.requestId}` : null);
    let existingIdx = -1;
    if (matchKey) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        const entry = current[i];
        const entryKey = entry.turnKey || (entry.requestId ? `${entry.speaker}:${entry.requestId}` : null);
        if (entry.speaker === speaker && (entryKey === matchKey ||
            (meta?.requestId && meta.requestId === entry.requestId))) {
          existingIdx = i;
          break;
        }
      }
    }

    if (existingIdx !== -1) {
      const prev = current[existingIdx];
      // Never let a delayed partial reopen a completed turn.
      if (prev.final && !final) return;
      let nextText = trimmed;
      if (meta?.kind && meta.kind !== 'chat') {
        nextText = trimmed;
      } else if (speaker === 'user') {
        if (!final && prev.text.startsWith(trimmed) && prev.text.length > trimmed.length) {
          nextText = prev.text;
        } else {
          nextText = trimmed;
        }
      } else {
        if (prev.final && trimmed === prev.text) {
          nextText = prev.text;
        } else if (trimmed.startsWith(prev.text)) {
          nextText = trimmed;
        } else if (!prev.final) {
          nextText = trimmed.includes(prev.text) ? trimmed : `${prev.text} ${trimmed}`.trim();
        } else {
          nextText = trimmed;
        }
      }
      current[existingIdx] = {
        ...prev,
        ...(prev.kind === 'error' && final && meta?.kind !== 'error'
          ? { kind: 'chat' as const, retryText: null } : {}),
        text: nextText,
        final: Boolean(final),
        ...(meta?.requestId !== undefined ? { requestId: meta.requestId } : {}),
        ...(meta?.turnKey !== undefined ? { turnKey: meta.turnKey } : {}),
        ...(meta?.kind !== undefined ? { kind: meta.kind } : {}),
        ...(meta?.sourceMeta !== undefined ? { sourceMeta: meta.sourceMeta } : {}),
        ...(meta?.saveReceipt !== undefined ? { saveReceipt: meta.saveReceipt } : {}),
        ...(meta?.retryText !== undefined ? { retryText: meta.retryText } : {}),
        ...(meta?.localVoiceNote !== undefined ? { localVoiceNote: meta.localVoiceNote } : {}),
      };
    } else {
      const last = current[current.length - 1];
      // Prevent duplicate finalized consecutive bubbles with identical speaker+text
      if (!matchKey && final && last && last.final && last.speaker === speaker && last.text.trim() === trimmed) {
        return;
      }
      // If a real finalized reply arrives right after a premature fallback error/retry card without matching requestId, replace that error card cleanly
      if (
        final &&
        speaker === 'naina' &&
        meta?.kind !== 'error' &&
        last &&
        last.speaker === 'naina' &&
        last.kind === 'error' &&
        !matchKey && last.retryText &&
        Date.now() - last.timestamp < 5000
      ) {
        current[current.length - 1] = {
          id: last.id,
          speaker,
          text: trimmed,
          timestamp: Date.now(),
          final: true,
          ...(meta?.requestId ? { requestId: meta.requestId } : {}),
          ...(meta?.turnKey ? { turnKey: meta.turnKey } : {}),
          ...(meta?.kind ? { kind: meta.kind } : {}),
          ...(meta?.sourceMeta ? { sourceMeta: meta.sourceMeta } : {}),
          ...(meta?.saveReceipt ? { saveReceipt: meta.saveReceipt } : {}),
          ...(meta?.localVoiceNote ? { localVoiceNote: meta.localVoiceNote } : {}),
        };
      } else if (!matchKey && last && last.speaker === speaker && !last.final) {
        const joined =
          trimmed.startsWith(last.text) ? trimmed : `${last.text} ${trimmed}`.trim();
        current[current.length - 1] = {
          ...last,
          text: joined,
          timestamp: Date.now(),
          final,
        };
      } else {
        const entry: CaptionEntry = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          speaker,
          text: trimmed,
          timestamp: Date.now(),
          final,
          ...(meta?.requestId ? { requestId: meta.requestId } : {}),
          ...(meta?.turnKey ? { turnKey: meta.turnKey } : {}),
          ...(meta?.kind ? { kind: meta.kind } : {}),
          ...(meta?.sourceMeta ? { sourceMeta: meta.sourceMeta } : {}),
          ...(meta?.saveReceipt ? { saveReceipt: meta.saveReceipt } : {}),
          ...(meta?.retryText ? { retryText: meta.retryText } : {}),
          ...(meta?.localVoiceNote ? { localVoiceNote: meta.localVoiceNote } : {}),
        };
        current.push(entry);
      }
    }

    const bounded = current.slice(-200);
    this.update({ captions: bounded });
  }

  hydratePersistedCaptions(entries: CaptionEntry[]): void {
    const clean = (entries || []).slice(-200);
    this.update({ captions: clean });
  }

  clearCaptions(): void {
    this.update({
      captions: [],
      skillResults: [],
      memoryLocalRecall: null,
      memoryNotice: null,
      memoryNoticeMeta: null,
      memoryUndoToken: null,
    });
  }

  recordUserTranscript(text: string, turnId: number, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    this.update({
      lastUserTranscript: { text: trimmed, turnId, at: Date.now() },
    });
  }

  setQuietModeActive(active: boolean, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    this.update({
      quietModeActive: Boolean(active),
      ...(active ? { playbackLevel: 0, proactiveSuggestion: null } : {}),
    });
  }

  setMemoryState(memoryState: MemoryPublicState | null): void {
    this.update({
      memoryState,
      ...(memoryState?.privateSession || !memoryState?.rememberEnabled
        ? { memoryUsed: [], proactiveSuggestion: null }
        : {}),
    });
  }

  setPendingMemoryProposal(pendingMemoryProposal: MemoryProposal | null): void {
    this.update({
      pendingMemoryProposal,
      ...(pendingMemoryProposal ? { proactiveSuggestion: null } : {}),
    });
  }

  setMemoryUsed(items: MemoryItemSummary[]): void {
    this.update({ memoryUsed: [...items] });
  }

  setMemoryLocalRecall(recall: MemoryLocalRecall | null): void {
    this.update({ memoryLocalRecall: recall });
  }

  setMemoryNotice(
    notice: string | null,
    undoToken: string | null = null,
    meta: {
      memoryId?: string | null;
      relPath?: string | null;
      canOpenNote?: boolean;
      canConnectVault?: boolean;
      canExportToVault?: boolean;
    } | null = null
  ): void {
    this.update({
      memoryNotice: notice,
      memoryUndoToken: notice ? undoToken : null,
      memoryNoticeMeta: notice ? meta : null,
    });
  }

  requestMemoryReview(): void {
    this.update({ memoryReviewRequestedAt: Date.now() });
  }

  setProactiveSuggestion(suggestion: ProactiveSuggestion | null): void {
    this.update({ proactiveSuggestion: suggestion });
  }

  pushSkillResult(result: SkillResult): void {
    const next = [
      result,
      ...this.state.skillResults.filter((r) => {
        if (r.resultId && r.resultId === result.resultId) return false;
        if (result.skillId && r.skillId === result.skillId && r.status === 'consent_required') return false;
        return true;
      }),
    ].slice(0, 5);
    this.update({ skillResults: next });
  }

  replaceSkillResult(skillId: string, result: SkillResult): void {
    const idx = this.state.skillResults.findIndex((r) => r.skillId === skillId);
    if (idx === -1) {
      this.pushSkillResult(result);
      return;
    }
    const next = [...this.state.skillResults];
    next[idx] = result;
    this.update({ skillResults: next });
  }

  dismissSkillResult(indexOrId: string | number): void {
    const next = this.state.skillResults.filter((r, i) =>
      typeof indexOrId === 'number' ? i !== indexOrId : r.resultId !== indexOrId
    );
    this.update({ skillResults: next });
  }

  clearSkillResults(): void {
    this.update({ skillResults: [] });
  }

  fail(error: NainaError, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    this.update({
      status: 'error',
      setupReady: false,
      muted: false,
      micLevel: 0,
      playbackLevel: 0,
      error,
      ...(this.isDesktopMode && !this.state.emergencyStopLatched
        ? {
            pcControlSyncStatus:
              error.code === 'connection_dropped' || error.code === 'relay_unreachable' || error.code === 'timeout'
                ? ('connection_lost' as PcControlSyncStatus)
                : this.state.pcControlSyncStatus,
          }
        : {
            pcControlEnabled: false,
            pcControlSyncStatus:
              error.code === 'connection_dropped' || error.code === 'relay_unreachable' || error.code === 'timeout'
                ? ('connection_lost' as PcControlSyncStatus)
                : ('disabled' as PcControlSyncStatus),
            quickControlsEnabled: false,
            backendModeSynced: false,
          }),
      closeChoicePrompt: null,
      contextSyncState: null,
      silentRetryCandidate: null,
      pcControlDiagnosticBusy: false,
      uiControlEnabled: false,
      selectedTargetWindow: null,
      windowTargets: [],
      executingCallId: null,
      uiSelectionNotice: null,
      approvalQueue: [],
      toolState: 'idle',
      toolStatusMessage: null,
      quietModeActive: false,
      pendingMemoryProposal: null,
      memoryUsed: [],
      memoryLocalRecall: null,
      memoryNotice: null,
      memoryUndoToken: null,
      proactiveSuggestion: null,
      screenStatus:
        this.state.screenStatus === 'active' ||
        this.state.screenStatus === 'paused' ||
        this.state.screenStatus === 'requesting'
          ? 'stopped'
          : this.state.screenStatus,
      screenLabel: null,
    });
  }

  disconnect(gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    this.update({
      status: 'disconnected',
      muted: false,
      outputMuted: false,
      localTtsStatus: null,
      installedApps: [],
      setupReady: false,
      micLevel: 0,
      playbackLevel: 0,
      error: null,
      ...(this.isDesktopMode
        ? {}
        : {
            pcControlEnabled: false,
            pcControlSyncStatus: 'disabled' as PcControlSyncStatus,
          }),
      contextSyncState: null,
      silentRetryCandidate: null,
      pcControlDiagnosticBusy: false,
      uiControlEnabled: false,
      selectedTargetWindow: null,
      windowTargets: [],
      executingCallId: null,
      uiSelectionNotice: null,
      approvalQueue: [],
      toolState: 'idle',
      toolStatusMessage: null,
      quietModeActive: false,
      pendingMemoryProposal: null,
      memoryUsed: [],
      memoryLocalRecall: null,
      memoryNotice: null,
      memoryUndoToken: null,
      proactiveSuggestion: null,
      screenStatus:
        this.state.screenStatus === 'active' ||
        this.state.screenStatus === 'paused' ||
        this.state.screenStatus === 'requesting'
          ? 'stopped'
          : this.state.screenStatus,
      screenLabel: null,
    });
  }
}
