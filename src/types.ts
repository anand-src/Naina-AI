export type SessionStatus =
  | 'disconnected'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'mic_testing'
  | 'error';

export type ScreenShareStatus =
  | 'off'
  | 'requesting'
  | 'active'
  | 'paused'
  | 'stopped'
  | 'denied'
  | 'error';

export type AgentStatus = 'offline' | 'starting' | 'online' | 'error';

export type PcControlSyncStatus =
  | 'disabled'
  | 'enabling'
  | 'enabled'
  | 'agent_unavailable'
  | 'connection_lost';

export type ContextSyncStatus = 'idle' | 'sent_unconfirmed' | 'failed' | 'unsupported';

export interface ContextSyncState {
  status: ContextSyncStatus;
  reasonCode: string;
  message?: string;
  timestamp: number;
}

export interface SilentRetryCandidate {
  app: string;
  turnId: number;
}

export interface PcControlDiagnosticResult {
  ok: boolean;
  action: string;
  summary: string;
  checks: Record<string, string>;
  timestamp: number;
}

export type ToolExecutionState =
  | 'idle'
  | 'proposed'
  | 'waiting_approval'
  | 'executing'
  | 'verified'
  | 'completed'
  | 'needs_user_choice'
  | 'cancelled'
  | 'partial'
  | 'failed';

export interface ToolApprovalRequest {
  callId: string;
  sessionId?: string;
  token: string;
  tool: string;
  args: Record<string, unknown>;
  category: string;
  title: string;
  target: string;
  preview?: string;
  expiresAt: number;
}

export interface ToolTelemetry {
  callId: string;
  tool: string;
  pcControl?: boolean;
  askMode: boolean;
  agentStatus?: string;
  utteranceId?: string;
  utteranceState?: string;
  transcriptAvailable?: boolean;
  transcriptState: string;
  finalizationState?: string;
  finalizationSource?: string;
  turnState: string;
  classification: string;
  approvedApp?: string;
  validationResult?: string;
  decision: string;
  reasonCode: string;
  dispatchStatus?: string;
  launchResult?: string;
  foregroundVerified?: boolean;
  failureReason?: string;
  durationMs?: number;
  finalizedIntentDetected?: boolean;
  geminiToolCallReceived?: boolean;
  toolCallMissing?: boolean;
  localRouterRecovered?: boolean;
  localRouterStatus?: string;
  toolExecutionAttempted?: boolean;
  pythonResponseReceived?: boolean;
  resultState: string;
}

export interface ActionHistoryItem {
  id: string;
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
  timestamp: number;
}

export interface EligibleWindow {
  window_id?: string;
  selection_id?: string;
  app: string;
  display_name: string;
  title: string;
  minimized: boolean;
  foreground: boolean;
  dpi?: number;
  scale_factor?: number;
  selected?: boolean;
}

export interface UITargetSummary {
  target_id: string;
  selection_id?: string;
  app: string;
  window_title: string;
  control_type: string;
  name: string;
  actions: string[];
}

export interface HotkeyStatus {
  registered: boolean;
  combo: string;
  reason?: string;
}

export interface TaskStepItem {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'completed' | 'needs_user_choice' | 'failed' | 'cancelled';
}

export type ScreenQualityPreset = 'standard' | 'high_detail';

export interface ScreenShareConfig {
  qualityPreset: ScreenQualityPreset;
  intervalMs: number;
  showPreview: boolean;
}

export interface ScreenShareStats {
  framesCaptured: number;
  framesSent: number;
  framesSkippedDuplicate: number;
  framesDroppedBackpressure: number;
  lastFrameBytes: number;
  lastFrameWidth: number;
  lastFrameHeight: number;
  lastAdaptiveQuality: number;
}

export type ErrorCode =
  | 'missing_key'
  | 'invalid_key'
  | 'offline'
  | 'mic_denied'
  | 'no_mic'
  | 'unsupported_browser'
  | 'model_unavailable'
  | 'quota_exceeded'
  | 'connection_dropped'
  | 'timeout'
  | 'relay_unreachable'
  | 'screen_denied'
  | 'screen_unsupported'
  | 'screen_capture_error'
  | 'unknown';

export interface NainaError {
  code: ErrorCode;
  title: string;
  message: string;
  action: string;
}

export type LanguagePreference = 'auto' | 'hinglish' | 'hi' | 'en';

export type VoiceName = 'Puck' | 'Aoede' | 'Kore' | 'Charon' | 'Fenrir';

export type MemoryCategory = 'profile' | 'preferences' | 'study' | 'projects' | 'routines';

export interface MemoryItemSummary {
  id: string;
  category: MemoryCategory;
  normalizedKey: string;
  displayValue: string;
  revision: number;
  updatedAt?: number;
  source?: string;
  protection?: string;
}

export interface ProactiveStudyCandidate {
  id: string;
  memoryId: string;
  category: 'study';
  text: string;
  detail: string;
}

export interface MemoryPublicState {
  desktopMemoryAvailable: boolean;
  storageAvailable: boolean;
  storageError: string | null;
  schemaVersion: number;
  protectionMode: string;
  protectionDescription: string;
  rememberEnabled: boolean;
  shareWithGemini: boolean;
  proactiveEnabled: boolean;
  privateSession: boolean;
  epoch: number;
  proactiveStudyCandidate?: ProactiveStudyCandidate | null;
}

export interface MemoryProposal {
  proposalId: string;
  kind: 'save' | 'conflict_update' | 'forget_single' | 'forget_ambiguous' | 'clear_all';
  category?: MemoryCategory;
  normalizedKey?: string;
  displayValue?: string;
  existingId?: string | null;
  existingValue?: string | null;
  expectedRevision?: number | null;
  candidates?: MemoryItemSummary[];
  count?: number;
  language?: string;
}

export interface MemoryLocalRecall {
  query: string;
  items: MemoryItemSummary[];
  timestamp: number;
}

export interface ProactiveSuggestion {
  id: string;
  text: string;
  detail: string;
  createdAt: number;
}

export interface CaptionEntry {
  id: string;
  speaker: 'user' | 'naina';
  text: string;
  timestamp: number;
  final: boolean;
}

export interface SessionConfig {
  apiKey?: string;
  language: LanguagePreference;
  voice: VoiceName;
  captionsEnabled: boolean;
}

export interface NainaState {
  status: SessionStatus;
  muted: boolean;
  setupReady: boolean;
  micLevel: number;
  playbackLevel: number;
  error: NainaError | null;
  captions: CaptionEntry[];
  lastLatencyMs: number | null;
  screenStatus: ScreenShareStatus;
  screenError: NainaError | null;
  screenLabel: string | null;
  screenStats: ScreenShareStats;
  agentStatus: AgentStatus;
  agentMessage: string;
  approvedLocations: Record<string, string>;
  hotkeyStatus: HotkeyStatus | null;
  pcControlEnabled: boolean;
  pcControlSyncStatus: PcControlSyncStatus;
  contextSyncState: ContextSyncState | null;
  silentRetryCandidate: SilentRetryCandidate | null;
  pcControlDiagnostic: PcControlDiagnosticResult | null;
  pcControlDiagnosticBusy: boolean;
  quickControlsEnabled: boolean;
  askBeforeOpeningApps: boolean;
  uiControlEnabled: boolean;
  eligibleWindows: EligibleWindow[];
  selectedTargetWindow: EligibleWindow | null;
  windowTargets: UITargetSummary[];
  toolState: ToolExecutionState;
  toolStatusMessage: string | null;
  executingCallId: string | null;
  uiSelectionNotice: string | null;
  approvalQueue: ToolApprovalRequest[];
  actionHistory: ActionHistoryItem[];
  taskSteps: TaskStepItem[];
  quietModeActive: boolean;
  memoryState: MemoryPublicState | null;
  pendingMemoryProposal: MemoryProposal | null;
  memoryUsed: MemoryItemSummary[];
  memoryLocalRecall: MemoryLocalRecall | null;
  memoryNotice: string | null;
  memoryReviewRequestedAt: number | null;
  proactiveSuggestion: ProactiveSuggestion | null;
}

export type ClientControlMessage =
  | {
      type: 'setup';
      language: LanguagePreference;
      voice: VoiceName;
      captionsEnabled: boolean;
      askBeforeOpeningApps?: boolean;
      apiKey?: string;
    }
  | {
      type: 'audio';
      data: string;
      mimeType: 'audio/pcm;rate=16000';
    }
  | {
      type: 'audio_stream_end';
    }
  | {
      type: 'screen_state';
      active: boolean;
    }
  | {
      type: 'screen_source_changed';
    }
  | {
      type: 'image';
      data: string;
      mimeType: 'image/jpeg';
      width: number;
      height: number;
      capturedAt: number;
    }
  | {
      type: 'pc_control_state';
      enabled: boolean;
    }
  | {
      type: 'pc_control_diagnostic';
      action: 'check' | 'test_notepad' | 'retry_open_app';
      appName?: string;
      turnId?: number;
    }
  | {
      type: 'ask_before_open_apps';
      ask: boolean;
    }
  | {
      type: 'quick_controls_state';
      enabled: boolean;
    }
  | {
      type: 'ui_control_state';
      enabled: boolean;
    }
  | {
      type: 'list_windows';
    }
  | {
      type: 'select_target_window';
      windowId?: string;
      appName?: string;
      windowTitle?: string;
    }
  | {
      type: 'clear_target_window';
    }
  | {
      type: 'tool_approval_response';
      callId: string;
      token: string;
      decision: 'allow_once' | 'cancel';
    }
  | {
      type: 'tool_cancel_active';
      callId: string;
    }
  | {
      type: 'emergency_stop';
    }
  | {
      type: 'mic_muted_state';
      muted: boolean;
    }
  | {
      type: 'quiet_mode';
      active: boolean;
    }
  | {
      type: 'memory_confirm_proposal';
      proposalId: string;
      selectedCandidateId?: string;
    }
  | {
      type: 'memory_cancel_proposal';
      proposalId?: string;
    }
  | {
      type: 'memory_private_session';
      enabled: boolean;
    }
  | {
      type: 'end';
    };

export type ServerRelayMessage =
  | {
      type: 'setup_complete';
      model: string;
    }
  | {
      type: 'audio';
      data: string;
      mimeType: string;
    }
  | {
      type: 'interrupted';
    }
  | {
      type: 'turn_complete';
    }
  | {
      type: 'caption';
      speaker: 'user' | 'naina';
      text: string;
      final?: boolean;
    }
  | {
      type: 'agent_status';
      status: AgentStatus;
      message: string;
      approvedLocations?: Record<string, string>;
      hotkey?: HotkeyStatus;
    }
  | {
      type: 'pc_control_state';
      enabled: boolean;
      emergencyStopped?: boolean;
    }
  | ({
      type: 'pc_control_diagnostic_result';
    } & PcControlDiagnosticResult)
  | {
      type: 'context_sync_status';
      status: ContextSyncStatus;
      reasonCode: string;
      message?: string;
      timestamp: number;
    }
  | {
      type: 'ask_before_open_apps';
      ask: boolean;
    }
  | {
      type: 'quick_controls_state';
      enabled: boolean;
    }
  | {
      type: 'ui_control_state';
      enabled: boolean;
      window: EligibleWindow | null;
      reason?: string;
    }
  | {
      type: 'eligible_windows';
      windows: EligibleWindow[];
      error?: string;
    }
  | {
      type: 'target_window_selected';
      window: EligibleWindow | null;
      targets: UITargetSummary[];
    }
  | {
      type: 'tool_approval_request';
      request: ToolApprovalRequest;
    }
  | {
      type: 'tool_approval_cancelled';
      ids: string[];
    }
  | {
      type: 'tool_status';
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
    }
  | {
      type: 'task_progress';
      steps: TaskStepItem[];
    }
  | {
      type: 'error';
      code: ErrorCode;
      message: string;
    }
  | {
      type: 'closed';
      reason?: string;
    }
  | {
      type: 'quiet_mode_state';
      active: boolean;
    }
  | {
      type: 'memory_state';
      state: MemoryPublicState;
    }
  | {
      type: 'memory_proposal';
      proposal: MemoryProposal;
    }
  | {
      type: 'memory_proposal_result';
      ok: boolean;
      kind?: string;
      status?: string;
      code?: string | null;
      error?: string | null;
      message?: string;
      item?: MemoryItemSummary | null;
      clearedCount?: number | null;
    }
  | {
      type: 'memory_proposal_cancelled';
      count?: number;
    }
  | {
      type: 'memory_used';
      items: MemoryItemSummary[];
    }
  | {
      type: 'memory_recall_local';
      query: string;
      items: MemoryItemSummary[];
    }
  | {
      type: 'memory_error';
      code?: string;
      message: string;
    }
  | {
      type: 'open_memory_review';
    };
