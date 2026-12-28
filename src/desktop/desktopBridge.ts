export type DesktopRelayState =
  | 'starting'
  | 'ready'
  | 'degraded_voice_only'
  | 'port_conflict'
  | 'missing_build'
  | 'error'
  | 'stopped';

export type {
  FloatingCorner,
  FloatingSizePreset,
  FloatingStateSnapshot,
  WindowPresentationMode,
} from '../../electron/types';

export interface DesktopStatus {
  isDesktop: boolean;
  compact: boolean;
  floating: boolean;
  windowMode: import('../../electron/types').WindowPresentationMode;
  alwaysOnTop: boolean;
  hiddenToTray: boolean;
  isMaximized: boolean;
  floatingState: import('../../electron/types').FloatingStateSnapshot;
  relayState: DesktopRelayState;
  relayPort: number;
  hasConflict: boolean;
  conflictMessage: string | null;
  buildMissing: boolean;
  errorMessage: string | null;
  agent: {
    status: 'offline' | 'starting' | 'online' | 'error';
    message: string;
    hotkeyRegistered?: boolean;
    hotkeyReason?: string;
  };
  desktopControl?: {
    pcControlEnabled: boolean;
    persistentEnabled: boolean;
    emergencyStopLatched: boolean;
    statusLabel: string;
  };
  rendererCrashCount: number;
}

interface RawDesktopApi {
  readonly isDesktop: true;
  getStatus: () => Promise<DesktopStatus>;
  setCompact: (compact: boolean) => Promise<DesktopStatus>;
  setAlwaysOnTop: (alwaysOnTop: boolean) => Promise<DesktopStatus>;
  hideToTray: () => Promise<DesktopStatus>;
  emergencyStop: () => Promise<{ ok: boolean; cancelledCount: number }>;
  retryStartup: () => Promise<DesktopStatus>;
  onStatusChanged: (listener: (status: DesktopStatus) => void) => () => void;
  onRevokeSession: (listener: (payload: { reason: string }) => void) => () => void;
  windowControl?: (action: 'minimize' | 'toggle_maximize' | 'close') => Promise<DesktopStatus>;
  floating?: {
    setMode: (floating: boolean, options?: { corner?: string; sizePreset?: string }) => Promise<DesktopStatus>;
    updateOptions: (patch: Partial<{
      sizePreset: import('../../electron/types').FloatingSizePreset;
      corner: import('../../electron/types').FloatingCorner;
      alwaysOnTop: boolean;
      opaqueFallback: boolean;
      clickThrough: boolean;
      showSpeechBubble: boolean;
      hideOnFullscreen: boolean;
    }>) => Promise<DesktopStatus>;
    snapCorner: (corner: import('../../electron/types').FloatingCorner) => Promise<DesktopStatus>;
    setSizePreset: (sizePreset: import('../../electron/types').FloatingSizePreset) => Promise<DesktopStatus>;
    setHidden: (hidden: boolean, reason?: string) => Promise<DesktopStatus>;
    setHoverInteractive: (interactive: boolean) => void;
    setApprovalPending: (pending: boolean) => Promise<DesktopStatus>;
    setScreenShareActive: (active: boolean) => void;
  };
  files?: {
    pickRoot: () => Promise<Record<string, unknown>>;
    runTool: (
      tool: string,
      args?: Record<string, unknown>,
      requestId?: string
    ) => Promise<Record<string, unknown>>;
    cancelOp?: (requestId?: string) => Promise<Record<string, unknown>>;
  };
  browser?: {
    runTool: (
      tool: string,
      args?: Record<string, unknown>,
      requestId?: string
    ) => Promise<Record<string, unknown>>;
    openExternal: (url: string) => Promise<Record<string, unknown>>;
  };
  memory?: {
    getState: () => Promise<{ ok: boolean; state?: import('../types').MemoryPublicState; error?: string }>;
    updateSettings: (patch: {
      rememberEnabled?: boolean;
      shareWithGemini?: boolean;
      providerPermissions?: Record<string, Partial<import('../types').ProviderCapabilities>>;
      proactiveEnabled?: boolean;
      suggestMemoriesEnabled?: boolean;
      dailySummariesEnabled?: boolean;
      vaultSyncPaused?: boolean;
    }) => Promise<{ ok: boolean; state?: import('../types').MemoryPublicState; error?: string | null }>;
    setPrivateSession: (enabled: boolean) => Promise<{ ok: boolean; state?: import('../types').MemoryPublicState }>;
    listItems: () => Promise<{
      ok: boolean;
      items: import('../types').MemoryItemSummary[];
      conflicts?: import('../types').VaultConflictItem[];
      pendingSyncCount?: number;
      error?: string | null;
    }>;
    saveItem: (payload: {
      id?: string | null;
      category: string;
      normalizedKey: string;
      displayValue: string;
      expectedRevision?: number | null;
      dueDate?: string | null;
      completed?: boolean | null;
    }) => Promise<{
      ok: boolean;
      action?: string;
      item?: import('../types').MemoryItemSummary | null;
      state?: import('../types').MemoryPublicState;
      code?: string;
      error?: string;
      diskConfirmed?: boolean;
      cloudSyncStatus?: string;
      pendingSync?: boolean;
    }>;
    deleteItem: (
      id: string,
      expectedRevision?: number | null
    ) => Promise<{
      ok: boolean;
      deletedId?: string;
      state?: import('../types').MemoryPublicState;
      code?: string;
      error?: string;
      disclosure?: string;
    }>;
    clearAll: () => Promise<{
      ok: boolean;
      clearedCount?: number;
      state?: import('../types').MemoryPublicState;
      code?: string;
      error?: string;
      disclosure?: string;
    }>;
    chooseVault?: () => Promise<{
      ok: boolean;
      cancelled?: boolean;
      vaultLabel?: string;
      disclosure?: string;
      awaitingConfirm?: boolean;
      suggestedChildName?: string | null;
      suggestedChildren?: Array<{ candidateId: string; label: string }>;
      code?: string;
      error?: string;
    }>;
    getVaultCandidates?: () => Promise<{
      ok: boolean;
      candidates: Array<{
        candidateId: string;
        vaultLabel: string;
        relHint?: string;
        isNested?: boolean;
        disclosure: string;
      }>;
    }>;
    selectVaultCandidate?: (candidateId: string) => Promise<{
      ok: boolean;
      vaultLabel?: string;
      disclosure?: string;
      awaitingConfirm?: boolean;
      code?: string;
      error?: string;
    }>;
    openBrainFolder?: () => Promise<{ ok: boolean; error?: string; vaultLabel?: string | null }>;
    openVaultFolder?: () => Promise<{ ok: boolean; error?: string; vaultLabel?: string | null }>;
    saveTestNote?: () => Promise<Record<string, unknown>>;
    connectVault?: (confirmedDisclosure: boolean) => Promise<{
      ok: boolean;
      vaultLabel?: string;
      disclosure?: string;
      exportedCount?: number;
      state?: import('../types').MemoryPublicState;
      code?: string;
      error?: string;
    }>;
    disconnectVault?: () => Promise<{
      ok: boolean;
      notesDeleted?: boolean;
      localDataNote?: string;
      state?: import('../types').MemoryPublicState;
      error?: string;
    }>;
    syncNow?: () => Promise<Record<string, unknown>>;
    exportItem?: (memoryId: string, previewOnly?: boolean) => Promise<Record<string, unknown>>;
    resolveConflict?: (conflictId: string, choice: 'keep_naina' | 'keep_obsidian') => Promise<Record<string, unknown>>;
    openNote?: (memoryId: string, mode?: 'obsidian' | 'reveal') => Promise<Record<string, unknown>>;
    undoLast?: (undoToken?: string | null) => Promise<Record<string, unknown>>;
    generateDailySummary?: (dayKey?: string | null) => Promise<Record<string, unknown>>;
    generateWeeklySummary?: (weekKey?: string | null) => Promise<Record<string, unknown>>;
    rebuildIndexes?: () => Promise<Record<string, unknown>>;
    getHealth?: () => Promise<Record<string, unknown>>;
    previewRepair?: () => Promise<Record<string, unknown>>;
    archiveItem?: (memoryId: string) => Promise<Record<string, unknown>>;
    inspectProjectFolder?: () => Promise<Record<string, unknown>>;
    cleanupLocalCache?: () => Promise<Record<string, unknown>>;
    submitTyped?: (text: string) => Promise<Record<string, unknown>>;
    onChanged: (listener: (payload: { reason?: string; state?: import('../types').MemoryPublicState }) => void) => () => void;
  };
  skills?: {
    getCatalog: () => Promise<{ ok: boolean; snapshot?: import('../types').SkillCatalogSnapshot; error?: string }>;
    query: (text: string, sessionId?: string, turnId?: string | null) => Promise<import('../types').SkillResult & { snapshot?: import('../types').SkillCatalogSnapshot }>;
    setSkillEnabled: (skillId: string, enabled: boolean) => Promise<{ ok: boolean; snapshot?: import('../types').SkillCatalogSnapshot; error?: string }>;
    setPublicLookupsEnabled: (enabled: boolean) => Promise<{ ok: boolean; snapshot?: import('../types').SkillCatalogSnapshot; error?: string }>;
    clearCache: () => Promise<{ ok: boolean; cleared?: number; snapshot?: import('../types').SkillCatalogSnapshot }>;
    cancel: (requestId: string) => Promise<{ ok: boolean; cancelled?: boolean }>;
    answerQuiz: (input: { sessionId?: string; answer?: string; action?: 'answer' | 'stop' }) => Promise<import('../types').SkillResult>;
    previewSaveToMemory: (resultId: string) => Promise<{ ok: boolean; preview?: { resultId: string; category: string; normalizedKey: string; displayValue: string; sourceUrl?: string | null; dataDate?: string | null }; error?: string }>;
    confirmSaveToMemory: (resultId: string) => Promise<{ ok: boolean; message?: string; error?: string; undoToken?: string }>;
  };
  secrets?: {
    getStatus: () => Promise<import('../../electron/types').DesktopSecretStatus>;
    setKey: (apiKey: string) => Promise<{ ok: boolean; error?: string; status: import('../../electron/types').DesktopSecretStatus }>;
    removeKey: () => Promise<{ ok: boolean; status: import('../../electron/types').DesktopSecretStatus }>;
    onChanged: (listener: (status: import('../../electron/types').DesktopSecretStatus) => void) => () => void;
  };
  wake?: {
    getStatus: () => Promise<import('../../electron/types').DesktopWakeEngineStatus>;
    configure: (options: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; status?: import('../../electron/types').DesktopWakeEngineStatus }>;
    feedPcm: (pcmBase64: string, generation: number) => void;
    reset: (generation?: number) => Promise<{ ok: boolean }>;
    disable: (unload?: boolean) => Promise<{ ok: boolean }>;
    setTrayState: (label: string) => void;
    onDetected: (listener: (evt: import('../../electron/types').DesktopWakeDetectedEvent) => void) => () => void;
    onForceStop: (listener: (evt: { reason: string }) => void) => () => void;
  };
}

declare global {
  interface Window {
    nainaDesktop?: RawDesktopApi;
  }
}

export const BROWSER_FALLBACK_FLOATING: import('../../electron/types').FloatingStateSnapshot = {
  sizePreset: 'medium',
  corner: 'bottom-right',
  alwaysOnTop: true,
  opaqueFallback: false,
  clickThrough: false,
  clickThroughActive: false,
  showSpeechBubble: true,
  hideOnFullscreen: false,
  hiddenFloating: false,
  hiddenReason: null,
  activeDisplayId: null,
  transparencySupported: false,
};

export const BROWSER_FALLBACK_STATUS: DesktopStatus = {
  isDesktop: false,
  compact: false,
  floating: false,
  windowMode: 'full',
  alwaysOnTop: false,
  hiddenToTray: false,
  isMaximized: false,
  floatingState: BROWSER_FALLBACK_FLOATING,
  relayState: 'ready',
  relayPort: 0,
  hasConflict: false,
  conflictMessage: null,
  buildMissing: false,
  errorMessage: null,
  agent: {
    status: 'offline',
    message: 'Running in browser mode.',
  },
  rendererCrashCount: 0,
};

function getRawDesktopApi(): RawDesktopApi | null {
  if (typeof window === 'undefined') return null;
  const candidate = window.nainaDesktop;
  if (!candidate || candidate.isDesktop !== true) return null;
  return candidate;
}

export const desktopBridge = {
  isDesktop(): boolean {
    return getRawDesktopApi() !== null;
  },

  async getStatus(): Promise<DesktopStatus> {
    const api = getRawDesktopApi();
    if (!api) return BROWSER_FALLBACK_STATUS;
    try {
      return await api.getStatus();
    } catch {
      return BROWSER_FALLBACK_STATUS;
    }
  },

  async setCompact(compact: boolean): Promise<DesktopStatus> {
    const api = getRawDesktopApi();
    if (!api) return BROWSER_FALLBACK_STATUS;
    return api.setCompact(compact);
  },

  async setAlwaysOnTop(alwaysOnTop: boolean): Promise<DesktopStatus> {
    const api = getRawDesktopApi();
    if (!api) return BROWSER_FALLBACK_STATUS;
    return api.setAlwaysOnTop(alwaysOnTop);
  },

  async hideToTray(): Promise<DesktopStatus> {
    const api = getRawDesktopApi();
    if (!api) return BROWSER_FALLBACK_STATUS;
    return api.hideToTray();
  },

  async emergencyStop(): Promise<{ ok: boolean; cancelledCount: number }> {
    const api = getRawDesktopApi();
    if (!api) return { ok: false, cancelledCount: 0 };
    return api.emergencyStop();
  },

  async retryStartup(): Promise<DesktopStatus> {
    const api = getRawDesktopApi();
    if (!api) return BROWSER_FALLBACK_STATUS;
    return api.retryStartup();
  },

  onStatusChanged(listener: (status: DesktopStatus) => void): () => void {
    const api = getRawDesktopApi();
    if (!api) return () => {};
    return api.onStatusChanged(listener);
  },

  onRevokeSession(listener: (payload: { reason: string }) => void): () => void {
    const api = getRawDesktopApi();
    if (!api) return () => {};
    return api.onRevokeSession(listener);
  },

  async windowControl(action: 'minimize' | 'toggle_maximize' | 'close'): Promise<DesktopStatus> {
    const api = getRawDesktopApi();
    if (!api?.windowControl) return BROWSER_FALLBACK_STATUS;
    return api.windowControl(action);
  },

  floating: {
    async setMode(
      floating: boolean,
      options?: { corner?: string; sizePreset?: string }
    ): Promise<DesktopStatus> {
      const api = getRawDesktopApi();
      if (!api?.floating) return BROWSER_FALLBACK_STATUS;
      return api.floating.setMode(floating, options);
    },
    async updateOptions(patch: Partial<{
      sizePreset: import('../../electron/types').FloatingSizePreset;
      corner: import('../../electron/types').FloatingCorner;
      alwaysOnTop: boolean;
      opaqueFallback: boolean;
      clickThrough: boolean;
      showSpeechBubble: boolean;
      hideOnFullscreen: boolean;
    }>): Promise<DesktopStatus> {
      const api = getRawDesktopApi();
      if (!api?.floating) return BROWSER_FALLBACK_STATUS;
      return api.floating.updateOptions(patch);
    },
    async snapCorner(corner: import('../../electron/types').FloatingCorner): Promise<DesktopStatus> {
      const api = getRawDesktopApi();
      if (!api?.floating) return BROWSER_FALLBACK_STATUS;
      return api.floating.snapCorner(corner);
    },
    async setSizePreset(
      sizePreset: import('../../electron/types').FloatingSizePreset
    ): Promise<DesktopStatus> {
      const api = getRawDesktopApi();
      if (!api?.floating) return BROWSER_FALLBACK_STATUS;
      return api.floating.setSizePreset(sizePreset);
    },
    async setHidden(hidden: boolean, reason?: string): Promise<DesktopStatus> {
      const api = getRawDesktopApi();
      if (!api?.floating) return BROWSER_FALLBACK_STATUS;
      return api.floating.setHidden(hidden, reason);
    },
    setHoverInteractive(interactive: boolean): void {
      const api = getRawDesktopApi();
      api?.floating?.setHoverInteractive(interactive);
    },
    async setApprovalPending(pending: boolean): Promise<DesktopStatus> {
      const api = getRawDesktopApi();
      if (!api?.floating) return BROWSER_FALLBACK_STATUS;
      return api.floating.setApprovalPending(pending);
    },
    setScreenShareActive(active: boolean): void {
      const api = getRawDesktopApi();
      api?.floating?.setScreenShareActive(active);
    },
  },

  hasDesktopFiles(): boolean {
    return Boolean(getRawDesktopApi()?.files);
  },

  files: {
    async pickRoot(): Promise<Record<string, unknown>> {
      const api = getRawDesktopApi();
      if (!api?.files) return { ok: false, error: 'Desktop app required for native folder picker.' };
      return api.files.pickRoot();
    },
    async runTool(
      tool: string,
      args: Record<string, unknown> = {},
      requestId?: string
    ): Promise<Record<string, unknown>> {
      const api = getRawDesktopApi();
      if (!api?.files) return { ok: false, error: 'Desktop app required for local file tools.' };
      return api.files.runTool(tool, args, requestId);
    },
    async cancelOp(requestId?: string): Promise<Record<string, unknown>> {
      const api = getRawDesktopApi();
      if (!api?.files?.cancelOp) return { ok: false, cancelled: 0 };
      return api.files.cancelOp(requestId);
    },
  },

  hasDesktopBrowser(): boolean {
    return Boolean(getRawDesktopApi()?.browser);
  },

  browser: {
    async runTool(
      tool: string,
      args: Record<string, unknown> = {},
      requestId?: string
    ): Promise<Record<string, unknown>> {
      const api = getRawDesktopApi();
      if (!api?.browser) return { ok: false, error: 'Desktop app required for isolated browser workspace.' };
      return api.browser.runTool(tool, args, requestId);
    },
    async openExternal(url: string): Promise<Record<string, unknown>> {
      const api = getRawDesktopApi();
      if (!api?.browser?.openExternal) return { ok: false, error: 'Desktop app required.' };
      return api.browser.openExternal(url);
    },
  },

  hasDesktopMemory(): boolean {
    const api = getRawDesktopApi();
    return Boolean(api?.memory);
  },

  hasDesktopSecrets(): boolean {
    const api = getRawDesktopApi();
    return Boolean(api?.secrets);
  },

  hasDesktopWake(): boolean {
    const api = getRawDesktopApi();
    return Boolean(api?.wake);
  },

  wake: {
    async getStatus(): Promise<import('../../electron/types').DesktopWakeEngineStatus> {
      const api = getRawDesktopApi();
      if (!api?.wake) {
        return {
          available: false,
          engine: 'none',
          enModelPresent: false,
          hiModelPresent: false,
          loaded: false,
          enabled: false,
          missingReason: 'Desktop app required for offline local wake listening.',
        };
      }
      return api.wake.getStatus();
    },
    async configure(options: Record<string, unknown>) {
      const api = getRawDesktopApi();
      if (!api?.wake) {
        return { ok: false, error: 'Desktop app required for offline local wake listening.' };
      }
      return api.wake.configure(options);
    },
    feedPcm(pcmBase64: string, generation: number) {
      const api = getRawDesktopApi();
      api?.wake?.feedPcm(pcmBase64, generation);
    },
    async reset(generation?: number) {
      const api = getRawDesktopApi();
      if (!api?.wake) return { ok: true };
      return api.wake.reset(generation);
    },
    async disable(unload = true) {
      const api = getRawDesktopApi();
      if (!api?.wake) return { ok: true };
      return api.wake.disable(unload);
    },
    setTrayState(label: string) {
      const api = getRawDesktopApi();
      api?.wake?.setTrayState(label);
    },
    onDetected(listener: (evt: import('../../electron/types').DesktopWakeDetectedEvent) => void): () => void {
      const api = getRawDesktopApi();
      if (!api?.wake) return () => {};
      return api.wake.onDetected(listener);
    },
    onForceStop(listener: (evt: { reason: string }) => void): () => void {
      const api = getRawDesktopApi();
      if (!api?.wake) return () => {};
      return api.wake.onForceStop(listener);
    },
  },

  secrets: {
    async getStatus() {
      const api = getRawDesktopApi();
      if (!api?.secrets) {
        return {
          available: false,
          hasSavedKey: false,
          source: 'none' as const,
          updatedAt: null,
          protectionLabel: 'Desktop app required for OS-protected key storage',
        };
      }
      return api.secrets.getStatus();
    },
    async setKey(apiKey: string) {
      const api = getRawDesktopApi();
      if (!api?.secrets) {
        return {
          ok: false,
          error: 'Desktop app required for protected credential storage.',
          status: {
            available: false,
            hasSavedKey: false,
            source: 'none' as const,
            updatedAt: null,
            protectionLabel: 'Unavailable in browser mode',
          },
        };
      }
      return api.secrets.setKey(apiKey);
    },
    async removeKey() {
      const api = getRawDesktopApi();
      if (!api?.secrets) {
        return {
          ok: false,
          status: {
            available: false,
            hasSavedKey: false,
            source: 'none' as const,
            updatedAt: null,
            protectionLabel: 'Unavailable in browser mode',
          },
        };
      }
      return api.secrets.removeKey();
    },
    onChanged(listener: (status: import('../../electron/types').DesktopSecretStatus) => void): () => void {
      const api = getRawDesktopApi();
      if (!api?.secrets) return () => {};
      return api.secrets.onChanged(listener);
    },
  },

  memory: {
    async getState() {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false, error: 'Desktop app required for local memory.' };
      return api.memory.getState();
    },
    async updateSettings(patch: {
      rememberEnabled?: boolean;
      shareWithGemini?: boolean;
      providerPermissions?: Record<string, Partial<import('../types').ProviderCapabilities>>;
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
    }) {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false, error: 'Desktop app required for local memory.' };
      return api.memory.updateSettings(patch);
    },
    async setPrivateSession(enabled: boolean) {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false };
      return api.memory.setPrivateSession(enabled);
    },
    async listItems() {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false, items: [], conflicts: [], error: 'Desktop app required for local memory.' };
      return api.memory.listItems();
    },
    async saveItem(payload: {
      id?: string | null;
      category: string;
      normalizedKey: string;
      displayValue: string;
      expectedRevision?: number | null;
      dueDate?: string | null;
      completed?: boolean | null;
    }) {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false, error: 'Desktop app required for local memory.' };
      return api.memory.saveItem(payload);
    },
    async deleteItem(id: string, expectedRevision?: number | null) {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false, error: 'Desktop app required for local memory.' };
      return api.memory.deleteItem(id, expectedRevision);
    },
    async clearAll() {
      const api = getRawDesktopApi();
      if (!api?.memory) return { ok: false, error: 'Desktop app required for local memory.' };
      return api.memory.clearAll();
    },
    async chooseVault() {
      const api = getRawDesktopApi();
      if (!api?.memory?.chooseVault) return { ok: false, error: 'Desktop app required to choose an Obsidian vault.' };
      return api.memory.chooseVault();
    },
    async getVaultCandidates() {
      const api = getRawDesktopApi();
      if (!api?.memory?.getVaultCandidates) return { ok: false, candidates: [] };
      return api.memory.getVaultCandidates();
    },
    async selectVaultCandidate(candidateId: string) {
      const api = getRawDesktopApi();
      if (!api?.memory?.selectVaultCandidate) return { ok: false, error: 'Desktop app required to select an Obsidian vault.' };
      return api.memory.selectVaultCandidate(candidateId);
    },
    async openBrainFolder() {
      const api = getRawDesktopApi();
      if (!api?.memory?.openBrainFolder) return { ok: false, error: 'Desktop app required.' };
      return api.memory.openBrainFolder();
    },
    async openVaultFolder() {
      const api = getRawDesktopApi();
      if (!api?.memory?.openVaultFolder) return { ok: false, error: 'Desktop app required.' };
      return api.memory.openVaultFolder();
    },
    async saveTestNote() {
      const api = getRawDesktopApi();
      if (!api?.memory?.saveTestNote) return { ok: false, error: 'Desktop app required.' };
      return api.memory.saveTestNote();
    },
    async connectVault(confirmedDisclosure: boolean) {
      const api = getRawDesktopApi();
      if (!api?.memory?.connectVault) return { ok: false, error: 'Desktop app required to connect Obsidian vault.' };
      return api.memory.connectVault(confirmedDisclosure);
    },
    async disconnectVault() {
      const api = getRawDesktopApi();
      if (!api?.memory?.disconnectVault) return { ok: false, error: 'Desktop app required.' };
      return api.memory.disconnectVault();
    },
    async syncNow() {
      const api = getRawDesktopApi();
      if (!api?.memory?.syncNow) return { ok: false, error: 'Desktop app required.' };
      return api.memory.syncNow();
    },
    async exportItem(memoryId: string, previewOnly = false) {
      const api = getRawDesktopApi();
      if (!api?.memory?.exportItem) return { ok: false, error: 'Desktop app required.' };
      return api.memory.exportItem(memoryId, previewOnly);
    },
    async resolveConflict(conflictId: string, choice: 'keep_naina' | 'keep_obsidian') {
      const api = getRawDesktopApi();
      if (!api?.memory?.resolveConflict) return { ok: false, error: 'Desktop app required.' };
      return api.memory.resolveConflict(conflictId, choice);
    },
    async openNote(memoryId: string, mode: 'obsidian' | 'reveal' = 'obsidian') {
      const api = getRawDesktopApi();
      if (!api?.memory?.openNote) return { ok: false, error: 'Desktop app required.' };
      return api.memory.openNote(memoryId, mode);
    },
    async undoLast(undoToken?: string | null) {
      const api = getRawDesktopApi();
      if (!api?.memory?.undoLast) return { ok: false, error: 'Desktop app required.' };
      return api.memory.undoLast(undoToken);
    },
    async generateDailySummary(dayKey?: string | null) {
      const api = getRawDesktopApi();
      if (!api?.memory?.generateDailySummary) return { ok: false, error: 'Desktop app required.' };
      return api.memory.generateDailySummary(dayKey);
    },
    async generateWeeklySummary(weekKey?: string | null) {
      const api = getRawDesktopApi();
      if (!api?.memory?.generateWeeklySummary) return { ok: false, error: 'Desktop app required.' };
      return api.memory.generateWeeklySummary(weekKey);
    },
    async rebuildIndexes() {
      const api = getRawDesktopApi();
      if (!api?.memory?.rebuildIndexes) return { ok: false, error: 'Desktop app required.' };
      return api.memory.rebuildIndexes();
    },
    async getHealth() {
      const api = getRawDesktopApi();
      if (!api?.memory?.getHealth) return { ok: false, error: 'Desktop app required.' };
      return api.memory.getHealth();
    },
    async previewRepair() {
      const api = getRawDesktopApi();
      if (!api?.memory?.previewRepair) return { ok: false, error: 'Desktop app required.' };
      return api.memory.previewRepair();
    },
    async archiveItem(memoryId: string) {
      const api = getRawDesktopApi();
      if (!api?.memory?.archiveItem) return { ok: false, error: 'Desktop app required.' };
      return api.memory.archiveItem(memoryId);
    },
    async inspectProjectFolder() {
      const api = getRawDesktopApi();
      if (!api?.memory?.inspectProjectFolder) return { ok: false, error: 'Desktop app required.' };
      return api.memory.inspectProjectFolder();
    },
    async cleanupLocalCache() {
      const api = getRawDesktopApi();
      if (!api?.memory?.cleanupLocalCache) return { ok: false, error: 'Desktop app required.' };
      return api.memory.cleanupLocalCache();
    },
    async submitTyped(text: string) {
      const api = getRawDesktopApi();
      if (!api?.memory?.submitTyped) return { ok: false, error: 'Desktop app required.' };
      return api.memory.submitTyped(text);
    },
    async getEmbeddingStatus() {
      const api = getRawDesktopApi() as { memory?: { getEmbeddingStatus?: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.getEmbeddingStatus) {
        return { ok: false, runtimeAvailable: false, activeModelId: null, verified: false, models: [] };
      }
      return api.memory.getEmbeddingStatus();
    },
    async downloadEmbeddingModel(modelId: string) {
      const api = getRawDesktopApi() as { memory?: { downloadEmbeddingModel?: (id: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.downloadEmbeddingModel) return { ok: false, error: 'Desktop app required.' };
      return api.memory.downloadEmbeddingModel(modelId);
    },
    async cancelEmbeddingDownload() {
      const api = getRawDesktopApi() as { memory?: { cancelEmbeddingDownload?: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.cancelEmbeddingDownload) return { ok: false };
      return api.memory.cancelEmbeddingDownload();
    },
    async loadEmbeddingModel(modelId: string) {
      const api = getRawDesktopApi() as { memory?: { loadEmbeddingModel?: (id: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.loadEmbeddingModel) return { ok: false, error: 'Desktop app required.' };
      return api.memory.loadEmbeddingModel(modelId);
    },
    async unloadEmbeddingModel() {
      const api = getRawDesktopApi() as { memory?: { unloadEmbeddingModel?: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.unloadEmbeddingModel) return { ok: false };
      return api.memory.unloadEmbeddingModel();
    },
    async removeEmbeddingModel(modelId: string) {
      const api = getRawDesktopApi() as { memory?: { removeEmbeddingModel?: (id: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.removeEmbeddingModel) return { ok: false, error: 'Desktop app required.' };
      return api.memory.removeEmbeddingModel(modelId);
    },
    async benchmarkEmbeddings() {
      const api = getRawDesktopApi() as { memory?: { benchmarkEmbeddings?: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.benchmarkEmbeddings) return { ok: false, error: 'Desktop app required.' };
      return api.memory.benchmarkEmbeddings();
    },
    onChanged(
      listener: (payload: { reason?: string; state?: import('../types').MemoryPublicState }) => void
    ): () => void {
      const api = getRawDesktopApi();
      if (!api?.memory) return () => {};
      return api.memory.onChanged(listener);
    },
    async listImportableNotes() {
      const api = getRawDesktopApi() as { memory?: { listImportableNotes?: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.listImportableNotes) return { ok: false, notes: [] };
      return api.memory.listImportableNotes();
    },
    async importSelectedNotes(relPaths: string[]) {
      const api = getRawDesktopApi() as { memory?: { importSelectedNotes?: (r: string[]) => Promise<Record<string, unknown>> } } | null;
      if (!api?.memory?.importSelectedNotes) return { ok: false, importedCount: 0 };
      return api.memory.importSelectedNotes(relPaths);
    },
  },

  conversations: {
    async list(opts?: { query?: string; includeArchived?: boolean; pinnedOnly?: boolean }) {
      const api = getRawDesktopApi() as { conversations?: { list: (o?: unknown) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false, groups: [], conversations: [] };
      return api.conversations.list(opts);
    },
    async create(opts?: { title?: string; language?: string; projectSlug?: string | null }) {
      const api = getRawDesktopApi() as { conversations?: { create: (o?: unknown) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.create(opts);
    },
    async getRestore(conversationId: string, recentLimit = 100) {
      const api = getRawDesktopApi() as { conversations?: { getRestore: (id: string, lim?: number) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false, messages: [] };
      return api.conversations.getRestore(conversationId, recentLimit);
    },
    async getMessages(conversationId: string, opts?: { limit?: number; beforeSeq?: number | null }) {
      const api = getRawDesktopApi() as { conversations?: { getMessages: (id: string, o?: unknown) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { messages: [], hasMore: false, totalCount: 0 };
      return api.conversations.getMessages(conversationId, opts);
    },
    async rename(conversationId: string, title: string) {
      const api = getRawDesktopApi() as { conversations?: { rename: (id: string, t: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.rename(conversationId, title);
    },
    async pin(conversationId: string, pinned: boolean) {
      const api = getRawDesktopApi() as { conversations?: { pin: (id: string, p: boolean) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.pin(conversationId, pinned);
    },
    async archive(conversationId: string, archived: boolean) {
      const api = getRawDesktopApi() as { conversations?: { archive: (id: string, a: boolean) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.archive(conversationId, archived);
    },
    async delete(conversationId: string) {
      const api = getRawDesktopApi() as { conversations?: { delete: (id: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.delete(conversationId);
    },
    async exportMarkdown(conversationId: string) {
      const api = getRawDesktopApi() as { conversations?: { exportMarkdown: (id: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.exportMarkdown(conversationId);
    },
    async exportToObsidian(conversationId: string) {
      const api = getRawDesktopApi() as { conversations?: { exportToObsidian: (id: string) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.exportToObsidian(conversationId);
    },
    async appendMessage(payload: Record<string, unknown>) {
      const api = getRawDesktopApi() as { conversations?: { appendMessage: (p: Record<string, unknown>) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false };
      return api.conversations.appendMessage(payload);
    },
    async resumeLast(recentLimit = 100) {
      const api = getRawDesktopApi() as { conversations?: { resumeLast: (lim?: number) => Promise<Record<string, unknown>> } } | null;
      if (!api?.conversations) return { ok: false, messages: [] };
      return api.conversations.resumeLast(recentLimit);
    },
    onChanged(listener: (payload: unknown) => void): () => void {
      const api = getRawDesktopApi() as { conversations?: { onChanged: (cb: (p: unknown) => void) => () => void } } | null;
      if (!api?.conversations?.onChanged) return () => {};
      return api.conversations.onChanged(listener);
    },
  },

  mcp: {
    async getStatus() {
      const api = getRawDesktopApi() as { mcp?: { getStatus: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.mcp) return { ok: false, status: 'disconnected', toolCount: 0, tools: [], externalServers: [], auditEvents: [] };
      return api.mcp.getStatus();
    },
    async connect() {
      const api = getRawDesktopApi() as { mcp?: { connect: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.mcp) return { ok: false, error: 'Desktop MCP client requires Electron.' };
      return api.mcp.connect();
    },
    async reconnect() {
      const api = getRawDesktopApi() as { mcp?: { reconnect: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.mcp) return { ok: false, error: 'Desktop MCP client requires Electron.' };
      return api.mcp.reconnect();
    },
    async disconnect() {
      const api = getRawDesktopApi() as { mcp?: { disconnect: () => Promise<Record<string, unknown>> } } | null;
      if (!api?.mcp) return { ok: false, status: 'disconnected' };
      return api.mcp.disconnect();
    },
    async callTool(tool: string, args?: Record<string, unknown>) {
      const api = getRawDesktopApi() as { mcp?: { callTool: (t: string, a?: Record<string, unknown>) => Promise<Record<string, unknown>> } } | null;
      if (!api?.mcp) return { ok: false, error: 'Desktop MCP client requires Electron.' };
      return api.mcp.callTool(tool, args);
    },
    async setConfig(patch: { mcpLocalEnabled?: boolean; mcpExternalServersJson?: string }) {
      const api = getRawDesktopApi() as { mcp?: { setConfig: (p: Record<string, unknown>) => Promise<Record<string, unknown>> } } | null;
      if (!api?.mcp) return { ok: false };
      return api.mcp.setConfig(patch);
    },
  },

  skills: {
    async getCatalog() {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.getCatalog();
      const resp = await fetch('/api/skills/catalog');
      return resp.json();
    },
    async query(text: string, sessionId = 'typed', turnId?: string | null) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.query(text, sessionId, turnId);
      const resp = await fetch('/api/skills/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, sessionId, turnId: turnId ?? null }),
      });
      return resp.json();
    },
    async setSkillEnabled(skillId: string, enabled: boolean) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.setSkillEnabled(skillId, enabled);
      const resp = await fetch('/api/skills/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skillId, enabled }),
      });
      return resp.json();
    },
    async setPublicLookupsEnabled(enabled: boolean) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.setPublicLookupsEnabled(enabled);
      const resp = await fetch('/api/skills/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publicLookupsEnabled: enabled }),
      });
      return resp.json();
    },
    async clearCache() {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.clearCache();
      const resp = await fetch('/api/skills/cache/clear', { method: 'POST' });
      return resp.json();
    },
    async cancel(requestId: string) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.cancel(requestId);
      const resp = await fetch('/api/skills/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId }),
      });
      return resp.json();
    },
    async answerQuiz(input: { sessionId?: string; answer?: string; action?: 'answer' | 'stop' }) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.answerQuiz(input);
      const resp = await fetch('/api/skills/quiz/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      return resp.json();
    },
    async previewSaveToMemory(resultId: string) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.previewSaveToMemory(resultId);
      const resp = await fetch('/api/skills/save-to-memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resultId, previewOnly: true }),
      });
      return resp.json();
    },
    async confirmSaveToMemory(resultId: string) {
      const api = getRawDesktopApi();
      if (api?.skills) return api.skills.confirmSaveToMemory(resultId);
      const resp = await fetch('/api/skills/save-to-memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resultId, previewOnly: false }),
      });
      return resp.json();
    },
  },
  localTts: {
    async getStatus(forceRefresh = false) {
      const api = (getRawDesktopApi() as { localTts?: { getStatus: (f?: boolean) => Promise<import('../types').LocalTtsStatusSnapshot> } } | null)?.localTts;
      if (api) return api.getStatus(forceRefresh);
      return {
        available: false,
        engine: 'browser_unavailable',
        voiceName: null,
        hindiSupported: false,
        voices: [],
        reason: 'Desktop app required for verified on-device speech.',
      };
    },
    async speak(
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
    ) {
      const api = (
        getRawDesktopApi() as {
          localTts?: {
            speak: (
              t: string,
              o?: {
                lang?: string;
                requestId?: string | null;
                voiceName?: string | null;
                rate?: number;
                volume?: number;
                 preview?: boolean;
                 renderAudio?: boolean;
              }
            ) => Promise<{
              ok: boolean;
              spoken: boolean;
              available: boolean;
              cancelled?: boolean;
              voiceName: string | null;
               reason?: string;
               audioWavBase64?: string;
            }>;
          };
        } | null
      )?.localTts;
      if (!api) {
        return {
          ok: false,
          spoken: false,
          available: false,
          voiceName: null,
          reason: 'Local on-device voice requires the Naina desktop app.',
        };
      }
      return api.speak(text, options);
    },
    async stop(reason?: string) {
      const api = (getRawDesktopApi() as { localTts?: { stop: (r?: string) => Promise<boolean> } } | null)?.localTts;
      if (!api) return false;
      return api.stop(reason);
    },
  },
  desktopControl: {
    async getState() {
      const api = (
        getRawDesktopApi() as {
          desktopControl?: {
            getState: () => Promise<{
              ok: boolean;
              pcControlEnabled: boolean;
              persistentEnabled: boolean;
              emergencyStopLatched: boolean;
              statusLabel: string;
            }>;
          };
        } | null
      )?.desktopControl;
      if (!api) {
        return {
          ok: false,
          pcControlEnabled: false,
          persistentEnabled: false,
          emergencyStopLatched: false,
          statusLabel: 'Browser mode',
        };
      }
      return api.getState();
    },
    async setEnabled(enabled: boolean, explicitResume = false) {
      const api = (
        getRawDesktopApi() as {
          desktopControl?: {
            setEnabled: (
              enabled: boolean,
              explicitResume?: boolean
            ) => Promise<{
              ok: boolean;
              pcControlEnabled: boolean;
              persistentEnabled: boolean;
              emergencyStopLatched: boolean;
              statusLabel: string;
            }>;
          };
        } | null
      )?.desktopControl;
      if (!api) {
        return {
          ok: false,
          pcControlEnabled: false,
          persistentEnabled: false,
          emergencyStopLatched: false,
          statusLabel: 'Browser mode',
        };
      }
      return api.setEnabled(enabled, explicitResume);
    },
  },
};
