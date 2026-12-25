import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  session,
  Tray,
  type IpcMainInvokeEvent,
  type Rectangle,
} from 'electron';
import {
  MemoryService,
  MemoryStore,
  resolveDesktopMemoryDbPath,
} from '../server/memory/index.mjs';
import { AvatarLibraryStore } from './avatarLibrary.js';
import { registerDesktopMediaHandlers } from './mediaPermissions.js';
import { DesktopSecretStore, type SecretStatus } from './secretStore.js';
import {
  NAINA_DESKTOP_CHANNELS,
  type AvatarCatalogState,
  type DesktopStatusSnapshot,
} from './types.js';
import { DesktopWorkerSupervisor, type SupervisorSnapshot } from './workerSupervisor.js';

const __filename = fileURLToPath(import.meta.url);
const distElectronDir = path.dirname(__filename);
const rootDir = path.resolve(distElectronDir, '..');
const resourcesDir = process.resourcesPath || rootDir;

const customUserData = (process.env.NAINA_DESKTOP_USER_DATA_DIR || '').trim();
if (customUserData) {
  app.setPath('userData', path.resolve(customUserData));
}

const SINGLE_INSTANCE_LOCK = app.requestSingleInstanceLock();
if (!SINGLE_INSTANCE_LOCK) {
  app.quit();
  process.exit(0);
}

const NORMAL_SIZE = { width: 1200, height: 800, minWidth: 360, minHeight: 490 };
const COMPACT_SIZE = { width: 380, height: 540, minWidth: 340, minHeight: 490 };

const devUrl = (process.env.NAINA_DESKTOP_DEV_URL || '').trim() || null;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let supervisor: DesktopWorkerSupervisor | null = null;
let memoryStore: MemoryStore | null = null;
let memoryService: MemoryService | null = null;
let secretStore: DesktopSecretStore | null = null;
let avatarLibrary: AvatarLibraryStore | null = null;
let disposeMediaHandlers: (() => void) | null = null;

let compactMode = false;
let alwaysOnTop = false;
let hiddenToTray = false;
let normalBounds: Rectangle | null = null;
let rendererCrashCount = 0;
let isShuttingDown = false;
let shutdownPromise: Promise<void> | null = null;

function originOf(urlValue: string | undefined): string {
  if (!urlValue) return '';
  try {
    return new URL(urlValue).origin;
  } catch {
    return '';
  }
}

function getExpectedOrigins(): Set<string> {
  const origins = new Set<string>();
  const port = supervisor?.getSnapshot().relayPort;
  if (port && port > 0) {
    origins.add(`http://127.0.0.1:${port}`);
    origins.add(`http://localhost:${port}`);
  }
  if (devUrl) {
    const devOrigin = originOf(devUrl);
    if (devOrigin) origins.add(devOrigin);
  }
  return origins;
}

function clampBoundsToWorkArea(bounds: Rectangle): Rectangle {
  const display = screen.getDisplayMatching(bounds);
  const wa = display.workArea;
  const width = Math.min(bounds.width, wa.width);
  const height = Math.min(bounds.height, wa.height);
  const x = Math.max(wa.x, Math.min(bounds.x, wa.x + wa.width - width));
  const y = Math.max(wa.y, Math.min(bounds.y, wa.y + wa.height - height));
  return { x, y, width, height };
}

function centeredWorkAreaBounds(width: number, height: number): Rectangle {
  const wa = screen.getPrimaryDisplay().workArea;
  const w = Math.min(width, wa.width);
  const h = Math.min(height, wa.height);
  return {
    x: wa.x + Math.round((wa.width - w) / 2),
    y: wa.y + Math.round((wa.height - h) / 2),
    width: w,
    height: h,
  };
}

function buildDesktopStatus(): DesktopStatusSnapshot {
  const sup: SupervisorSnapshot = supervisor?.getSnapshot() ?? {
    relayState: 'stopped',
    relayPort: 8787,
    hasConflict: false,
    conflictMessage: null,
    buildMissing: false,
    errorMessage: null,
    agent: { status: 'offline', message: 'Not started' },
  };
  return {
    isDesktop: true,
    compact: compactMode,
    alwaysOnTop,
    hiddenToTray,
    relayState: sup.relayState,
    relayPort: sup.relayPort,
    hasConflict: sup.hasConflict,
    conflictMessage: sup.conflictMessage,
    buildMissing: sup.buildMissing,
    errorMessage: sup.errorMessage,
    agent: sup.agent,
    rendererCrashCount,
  };
}

function broadcastStatus(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.STATUS_CHANGED, buildDesktopStatus());
  } catch {
    // Ignore when webContents is closing
  }
}

function restoreFromTray(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  hiddenToTray = false;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  tray?.setToolTip('Naina AI — Voice Assistant');
  broadcastStatus();
}

function applyCompactMode(nextCompact: boolean): DesktopStatusSnapshot {
  if (!mainWindow || mainWindow.isDestroyed()) return buildDesktopStatus();
  if (nextCompact === compactMode) return buildDesktopStatus();

  const currentBounds = mainWindow.getBounds();
  if (nextCompact) {
    normalBounds = { ...currentBounds };
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    mainWindow.setMinimumSize(COMPACT_SIZE.minWidth, COMPACT_SIZE.minHeight);
    const displayWa = screen.getDisplayMatching(currentBounds).workArea;
    const width = Math.min(COMPACT_SIZE.width, displayWa.width);
    const height = Math.min(COMPACT_SIZE.height, displayWa.height);
    const x = displayWa.x + displayWa.width - width - 24;
    const y = displayWa.y + displayWa.height - height - 24;
    mainWindow.setBounds(clampBoundsToWorkArea({ x, y, width, height }), false);
    compactMode = true;
  } else {
    mainWindow.setMinimumSize(NORMAL_SIZE.minWidth, NORMAL_SIZE.minHeight);
    const target = normalBounds ?? centeredWorkAreaBounds(NORMAL_SIZE.width, NORMAL_SIZE.height);
    mainWindow.setBounds(clampBoundsToWorkArea(target), false);
    compactMode = false;
  }

  if (alwaysOnTop) {
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
  broadcastStatus();
  return buildDesktopStatus();
}

function applyAlwaysOnTop(nextValue: boolean): DesktopStatusSnapshot {
  alwaysOnTop = nextValue;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (nextValue) {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    } else {
      mainWindow.setAlwaysOnTop(false);
    }
    alwaysOnTop = mainWindow.isAlwaysOnTop();
  }
  broadcastStatus();
  return buildDesktopStatus();
}

function hideToTrayWithRevocation(): DesktopStatusSnapshot {
  supervisor?.triggerEmergencyStop();
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.REVOKE_SESSION, {
        reason: 'hide_to_tray',
      });
    } catch {
      // Ignore
    }
    hiddenToTray = true;
    mainWindow.hide();
  }
  tray?.setToolTip('Naina AI — Paused in tray (PC Control OFF)');
  broadcastStatus();
  return buildDesktopStatus();
}

function loadAppOrFallback(snap: SupervisorSnapshot): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (snap.relayState === 'ready' || snap.relayState === 'degraded_voice_only') {
    const targetUrl = devUrl || `http://127.0.0.1:${snap.relayPort}/`;
    void mainWindow.loadURL(targetUrl);
    return;
  }
  void mainWindow.loadFile(path.join(distElectronDir, 'startup-error.html'));
}

function isStartupFallbackUrl(urlValue: string | undefined): boolean {
  if (!urlValue) return false;
  return urlValue.startsWith('file://') && urlValue.toLowerCase().includes('startup-error.html');
}

function isAuthorizedIpcEvent(event: IpcMainInvokeEvent, allowStartupPage = false): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (event.sender.id !== mainWindow.webContents.id) return false;
  const frameUrl = event.senderFrame?.url;
  if (!frameUrl) return false;
  if (allowStartupPage && isStartupFallbackUrl(frameUrl)) return true;
  return getExpectedOrigins().has(originOf(frameUrl));
}

function installNetworkSecurity(): void {
  const defaultSession = session.defaultSession;

  defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const reqHeaders = { ...details.requestHeaders };
    const snap = supervisor?.getSnapshot();
    const token = supervisor?.getDesktopSessionToken();
    const port = snap?.relayPort;
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      details.webContentsId === mainWindow.webContents.id &&
      token &&
      port &&
      (details.url.startsWith(`http://127.0.0.1:${port}/`) ||
        details.url.startsWith(`ws://127.0.0.1:${port}/`) ||
        details.url.startsWith(`http://localhost:${port}/`) ||
        details.url.startsWith(`ws://localhost:${port}/`))
    ) {
      reqHeaders['x-naina-desktop-session'] = token;
    }
    callback({ requestHeaders: reqHeaders });
  });

  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const snap = supervisor?.getSnapshot();
    const port = snap?.relayPort || 8787;
    const isLoopbackHtml =
      details.resourceType === 'mainFrame' &&
      getExpectedOrigins().has(originOf(details.url));

    if (!isLoopbackHtml) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const devConnect = devUrl ? ` ${originOf(devUrl)} ${originOf(devUrl).replace(/^http/, 'ws')}` : '';
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      `connect-src 'self' blob: http://127.0.0.1:${port} ws://127.0.0.1:${port} http://localhost:${port} ws://localhost:${port}${devConnect}`,
      "worker-src 'self' blob:",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join('; ');

    const responseHeaders = { ...(details.responseHeaders || {}) };
    responseHeaders['Content-Security-Policy'] = [csp];
    callback({ responseHeaders });
  });
}

function createAppIcon() {
  const candidates = [
    path.join(distElectronDir, 'naina-icon.png'),
    path.join(resourcesDir, 'naina-icon.png'),
    path.join(rootDir, 'build', 'icon.png'),
    path.join(rootDir, 'public', 'naina.png'),
  ];
  for (const p of candidates) {
    if (!p) continue;
    const img = nativeImage.createFromPath(p);
    if (!img.isEmpty()) {
      return img.resize({ width: 32, height: 32 });
    }
  }
  return nativeImage.createEmpty();
}

function setupTray(): void {
  if (tray) return;
  const icon = createAppIcon();
  tray = new Tray(icon);
  tray.setToolTip('Naina AI — Voice Assistant');
  const menu = Menu.buildFromTemplate([
    {
      label: 'Restore Naina',
      click: () => restoreFromTray(),
    },
    {
      label: 'Emergency stop',
      click: () => {
        supervisor?.triggerEmergencyStop();
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.REVOKE_SESSION, {
              reason: 'tray_emergency_stop',
            });
          } catch {
            // Ignore
          }
        }
        broadcastStatus();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Naina',
      click: () => {
        void shutdownAndQuit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => restoreFromTray());
  tray.on('double-click', () => restoreFromTray());
}

async function shutdownAndQuit(exitCode = 0): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  isShuttingDown = true;
  shutdownPromise = (async () => {
    try {
      supervisor?.triggerEmergencyStop();
    } catch {
      // Ignore
    }

    if (disposeMediaHandlers) {
      try {
        disposeMediaHandlers();
      } catch {
        // Ignore
      }
      disposeMediaHandlers = null;
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.REVOKE_SESSION, {
          reason: 'app_quit',
        });
      } catch {
        // Ignore
      }
      try {
        mainWindow.destroy();
      } catch {
        // Ignore
      }
    }
    mainWindow = null;

    if (tray) {
      try {
        tray.destroy();
      } catch {
        // Ignore
      }
      tray = null;
    }

    if (supervisor) {
      try {
        await supervisor.stop();
      } catch {
        // Ignore
      }
    }

    if (memoryStore) {
      try {
        memoryStore.close();
      } catch {
        // Ignore
      }
      memoryStore = null;
    }
    memoryService = null;

    app.exit(exitCode);
  })();
  return shutdownPromise;
}

function emitSecretsChanged(status: SecretStatus): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.SECRETS_CHANGED, status);
  } catch {
    // Ignore
  }
}

function emitAvatarChanged(catalog: AvatarCatalogState): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.AVATAR_CHANGED, catalog);
  } catch {
    // Ignore
  }
}

function registerIpcHandlers(ipcMain: Electron.IpcMain): void {
  ipcMain.handle(NAINA_DESKTOP_CHANNELS.GET_STATUS, (event) => {
    if (!isAuthorizedIpcEvent(event, true)) {
      throw new Error('Unauthorized desktop status request');
    }
    return buildDesktopStatus();
  });

  ipcMain.handle(
    NAINA_DESKTOP_CHANNELS.SET_COMPACT,
    (event, payload: { compact?: unknown }) => {
      if (!isAuthorizedIpcEvent(event)) {
        throw new Error('Unauthorized desktop compact request');
      }
      if (!payload || typeof payload.compact !== 'boolean') {
        throw new TypeError('compact must be a boolean');
      }
      return applyCompactMode(payload.compact);
    }
  );

  ipcMain.handle(
    NAINA_DESKTOP_CHANNELS.SET_ALWAYS_ON_TOP,
    (event, payload: { alwaysOnTop?: unknown }) => {
      if (!isAuthorizedIpcEvent(event)) {
        throw new Error('Unauthorized desktop topmost request');
      }
      if (!payload || typeof payload.alwaysOnTop !== 'boolean') {
        throw new TypeError('alwaysOnTop must be a boolean');
      }
      return applyAlwaysOnTop(payload.alwaysOnTop);
    }
  );

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.HIDE_TO_TRAY, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized desktop hide request');
    }
    return hideToTrayWithRevocation();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.EMERGENCY_STOP, (event) => {
    if (!isAuthorizedIpcEvent(event, true)) {
      throw new Error('Unauthorized desktop emergency stop request');
    }
    const cancelled = supervisor?.triggerEmergencyStop() ?? [];
    broadcastStatus();
    return { ok: true, cancelledCount: cancelled.length };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.RETRY_STARTUP, async (event) => {
    if (!isAuthorizedIpcEvent(event, true)) {
      throw new Error('Unauthorized desktop retry request');
    }
    if (!supervisor) return buildDesktopStatus();
    const snap = await supervisor.start();
    broadcastStatus();
    loadAppOrFallback(snap);
    return buildDesktopStatus();
  });

  const emitMemoryChanged = (reason: string) => {
    supervisor?.notifyMemoryChanged(reason);
    if (!mainWindow || mainWindow.isDestroyed() || !memoryService) return;
    try {
      mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.MEMORY_CHANGED, {
        reason,
        state: memoryService.getPublicState(),
      });
    } catch {
      // Ignore closed window
    }
  };

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_GET_STATE, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory status request');
    }
    if (!memoryService) {
      return { ok: false, error: 'Memory service unavailable.' };
    }
    return { ok: true, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_UPDATE_SETTINGS, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory settings request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid memory settings payload');
    }
    const raw = payload as Record<string, unknown>;
    const patch: {
      rememberEnabled?: boolean;
      shareWithGemini?: boolean;
      proactiveEnabled?: boolean;
    } = {};
    if (raw.rememberEnabled !== undefined) {
      if (typeof raw.rememberEnabled !== 'boolean') throw new TypeError('rememberEnabled must be boolean');
      patch.rememberEnabled = raw.rememberEnabled;
    }
    if (raw.shareWithGemini !== undefined) {
      if (typeof raw.shareWithGemini !== 'boolean') throw new TypeError('shareWithGemini must be boolean');
      patch.shareWithGemini = raw.shareWithGemini;
    }
    if (raw.proactiveEnabled !== undefined) {
      if (typeof raw.proactiveEnabled !== 'boolean') throw new TypeError('proactiveEnabled must be boolean');
      patch.proactiveEnabled = raw.proactiveEnabled;
    }
    const res = memoryService.updateConsentSettings(patch);
    emitMemoryChanged('settings_updated');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SET_PRIVATE_SESSION, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized private session request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid private session payload');
    }
    const enabled = (payload as Record<string, unknown>).enabled;
    if (typeof enabled !== 'boolean') {
      throw new TypeError('enabled must be boolean');
    }
    const state = memoryService.setPrivateSession(enabled);
    emitMemoryChanged('private_session_toggled');
    return { ok: true, state };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_LIST, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory list request');
    }
    if (!memoryService) {
      return { ok: false, items: [], error: 'Memory service unavailable.' };
    }
    return memoryService.listMemoriesForUi();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SAVE_ITEM, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory save request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid memory item payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.category !== 'string' || typeof raw.normalizedKey !== 'string' || typeof raw.displayValue !== 'string') {
      throw new TypeError('category, normalizedKey, and displayValue must be strings');
    }
    if (raw.id !== undefined && raw.id !== null && typeof raw.id !== 'string') {
      throw new TypeError('id must be a string or null');
    }
    if (raw.expectedRevision !== undefined && raw.expectedRevision !== null && typeof raw.expectedRevision !== 'number') {
      throw new TypeError('expectedRevision must be a number or null');
    }
    const res = memoryService.addOrUpdateFromUi({
      id: (raw.id as string | null) ?? null,
      category: raw.category,
      normalizedKey: raw.normalizedKey,
      displayValue: raw.displayValue,
      expectedRevision: (raw.expectedRevision as number | null) ?? null,
    });
    if (res.ok) emitMemoryChanged('item_saved');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_DELETE_ITEM, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory delete request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid delete payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !raw.id) {
      throw new TypeError('id must be a non-empty string');
    }
    if (raw.expectedRevision !== undefined && raw.expectedRevision !== null && typeof raw.expectedRevision !== 'number') {
      throw new TypeError('expectedRevision must be a number or null');
    }
    const res = memoryService.deleteFromUi(raw.id, (raw.expectedRevision as number | null) ?? null);
    if (res.ok) emitMemoryChanged('item_deleted');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_CLEAR_ALL, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory clear request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid clear payload');
    }
    if ((payload as Record<string, unknown>).confirm !== true) {
      return { ok: false, error: 'Explicit confirmation required to clear all memories.' };
    }
    const res = memoryService.clearAllFromUi();
    if (res.ok) emitMemoryChanged('cleared_all');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SECRETS_GET_STATUS, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized secret status request');
    }
    return (
      secretStore?.getStatus() ?? {
        available: false,
        hasSavedKey: false,
        source: 'none',
        updatedAt: null,
        protectionLabel: 'OS encryption unavailable',
      }
    );
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SECRETS_SET_KEY, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized secret save request');
    }
    if (!secretStore || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid secret payload');
    }
    const rawKey = (payload as Record<string, unknown>).apiKey;
    if (typeof rawKey !== 'string') {
      throw new TypeError('apiKey must be a string');
    }
    const res = secretStore.saveKey(rawKey);
    if (res.ok) emitSecretsChanged(res.status);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SECRETS_REMOVE_KEY, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized secret remove request');
    }
    if (!secretStore) {
      return {
        ok: false,
        status: {
          available: false,
          hasSavedKey: false,
          source: 'none',
          updatedAt: null,
          protectionLabel: 'OS encryption unavailable',
        },
      };
    }
    const res = secretStore.removeKey();
    emitSecretsChanged(res.status);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_GET_CATALOG, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized avatar catalog request');
    }
    return (
      avatarLibrary?.getCatalog() ?? {
        activeId: 'voiceorb',
        activeKind: 'voiceorb',
        items: [],
        fallbackReason: null,
      }
    );
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_IMPORT_2D, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized 2D avatar import request');
    }
    if (!avatarLibrary || !mainWindow || mainWindow.isDestroyed()) {
      throw new Error('Avatar library unavailable');
    }
    const name =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).name === 'string'
        ? ((payload as Record<string, unknown>).name as string)
        : undefined;
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Import 2D Naina Character (select naina.png, naina-hands.png, naina-room.png)',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PNG Images', extensions: ['png'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true, catalog: avatarLibrary.getCatalog() };
    }
    const res = avatarLibrary.import2dSet(picked.filePaths, { name, activate: true });
    if (res.ok) emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_IMPORT_3D, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized 3D avatar import request');
    }
    if (!avatarLibrary || !mainWindow || mainWindow.isDestroyed()) {
      throw new Error('Avatar library unavailable');
    }
    const name =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).name === 'string'
        ? ((payload as Record<string, unknown>).name as string)
        : undefined;
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Import 3D GLB Character (.glb)',
      properties: ['openFile'],
      filters: [{ name: '3D GLB Model', extensions: ['glb'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true, catalog: avatarLibrary.getCatalog() };
    }
    const res = avatarLibrary.import3dGlb(picked.filePaths[0], { name, activate: true });
    if (res.ok) emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_ACTIVATE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized avatar activation request');
    }
    if (!avatarLibrary || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid avatar activation payload');
    }
    const id = (payload as Record<string, unknown>).id;
    if (typeof id !== 'string' || !id) {
      throw new TypeError('id must be a non-empty string');
    }
    const res = avatarLibrary.activate(id);
    emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_RENAME, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized avatar rename request');
    }
    if (!avatarLibrary || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid avatar rename payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.id !== 'string' || typeof raw.name !== 'string') {
      throw new TypeError('id and name must be strings');
    }
    const res = avatarLibrary.rename(raw.id, raw.name);
    if (res.ok) emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_REMOVE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized avatar remove request');
    }
    if (!avatarLibrary || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid avatar remove payload');
    }
    const id = (payload as Record<string, unknown>).id;
    if (typeof id !== 'string' || !id) {
      throw new TypeError('id must be a non-empty string');
    }
    const res = avatarLibrary.remove(id);
    emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_RESTORE_DEFAULT, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized avatar restore request');
    }
    if (!avatarLibrary) {
      throw new Error('Avatar library unavailable');
    }
    const res = avatarLibrary.restoreDefault();
    emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_SAVE_THUMBNAIL, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized thumbnail update request');
    }
    if (!avatarLibrary || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid thumbnail payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.id !== 'string' || typeof raw.thumbnailDataUrl !== 'string') {
      throw new TypeError('id and thumbnailDataUrl must be strings');
    }
    const res = avatarLibrary.saveThumbnail(raw.id, raw.thumbnailDataUrl);
    if (res.ok) emitAvatarChanged(res.catalog);
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.AVATAR_READ_ASSET, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized avatar asset read request');
    }
    if (!avatarLibrary || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid avatar asset payload');
    }
    const raw = payload as Record<string, unknown>;
    const id = raw.id;
    const role = raw.role;
    if (
      typeof id !== 'string' ||
      !id ||
      (role !== 'glb' && role !== 'face' && role !== 'hands' && role !== 'room')
    ) {
      throw new TypeError('Invalid id or asset role');
    }
    return avatarLibrary.readAssetBytes(id, role);
  });
}

app.on('second-instance', () => {
  restoreFromTray();
});

app.on('before-quit', (event) => {
  if (!isShuttingDown) {
    event.preventDefault();
    void shutdownAndQuit();
  }
});

app.on('window-all-closed', () => {
  if (!isShuttingDown) {
    void shutdownAndQuit();
  }
});

async function bootstrap(): Promise<void> {
  await app.whenReady();

  try {
    const dbPath = resolveDesktopMemoryDbPath({
      userDataDir: app.getPath('userData'),
      projectRoot: rootDir,
    });
    memoryStore = new MemoryStore({ dbPath, safeStorage });
    memoryStore.init();
    memoryService = new MemoryService({ store: memoryStore });
  } catch (err) {
    // Keep desktop voice & PC controls running even if local SQLite memory fails to initialize.
    console.warn('[naina-desktop] Memory store initialization failed gracefully:', err instanceof Error ? err.message : String(err));
    if (memoryStore) {
      try {
        memoryStore.close();
      } catch {
        // Ignore
      }
    }
    memoryStore = null;
    memoryService = null;
  }

  const { ipcMain } = await import('electron');
  secretStore = new DesktopSecretStore({
    userDataDir: app.getPath('userData'),
    safeStorage,
  });
  avatarLibrary = new AvatarLibraryStore({
    userDataDir: app.getPath('userData'),
    thumbnailMaker: (pngPath: string) => {
      try {
        const img = nativeImage.createFromPath(pngPath);
        if (img.isEmpty()) return null;
        return img.resize({ width: 160, height: 160, quality: 'good' }).toDataURL();
      } catch {
        return null;
      }
    },
  });
  registerIpcHandlers(ipcMain);

  const overrideExe = (process.env.NAINA_DESKTOP_AGENT_EXE || '').trim();
  const bundledExe = path.join(resourcesDir, 'agent', 'naina-agent.exe');
  const agentExeOption = overrideExe
    ? overrideExe
    : app.isPackaged || fs.existsSync(bundledExe)
      ? bundledExe
      : undefined;

  supervisor = new DesktopWorkerSupervisor({
    rootDir,
    devUrl,
    memoryService,
    getEnvApiKey: () => secretStore?.getEffectiveKey() || '',
    agentOptions: agentExeOption ? { agentExecutable: agentExeOption } : undefined,
  });

  installNetworkSecurity();
  disposeMediaHandlers = registerDesktopMediaHandlers({
    session: session.defaultSession,
    distElectronDir,
    getMainWindow: () => mainWindow,
    getExpectedOrigins,
  });

  const initialBounds = centeredWorkAreaBounds(NORMAL_SIZE.width, NORMAL_SIZE.height);
  mainWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: NORMAL_SIZE.minWidth,
    minHeight: NORMAL_SIZE.minHeight,
    title: 'Naina — Voice Assistant',
    backgroundColor: '#10101d',
    icon: createAppIcon(),
    autoHideMenuBar: true,
    show: process.env.NAINA_DESKTOP_START_HIDDEN !== '1',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      preload: path.join(distElectronDir, 'preload.cjs'),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isStartupFallbackUrl(targetUrl)) return;
    if (getExpectedOrigins().has(originOf(targetUrl))) return;
    event.preventDefault();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    supervisor?.triggerEmergencyStop();
    rendererCrashCount += 1;
    if (rendererCrashCount <= 2 && mainWindow && !mainWindow.isDestroyed()) {
      const snap = supervisor?.getSnapshot();
      if (snap) {
        loadAppOrFallback(snap);
      }
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadFile(path.join(distElectronDir, 'startup-error.html'));
    }
    if (details.reason === 'oom') {
      broadcastStatus();
    }
  });

  mainWindow.on('close', (event) => {
    if (isShuttingDown) return;
    event.preventDefault();
    void shutdownAndQuit();
  });

  setupTray();

  supervisor.subscribe(() => {
    broadcastStatus();
  });

  const snap = await supervisor.start();
  loadAppOrFallback(snap);
}

bootstrap().catch((err) => {
  console.error('[naina-desktop] Fatal bootstrap error:', err);
  void shutdownAndQuit(1);
});
