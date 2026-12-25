export type DesktopRelayState =
  | 'starting'
  | 'ready'
  | 'degraded_voice_only'
  | 'port_conflict'
  | 'missing_build'
  | 'error'
  | 'stopped';

export interface DesktopStatus {
  isDesktop: boolean;
  compact: boolean;
  alwaysOnTop: boolean;
  hiddenToTray: boolean;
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
  memory?: {
    getState: () => Promise<{ ok: boolean; state?: import('../types').MemoryPublicState; error?: string }>;
    updateSettings: (patch: {
      rememberEnabled?: boolean;
      shareWithGemini?: boolean;
      proactiveEnabled?: boolean;
    }) => Promise<{ ok: boolean; state?: import('../types').MemoryPublicState; error?: string | null }>;
    setPrivateSession: (enabled: boolean) => Promise<{ ok: boolean; state?: import('../types').MemoryPublicState }>;
    listItems: () => Promise<{ ok: boolean; items: import('../types').MemoryItemSummary[]; error?: string | null }>;
    saveItem: (payload: {
      id?: string | null;
      category: string;
      normalizedKey: string;
      displayValue: string;
      expectedRevision?: number | null;
    }) => Promise<{
      ok: boolean;
      action?: string;
      item?: import('../types').MemoryItemSummary | null;
      state?: import('../types').MemoryPublicState;
      code?: string;
      error?: string;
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
    }>;
    clearAll: () => Promise<{
      ok: boolean;
      clearedCount?: number;
      state?: import('../types').MemoryPublicState;
      code?: string;
      error?: string;
    }>;
    onChanged: (listener: (payload: { reason?: string; state?: import('../types').MemoryPublicState }) => void) => () => void;
  };
  secrets?: {
    getStatus: () => Promise<import('../../electron/types').DesktopSecretStatus>;
    setKey: (apiKey: string) => Promise<{ ok: boolean; error?: string; status: import('../../electron/types').DesktopSecretStatus }>;
    removeKey: () => Promise<{ ok: boolean; status: import('../../electron/types').DesktopSecretStatus }>;
    onChanged: (listener: (status: import('../../electron/types').DesktopSecretStatus) => void) => () => void;
  };
  avatar?: {
    getCatalog: () => Promise<import('../../electron/types').AvatarCatalogState>;
    import2d: (name?: string) => Promise<{ ok: boolean; canceled?: boolean; error?: string; item?: import('../../electron/types').AvatarLibraryItem; catalog: import('../../electron/types').AvatarCatalogState }>;
    import3d: (name?: string) => Promise<{ ok: boolean; canceled?: boolean; error?: string; item?: import('../../electron/types').AvatarLibraryItem; catalog: import('../../electron/types').AvatarCatalogState }>;
    activate: (id: string) => Promise<{ ok: boolean; error?: string; catalog: import('../../electron/types').AvatarCatalogState }>;
    rename: (id: string, name: string) => Promise<{ ok: boolean; error?: string; catalog: import('../../electron/types').AvatarCatalogState }>;
    remove: (id: string) => Promise<{ ok: boolean; error?: string; catalog: import('../../electron/types').AvatarCatalogState }>;
    restoreDefault: () => Promise<{ ok: boolean; catalog: import('../../electron/types').AvatarCatalogState }>;
    saveThumbnail: (id: string, thumbnailDataUrl: string) => Promise<{ ok: boolean; catalog: import('../../electron/types').AvatarCatalogState }>;
    readAsset: (
      id: string,
      role: import('../../electron/types').AvatarAssetRole
    ) => Promise<{ ok: boolean; error?: string; mimeType?: string; bytes?: Uint8Array }>;
    onChanged: (listener: (catalog: import('../../electron/types').AvatarCatalogState) => void) => () => void;
  };
}

declare global {
  interface Window {
    nainaDesktop?: RawDesktopApi;
  }
}

export const BROWSER_FALLBACK_STATUS: DesktopStatus = {
  isDesktop: false,
  compact: false,
  alwaysOnTop: false,
  hiddenToTray: false,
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

  hasDesktopMemory(): boolean {
    const api = getRawDesktopApi();
    return Boolean(api?.memory);
  },

  hasDesktopSecrets(): boolean {
    const api = getRawDesktopApi();
    return Boolean(api?.secrets);
  },

  hasDesktopAvatars(): boolean {
    const api = getRawDesktopApi();
    return Boolean(api?.avatar);
  },

  avatar: {
    async getCatalog(): Promise<import('../../electron/types').AvatarCatalogState> {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          activeId: 'voiceorb',
          activeKind: 'voiceorb',
          items: [],
          fallbackReason: null,
        };
      }
      return api.avatar.getCatalog();
    },
    async import2d(name?: string) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          error: 'Desktop app required for local character import.',
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.import2d(name);
    },
    async import3d(name?: string) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          error: 'Desktop app required for local character import.',
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.import3d(name);
    },
    async activate(id: string) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          error: 'Desktop app required.',
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.activate(id);
    },
    async rename(id: string, name: string) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          error: 'Desktop app required.',
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.rename(id, name);
    },
    async remove(id: string) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          error: 'Desktop app required.',
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.remove(id);
    },
    async restoreDefault() {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.restoreDefault();
    },
    async saveThumbnail(id: string, thumbnailDataUrl: string) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return {
          ok: false,
          catalog: { activeId: 'voiceorb', activeKind: 'voiceorb' as const, items: [], fallbackReason: null },
        };
      }
      return api.avatar.saveThumbnail(id, thumbnailDataUrl);
    },
    async readAsset(id: string, role: import('../../electron/types').AvatarAssetRole) {
      const api = getRawDesktopApi();
      if (!api?.avatar) {
        return { ok: false, error: 'Desktop app required.' };
      }
      return api.avatar.readAsset(id, role);
    },
    onChanged(listener: (catalog: import('../../electron/types').AvatarCatalogState) => void): () => void {
      const api = getRawDesktopApi();
      if (!api?.avatar) return () => {};
      return api.avatar.onChanged(listener);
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
      proactiveEnabled?: boolean;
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
      if (!api?.memory) return { ok: false, items: [], error: 'Desktop app required for local memory.' };
      return api.memory.listItems();
    },
    async saveItem(payload: {
      id?: string | null;
      category: string;
      normalizedKey: string;
      displayValue: string;
      expectedRevision?: number | null;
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
    onChanged(
      listener: (payload: { reason?: string; state?: import('../types').MemoryPublicState }) => void
    ): () => void {
      const api = getRawDesktopApi();
      if (!api?.memory) return () => {};
      return api.memory.onChanged(listener);
    },
  },
};
