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

export type PcPermissionMode = 'smart' | 'ask' | 'custom';

export interface CloseWindowCandidate {
  window_id: string;
  app: string;
  display_name: string;
  title: string;
}

export interface CloseWindowChoicePrompt {
  callId: string;
  app: string;
  displayName: string;
  message: string;
  candidates: CloseWindowCandidate[];
}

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
  suppressHistory?: boolean;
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
  diagnostic?: boolean;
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

export type MemoryCategory =
  | 'profile'
  | 'preferences'
  | 'study'
  | 'projects'
  | 'routines'
  | 'daily'
  | 'tasks'
  | 'knowledge'
  | 'dates'
  | 'decisions'
  | 'goals'
  | 'weekly'
  | 'conversations'
  | 'archive';

export type MemoryLayer =
  | 'working'
  | 'episodic'
  | 'semantic'
  | 'procedural'
  | 'project'
  | 'prospective';

export type MemoryMode = 'manual' | 'suggest' | 'auto';

export interface MemoryItemSummary {
  id: string;
  nainaId?: string;
  category: MemoryCategory;
  layer?: MemoryLayer;
  normalizedKey: string;
  displayValue: string;
  revision: number;
  updatedAt?: number;
  updatedAtLocal?: string;
  source?: string;
  protection?: string;
  confidence?: number;
  verificationState?: string;
  importance?: number;
  tags?: string[];
  related?: string[];
  archived?: boolean;
  relPath?: string | null;
  folder?: string | null;
  isMirrored?: boolean;
  syncState?: string;
  dueDate?: string | null;
  completed?: boolean | null;
  dayKey?: string;
}

export interface VaultConflictItem {
  conflictId: string;
  nainaId: string;
  memoryId: string | null;
  category: string;
  normalizedKey: string;
  relPath: string | null;
  conflictCopyPath: string | null;
  localValue: string;
  externalValue: string;
  reason: string;
  createdAt: number;
}

export interface ProactiveStudyCandidate {
  id: string;
  memoryId: string;
  category: 'study';
  text: string;
  detail: string;
}

export interface ProviderCapabilities {
  currentQuestion: boolean;
  recentHistory: boolean;
  memoryExcerpts: boolean;
  screenImages: boolean;
  documents: boolean;
  creativeUploads: boolean;
}

export interface CreativeJobSnapshot {
  ok?: boolean;
  kind?: string;
  jobId?: string | null;
  status?: string;
  progress?: number;
  assets?: Array<string | { url?: string; b64_json?: string }>;
  model?: string;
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
  providerPermissions?: Record<string, ProviderCapabilities>;
  proactiveEnabled: boolean;
  localTtsEnabled?: boolean;
  localTtsVoice?: string | null;
  localTtsRate?: number;
  localTtsVolume?: number;
  suggestMemoriesEnabled?: boolean;
  memoryMode?: MemoryMode;
  dailySummariesEnabled?: boolean;
  weeklySummariesEnabled?: boolean;
  embeddingModelId?: string;
  embeddingOptIn?: boolean;
  embeddingCandidates?: Array<{
    id: string;
    name: string;
    license: string;
    diskMb: number;
    ramMb: number;
    requiresDownload: boolean;
    recommended: boolean;
    description: string;
  }>;
  ftsSupported?: boolean;
  repairedVectorsCount?: number;
  projectCount?: number;
  storageMode?: 'local' | 'obsidian';
  vaultConnected?: boolean;
  vaultLabel?: string | null;
  vaultPathDisplay?: string | null;
  saveConversationHistory?: boolean;
  exportDailySummariesObsidian?: boolean;
  exportFullConversationsObsidian?: boolean;
  mcpLocalEnabled?: boolean;
  mcpExternalServersJson?: string;
  vaultStatus?: 'local_only' | 'connected' | 'paused' | 'unavailable';
  vaultSyncPaused?: boolean;
  lastSyncAt?: number | null;
  pendingSyncCount?: number;
  conflictCount?: number;
  totalCount?: number;
  mirroredCount?: number;
  testNoteExists?: boolean;
  lastTestNoteId?: string | null;
  vaultAttentionReason?: 'folder_unavailable' | 'pending_sync' | 'conflict' | null;
  lastVerifiedWriteAt?: number | null;
  lastWriteStatus?: string | null;
  lastSavedMemoryId?: string | null;
  retrievalMode?: string;
  retrievalStatus?: {
    state: string;
    modelId: string;
    neuralActive: boolean;
    fallbackActive: boolean;
    lastError: string | null;
    lastProviderCalls: number;
    dim: number | null;
    updatedAt: number;
  } | null;
  privateSession: boolean;
  epoch: number;
  canUndoLastSave?: boolean;
  proactiveStudyCandidate?: ProactiveStudyCandidate | null;
}

export interface MemoryProposal {
  proposalId: string;
  kind:
    | 'save'
    | 'inferred_suggestion'
    | 'conflict_update'
    | 'forget_single'
    | 'forget_ambiguous'
    | 'clear_all';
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

export interface MemoryAnswerHint {
  text: string;
  naturalText?: string;
  sourceId: string;
  sourceLabel: string;
  date: string;
}

export interface MemoryLocalRecall {
  query: string;
  items: MemoryItemSummary[];
  answerHint?: MemoryAnswerHint | null;
  retrievalMode?: string;
  timestamp: number;
}

export interface ProactiveSuggestion {
  id: string;
  text: string;
  detail: string;
  createdAt: number;
}

export interface CaptionSourceMeta {
  memoryId?: string | null;
  label: string;
  date?: string | null;
  relPath?: string | null;
  excerpt?: string | null;
  canOpenNote?: boolean;
  canExportToVault?: boolean;
  canConnectVault?: boolean;
}

export interface CaptionSaveReceipt {
  memoryId?: string | null;
  relPath?: string | null;
  undoToken?: string | null;
  canOpenNote?: boolean;
  canExportToVault?: boolean;
  canConnectVault?: boolean;
}

export interface LocalTtsStatusSnapshot {
  available: boolean;
  engine: string;
  voiceName: string | null;
  hindiSupported: boolean;
  hindiSetupRecommended?: boolean;
  setupGuidance?: string | null;
  setupSteps?: string[];
  heeraAvailable?: boolean;
  raviAvailable?: boolean;
  voices?: Array<{ name: string; culture: string; hindi: boolean; indianEnglish?: boolean; engine?: string }>;
  reason?: string;
}

export interface InstalledAppCatalogEntry {
  id: string;
  name: string;
  kind: 'builtin' | 'win32' | 'store';
  aliases: string[];
  installed: boolean;
  edition?: string | null;
  processNames?: string[];
  capability?: 'open' | 'open_and_window';
  sourceKind?: string;
  launchable?: boolean;
  browserId?: string | null;
  blockedReason?: string | null;
}

export interface CaptionEntry {
  id: string;
  speaker: 'user' | 'naina';
  text: string;
  timestamp: number;
  final: boolean;
  requestId?: string | null;
  turnKey?: string | null;
  kind?: 'chat' | 'memory_save' | 'memory_recall' | 'memory_status' | 'clarification' | 'error';
  sourceMeta?: CaptionSourceMeta | null;
  saveReceipt?: CaptionSaveReceipt | null;
  retryText?: string | null;
  localVoiceNote?: string | null;
}

export interface SessionConfig {
  apiKey?: string;
  aiMode?: 'automatic' | 'offline' | 'cloud';
  aiProvider?: 'auto' | 'gemini' | 'openrouter' | 'meta' | 'omniroute' | 'freellmapi' | 'gateway';
  language: LanguagePreference;
  voice: VoiceName;
  captionsEnabled: boolean;
}

export interface SkillMetadata {
  name: string;
  description: string;
  mode: 'local' | 'online';
  provider: string | null;
  category: string;
  version: string;
  example: string;
  enabled: boolean;
  instructionsLoaded: boolean;
  lastVerifiedAt: number | null;
  lastStatus: string | null;
}

export interface SkillCatalogSnapshot {
  skills: SkillMetadata[];
  rejectedSkills: Array<{ folder: string; error: string }>;
  publicLookupsEnabled: boolean;
  privateSession: boolean;
  stats: {
    requestsSent: number;
    cacheHits: number;
    blockedSensitive: number;
    errors: number;
    cacheEntries: number;
    inFlight: number;
    backoffsActive: Array<{ provider: string; retryAfterMs: number }>;
  };
}

export interface SkillResultItem {
  title: string;
  subtitle?: string;
  detail?: string;
  url?: string | null;
}

export interface SkillQuizState {
  active: boolean;
  index?: number;
  total?: number;
  score?: number;
  difficulty?: string;
  prompt?: string;
  choices?: string[];
  lastFeedback?: string | null;
}

export interface SkillResult {
  handled?: boolean;
  ok?: boolean;
  kind?: string;
  resultId?: string;
  requestId?: string;
  skillId?: string;
  mode?: 'local' | 'online';
  status?: string;
  provider?: string | null;
  providerLabel?: string;
  sourceUrl?: string | null;
  queryTime?: string;
  dataDate?: string | null;
  units?: string | null;
  summary: string;
  items?: SkillResultItem[];
  quiz?: SkillQuizState | null;
  freshness?: string;
  cached?: boolean;
  cacheAgeMs?: number;
  reason?: string | null;
  attribution?: string;
  canSaveToMemory?: boolean;
  deduplicated?: boolean;
}

export interface NainaState {
  activeEngine?: 'local' | 'gemini' | 'openrouter' | 'meta' | 'omniroute' | 'freellmapi' | 'gateway' | null;
  onlineFirst?: boolean;
  offlineVoiceReady?: boolean;
  localModelStatus?: LocalModelStatus;
  creativeJobs?: CreativeJobSnapshot[];
  status: SessionStatus;
  muted: boolean;
  outputMuted: boolean;
  localTtsStatus: LocalTtsStatusSnapshot | null;
  installedApps: InstalledAppCatalogEntry[];
  setupReady: boolean;
  micLevel: number;
  playbackLevel: number;
  error: NainaError | null;
  captions: CaptionEntry[];
  lastUserTranscript?: { text: string; turnId: number; at: number } | null;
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
  emergencyStopLatched?: boolean;
  pcControlSyncStatus: PcControlSyncStatus;
  permissionMode: PcPermissionMode;
  quickControlsPreference: boolean;
  backendModeSynced: boolean;
  closeChoicePrompt: CloseWindowChoicePrompt | null;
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
  memoryUndoToken?: string | null;
  memoryNoticeMeta?: {
    memoryId?: string | null;
    relPath?: string | null;
    canOpenNote?: boolean;
    canConnectVault?: boolean;
    canExportToVault?: boolean;
  } | null;
  memoryReviewRequestedAt: number | null;
  proactiveSuggestion: ProactiveSuggestion | null;
  skillResults: SkillResult[];
}

export type ClientControlMessage =
  | {
      type: 'setup';
      language: LanguagePreference;
      voice: VoiceName;
      captionsEnabled: boolean;
      permissionMode?: PcPermissionMode;
      askBeforeOpeningApps?: boolean;
      quickControlsEnabled?: boolean;
      apiKey?: string;
      aiMode?: SessionConfig['aiMode'];
      aiProvider?: SessionConfig['aiProvider'];
    }
  | {
      type: 'local_voice_command';
      data: string;
      requestId: string;
      endpointVerified?: boolean;
      source?: 'ptt' | 'hands_free';
    }
  | {
      type: 'local_voice_probe';
      data: string;
      requestId?: string;
      endpointVerified?: boolean;
      bargeIn?: boolean;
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
      explicitResume?: boolean;
      persistPreference?: boolean;
    }
  | {
      type: 'pc_control_mode';
      mode: PcPermissionMode;
    }
  | {
      type: 'close_selected_window';
      appName: string;
      windowId: string;
      callId?: string;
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
      type: 'memory_undo_last';
      undoToken?: string;
    }
  | {
      type: 'memory_private_session';
      enabled: boolean;
    }
  | {
      type: 'chat_text';
      text: string;
      requestId?: string;
    }
  | {
      type: 'refresh_app_catalog';
    }
  | {
      type: 'end';
    };

export type LocalModelStatus = 'missing' | 'corrupt' | 'installed' | 'loading' | 'ready' | 'unavailable';

export type ServerRelayMessage =
  | {
      type: 'setup_complete';
      model: string;
      engine?: 'local' | 'gemini' | 'openrouter' | 'meta' | 'omniroute' | 'freellmapi' | 'gateway';
      onlineFirst?: boolean;
      localModelStatus?: LocalModelStatus;
    }
  | { type: 'audio_interrupt'; requestId?: string }
  | { type: 'creative_result'; job: CreativeJobSnapshot; requestId?: string }
  | { type: 'local_voice_status'; ready: boolean }
  | { type: 'local_model_status'; status: LocalModelStatus }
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
      requestId?: string;
      turnKey?: string;
      kind?: CaptionEntry['kind'];
      sourceMeta?: CaptionSourceMeta | null;
      saveReceipt?: CaptionSaveReceipt | null;
      retryText?: string | null;
      liveTranscript?: boolean;
      speakLocal?: boolean;
      speakLang?: 'hi' | 'en' | 'hinglish';
    }
  | {
      type: 'installed_apps_catalog';
      apps: InstalledAppCatalogEntry[];
      capability?: Record<string, boolean>;
      timestamp?: number;
    }
  | {
      type: 'user_transcript';
      text: string;
      final: boolean;
      turnId: number;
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
  | {
      type: 'pc_control_mode_state';
      mode: PcPermissionMode;
      askBeforeOpeningApps: boolean;
      quickControlsPreference: boolean;
      quickControlsEnabled: boolean;
      pcControlEnabled: boolean;
      backendSynced: boolean;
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
      type: 'assistant_audio_control';
      action: 'louder' | 'softer' | 'reset';
      delta: number;
      requestId?: string | null;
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
      memoryId?: string | null;
      relPath?: string | null;
      undoToken?: string | null;
      localDbVerified?: boolean;
      diskConfirmed?: boolean;
      alreadyInVault?: boolean;
      canConnectVault?: boolean;
      canExportToVault?: boolean;
      cloudSyncStatus?: string;
      pendingSync?: boolean;
      clearedCount?: number | null;
    }
  | {
      type: 'memory_status';
      ok: boolean;
      message: string;
      memoryId?: string | null;
      relPath?: string | null;
      diskConfirmed?: boolean;
      canConnectVault?: boolean;
      canExportToVault?: boolean;
      vaultConnected?: boolean;
      vaultStatus?: string;
      storageMode?: string;
      rememberEnabled?: boolean;
      pendingSyncCount?: number;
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
      answerHint?: MemoryAnswerHint | null;
      retrievalMode?: string;
      requestId?: string;
      turnKey?: string;
      speakLocal?: boolean;
      speakLang?: 'hi' | 'en' | 'hinglish';
    }
  | {
      type: 'memory_error';
      code?: string;
      message: string;
    }
  | {
      type: 'open_memory_review';
    }
  | {
      type: 'skill_result';
      result: SkillResult;
    };
