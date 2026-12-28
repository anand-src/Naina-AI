export type DesktopRelayState =
  | 'starting'
  | 'ready'
  | 'degraded_voice_only'
  | 'port_conflict'
  | 'missing_build'
  | 'error'
  | 'stopped';

export interface DesktopAgentSummary {
  status: 'offline' | 'starting' | 'online' | 'error';
  message: string;
  hotkeyRegistered?: boolean;
  hotkeyReason?: string;
}

export interface DesktopPickerSource {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  thumbnailDataUrl: string;
}

export interface DesktopPickerPayload {
  pickerToken: string;
  sources: DesktopPickerSource[];
}

export interface DesktopSecretStatus {
  available: boolean;
  hasSavedKey: boolean;
  source: 'dpapi_safestorage' | 'env' | 'none';
  updatedAt: number | null;
  protectionLabel: string;
}

export type DesktopWakePhrase = 'hey_naina' | 'suno_naina';

export type WindowPresentationMode = 'full' | 'compact' | 'floating';
export type FloatingSizePreset = 'small' | 'medium' | 'large';
export type FloatingCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface FloatingStateSnapshot {
  sizePreset: FloatingSizePreset;
  corner: FloatingCorner;
  alwaysOnTop: boolean;
  opaqueFallback: boolean;
  clickThrough: boolean;
  clickThroughActive: boolean;
  showSpeechBubble: boolean;
  hideOnFullscreen: boolean;
  hiddenFloating: boolean;
  hiddenReason: string | null;
  activeDisplayId: number | null;
  transparencySupported: boolean;
}

export interface DesktopStatusSnapshot {
  isDesktop: true;
  compact: boolean;
  floating: boolean;
  windowMode: WindowPresentationMode;
  alwaysOnTop: boolean;
  hiddenToTray: boolean;
  isMaximized: boolean;
  floatingState: FloatingStateSnapshot;
  relayState: DesktopRelayState;
  relayPort: number;
  hasConflict: boolean;
  conflictMessage: string | null;
  buildMissing: boolean;
  errorMessage: string | null;
  agent: DesktopAgentSummary;
  desktopControl?: {
    pcControlEnabled: boolean;
    persistentEnabled: boolean;
    emergencyStopLatched: boolean;
    statusLabel: string;
  };
  rendererCrashCount: number;
}

export interface DesktopWakeEngineStatus {
  available: boolean;
  engine: 'vosk' | 'none';
  engineVersion?: string | null;
  license?: string;
  enModelPresent: boolean;
  hiModelPresent: boolean;
  loaded: boolean;
  enabled: boolean;
  testMode?: boolean;
  suspended?: boolean;
  generation?: number;
  sensitivity?: 'low' | 'medium' | 'high';
  phrases?: { heyNaina: boolean; sunoNaina: boolean };
  missingReason?: string | null;
  lastError?: string | null;
}

export interface DesktopWakeDetectedEvent {
  type: 'wake_detected';
  phrase: DesktopWakePhrase;
  label: string;
  confidence: number;
  generation: number;
  testMode?: boolean;
}

export const NAINA_DESKTOP_CHANNELS = {
  GET_STATUS: 'naina-desktop:get-status',
  SET_COMPACT: 'naina-desktop:set-compact',
  SET_ALWAYS_ON_TOP: 'naina-desktop:set-always-on-top',
  HIDE_TO_TRAY: 'naina-desktop:hide-to-tray',
  EMERGENCY_STOP: 'naina-desktop:emergency-stop',
  RETRY_STARTUP: 'naina-desktop:retry-startup',
  STATUS_CHANGED: 'naina-desktop:status-changed',
  REVOKE_SESSION: 'naina-desktop:revoke-session',
  PICKER_INIT: 'naina-desktop:picker-init',
  PICKER_SELECT: 'naina-desktop:picker-select',
  PICKER_CANCEL: 'naina-desktop:picker-cancel',
  MEMORY_GET_STATE: 'naina-desktop:memory-get-state',
  MEMORY_UPDATE_SETTINGS: 'naina-desktop:memory-update-settings',
  MEMORY_SET_PRIVATE_SESSION: 'naina-desktop:memory-set-private-session',
  MEMORY_LIST: 'naina-desktop:memory-list',
  MEMORY_SAVE_ITEM: 'naina-desktop:memory-save-item',
  MEMORY_DELETE_ITEM: 'naina-desktop:memory-delete-item',
  MEMORY_CLEAR_ALL: 'naina-desktop:memory-clear-all',
  MEMORY_CHANGED: 'naina-desktop:memory-changed',
  MEMORY_CHOOSE_VAULT: 'naina-desktop:memory-choose-vault',
  MEMORY_GET_VAULT_CANDIDATES: 'naina-desktop:memory-get-vault-candidates',
  MEMORY_SELECT_VAULT_CANDIDATE: 'naina-desktop:memory-select-vault-candidate',
  MEMORY_CONNECT_VAULT: 'naina-desktop:memory-connect-vault',
  MEMORY_DISCONNECT_VAULT: 'naina-desktop:memory-disconnect-vault',
  MEMORY_SYNC_NOW: 'naina-desktop:memory-sync-now',
  MEMORY_EXPORT_ITEM: 'naina-desktop:memory-export-item',
  MEMORY_RESOLVE_CONFLICT: 'naina-desktop:memory-resolve-conflict',
  MEMORY_OPEN_NOTE: 'naina-desktop:memory-open-note',
  MEMORY_OPEN_BRAIN_FOLDER: 'naina-desktop:memory-open-brain-folder',
  MEMORY_OPEN_VAULT_FOLDER: 'naina-desktop:memory-open-vault-folder',
  MEMORY_SAVE_TEST_NOTE: 'naina-desktop:memory-save-test-note',
  MEMORY_UNDO_LAST: 'naina-desktop:memory-undo-last',
  MEMORY_GENERATE_DAILY_SUMMARY: 'naina-desktop:memory-generate-daily-summary',
  MEMORY_GENERATE_WEEKLY_SUMMARY: 'naina-desktop:memory-generate-weekly-summary',
  MEMORY_REBUILD_INDEXES: 'naina-desktop:memory-rebuild-indexes',
  MEMORY_GET_HEALTH: 'naina-desktop:memory-get-health',
  MEMORY_PREVIEW_REPAIR: 'naina-desktop:memory-preview-repair',
  MEMORY_ARCHIVE_ITEM: 'naina-desktop:memory-archive-item',
  MEMORY_INSPECT_PROJECT_FOLDER: 'naina-desktop:memory-inspect-project-folder',
  MEMORY_CLEANUP_LOCAL_INDEX: 'naina-desktop:memory-cleanup-local-index',
  MEMORY_SUBMIT_TYPED: 'naina-desktop:memory-submit-typed',
  MEMORY_EMBEDDING_STATUS: 'naina-desktop:memory-embedding-status',
  MEMORY_EMBEDDING_DOWNLOAD: 'naina-desktop:memory-embedding-download',
  MEMORY_EMBEDDING_CANCEL: 'naina-desktop:memory-embedding-cancel',
  MEMORY_EMBEDDING_LOAD: 'naina-desktop:memory-embedding-load',
  MEMORY_EMBEDDING_UNLOAD: 'naina-desktop:memory-embedding-unload',
  MEMORY_EMBEDDING_REMOVE: 'naina-desktop:memory-embedding-remove',
  MEMORY_EMBEDDING_BENCHMARK: 'naina-desktop:memory-embedding-benchmark',
  LOCAL_TTS_GET_STATUS: 'naina-desktop:local-tts-get-status',
  LOCAL_TTS_SPEAK: 'naina-desktop:local-tts-speak',
  LOCAL_TTS_STOP: 'naina-desktop:local-tts-stop',
  SKILLS_GET_CATALOG: 'naina-desktop:skills-get-catalog',
  SKILLS_QUERY: 'naina-desktop:skills-query',
  SKILLS_SET_ENABLED: 'naina-desktop:skills-set-enabled',
  SKILLS_SET_PUBLIC_LOOKUPS: 'naina-desktop:skills-set-public-lookups',
  SKILLS_CLEAR_CACHE: 'naina-desktop:skills-clear-cache',
  SKILLS_CANCEL: 'naina-desktop:skills-cancel',
  SKILLS_QUIZ_ANSWER: 'naina-desktop:skills-quiz-answer',
  SKILLS_SAVE_MEMORY_PREVIEW: 'naina-desktop:skills-save-memory-preview',
  SKILLS_SAVE_MEMORY_CONFIRM: 'naina-desktop:skills-save-memory-confirm',
  SECRETS_GET_STATUS: 'naina-desktop:secrets-get-status',
  SECRETS_SET_KEY: 'naina-desktop:secrets-set-key',
  SECRETS_REMOVE_KEY: 'naina-desktop:secrets-remove-key',
  SECRETS_CHANGED: 'naina-desktop:secrets-changed',
  WAKE_GET_STATUS: 'naina-desktop:wake-get-status',
  WAKE_CONFIGURE: 'naina-desktop:wake-configure',
  WAKE_FEED_PCM: 'naina-desktop:wake-feed-pcm',
  WAKE_RESET: 'naina-desktop:wake-reset',
  WAKE_DISABLE: 'naina-desktop:wake-disable',
  WAKE_SET_TRAY_STATE: 'naina-desktop:wake-set-tray-state',
  WAKE_DETECTED: 'naina-desktop:wake-detected',
  WAKE_FORCE_STOP: 'naina-desktop:wake-force-stop',
  WINDOW_CONTROL: 'naina-desktop:window-control',
  SET_FLOATING: 'naina-desktop:set-floating',
  UPDATE_FLOATING_OPTIONS: 'naina-desktop:update-floating-options',
  SNAP_FLOATING_CORNER: 'naina-desktop:snap-floating-corner',
  SET_FLOATING_SIZE: 'naina-desktop:set-floating-size',
  SET_FLOATING_HIDDEN: 'naina-desktop:set-floating-hidden',
  SET_FLOATING_HOVER: 'naina-desktop:set-floating-hover',
  SET_APPROVAL_PENDING: 'naina-desktop:set-approval-pending',
  SET_SCREEN_SHARE_ACTIVE: 'naina-desktop:set-screen-share-active',
  FILES_PICK_ROOT: 'naina-desktop:files-pick-root',
  FILES_RUN_TOOL: 'naina-desktop:files-run-tool',
  FILES_CANCEL_OP: 'naina-desktop:files-cancel-op',
  BROWSER_RUN_TOOL: 'naina-desktop:browser-run-tool',
  BROWSER_OPEN_EXTERNAL: 'naina-desktop:browser-open-external',
  DESKTOP_GET_CONTROL_STATE: 'naina-desktop:get-control-state',
  DESKTOP_SET_CONTROL_STATE: 'naina-desktop:set-control-state',
  MEMORY_LIST_IMPORTABLE: 'naina-desktop:memory-list-importable',
  MEMORY_IMPORT_SELECTED: 'naina-desktop:memory-import-selected',
  CONV_LIST: 'naina-desktop:conv-list',
  CONV_CREATE: 'naina-desktop:conv-create',
  CONV_GET_RESTORE: 'naina-desktop:conv-get-restore',
  CONV_GET_MESSAGES: 'naina-desktop:conv-get-messages',
  CONV_RENAME: 'naina-desktop:conv-rename',
  CONV_PIN: 'naina-desktop:conv-pin',
  CONV_ARCHIVE: 'naina-desktop:conv-archive',
  CONV_DELETE: 'naina-desktop:conv-delete',
  CONV_EXPORT_MARKDOWN: 'naina-desktop:conv-export-markdown',
  CONV_EXPORT_OBSIDIAN: 'naina-desktop:conv-export-obsidian',
  CONV_APPEND_MESSAGE: 'naina-desktop:conv-append-message',
  CONV_RESUME_LAST: 'naina-desktop:conv-resume-last',
  CONV_CHANGED: 'naina-desktop:conv-changed',
  MCP_GET_STATUS: 'naina-desktop:mcp-get-status',
  MCP_CONNECT: 'naina-desktop:mcp-connect',
  MCP_RECONNECT: 'naina-desktop:mcp-reconnect',
  MCP_DISCONNECT: 'naina-desktop:mcp-disconnect',
  MCP_CALL_TOOL: 'naina-desktop:mcp-call-tool',
  MCP_SET_CONFIG: 'naina-desktop:mcp-set-config',
} as const;
