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

export interface MemoryItem {
  id: string;
  nainaId?: string;
  category: MemoryCategory;
  normalizedKey: string;
  displayValue: string;
  protection: string;
  source: string;
  createdAt: number;
  updatedAt: number;
  updatedAtLocal?: string;
  revision: number;
  relPath?: string | null;
  folder?: string | null;
  isMirrored?: boolean;
  syncState?: string;
  dueDate?: string | null;
  completed?: boolean | null;
  dayKey?: string;
  decryptError?: boolean;
  error?: string;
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
  localTtsEnabled?: boolean;
  localTtsVoice?: string | null;
  localTtsRate?: number;
  localTtsVolume?: number;
  desktopPcControlEnabled?: boolean;
  suggestMemoriesEnabled: boolean;
  memoryMode?: 'manual' | 'suggest' | 'auto';
  dailySummariesEnabled: boolean;
  weeklySummariesEnabled?: boolean;
  embeddingModelId?: string;
  embeddingOptIn?: boolean;
  ftsSupported?: boolean;
  repairedVectorsCount?: number;
  projectCount?: number;
  saveConversationHistory?: boolean;
  exportDailySummariesObsidian?: boolean;
  exportFullConversationsObsidian?: boolean;
  mcpLocalEnabled?: boolean;
  mcpExternalServersJson?: string;
  storageMode: 'local' | 'obsidian';
  vaultConnected: boolean;
  vaultLabel: string | null;
  vaultPathDisplay?: string | null;
  vaultStatus: 'local_only' | 'connected' | 'paused' | 'unavailable';
  vaultSyncPaused: boolean;
  lastSyncAt: number | null;
  pendingSyncCount: number;
  conflictCount: number;
  totalCount?: number;
  mirroredCount?: number;
  testNoteExists?: boolean;
  lastTestNoteId?: string | null;
  switchedRoot?: boolean;
  vaultAttentionReason?: 'folder_unavailable' | 'pending_sync' | 'conflict' | null;
  lastVerifiedWriteAt?: number | null;
  lastWriteStatus?: string | null;
  lastSavedMemoryId?: string | null;
  retrievalMode: string;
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
  canUndoLastSave: boolean;
  lastSyncSummary?: Record<string, unknown> | null;
  proactiveStudyCandidate?: {
    id: string;
    memoryId: string;
    category: string;
    text: string;
    detail: string;
  } | null;
}

export interface MemoryServiceLike {
  getEpoch(): number;
  invalidateRuntimeState(reason?: string): { epoch: number; reason: string };
  isPrivateSession(): boolean;
  setPrivateSession(enabled: boolean): MemoryPublicState;
  getPublicState(): MemoryPublicState;
  updateConsentSettings(patch: {
    rememberEnabled?: boolean;
    shareWithGemini?: boolean;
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
    desktopPcControlEnabled?: boolean;
    saveConversationHistory?: boolean;
    exportDailySummariesObsidian?: boolean;
    exportFullConversationsObsidian?: boolean;
    mcpLocalEnabled?: boolean;
    mcpExternalServersJson?: string;
  }): { ok: boolean; error: string | null; state: MemoryPublicState };
  listMemoriesForUi(): { ok: boolean; items: MemoryItem[]; conflicts?: VaultConflictItem[]; pendingSyncCount?: number; error?: string | null };
  listConflictsForUi(): VaultConflictItem[];
  validateVaultCandidate(vaultPath: string): {
    ok: boolean;
    vaultPath?: string;
    vaultLabel?: string;
    disclosure?: string;
    code?: string;
    suggestedChildName?: string | null;
    suggestedChildren?: Array<{ vaultPath: string; label: string }>;
    hasSingleChildCandidate?: boolean;
    error?: string;
  };
  listDesktopVaultCandidates(desktopDir: string): Array<{
    vaultPath: string;
    vaultLabel: string;
    relHint?: string;
    isNested?: boolean;
    disclosure: string;
  }>;
  getBrainRootForOpen(): { ok: boolean; brainRoot?: string; vaultLabel?: string | null; code?: string; error?: string };
  saveTestNote(): Promise<Record<string, unknown>>;
  verifyLastSaveStatus(): Promise<Record<string, unknown>>;
  resolveAndExportSessionFact(opts?: { memoryId?: string | null; turnId?: number | null }): Promise<Record<string, unknown>>;
  exportRecentOrSelectedToVault(opts?: { memoryId?: string | null }): Promise<Record<string, unknown>>;
  getHostStatusSummary(): {
    ok: boolean;
    desktopMemoryAvailable: boolean;
    storageAvailable: boolean;
    rememberEnabled: boolean;
    storageMode: string;
    vaultConnected: boolean;
    vaultLabel: string | null;
    vaultStatus: string;
    privateSession: boolean;
    pendingSyncCount: number;
    totalCount: number;
    mirroredCount: number;
    lastWriteStatus: string | null;
    message: string;
    geminiNote: string;
  };
  connectVault(vaultPath: string, opts?: { confirmedDisclosure?: boolean }): {
    ok: boolean;
    switchedRoot?: boolean;
    vaultLabel?: string;
    vaultPathDisplay?: string;
    disclosure?: string;
    exportedCount?: number;
    code?: string;
    error?: string;
    state?: MemoryPublicState;
  };
  disconnectVault(): { ok: boolean; notesDeleted?: boolean; localDataNote?: string; error?: string; state?: MemoryPublicState };
  cleanupLocalVaultCache(): { ok: boolean; clearedQueue?: number; clearedConflicts?: number; unlinkedRows?: number; error?: string; state?: MemoryPublicState };
  startVaultWatcher(): boolean;
  stopVaultWatcher(): void;
  syncNow(): Promise<Record<string, unknown>>;
  exportItemToVault(memoryId: string, opts?: { previewOnly?: boolean }): Promise<Record<string, unknown>>;
  resolveConflict(conflictId: string, choice: 'keep_naina' | 'keep_obsidian'): Promise<Record<string, unknown>>;
  getNotePathForOpen(memoryId: string): { ok: boolean; fullPath?: string; relPath?: string; vaultLabel?: string | null; error?: string };
  addOrUpdateFromUi(input: {
    id?: string | null;
    category: string;
    normalizedKey: string;
    displayValue: string;
    expectedRevision?: number | null;
    dueDate?: string | null;
    completed?: boolean | null;
  }): Promise<{ ok: boolean; action?: string; item?: MemoryItem | null; code?: string; error?: string; diskConfirmed?: boolean; cloudSyncStatus?: string; pendingSync?: boolean }>;
  deleteFromUi(
    id: string,
    expectedRevision?: number | null
  ): Promise<{ ok: boolean; deletedId?: string; code?: string; error?: string; disclosure?: string }>;
  clearAllFromUi(): Promise<{ ok: boolean; clearedCount?: number; code?: string; error?: string; disclosure?: string }>;
  undoLastSave(undoToken?: string | null): Promise<Record<string, unknown>>;
  generateDailySummary(dayKeyOverride?: string | null): Promise<Record<string, unknown>>;
  handleTypedMemoryCommand(text: string): Promise<Record<string, unknown>>;
  answerConversationQueryAsync(queryText: string): Promise<Record<string, unknown>>;
  retrieveRelevantAsync(queryText: string, options?: Record<string, unknown>): Promise<Record<string, unknown>>;
  retriever?: {
    setEmbeddingProvider?: (p: unknown) => void;
    getRetrievalStatus?: () => Record<string, unknown>;
  };
  getHealthSnapshot?: () => Record<string, unknown>;
  previewRepair?: () => Record<string, unknown>;
  listImportableManagedNotes(): { ok: boolean; notes: Array<{ relPath: string; title: string; category: string; preview: string }> };
  importSelectedManagedNotes(relPaths?: string[]): Promise<{ ok: boolean; importedCount: number; errors?: string[] }>;
  buildPersonalizationPromptContext(opts?: Record<string, unknown>): Record<string, unknown>;
  getStudyProactiveCandidate(): {
    id: string;
    memoryId: string;
    category: string;
    text: string;
    detail: string;
  } | null;
  close?: () => void;
}

export function resolveDesktopMemoryDbPath(options: {
  userDataDir: string;
  projectRoot?: string;
}): string;

export function benchmarkSemanticRetrieval(options?: {
  neuralEmbedder?: {
    modelId?: string;
    embed: (texts: string[], kind?: 'query' | 'passage') => Promise<{ ok: boolean; modelId?: string; vectors?: number[][] }>;
  } | null;
}): Promise<Record<string, unknown>>;

export class MemoryCrypto {
  constructor(options?: {
    safeStorage?: {
      isEncryptionAvailable: () => boolean;
      encryptString: (text: string) => Buffer;
      decryptString: (buf: Buffer) => string;
    } | null;
  });
}

export class MemoryStore {
  readonly available: boolean;
  constructor(options: {
    dbPath: string;
    crypto?: MemoryCrypto;
    safeStorage?: {
      isEncryptionAvailable: () => boolean;
      encryptString: (text: string) => Buffer;
      decryptString: (buf: Buffer) => string;
    } | null;
  });
  init(): { ok: boolean; schemaVersion?: number; code?: string; error?: string };
  db: { exec: (sql: string) => void } | null;
  listItems: (opts?: Record<string, unknown>) => MemoryItem[];
  saveOrUpdate: (input: Record<string, unknown>) => Record<string, unknown>;
  saveResearchNote?: (input: Record<string, unknown>) => Record<string, unknown>;
  getResearchNote?: (noteIdOrSlug: string) => Record<string, unknown> | null;
  searchResearchNotes?: (queryText?: string, limit?: number) => Array<Record<string, unknown>>;
  getNeuralIndexStats?: (modelId?: string | null) => { totalCount: number; modelCount: number };
  invalidateNeuralVectors?: (modelId?: string | null) => { ok: boolean; deleted: number };
  getProjectRecord?: (slug: string) => Record<string, unknown> | null;
  close(): void;
}

export class MemoryService implements MemoryServiceLike {
  constructor(options: { store: MemoryStore; onVaultChanged?: (reason: string) => void });
  getEpoch(): number;
  invalidateRuntimeState(reason?: string): { epoch: number; reason: string };
  isPrivateSession(): boolean;
  setPrivateSession(enabled: boolean): MemoryPublicState;
  getPublicState(): MemoryPublicState;
  updateConsentSettings(patch: {
    rememberEnabled?: boolean;
    shareWithGemini?: boolean;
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
    desktopPcControlEnabled?: boolean;
    saveConversationHistory?: boolean;
    exportDailySummariesObsidian?: boolean;
    exportFullConversationsObsidian?: boolean;
    mcpLocalEnabled?: boolean;
    mcpExternalServersJson?: string;
  }): { ok: boolean; error: string | null; state: MemoryPublicState };
  listMemoriesForUi(): { ok: boolean; items: MemoryItem[]; conflicts?: VaultConflictItem[]; pendingSyncCount?: number; error?: string | null };
  listConflictsForUi(): VaultConflictItem[];
  validateVaultCandidate(vaultPath: string): {
    ok: boolean;
    vaultPath?: string;
    vaultLabel?: string;
    disclosure?: string;
    code?: string;
    suggestedChildName?: string | null;
    suggestedChildren?: Array<{ vaultPath: string; label: string }>;
    hasSingleChildCandidate?: boolean;
    error?: string;
  };
  listDesktopVaultCandidates(desktopDir: string): Array<{
    vaultPath: string;
    vaultLabel: string;
    relHint?: string;
    isNested?: boolean;
    disclosure: string;
  }>;
  getBrainRootForOpen(): { ok: boolean; brainRoot?: string; vaultLabel?: string | null; code?: string; error?: string };
  saveTestNote(): Promise<Record<string, unknown>>;
  verifyLastSaveStatus(): Promise<Record<string, unknown>>;
  resolveAndExportSessionFact(opts?: { memoryId?: string | null; turnId?: number | null }): Promise<Record<string, unknown>>;
  exportRecentOrSelectedToVault(opts?: { memoryId?: string | null }): Promise<Record<string, unknown>>;
  getHostStatusSummary(): {
    ok: boolean;
    desktopMemoryAvailable: boolean;
    storageAvailable: boolean;
    rememberEnabled: boolean;
    storageMode: string;
    vaultConnected: boolean;
    vaultLabel: string | null;
    vaultStatus: string;
    privateSession: boolean;
    pendingSyncCount: number;
    totalCount: number;
    mirroredCount: number;
    lastWriteStatus: string | null;
    message: string;
    geminiNote: string;
  };
  connectVault(vaultPath: string, opts?: { confirmedDisclosure?: boolean }): {
    ok: boolean;
    switchedRoot?: boolean;
    vaultLabel?: string;
    vaultPathDisplay?: string;
    disclosure?: string;
    exportedCount?: number;
    code?: string;
    error?: string;
    state?: MemoryPublicState;
  };
  disconnectVault(): { ok: boolean; notesDeleted?: boolean; localDataNote?: string; error?: string; state?: MemoryPublicState };
  cleanupLocalVaultCache(): { ok: boolean; clearedQueue?: number; clearedConflicts?: number; unlinkedRows?: number; error?: string; state?: MemoryPublicState };
  startVaultWatcher(): boolean;
  stopVaultWatcher(): void;
  syncNow(): Promise<Record<string, unknown>>;
  exportItemToVault(memoryId: string, opts?: { previewOnly?: boolean }): Promise<Record<string, unknown>>;
  resolveConflict(conflictId: string, choice: 'keep_naina' | 'keep_obsidian'): Promise<Record<string, unknown>>;
  getNotePathForOpen(memoryId: string): { ok: boolean; fullPath?: string; relPath?: string; vaultLabel?: string | null; error?: string };
  addOrUpdateFromUi(input: {
    id?: string | null;
    category: string;
    normalizedKey: string;
    displayValue: string;
    expectedRevision?: number | null;
    dueDate?: string | null;
    completed?: boolean | null;
  }): Promise<{ ok: boolean; action?: string; item?: MemoryItem | null; code?: string; error?: string; diskConfirmed?: boolean; cloudSyncStatus?: string; pendingSync?: boolean }>;
  deleteFromUi(
    id: string,
    expectedRevision?: number | null
  ): Promise<{ ok: boolean; deletedId?: string; code?: string; error?: string; disclosure?: string }>;
  clearAllFromUi(): Promise<{ ok: boolean; clearedCount?: number; code?: string; error?: string; disclosure?: string }>;
  undoLastSave(undoToken?: string | null): Promise<Record<string, unknown>>;
  generateDailySummary(dayKeyOverride?: string | null): Promise<Record<string, unknown>>;
  handleTypedMemoryCommand(text: string): Promise<Record<string, unknown>>;
  answerConversationQueryAsync(queryText: string): Promise<Record<string, unknown>>;
  retrieveRelevantAsync(queryText: string, options?: Record<string, unknown>): Promise<Record<string, unknown>>;
  retriever?: {
    setEmbeddingProvider?: (p: unknown) => void;
    getRetrievalStatus?: () => Record<string, unknown>;
  };
  getHealthSnapshot?: () => Record<string, unknown>;
  previewRepair?: () => Record<string, unknown>;
  listImportableManagedNotes(): { ok: boolean; notes: Array<{ relPath: string; title: string; category: string; preview: string }> };
  importSelectedManagedNotes(relPaths?: string[]): Promise<{ ok: boolean; importedCount: number; errors?: string[] }>;
  buildPersonalizationPromptContext(opts?: Record<string, unknown>): Record<string, unknown>;
  getStudyProactiveCandidate(): {
    id: string;
    memoryId: string;
    category: string;
    text: string;
    detail: string;
  } | null;
}
