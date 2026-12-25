export type MemoryCategory = 'profile' | 'preferences' | 'study' | 'projects' | 'routines';

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  normalizedKey: string;
  displayValue: string;
  protection: string;
  source: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  decryptError?: boolean;
  error?: string;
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
  }): { ok: boolean; error: string | null; state: MemoryPublicState };
  listMemoriesForUi(): { ok: boolean; items: MemoryItem[]; error?: string | null };
  addOrUpdateFromUi(input: {
    id?: string | null;
    category: string;
    normalizedKey: string;
    displayValue: string;
    expectedRevision?: number | null;
  }): { ok: boolean; action?: string; item?: MemoryItem | null; code?: string; error?: string };
  deleteFromUi(
    id: string,
    expectedRevision?: number | null
  ): { ok: boolean; deletedId?: string; code?: string; error?: string };
  clearAllFromUi(): { ok: boolean; clearedCount?: number; code?: string; error?: string };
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
  close(): void;
}

export class MemoryService implements MemoryServiceLike {
  constructor(options: { store: MemoryStore });
  getEpoch(): number;
  invalidateRuntimeState(reason?: string): { epoch: number; reason: string };
  isPrivateSession(): boolean;
  setPrivateSession(enabled: boolean): MemoryPublicState;
  getPublicState(): MemoryPublicState;
  updateConsentSettings(patch: {
    rememberEnabled?: boolean;
    shareWithGemini?: boolean;
    proactiveEnabled?: boolean;
  }): { ok: boolean; error: string | null; state: MemoryPublicState };
  listMemoriesForUi(): { ok: boolean; items: MemoryItem[]; error?: string | null };
  addOrUpdateFromUi(input: {
    id?: string | null;
    category: string;
    normalizedKey: string;
    displayValue: string;
    expectedRevision?: number | null;
  }): { ok: boolean; action?: string; item?: MemoryItem | null; code?: string; error?: string };
  deleteFromUi(
    id: string,
    expectedRevision?: number | null
  ): { ok: boolean; deletedId?: string; code?: string; error?: string };
  clearAllFromUi(): { ok: boolean; clearedCount?: number; code?: string; error?: string };
  getStudyProactiveCandidate(): {
    id: string;
    memoryId: string;
    category: string;
    text: string;
    detail: string;
  } | null;
}
