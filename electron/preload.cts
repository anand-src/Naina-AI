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
  SECRETS_GET_STATUS: 'naina-desktop:secrets-get-status',
  SECRETS_SET_KEY: 'naina-desktop:secrets-set-key',
  SECRETS_REMOVE_KEY: 'naina-desktop:secrets-remove-key',
  SECRETS_CHANGED: 'naina-desktop:secrets-changed',
  AVATAR_GET_CATALOG: 'naina-desktop:avatar-get-catalog',
  AVATAR_IMPORT_2D: 'naina-desktop:avatar-import-2d',
  AVATAR_IMPORT_3D: 'naina-desktop:avatar-import-3d',
  AVATAR_ACTIVATE: 'naina-desktop:avatar-activate',
  AVATAR_RENAME: 'naina-desktop:avatar-rename',
  AVATAR_REMOVE: 'naina-desktop:avatar-remove',
  AVATAR_RESTORE_DEFAULT: 'naina-desktop:avatar-restore-default',
  AVATAR_SAVE_THUMBNAIL: 'naina-desktop:avatar-save-thumbnail',
  AVATAR_READ_ASSET: 'naina-desktop:avatar-read-asset',
  AVATAR_CHANGED: 'naina-desktop:avatar-changed',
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
  memory: {
    getState: () => Promise<unknown>;
    updateSettings: (patch: {
      rememberEnabled?: boolean;
      shareWithGemini?: boolean;
      proactiveEnabled?: boolean;
    }) => Promise<unknown>;
    setPrivateSession: (enabled: boolean) => Promise<unknown>;
    listItems: () => Promise<unknown>;
    saveItem: (payload: {
      id?: string | null;
      category: string;
      normalizedKey: string;
      displayValue: string;
      expectedRevision?: number | null;
    }) => Promise<unknown>;
    deleteItem: (id: string, expectedRevision?: number | null) => Promise<unknown>;
    clearAll: () => Promise<unknown>;
    onChanged: (listener: (payload: unknown) => void) => () => void;
  };
  secrets: {
    getStatus: () => Promise<unknown>;
    setKey: (apiKey: string) => Promise<unknown>;
    removeKey: () => Promise<unknown>;
    onChanged: (listener: (status: unknown) => void) => () => void;
  };
  avatar: {
    getCatalog: () => Promise<unknown>;
    import2d: (name?: string) => Promise<unknown>;
    import3d: (name?: string) => Promise<unknown>;
    activate: (id: string) => Promise<unknown>;
    rename: (id: string, name: string) => Promise<unknown>;
    remove: (id: string) => Promise<unknown>;
    restoreDefault: () => Promise<unknown>;
    saveThumbnail: (id: string, thumbnailDataUrl: string) => Promise<unknown>;
    readAsset: (id: string, role: 'glb' | 'face' | 'hands' | 'room') => Promise<unknown>;
    onChanged: (listener: (catalog: unknown) => void) => () => void;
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
  avatar: {
    getCatalog: () => ipcRenderer.invoke(CHANNELS.AVATAR_GET_CATALOG),
    import2d: (name?: string) =>
      ipcRenderer.invoke(CHANNELS.AVATAR_IMPORT_2D, {
        name: typeof name === 'string' ? name : undefined,
      }),
    import3d: (name?: string) =>
      ipcRenderer.invoke(CHANNELS.AVATAR_IMPORT_3D, {
        name: typeof name === 'string' ? name : undefined,
      }),
    activate: (id: string) => {
      if (typeof id !== 'string' || !id) {
        return Promise.reject(new TypeError('id must be a non-empty string'));
      }
      return ipcRenderer.invoke(CHANNELS.AVATAR_ACTIVATE, { id });
    },
    rename: (id: string, name: string) => {
      if (typeof id !== 'string' || !id || typeof name !== 'string') {
        return Promise.reject(new TypeError('id and name must be strings'));
      }
      return ipcRenderer.invoke(CHANNELS.AVATAR_RENAME, { id, name });
    },
    remove: (id: string) => {
      if (typeof id !== 'string' || !id) {
        return Promise.reject(new TypeError('id must be a non-empty string'));
      }
      return ipcRenderer.invoke(CHANNELS.AVATAR_REMOVE, { id });
    },
    restoreDefault: () => ipcRenderer.invoke(CHANNELS.AVATAR_RESTORE_DEFAULT),
    saveThumbnail: (id: string, thumbnailDataUrl: string) => {
      if (typeof id !== 'string' || !id || typeof thumbnailDataUrl !== 'string') {
        return Promise.reject(new TypeError('id and thumbnailDataUrl must be strings'));
      }
      return ipcRenderer.invoke(CHANNELS.AVATAR_SAVE_THUMBNAIL, { id, thumbnailDataUrl });
    },
    readAsset: (id: string, role: 'glb' | 'face' | 'hands' | 'room') => {
      if (typeof id !== 'string' || !id || typeof role !== 'string') {
        return Promise.reject(new TypeError('id and role must be valid'));
      }
      return ipcRenderer.invoke(CHANNELS.AVATAR_READ_ASSET, { id, role });
    },
    onChanged: (listener: (catalog: unknown) => void) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event: IpcRendererEvent, catalog: unknown) => {
        listener(catalog);
      };
      ipcRenderer.on(CHANNELS.AVATAR_CHANGED, handler);
      return () => {
        ipcRenderer.removeListener(CHANNELS.AVATAR_CHANGED, handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('nainaDesktop', api);
