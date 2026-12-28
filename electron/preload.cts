import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

const CHANNELS = {
  GET_STATUS: 'naina-desktop:get-status',
  SET_COMPACT: 'naina-desktop:set-compact',
  SET_ALWAYS_ON_TOP: 'naina-desktop:set-always-on-top',
  HIDE_TO_TRAY: 'naina-desktop:hide-to-tray',
  EMERGENCY_STOP: 'naina-desktop:emergency-stop',
  RETRY_STARTUP: 'naina-desktop:retry-startup',
  STATUS_CHANGED: 'naina-desktop:status-changed',
  REVOKE_SESSION: 'naina-desktop:revoke-session',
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
  MEMORY_GET_HEALTH: 'naina-desktop:memory-get-health',
  MEMORY_PREVIEW_REPAIR: 'naina-desktop:memory-preview-repair',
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
  LOCAL_TTS_GET_STATUS: 'naina-desktop:local-tts-get-status',
  LOCAL_TTS_SPEAK: 'naina-desktop:local-tts-speak',
  LOCAL_TTS_STOP: 'naina-desktop:local-tts-stop',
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

export interface NainaDesktopPreloadApi {
  readonly isDesktop: true;
  getStatus: () => Promise<unknown>;
  setCompact: (compact: boolean) => Promise<unknown>;
  setAlwaysOnTop: (alwaysOnTop: boolean) => Promise<unknown>;
  hideToTray: () => Promise<unknown>;
  emergencyStop: () => Promise<{ ok: boolean; cancelledCount: number }>;
  retryStartup: () => Promise<unknown>;
  onStatusChanged: (listener: (status: unknown) => void) => () => void;
  onRevokeSession: (listener: (payload: { reason: string }) => void) => () => void;
  windowControl: (action: 'minimize' | 'toggle_maximize' | 'close') => Promise<unknown>;
  floating: {
    setMode: (floating: boolean, options?: { corner?: string; sizePreset?: string }) => Promise<unknown>;
    updateOptions: (patch: Record<string, unknown>) => Promise<unknown>;
    snapCorner: (corner: string) => Promise<unknown>;
    setSizePreset: (sizePreset: string) => Promise<unknown>;
    setHidden: (hidden: boolean, reason?: string) => Promise<unknown>;
    setHoverInteractive: (interactive: boolean) => void;
    setApprovalPending: (pending: boolean) => Promise<unknown>;
    setScreenShareActive: (active: boolean) => void;
  };
  files: {
    pickRoot: () => Promise<unknown>;
    runTool: (tool: string, args?: Record<string, unknown>, requestId?: string) => Promise<unknown>;
    cancelOp: (requestId?: string) => Promise<unknown>;
  };
  browser: {
    runTool: (tool: string, args?: Record<string, unknown>, requestId?: string) => Promise<unknown>;
    openExternal: (url: string) => Promise<unknown>;
  };
  desktopControl?: {
    getState: () => Promise<unknown>;
    setEnabled: (enabled: boolean, explicitResume?: boolean) => Promise<unknown>;
  };
  memory: {
    getState: () => Promise<unknown>;
    updateSettings: (patch: {
      rememberEnabled?: boolean;
      shareWithGemini?: boolean;
      providerPermissions?: Record<string, Record<string, boolean>>;
      proactiveEnabled?: boolean;
      localTtsEnabled?: boolean;
      localTtsVoice?: string | null;
      localTtsRate?: number;
      localTtsVolume?: number;
      suggestMemoriesEnabled?: boolean;
      memoryMode?: 'manual' | 'suggest' | 'auto';
      dailySummariesEnabled?: boolean;
      weeklySummariesEnabled?: boolean;
      embeddingModelId?: string;
      embeddingOptIn?: boolean;
      vaultSyncPaused?: boolean;
      saveConversationHistory?: boolean;
      exportDailySummariesObsidian?: boolean;
      exportFullConversationsObsidian?: boolean;
      mcpLocalEnabled?: boolean;
      mcpExternalServersJson?: string;
    }) => Promise<unknown>;
    listImportableNotes?: () => Promise<unknown>;
    importSelectedNotes?: (relPaths: string[]) => Promise<unknown>;
    setPrivateSession: (enabled: boolean) => Promise<unknown>;
    listItems: () => Promise<unknown>;
    saveItem: (payload: {
      id?: string | null;
      category: string;
      normalizedKey: string;
      displayValue: string;
      expectedRevision?: number | null;
      dueDate?: string | null;
      completed?: boolean | null;
    }) => Promise<unknown>;
    deleteItem: (id: string, expectedRevision?: number | null) => Promise<unknown>;
    clearAll: () => Promise<unknown>;
    chooseVault: () => Promise<unknown>;
    getVaultCandidates: () => Promise<unknown>;
    selectVaultCandidate: (candidateId: string) => Promise<unknown>;
    connectVault: (confirmedDisclosure: boolean) => Promise<unknown>;
    disconnectVault: () => Promise<unknown>;
    syncNow: () => Promise<unknown>;
    exportItem: (memoryId: string, previewOnly?: boolean) => Promise<unknown>;
    resolveConflict: (conflictId: string, choice: 'keep_naina' | 'keep_obsidian') => Promise<unknown>;
    openNote: (memoryId: string, mode?: 'obsidian' | 'reveal') => Promise<unknown>;
    openBrainFolder: () => Promise<unknown>;
    openVaultFolder: () => Promise<unknown>;
    saveTestNote: () => Promise<unknown>;
    undoLast: (undoToken?: string | null) => Promise<unknown>;
    generateDailySummary: (dayKey?: string | null) => Promise<unknown>;
    generateWeeklySummary: (weekKey?: string | null) => Promise<unknown>;
    rebuildIndexes: () => Promise<unknown>;
    getHealth: () => Promise<unknown>;
    previewRepair: () => Promise<unknown>;
    archiveItem: (memoryId: string) => Promise<unknown>;
    inspectProjectFolder: () => Promise<unknown>;
    cleanupLocalCache: () => Promise<unknown>;
    submitTyped: (text: string) => Promise<unknown>;
    getEmbeddingStatus: () => Promise<unknown>;
    downloadEmbeddingModel: (modelId: string) => Promise<unknown>;
    cancelEmbeddingDownload: () => Promise<unknown>;
    loadEmbeddingModel: (modelId: string) => Promise<unknown>;
    unloadEmbeddingModel: () => Promise<unknown>;
    removeEmbeddingModel: (modelId: string) => Promise<unknown>;
    benchmarkEmbeddings: () => Promise<unknown>;
    onChanged: (listener: (payload: unknown) => void) => () => void;
  };
  skills?: {
    getCatalog: () => Promise<unknown>;
    query: (text: string, sessionId?: string, turnId?: string | null) => Promise<unknown>;
    setSkillEnabled: (skillId: string, enabled: boolean) => Promise<unknown>;
    setPublicLookupsEnabled: (enabled: boolean) => Promise<unknown>;
    clearCache: () => Promise<unknown>;
    cancel: (requestId: string) => Promise<unknown>;
    answerQuiz: (input: { sessionId?: string; answer?: string; action?: 'answer' | 'stop' }) => Promise<unknown>;
    previewSaveToMemory: (resultId: string) => Promise<unknown>;
    confirmSaveToMemory: (resultId: string) => Promise<unknown>;
  };
  secrets: {
    getStatus: () => Promise<unknown>;
    setKey: (apiKey: string) => Promise<unknown>;
    removeKey: () => Promise<unknown>;
    onChanged: (listener: (status: unknown) => void) => () => void;
  };
  localTts: {
    getStatus: (forceRefresh?: boolean) => Promise<unknown>;
    speak: (
      text: string,
      options?: {
        lang?: string;
        requestId?: string | null;
        voiceName?: string | null;
        rate?: number;
        volume?: number;
        preview?: boolean;
        renderAudio?: boolean;
      }
    ) => Promise<unknown>;
    stop: (reason?: string) => Promise<unknown>;
  };
  wake: {
    getStatus: () => Promise<unknown>;
    configure: (options: Record<string, unknown>) => Promise<unknown>;
    feedPcm: (pcmBase64: string, generation: number) => void;
    reset: (generation?: number) => Promise<unknown>;
    disable: (unload?: boolean) => Promise<unknown>;
    setTrayState: (label: string) => void;
    onDetected: (listener: (evt: unknown) => void) => () => void;
    onForceStop: (listener: (evt: { reason: string }) => void) => () => void;
  };
  conversations: {
    list: (opts?: { query?: string; includeArchived?: boolean; pinnedOnly?: boolean }) => Promise<unknown>;
    create: (opts?: { title?: string; language?: string; projectSlug?: string | null }) => Promise<unknown>;
    getRestore: (conversationId: string, recentLimit?: number) => Promise<unknown>;
    getMessages: (conversationId: string, opts?: { limit?: number; beforeSeq?: number | null }) => Promise<unknown>;
    rename: (conversationId: string, title: string) => Promise<unknown>;
    pin: (conversationId: string, pinned: boolean) => Promise<unknown>;
    archive: (conversationId: string, archived: boolean) => Promise<unknown>;
    delete: (conversationId: string) => Promise<unknown>;
    exportMarkdown: (conversationId: string) => Promise<unknown>;
    exportToObsidian: (conversationId: string) => Promise<unknown>;
    appendMessage: (payload: Record<string, unknown>) => Promise<unknown>;
    resumeLast: (recentLimit?: number) => Promise<unknown>;
    onChanged: (listener: (payload: unknown) => void) => () => void;
  };
  mcp: {
    getStatus: () => Promise<unknown>;
    connect: () => Promise<unknown>;
    reconnect: () => Promise<unknown>;
    disconnect: () => Promise<unknown>;
    callTool: (tool: string, args?: Record<string, unknown>) => Promise<unknown>;
    setConfig: (patch: { mcpLocalEnabled?: boolean; mcpExternalServersJson?: string }) => Promise<unknown>;
  };
}

const api: NainaDesktopPreloadApi = {
  isDesktop: true,
  getStatus: () => ipcRenderer.invoke(CHANNELS.GET_STATUS),
  setCompact: (compact: boolean) => {
    if (typeof compact !== 'boolean') {
      return Promise.reject(new TypeError('compact must be a boolean'));
    }
    return ipcRenderer.invoke(CHANNELS.SET_COMPACT, { compact });
  },
  setAlwaysOnTop: (alwaysOnTop: boolean) => {
    if (typeof alwaysOnTop !== 'boolean') {
      return Promise.reject(new TypeError('alwaysOnTop must be a boolean'));
    }
    return ipcRenderer.invoke(CHANNELS.SET_ALWAYS_ON_TOP, { alwaysOnTop });
  },
  hideToTray: () => ipcRenderer.invoke(CHANNELS.HIDE_TO_TRAY),
  emergencyStop: () => ipcRenderer.invoke(CHANNELS.EMERGENCY_STOP),
  retryStartup: () => ipcRenderer.invoke(CHANNELS.RETRY_STARTUP),
  windowControl: (action) => {
    if (action !== 'minimize' && action !== 'toggle_maximize' && action !== 'close') {
      return Promise.reject(new TypeError('Invalid window action'));
    }
    return ipcRenderer.invoke(CHANNELS.WINDOW_CONTROL, { action });
  },
  floating: {
    setMode: (floating, options) => {
      if (typeof floating !== 'boolean') {
        return Promise.reject(new TypeError('floating must be a boolean'));
      }
      return ipcRenderer.invoke(CHANNELS.SET_FLOATING, {
        floating,
        ...(options?.corner ? { corner: String(options.corner) } : {}),
        ...(options?.sizePreset ? { sizePreset: String(options.sizePreset) } : {}),
      });
    },
    updateOptions: (patch) => {
      if (!patch || typeof patch !== 'object') {
        return Promise.reject(new TypeError('floating options object required'));
      }
      return ipcRenderer.invoke(CHANNELS.UPDATE_FLOATING_OPTIONS, patch);
    },
    snapCorner: (corner) => ipcRenderer.invoke(CHANNELS.SNAP_FLOATING_CORNER, { corner: String(corner) }),
    setSizePreset: (sizePreset) =>
      ipcRenderer.invoke(CHANNELS.SET_FLOATING_SIZE, { sizePreset: String(sizePreset) }),
    setHidden: (hidden, reason) =>
      ipcRenderer.invoke(CHANNELS.SET_FLOATING_HIDDEN, {
        hidden: Boolean(hidden),
        ...(reason ? { reason: String(reason).slice(0, 60) } : {}),
      }),
    setHoverInteractive: (interactive) => {
      ipcRenderer.send(CHANNELS.SET_FLOATING_HOVER, { interactive: Boolean(interactive) });
    },
    setApprovalPending: (pending) =>
      ipcRenderer.invoke(CHANNELS.SET_APPROVAL_PENDING, { pending: Boolean(pending) }),
    setScreenShareActive: (active) => {
      ipcRenderer.send(CHANNELS.SET_SCREEN_SHARE_ACTIVE, { active: Boolean(active) });
    },
  },
  files: {
    pickRoot: () => ipcRenderer.invoke(CHANNELS.FILES_PICK_ROOT),
    runTool: (tool: string, args: Record<string, unknown> = {}, requestId?: string) => {
      if (typeof tool !== 'string' || !tool.startsWith('p10_')) {
        return Promise.reject(new TypeError('Only allowlisted p10_* tools are permitted'));
      }
      return ipcRenderer.invoke(CHANNELS.FILES_RUN_TOOL, {
        tool,
        args,
        ...(typeof requestId === 'string' && requestId ? { requestId: requestId.slice(0, 80) } : {}),
      });
    },
    cancelOp: (requestId?: string) =>
      ipcRenderer.invoke(CHANNELS.FILES_CANCEL_OP, {
        ...(typeof requestId === 'string' && requestId ? { requestId: requestId.slice(0, 80) } : {}),
      }),
  },
  browser: {
    runTool: (tool: string, args: Record<string, unknown> = {}, requestId?: string) => {
      const ALLOWED_P14_UI_TOOLS = new Set([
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
        'p14_save_research_to_obsidian',
      ]);
      if (typeof tool !== 'string' || (!tool.startsWith('p11_') && !ALLOWED_P14_UI_TOOLS.has(tool))) {
        return Promise.reject(new TypeError('Only allowlisted browser tools are permitted'));
      }
      return ipcRenderer.invoke(CHANNELS.BROWSER_RUN_TOOL, {
        tool,
        args,
        ...(typeof requestId === 'string' && requestId ? { requestId: requestId.slice(0, 80) } : {}),
      });
    },
    openExternal: (url: string) => {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) {
        return Promise.reject(new TypeError('Only HTTP(S) URLs can be opened externally'));
      }
      return ipcRenderer.invoke(CHANNELS.BROWSER_OPEN_EXTERNAL, { url: url.trim() });
    },
  },
  desktopControl: {
    getState: () => ipcRenderer.invoke(CHANNELS.DESKTOP_GET_CONTROL_STATE),
    setEnabled: (enabled: boolean, explicitResume = false) =>
      ipcRenderer.invoke(CHANNELS.DESKTOP_SET_CONTROL_STATE, {
        enabled: Boolean(enabled),
        explicitResume: Boolean(explicitResume),
      }),
  },
  onStatusChanged: (listener: (status: unknown) => void) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event: IpcRendererEvent, status: unknown) => {
      listener(status);
    };
    ipcRenderer.on(CHANNELS.STATUS_CHANGED, handler);
    return () => {
      ipcRenderer.removeListener(CHANNELS.STATUS_CHANGED, handler);
    };
  },
  onRevokeSession: (listener: (payload: { reason: string }) => void) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event: IpcRendererEvent, payload: { reason: string }) => {
      listener(payload);
    };
    ipcRenderer.on(CHANNELS.REVOKE_SESSION, handler);
    return () => {
      ipcRenderer.removeListener(CHANNELS.REVOKE_SESSION, handler);
    };
  },
  memory: {
    getState: () => ipcRenderer.invoke(CHANNELS.MEMORY_GET_STATE),
    updateSettings: (patch) => {
      if (!patch || typeof patch !== 'object') {
        return Promise.reject(new TypeError('settings patch object required'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_UPDATE_SETTINGS, patch);
    },
    setPrivateSession: (enabled: boolean) => {
      if (typeof enabled !== 'boolean') {
        return Promise.reject(new TypeError('enabled must be boolean'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_SET_PRIVATE_SESSION, { enabled });
    },
    listItems: () => ipcRenderer.invoke(CHANNELS.MEMORY_LIST),
    saveItem: (payload) => {
      if (!payload || typeof payload !== 'object') {
        return Promise.reject(new TypeError('memory payload required'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_SAVE_ITEM, payload);
    },
    deleteItem: (id: string, expectedRevision?: number | null) => {
      if (typeof id !== 'string' || !id) {
        return Promise.reject(new TypeError('id must be a non-empty string'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_DELETE_ITEM, {
        id,
        expectedRevision: expectedRevision ?? null,
      });
    },
    clearAll: () => ipcRenderer.invoke(CHANNELS.MEMORY_CLEAR_ALL, { confirm: true }),
    chooseVault: () => ipcRenderer.invoke(CHANNELS.MEMORY_CHOOSE_VAULT),
    getVaultCandidates: () => ipcRenderer.invoke(CHANNELS.MEMORY_GET_VAULT_CANDIDATES),
    selectVaultCandidate: (candidateId: string) => {
      if (typeof candidateId !== 'string' || !candidateId) {
        return Promise.reject(new TypeError('candidateId required'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_SELECT_VAULT_CANDIDATE, { candidateId });
    },
    connectVault: (confirmedDisclosure: boolean) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_CONNECT_VAULT, {
        confirmedDisclosure: Boolean(confirmedDisclosure),
      }),
    disconnectVault: () => ipcRenderer.invoke(CHANNELS.MEMORY_DISCONNECT_VAULT),
    syncNow: () => ipcRenderer.invoke(CHANNELS.MEMORY_SYNC_NOW),
    exportItem: (memoryId: string, previewOnly = false) => {
      if (typeof memoryId !== 'string' || !memoryId) {
        return Promise.reject(new TypeError('memoryId must be a non-empty string'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_EXPORT_ITEM, {
        memoryId,
        previewOnly: Boolean(previewOnly),
      });
    },
    resolveConflict: (conflictId: string, choice: 'keep_naina' | 'keep_obsidian') => {
      if (typeof conflictId !== 'string' || !conflictId) {
        return Promise.reject(new TypeError('conflictId required'));
      }
      if (choice !== 'keep_naina' && choice !== 'keep_obsidian') {
        return Promise.reject(new TypeError('Invalid conflict resolution choice'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_RESOLVE_CONFLICT, { conflictId, choice });
    },
    openNote: (memoryId: string, mode: 'obsidian' | 'reveal' = 'obsidian') => {
      if (typeof memoryId !== 'string' || !memoryId) {
        return Promise.reject(new TypeError('memoryId required'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_OPEN_NOTE, {
        memoryId,
        mode: mode === 'reveal' ? 'reveal' : 'obsidian',
      });
    },
    openBrainFolder: () => ipcRenderer.invoke(CHANNELS.MEMORY_OPEN_BRAIN_FOLDER),
    openVaultFolder: () => ipcRenderer.invoke(CHANNELS.MEMORY_OPEN_VAULT_FOLDER),
    saveTestNote: () => ipcRenderer.invoke(CHANNELS.MEMORY_SAVE_TEST_NOTE),
    undoLast: (undoToken?: string | null) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_UNDO_LAST, {
        undoToken: typeof undoToken === 'string' ? undoToken : null,
      }),
    generateDailySummary: (dayKey?: string | null) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_GENERATE_DAILY_SUMMARY, {
        dayKey: typeof dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dayKey) ? dayKey : null,
      }),
    generateWeeklySummary: (weekKey?: string | null) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_GENERATE_WEEKLY_SUMMARY, {
        weekKey: typeof weekKey === 'string' ? weekKey : null,
      }),
    rebuildIndexes: () => ipcRenderer.invoke(CHANNELS.MEMORY_REBUILD_INDEXES),
    getHealth: () => ipcRenderer.invoke(CHANNELS.MEMORY_GET_HEALTH),
    previewRepair: () => ipcRenderer.invoke(CHANNELS.MEMORY_PREVIEW_REPAIR),
    archiveItem: (memoryId: string) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_ARCHIVE_ITEM, { memoryId: String(memoryId || '') }),
    inspectProjectFolder: () => ipcRenderer.invoke(CHANNELS.MEMORY_INSPECT_PROJECT_FOLDER),
    cleanupLocalCache: () => ipcRenderer.invoke(CHANNELS.MEMORY_CLEANUP_LOCAL_INDEX),
    submitTyped: (text: string) => {
      if (typeof text !== 'string') {
        return Promise.reject(new TypeError('text must be a string'));
      }
      return ipcRenderer.invoke(CHANNELS.MEMORY_SUBMIT_TYPED, { text: text.slice(0, 400) });
    },
    getEmbeddingStatus: () => ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_STATUS),
    downloadEmbeddingModel: (modelId: string) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_DOWNLOAD, { modelId: String(modelId || '') }),
    cancelEmbeddingDownload: () => ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_CANCEL),
    loadEmbeddingModel: (modelId: string) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_LOAD, { modelId: String(modelId || '') }),
    unloadEmbeddingModel: () => ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_UNLOAD),
    removeEmbeddingModel: (modelId: string) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_REMOVE, { modelId: String(modelId || '') }),
    benchmarkEmbeddings: () => ipcRenderer.invoke(CHANNELS.MEMORY_EMBEDDING_BENCHMARK),
    listImportableNotes: () => ipcRenderer.invoke(CHANNELS.MEMORY_LIST_IMPORTABLE),
    importSelectedNotes: (relPaths: string[]) =>
      ipcRenderer.invoke(CHANNELS.MEMORY_IMPORT_SELECTED, { relPaths: Array.isArray(relPaths) ? relPaths : [] }),
    onChanged: (listener: (payload: unknown) => void) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event: IpcRendererEvent, payload: unknown) => {
        listener(payload);
      };
      ipcRenderer.on(CHANNELS.MEMORY_CHANGED, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.MEMORY_CHANGED, handler);
      };
    },
  },
  skills: {
    getCatalog: () => ipcRenderer.invoke(CHANNELS.SKILLS_GET_CATALOG),
    query: (text: string, sessionId = 'typed', turnId?: string | null) => {
      if (typeof text !== 'string') return Promise.reject(new TypeError('text must be a string'));
      return ipcRenderer.invoke(CHANNELS.SKILLS_QUERY, {
        text: text.slice(0, 400),
        sessionId: String(sessionId || 'typed').slice(0, 64),
        turnId: turnId ?? null,
      });
    },
    setSkillEnabled: (skillId: string, enabled: boolean) =>
      ipcRenderer.invoke(CHANNELS.SKILLS_SET_ENABLED, {
        skillId: String(skillId || '').slice(0, 64),
        enabled: Boolean(enabled),
      }),
    setPublicLookupsEnabled: (enabled: boolean) =>
      ipcRenderer.invoke(CHANNELS.SKILLS_SET_PUBLIC_LOOKUPS, { enabled: Boolean(enabled) }),
    clearCache: () => ipcRenderer.invoke(CHANNELS.SKILLS_CLEAR_CACHE),
    cancel: (requestId: string) =>
      ipcRenderer.invoke(CHANNELS.SKILLS_CANCEL, { requestId: String(requestId || '') }),
    answerQuiz: (input: { sessionId?: string; answer?: string; action?: 'answer' | 'stop' }) =>
      ipcRenderer.invoke(CHANNELS.SKILLS_QUIZ_ANSWER, {
        sessionId: String(input?.sessionId || 'typed').slice(0, 64),
        answer: typeof input?.answer === 'string' ? input.answer.slice(0, 32) : '',
        action: input?.action === 'stop' ? 'stop' : 'answer',
      }),
    previewSaveToMemory: (resultId: string) =>
      ipcRenderer.invoke(CHANNELS.SKILLS_SAVE_MEMORY_PREVIEW, { resultId: String(resultId || '') }),
    confirmSaveToMemory: (resultId: string) =>
      ipcRenderer.invoke(CHANNELS.SKILLS_SAVE_MEMORY_CONFIRM, { resultId: String(resultId || '') }),
  },
  secrets: {
    getStatus: () => ipcRenderer.invoke(CHANNELS.SECRETS_GET_STATUS),
    setKey: (apiKey: string) => {
      if (typeof apiKey !== 'string') {
        return Promise.reject(new TypeError('apiKey must be a string'));
      }
      return ipcRenderer.invoke(CHANNELS.SECRETS_SET_KEY, { apiKey });
    },
    removeKey: () => ipcRenderer.invoke(CHANNELS.SECRETS_REMOVE_KEY),
    onChanged: (listener: (status: unknown) => void) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event: IpcRendererEvent, status: unknown) => {
        listener(status);
      };
      ipcRenderer.on(CHANNELS.SECRETS_CHANGED, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.SECRETS_CHANGED, handler);
      };
    },
  },
  localTts: {
    getStatus: (forceRefresh = false) =>
      ipcRenderer.invoke(CHANNELS.LOCAL_TTS_GET_STATUS, { forceRefresh: Boolean(forceRefresh) }),
    speak: (
      text: string,
      options?: {
        lang?: string;
        requestId?: string | null;
        voiceName?: string | null;
        rate?: number;
        volume?: number;
        preview?: boolean;
        renderAudio?: boolean;
      }
    ) => {
      if (typeof text !== 'string') return Promise.reject(new TypeError('text must be a string'));
      return ipcRenderer.invoke(CHANNELS.LOCAL_TTS_SPEAK, {
        text: text.slice(0, 260),
        lang: typeof options?.lang === 'string' ? options.lang : 'hinglish',
        requestId: typeof options?.requestId === 'string' ? options.requestId : null,
        ...(options?.voiceName !== undefined ? { voiceName: options.voiceName } : {}),
        ...(typeof options?.rate === 'number' ? { rate: options.rate } : {}),
        ...(typeof options?.volume === 'number' ? { volume: options.volume } : {}),
        ...(options?.preview ? { preview: true } : {}),
        ...(options?.renderAudio ? { renderAudio: true } : {}),
      });
    },
    stop: (reason?: string) =>
      ipcRenderer.invoke(CHANNELS.LOCAL_TTS_STOP, { reason: typeof reason === 'string' ? reason : 'user' }),
  },
  wake: {
    getStatus: () => ipcRenderer.invoke(CHANNELS.WAKE_GET_STATUS),
    configure: (options: Record<string, unknown>) => {
      if (!options || typeof options !== 'object') {
        return Promise.reject(new TypeError('wake options object required'));
      }
      return ipcRenderer.invoke(CHANNELS.WAKE_CONFIGURE, options);
    },
    feedPcm: (pcmBase64: string, generation: number) => {
      if (typeof pcmBase64 !== 'string' || !pcmBase64 || typeof generation !== 'number') return;
      ipcRenderer.send(CHANNELS.WAKE_FEED_PCM, { pcmBase64, generation });
    },
    reset: (generation?: number) =>
      ipcRenderer.invoke(CHANNELS.WAKE_RESET, { generation }),
    disable: (unload = true) =>
      ipcRenderer.invoke(CHANNELS.WAKE_DISABLE, { unload: Boolean(unload) }),
    setTrayState: (label: string) => {
      if (typeof label !== 'string') return;
      ipcRenderer.send(CHANNELS.WAKE_SET_TRAY_STATE, { label: label.slice(0, 120) });
    },
    onDetected: (listener: (evt: unknown) => void) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event: IpcRendererEvent, evt: unknown) => listener(evt);
      ipcRenderer.on(CHANNELS.WAKE_DETECTED, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.WAKE_DETECTED, handler);
      };
    },
    onForceStop: (listener: (evt: { reason: string }) => void) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event: IpcRendererEvent, evt: { reason: string }) => listener(evt);
      ipcRenderer.on(CHANNELS.WAKE_FORCE_STOP, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.WAKE_FORCE_STOP, handler);
      };
    },
  },
  conversations: {
    list: (opts?: { query?: string; includeArchived?: boolean; pinnedOnly?: boolean }) =>
      ipcRenderer.invoke(CHANNELS.CONV_LIST, opts || {}),
    create: (opts?: { title?: string; language?: string; projectSlug?: string | null }) =>
      ipcRenderer.invoke(CHANNELS.CONV_CREATE, opts || {}),
    getRestore: (conversationId: string, recentLimit = 100) =>
      ipcRenderer.invoke(CHANNELS.CONV_GET_RESTORE, { conversationId: String(conversationId || ''), recentLimit }),
    getMessages: (conversationId: string, opts?: { limit?: number; beforeSeq?: number | null }) =>
      ipcRenderer.invoke(CHANNELS.CONV_GET_MESSAGES, {
        conversationId: String(conversationId || ''),
        limit: opts?.limit ?? 100,
        beforeSeq: opts?.beforeSeq ?? null,
      }),
    rename: (conversationId: string, title: string) =>
      ipcRenderer.invoke(CHANNELS.CONV_RENAME, { conversationId: String(conversationId || ''), title: String(title || '') }),
    pin: (conversationId: string, pinned: boolean) =>
      ipcRenderer.invoke(CHANNELS.CONV_PIN, { conversationId: String(conversationId || ''), pinned: Boolean(pinned) }),
    archive: (conversationId: string, archived: boolean) =>
      ipcRenderer.invoke(CHANNELS.CONV_ARCHIVE, { conversationId: String(conversationId || ''), archived: Boolean(archived) }),
    delete: (conversationId: string) =>
      ipcRenderer.invoke(CHANNELS.CONV_DELETE, { conversationId: String(conversationId || '') }),
    exportMarkdown: (conversationId: string) =>
      ipcRenderer.invoke(CHANNELS.CONV_EXPORT_MARKDOWN, { conversationId: String(conversationId || '') }),
    exportToObsidian: (conversationId: string) =>
      ipcRenderer.invoke(CHANNELS.CONV_EXPORT_OBSIDIAN, { conversationId: String(conversationId || '') }),
    appendMessage: (payload: Record<string, unknown>) =>
      ipcRenderer.invoke(CHANNELS.CONV_APPEND_MESSAGE, payload || {}),
    resumeLast: (recentLimit = 100) =>
      ipcRenderer.invoke(CHANNELS.CONV_RESUME_LAST, { recentLimit }),
    onChanged: (listener: (payload: unknown) => void) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event: IpcRendererEvent, payload: unknown) => listener(payload);
      ipcRenderer.on(CHANNELS.CONV_CHANGED, handler);
      return () => ipcRenderer.removeListener(CHANNELS.CONV_CHANGED, handler);
    },
  },
  mcp: {
    getStatus: () => ipcRenderer.invoke(CHANNELS.MCP_GET_STATUS),
    connect: () => ipcRenderer.invoke(CHANNELS.MCP_CONNECT),
    reconnect: () => ipcRenderer.invoke(CHANNELS.MCP_RECONNECT),
    disconnect: () => ipcRenderer.invoke(CHANNELS.MCP_DISCONNECT),
    callTool: (tool: string, args?: Record<string, unknown>) =>
      ipcRenderer.invoke(CHANNELS.MCP_CALL_TOOL, { tool: String(tool || ''), args: args || {} }),
    setConfig: (patch: { mcpLocalEnabled?: boolean; mcpExternalServersJson?: string }) =>
      ipcRenderer.invoke(CHANNELS.MCP_SET_CONFIG, patch || {}),
  },
};

contextBridge.exposeInMainWorld('nainaDesktop', api);
