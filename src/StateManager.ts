import type {
  ActionHistoryItem,
  AgentStatus,
  CaptionEntry,
  ContextSyncState,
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
  ProactiveSuggestion,
  ScreenShareStats,
  ScreenShareStatus,
  SessionStatus,
  SilentRetryCandidate,
  TaskStepItem,
  ToolApprovalRequest,
  ToolExecutionState,
  ToolTelemetry,
  UITargetSummary,
} from './types';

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
  private generation = 0;

  constructor() {
    this.state = {
      status: 'disconnected',
      muted: false,
      setupReady: false,
      micLevel: 0,
      playbackLevel: 0,
      error: null,
      captions: [],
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
      pcControlSyncStatus: 'disabled',
      contextSyncState: null,
      silentRetryCandidate: null,
      pcControlDiagnostic: null,
      pcControlDiagnosticBusy: false,
      quickControlsEnabled: false,
      askBeforeOpeningApps: false,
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
      memoryReviewRequestedAt: null,
      proactiveSuggestion: null,
    };
  }

  getState(): NainaState {
    return {
      ...this.state,
      captions: [...this.state.captions],
      screenStats: { ...this.state.screenStats },
      approvedLocations: { ...this.state.approvedLocations },
      eligibleWindows: [...this.state.eligibleWindows],
      windowTargets: [...this.state.windowTargets],
      approvalQueue: [...this.state.approvalQueue],
      actionHistory: [...this.state.actionHistory],
      taskSteps: [...this.state.taskSteps],
      memoryUsed: [...this.state.memoryUsed],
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

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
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
      pcControlEnabled: false,
      pcControlSyncStatus: 'disabled',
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

  setMuted(muted: boolean, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    if (this.state.status !== 'listening' && this.state.status !== 'speaking') return;
    this.update({
      muted,
      micLevel: muted ? 0 : this.state.micLevel,
    });
  }

  setMicLevel(level: number, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    const clamped = Math.max(0, Math.min(1, level));
    if (this.state.muted) return;
    this.update({ micLevel: clamped });
  }

  setPlaybackLevel(level: number, gen: number): void {
    if (!this.isCurrentGeneration(gen)) return;
    const clamped = Math.max(0, Math.min(1, level));
    this.update({ playbackLevel: clamped });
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
      quickControlsEnabled: enabled,
      ...(enabled
        ? {}
        : {
            approvalQueue: [],
            silentRetryCandidate: null,
            uiControlEnabled: false,
            selectedTargetWindow: null,
            windowTargets: [],
          }),
    });
  }

  setQuickControlsEnabled(enabled: boolean): void {
    this.update({
      quickControlsEnabled: this.state.pcControlEnabled ? Boolean(enabled) : false,
    });
  }

  setAskBeforeOpeningApps(ask: boolean): void {
    this.update({ askBeforeOpeningApps: ask });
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
    if (TERMINAL_TOOL_STATES.has(update.state)) {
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
      silentRetryCandidate: nextRetryCandidate,
      approvalQueue: nextQueue,
      actionHistory: history,
      taskSteps,
    });
  }

  clearActionHistory(): void {
    this.update({ actionHistory: [] });
  }

  appendCaption(speaker: 'user' | 'naina', text: string, final = true, gen?: number): void {
    if (gen !== undefined && !this.isCurrentGeneration(gen)) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    const current = [...this.state.captions];
    const last = current[current.length - 1];

    if (last && last.speaker === speaker && !last.final) {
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
      };
      current.push(entry);
    }

    const bounded = current.slice(-50);
    this.update({ captions: bounded });
  }

  clearCaptions(): void {
    this.update({ captions: [] });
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

  setMemoryNotice(notice: string | null): void {
    this.update({ memoryNotice: notice });
  }

  requestMemoryReview(): void {
    this.update({ memoryReviewRequestedAt: Date.now() });
  }

  setProactiveSuggestion(suggestion: ProactiveSuggestion | null): void {
    this.update({ proactiveSuggestion: suggestion });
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
      pcControlEnabled: false,
      pcControlSyncStatus:
        error.code === 'connection_dropped' || error.code === 'relay_unreachable' || error.code === 'timeout'
          ? 'connection_lost'
          : 'disabled',
      quickControlsEnabled: false,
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
      setupReady: false,
      micLevel: 0,
      playbackLevel: 0,
      error: null,
      pcControlEnabled: false,
      pcControlSyncStatus: 'disabled',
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
