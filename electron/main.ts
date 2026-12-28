import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
  type IpcMainInvokeEvent,
  type Rectangle,
} from 'electron';
import {
  benchmarkSemanticRetrieval,
  MemoryService,
  MemoryStore,
  resolveDesktopMemoryDbPath,
} from '../server/memory/index.mjs';
import { ConversationService } from '../server/conversations/index.mjs';
import { McpClientManager } from '../server/mcp/index.mjs';
import { SkillDispatcher } from '../server/skills/index.mjs';
import {
  DEFAULT_FLOATING_CONFIG,
  FLOATING_MIN_SIZE,
  FLOATING_SIZE_PRESETS,
  FloatingConfigStore,
  clampBoundsToDisplay,
  computeCornerBounds,
  maybeSnapBoundsToCorner,
  resolveFloatingBounds,
  sanitizeFloatingConfig,
  type DisplayInfo,
  type FloatingCorner,
  type FloatingPersistedConfig,
  type FloatingSizePreset,
  type WindowPresentationMode,
} from './floatingState.js';
import { registerDesktopMediaHandlers } from './mediaPermissions.js';
import { LocalSpeechService } from './localTts.js';
import { DesktopSecretStore, type SecretStatus } from './secretStore.js';
import {
  NAINA_DESKTOP_CHANNELS,
  type DesktopStatusSnapshot,
} from './types.js';
import { DesktopWorkerSupervisor, type SupervisorSnapshot } from './workerSupervisor.js';

const __filename = fileURLToPath(import.meta.url);
const distElectronDir = path.dirname(__filename);
const rootDir = path.resolve(distElectronDir, '..');
const resourcesDir = process.resourcesPath || rootDir;
const standaloneProfile = app.isPackaged && app.getName() === 'Naina Standalone Offline';
const lightweightProfile = app.isPackaged && app.getName() === 'Naina AI Lightweight';
const personalOnlineProfile = app.isPackaged && app.getName() === 'Naina Personal Online';
const onlineDistProfile = app.isPackaged && app.getName() === 'Naina AI Online';
const onlineFirstProfile =
  personalOnlineProfile ||
  onlineDistProfile ||
  process.env.NAINA_ONLINE_ONLY === '1' ||
  (!standaloneProfile &&
    !lightweightProfile &&
    !fs.existsSync(path.join(resourcesDir, 'local-ai', 'llama-server.exe')) &&
    process.env.NAINA_ENABLE_LOCAL_LLM !== '1');
const friendDistributionProfile = standaloneProfile || lightweightProfile || onlineDistProfile;

const customUserData = (process.env.NAINA_DESKTOP_USER_DATA_DIR || '').trim();
if (customUserData) {
  app.setPath('userData', path.resolve(customUserData));
} else if (standaloneProfile) {
  app.setPath('userData', path.join(app.getPath('appData'), 'naina-standalone-offline'));
} else if (lightweightProfile) {
  app.setPath('userData', path.join(app.getPath('appData'), 'naina-lightweight'));
} else if (onlineDistProfile) {
  app.setPath('userData', path.join(app.getPath('appData'), 'naina-online'));
} else if (personalOnlineProfile) {
  app.setPath('userData', path.join(app.getPath('appData'), 'naina-voice'));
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
let conversationService: ConversationService | null = null;
let mcpClientManager: McpClientManager | null = null;
let skillDispatcher: SkillDispatcher | null = null;
let pendingVaultPathForConnect: string | null = null;
let pendingVaultCandidatesById = new Map<string, { vaultPath: string; vaultLabel: string; relHint?: string; isNested?: boolean; disclosure: string }>();
let secretStore: DesktopSecretStore | null = null;
let openRouterSecretStore: DesktopSecretStore | null = null;
let disposeMediaHandlers: (() => void) | null = null;
let disposeWakeSub: (() => void) | null = null;
let wakeTrayLabel = '';

let compactMode = false;
let windowMode: WindowPresentationMode = 'full';
let alwaysOnTop = false;
let fullAlwaysOnTop = false;
let hiddenToTray = false;
let hiddenFloating = false;
let hiddenReason: string | null = null;
let approvalPending = false;
let hoverInteractive = false;
let screenShareActive = false;
let transparencySupported = true;
let floatingStore: FloatingConfigStore | null = null;
let floatingConfig: FloatingPersistedConfig = { ...DEFAULT_FLOATING_CONFIG, positionsByDisplay: {} };
let floatingBoundsTimer: ReturnType<typeof setTimeout> | null = null;
let normalBounds: Rectangle | null = null;
let rendererCrashCount = 0;
let activeFileScope: { rootHandle: string; grantId: string; label: string } | null = null;

function revokeActiveFileScopeSync(): void {
  supervisor?.cancelP10Op();
  const prev = activeFileScope;
  activeFileScope = null;
  if (prev && supervisor) {
    void supervisor.executeP10Tool('p10_revoke_root', { root_handle: prev.rootHandle }).catch(() => {});
  }
  if (supervisor) {
    void supervisor.executeP11Tool('p11_disconnect_all', {}).catch(() => {});
  }
}
let isShuttingDown = false;
let shutdownPromise: Promise<void> | null = null;
let isApplyingWindowBounds = false;

function toDisplayInfo(d: Electron.Display): DisplayInfo {
  return {
    id: d.id,
    scaleFactor: d.scaleFactor || 1,
    workArea: { ...d.workArea },
    bounds: { ...d.bounds },
  };
}

function getAllDisplays(): { displays: DisplayInfo[]; primary: DisplayInfo } {
  const all = screen.getAllDisplays().map(toDisplayInfo);
  const primary = toDisplayInfo(screen.getPrimaryDisplay());
  return { displays: all.length > 0 ? all : [primary], primary };
}

function currentDisplayId(): number | null {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  try {
    return screen.getDisplayMatching(mainWindow.getBounds()).id;
  } catch {
    return null;
  }
}

function isClickThroughActive(): boolean {
  return (
    windowMode === 'floating' &&
    floatingConfig.clickThrough &&
    !approvalPending &&
    !hoverInteractive &&
    !hiddenFloating &&
    !hiddenToTray
  );
}

function syncClickThrough(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (isClickThroughActive()) {
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
    } else {
      mainWindow.setIgnoreMouseEvents(false);
    }
  } catch {
    // Ignore on unsupported surface
  }
}

function applyEffectiveTopmost(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const shouldPin = windowMode === 'floating' ? floatingConfig.alwaysOnTop : alwaysOnTop;
  if (shouldPin) {
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  } else {
    mainWindow.setAlwaysOnTop(false);
  }
}

function refreshTrayTooltipAndMenu(): void {
  if (!tray) return;
  if (hiddenFloating && hiddenReason === 'fullscreen') {
    tray.setToolTip('Naina AI — Hidden (full-screen app active)');
  } else if (hiddenFloating) {
    tray.setToolTip('Naina AI — Floating hidden (click to show)');
  } else if (hiddenToTray) {
    tray.setToolTip(
      wakeTrayLabel
        ? `Naina AI — ${wakeTrayLabel} (PC Control OFF)`
        : 'Naina AI — In tray (PC Control OFF)'
    );
  } else if (isClickThroughActive()) {
    tray.setToolTip('Naina AI — Floating (click-through ON · click tray to exit)');
  } else if (windowMode === 'floating') {
    tray.setToolTip(
      wakeTrayLabel
        ? `Naina AI — Floating · ${wakeTrayLabel}`
        : 'Naina AI — Floating companion'
    );
  } else {
    tray.setToolTip(wakeTrayLabel ? `Naina AI — ${wakeTrayLabel}` : 'Naina AI — Voice Assistant');
  }
  const menu = buildTrayMenu();
  tray.setContextMenu(menu);
}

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
    floating: windowMode === 'floating',
    windowMode,
    alwaysOnTop: windowMode === 'floating' ? floatingConfig.alwaysOnTop : alwaysOnTop,
    hiddenToTray,
    isMaximized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()),
    floatingState: {
      sizePreset: floatingConfig.sizePreset,
      corner: floatingConfig.corner,
      alwaysOnTop: floatingConfig.alwaysOnTop,
      opaqueFallback: floatingConfig.opaqueFallback,
      clickThrough: floatingConfig.clickThrough,
      clickThroughActive: isClickThroughActive(),
      showSpeechBubble: floatingConfig.showSpeechBubble,
      hideOnFullscreen: floatingConfig.hideOnFullscreen,
      hiddenFloating,
      hiddenReason,
      activeDisplayId: currentDisplayId(),
      transparencySupported,
    },
    relayState: sup.relayState,
    relayPort: sup.relayPort,
    hasConflict: sup.hasConflict,
    conflictMessage: sup.conflictMessage,
    buildMissing: sup.buildMissing,
    errorMessage: sup.errorMessage,
    agent: sup.agent,
    desktopControl: supervisor?.getDesktopControlState?.() ?? {
      pcControlEnabled: false,
      persistentEnabled: true,
      emergencyStopLatched: false,
      statusLabel: sup.agent.status === 'starting' ? 'Connecting' : 'Agent unavailable',
    },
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
  hiddenFloating = false;
  hiddenReason = null;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  syncClickThrough();
  refreshTrayTooltipAndMenu();
  broadcastStatus();
}

function setFloatingHidden(hidden: boolean, reason: string | null = null): DesktopStatusSnapshot {
  if (!mainWindow || mainWindow.isDestroyed()) return buildDesktopStatus();
  // Never silently conceal active screen capture
  if (hidden && reason === 'fullscreen' && screenShareActive) {
    return buildDesktopStatus();
  }
  hiddenFloating = hidden;
  hiddenReason = hidden ? (reason || 'user') : null;
  if (hidden) {
    mainWindow.hide();
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    if (!isClickThroughActive()) mainWindow.focus();
  }
  syncClickThrough();
  refreshTrayTooltipAndMenu();
  broadcastStatus();
  return buildDesktopStatus();
}

function applyFloatingMode(
  enableFloating: boolean,
  options?: { corner?: FloatingCorner; sizePreset?: FloatingSizePreset }
): DesktopStatusSnapshot {
  if (!mainWindow || mainWindow.isDestroyed()) return buildDesktopStatus();
  const wasMode = windowMode;
  if (enableFloating) {
    if (wasMode === 'full') {
      normalBounds = { ...mainWindow.getBounds() };
      fullAlwaysOnTop = alwaysOnTop;
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    if (options?.corner) floatingConfig.corner = options.corner;
    if (options?.sizePreset && options.sizePreset in FLOATING_SIZE_PRESETS) {
      floatingConfig.sizePreset = options.sizePreset;
    }
    const { displays, primary } = getAllDisplays();
    const matched = toDisplayInfo(screen.getDisplayMatching(mainWindow.getBounds()));
    const target =
      options?.corner || options?.sizePreset
        ? computeCornerBounds(floatingConfig.corner, floatingConfig.sizePreset, matched)
        : resolveFloatingBounds(floatingConfig, displays, primary, matched.id);

    isApplyingWindowBounds = true;
    try {
      mainWindow.setMinimumSize(FLOATING_MIN_SIZE.width, FLOATING_MIN_SIZE.height);
      mainWindow.setMaximumSize(520, 680);
      mainWindow.setBounds(
        { x: target.x, y: target.y, width: target.width, height: target.height },
        false
      );
    } finally {
      isApplyingWindowBounds = false;
    }
    windowMode = 'floating';
    compactMode = false;
    hiddenFloating = false;
    hiddenReason = null;
    hiddenToTray = false;
    floatingConfig.positionsByDisplay[String(target.displayId)] = target;
    floatingStore?.save(floatingConfig);
    if (!mainWindow.isVisible()) mainWindow.show();
    applyEffectiveTopmost();
    syncClickThrough();
  } else {
    isApplyingWindowBounds = true;
    try {
      mainWindow.setMaximumSize(0, 0);
      mainWindow.setMinimumSize(NORMAL_SIZE.minWidth, NORMAL_SIZE.minHeight);
      const target = normalBounds ?? centeredWorkAreaBounds(NORMAL_SIZE.width, NORMAL_SIZE.height);
      mainWindow.setBounds(clampBoundsToWorkArea(target), false);
    } finally {
      isApplyingWindowBounds = false;
    }
    windowMode = 'full';
    compactMode = false;
    hiddenFloating = false;
    hiddenReason = null;
    hiddenToTray = false;
    hoverInteractive = false;
    alwaysOnTop = fullAlwaysOnTop;
    if (!mainWindow.isVisible()) mainWindow.show();
    applyEffectiveTopmost();
    syncClickThrough();
  }
  refreshTrayTooltipAndMenu();
  broadcastStatus();
  return buildDesktopStatus();
}

function snapFloatingCorner(corner: FloatingCorner): DesktopStatusSnapshot {
  if (!mainWindow || mainWindow.isDestroyed()) return buildDesktopStatus();
  floatingConfig.corner = corner;
  if (windowMode === 'floating') {
    const matched = toDisplayInfo(screen.getDisplayMatching(mainWindow.getBounds()));
    const target = computeCornerBounds(corner, floatingConfig.sizePreset, matched);
    isApplyingWindowBounds = true;
    try {
      mainWindow.setBounds(
        { x: target.x, y: target.y, width: target.width, height: target.height },
        false
      );
    } finally {
      isApplyingWindowBounds = false;
    }
    floatingConfig.positionsByDisplay[String(target.displayId)] = target;
  }
  floatingStore?.save(floatingConfig);
  refreshTrayTooltipAndMenu();
  broadcastStatus();
  return buildDesktopStatus();
}

function setFloatingSizePreset(sizePreset: FloatingSizePreset): DesktopStatusSnapshot {
  if (!mainWindow || mainWindow.isDestroyed()) return buildDesktopStatus();
  floatingConfig.sizePreset = sizePreset;
  if (windowMode === 'floating') {
    const matched = toDisplayInfo(screen.getDisplayMatching(mainWindow.getBounds()));
    const target = computeCornerBounds(floatingConfig.corner, sizePreset, matched);
    isApplyingWindowBounds = true;
    try {
      mainWindow.setBounds(
        { x: target.x, y: target.y, width: target.width, height: target.height },
        false
      );
    } finally {
      isApplyingWindowBounds = false;
    }
    floatingConfig.positionsByDisplay[String(target.displayId)] = target;
  }
  floatingStore?.save(floatingConfig);
  refreshTrayTooltipAndMenu();
  broadcastStatus();
  return buildDesktopStatus();
}

function schedulePersistFloatingBounds(snapCorner = false): void {
  if (windowMode !== 'floating' || isApplyingWindowBounds || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (floatingBoundsTimer) clearTimeout(floatingBoundsTimer);
  floatingBoundsTimer = setTimeout(() => {
    floatingBoundsTimer = null;
    if (windowMode !== 'floating' || !mainWindow || mainWindow.isDestroyed()) return;
    const raw = mainWindow.getBounds();
    const matched = toDisplayInfo(screen.getDisplayMatching(raw));
    const result = snapCorner
      ? maybeSnapBoundsToCorner(raw, matched)
      : { bounds: clampBoundsToDisplay(raw, matched), snappedCorner: null };
    if (result.snappedCorner) {
      floatingConfig.corner = result.snappedCorner;
      isApplyingWindowBounds = true;
      try {
        mainWindow.setBounds(
          {
            x: result.bounds.x,
            y: result.bounds.y,
            width: result.bounds.width,
            height: result.bounds.height,
          },
          false
        );
      } finally {
        isApplyingWindowBounds = false;
      }
    }
    floatingConfig.positionsByDisplay[String(matched.id)] = result.bounds;
    floatingStore?.save(floatingConfig);
  }, 180);
}

function recoverFloatingBoundsOnDisplayChange(): void {
  if (windowMode !== 'floating' || !mainWindow || mainWindow.isDestroyed()) return;
  const { displays, primary } = getAllDisplays();
  const raw = mainWindow.getBounds();
  const onValidDisplay = displays.find(
    (d) =>
      raw.x + raw.width > d.workArea.x + 24 &&
      raw.x < d.workArea.x + d.workArea.width - 24 &&
      raw.y + raw.height > d.workArea.y + 24 &&
      raw.y < d.workArea.y + d.workArea.height - 24
  );
  const target = onValidDisplay
    ? clampBoundsToDisplay(raw, onValidDisplay)
    : resolveFloatingBounds(floatingConfig, displays, primary, primary.id);
  isApplyingWindowBounds = true;
  try {
    mainWindow.setBounds(
      { x: target.x, y: target.y, width: target.width, height: target.height },
      false
    );
  } finally {
    isApplyingWindowBounds = false;
  }
  floatingConfig.positionsByDisplay[String(target.displayId)] = target;
  floatingStore?.save(floatingConfig);
  broadcastStatus();
}

function applyCompactMode(nextCompact: boolean): DesktopStatusSnapshot {
  if (!mainWindow || mainWindow.isDestroyed()) return buildDesktopStatus();
  if (nextCompact && windowMode === 'floating') {
    windowMode = 'compact';
    compactMode = true;
    hoverInteractive = false;
    syncClickThrough();
  }
  if (nextCompact === compactMode && windowMode !== 'floating') return buildDesktopStatus();

  const currentBounds = mainWindow.getBounds();
  if (nextCompact) {
    if (windowMode === 'full') {
      normalBounds = { ...currentBounds };
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    isApplyingWindowBounds = true;
    try {
      mainWindow.setMaximumSize(0, 0);
      mainWindow.setMinimumSize(COMPACT_SIZE.minWidth, COMPACT_SIZE.minHeight);
      const displayWa = screen.getDisplayMatching(currentBounds).workArea;
      const width = Math.min(COMPACT_SIZE.width, displayWa.width);
      const height = Math.min(COMPACT_SIZE.height, displayWa.height);
      const x = displayWa.x + displayWa.width - width - 24;
      const y = displayWa.y + displayWa.height - height - 24;
      mainWindow.setBounds(clampBoundsToWorkArea({ x, y, width, height }), false);
    } finally {
      isApplyingWindowBounds = false;
    }
    compactMode = true;
    windowMode = 'compact';
  } else {
    isApplyingWindowBounds = true;
    try {
      mainWindow.setMaximumSize(0, 0);
      mainWindow.setMinimumSize(NORMAL_SIZE.minWidth, NORMAL_SIZE.minHeight);
      const target = normalBounds ?? centeredWorkAreaBounds(NORMAL_SIZE.width, NORMAL_SIZE.height);
      mainWindow.setBounds(clampBoundsToWorkArea(target), false);
    } finally {
      isApplyingWindowBounds = false;
    }
    compactMode = false;
    windowMode = 'full';
  }

  hoverInteractive = false;
  syncClickThrough();
  applyEffectiveTopmost();
  refreshTrayTooltipAndMenu();
  broadcastStatus();
  return buildDesktopStatus();
}

function applyAlwaysOnTop(nextValue: boolean): DesktopStatusSnapshot {
  if (windowMode === 'floating') {
    floatingConfig.alwaysOnTop = nextValue;
    floatingStore?.save(floatingConfig);
  } else {
    alwaysOnTop = nextValue;
    fullAlwaysOnTop = nextValue;
  }
  applyEffectiveTopmost();
  if (mainWindow && !mainWindow.isDestroyed()) {
    const actual = mainWindow.isAlwaysOnTop();
    if (windowMode === 'floating') floatingConfig.alwaysOnTop = actual;
    else alwaysOnTop = actual;
  }
  refreshTrayTooltipAndMenu();
  broadcastStatus();
  return buildDesktopStatus();
}

function hideToTrayWithRevocation(): DesktopStatusSnapshot {
  supervisor?.triggerEmergencyStop();
  revokeActiveFileScopeSync();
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
  tray?.setToolTip(
    wakeTrayLabel
      ? `Naina AI — ${wakeTrayLabel} (PC Control OFF)`
      : 'Naina AI — In tray (PC Control OFF)'
  );
  broadcastStatus();
  return buildDesktopStatus();
}

function loadAppOrFallback(snap: SupervisorSnapshot): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (
    snap.relayState === 'ready' ||
    snap.relayState === 'degraded_voice_only' ||
    (snap.relayState === 'starting' && snap.relayPort > 0 && !snap.buildMissing && !snap.hasConflict)
  ) {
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

function emitWakeForceStop(reason: string): void {
  void supervisor?.disableWake(true);
  wakeTrayLabel = '';
  tray?.setToolTip('Naina AI — Mic OFF (PC Control OFF)');
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.WAKE_FORCE_STOP, { reason });
  } catch {
    // Ignore
  }
}

function buildTrayMenu(): Electron.Menu {
  return Menu.buildFromTemplate([
    {
      label: windowMode === 'floating' ? 'Return to full Naina' : 'Restore Naina',
      click: () => {
        if (windowMode === 'floating') {
          applyFloatingMode(false);
        } else {
          restoreFromTray();
        }
      },
    },
    {
      label: windowMode === 'floating' ? 'Exit floating mode' : 'Float Naina on top',
      click: () => applyFloatingMode(windowMode !== 'floating'),
    },
    ...(windowMode === 'floating'
      ? [
          {
            label: hiddenFloating ? 'Show floating Naina' : 'Hide floating Naina',
            click: () => setFloatingHidden(!hiddenFloating, 'tray'),
          },
          {
            label: 'Click-through mode (let clicks pass)',
            type: 'checkbox' as const,
            checked: floatingConfig.clickThrough,
            click: () => {
              floatingConfig.clickThrough = !floatingConfig.clickThrough;
              hoverInteractive = false;
              floatingStore?.save(floatingConfig);
              syncClickThrough();
              refreshTrayTooltipAndMenu();
              broadcastStatus();
            },
          },
          {
            label: 'Disable click-through',
            enabled: floatingConfig.clickThrough,
            click: () => {
              floatingConfig.clickThrough = false;
              hoverInteractive = false;
              floatingStore?.save(floatingConfig);
              syncClickThrough();
              refreshTrayTooltipAndMenu();
              broadcastStatus();
            },
          },
          {
            label: 'Snap corner',
            submenu: [
              { label: 'Top left', click: () => snapFloatingCorner('top-left') },
              { label: 'Top right', click: () => snapFloatingCorner('top-right') },
              { label: 'Bottom left', click: () => snapFloatingCorner('bottom-left') },
              { label: 'Bottom right', click: () => snapFloatingCorner('bottom-right') },
            ],
          },
          {
            label: 'Floating size',
            submenu: [
              {
                label: 'Small',
                type: 'radio' as const,
                checked: floatingConfig.sizePreset === 'small',
                click: () => setFloatingSizePreset('small'),
              },
              {
                label: 'Medium',
                type: 'radio' as const,
                checked: floatingConfig.sizePreset === 'medium',
                click: () => setFloatingSizePreset('medium'),
              },
              {
                label: 'Large',
                type: 'radio' as const,
                checked: floatingConfig.sizePreset === 'large',
                click: () => setFloatingSizePreset('large'),
              },
            ],
          },
        ]
      : []),
    { type: 'separator' },
    {
      label: supervisor?.getDesktopControlState?.().pcControlEnabled
        ? 'Pause PC controls'
        : 'Resume PC controls',
      click: () => {
        if (!supervisor) return;
        const cur = supervisor.getDesktopControlState();
        const nextEnabled = !cur.pcControlEnabled;
        supervisor.setDesktopControlState(nextEnabled, cur.emergencyStopLatched && nextEnabled);
        refreshTrayTooltipAndMenu();
        broadcastStatus();
      },
    },
    {
      label: 'Stop listening completely',
      click: () => {
        emitWakeForceStop('tray_stop_listening');
        broadcastStatus();
      },
    },
    {
      label: 'Emergency stop',
      click: () => {
        floatingConfig.clickThrough = false;
        approvalPending = false;
        hoverInteractive = false;
        syncClickThrough();
        emitWakeForceStop('tray_emergency_stop');
        revokeActiveFileScopeSync();
        supervisor?.triggerEmergencyStop();
  revokeActiveFileScopeSync();
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.REVOKE_SESSION, {
              reason: 'tray_emergency_stop',
            });
          } catch {
            // Ignore
          }
        }
        refreshTrayTooltipAndMenu();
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
}

function setupTray(): void {
  if (tray) return;
  const icon = createAppIcon();
  tray = new Tray(icon);
  refreshTrayTooltipAndMenu();
  tray.on('click', () => restoreFromTray());
  tray.on('double-click', () => restoreFromTray());
}

async function shutdownAndQuit(exitCode = 0): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  isShuttingDown = true;
  shutdownPromise = (async () => {
    try {
      supervisor?.triggerEmergencyStop();
  revokeActiveFileScopeSync();
    } catch {
      // Ignore
    }

    if (floatingBoundsTimer) {
      clearTimeout(floatingBoundsTimer);
      floatingBoundsTimer = null;
    }

    if (disposeWakeSub) {
      try {
        disposeWakeSub();
      } catch {
        // Ignore
      }
      disposeWakeSub = null;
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

    if (skillDispatcher) {
      try {
        skillDispatcher.cancelSession('typed');
      } catch {
        // Ignore
      }
      skillDispatcher = null;
    }
    if (mcpClientManager) {
      try {
        await mcpClientManager.dispose();
      } catch {
        // Ignore
      }
      mcpClientManager = null;
    }
    if (memoryService) {
      try {
        memoryService.stopVaultWatcher();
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
    floatingConfig.clickThrough = false;
    hoverInteractive = false;
    syncClickThrough();
    emitWakeForceStop('emergency_stop');
    revokeActiveFileScopeSync();
    localTts.stop('emergency_stop');
    const cancelled = supervisor?.triggerEmergencyStop() ?? [];
    refreshTrayTooltipAndMenu();
    broadcastStatus();
    return { ok: true, cancelledCount: cancelled.length };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.WINDOW_CONTROL, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event, true)) {
      throw new Error('Unauthorized window control request');
    }
    if (!mainWindow || mainWindow.isDestroyed() || !payload || typeof payload !== 'object') {
      return buildDesktopStatus();
    }
    const action = (payload as Record<string, unknown>).action;
    if (action === 'minimize') {
      mainWindow.minimize();
    } else if (action === 'toggle_maximize') {
      if (windowMode === 'full') {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
      }
    } else if (action === 'close') {
      mainWindow.close();
    } else {
      throw new TypeError('Invalid window action');
    }
    broadcastStatus();
    return buildDesktopStatus();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SET_FLOATING, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized floating mode request');
    }
    if (!payload || typeof payload !== 'object') {
      throw new TypeError('floating payload required');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.floating !== 'boolean') {
      throw new TypeError('floating must be boolean');
    }
    const corner =
      raw.corner === 'top-left' ||
      raw.corner === 'top-right' ||
      raw.corner === 'bottom-left' ||
      raw.corner === 'bottom-right'
        ? raw.corner
        : undefined;
    const sizePreset =
      raw.sizePreset === 'small' || raw.sizePreset === 'medium' || raw.sizePreset === 'large'
        ? raw.sizePreset
        : undefined;
    return applyFloatingMode(raw.floating, { corner, sizePreset });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.UPDATE_FLOATING_OPTIONS, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized floating options request');
    }
    if (!payload || typeof payload !== 'object') {
      throw new TypeError('floating options object required');
    }
    const raw = payload as Record<string, unknown>;
    const merged = sanitizeFloatingConfig({ ...floatingConfig, ...raw });
    merged.positionsByDisplay = floatingConfig.positionsByDisplay;
    const sizeChanged = merged.sizePreset !== floatingConfig.sizePreset;
    const cornerChanged = merged.corner !== floatingConfig.corner;
    floatingConfig = merged;
    if (approvalPending) {
      hoverInteractive = false;
    }
    floatingStore?.save(floatingConfig);
    if (windowMode === 'floating' && (sizeChanged || cornerChanged)) {
      snapFloatingCorner(floatingConfig.corner);
    } else {
      applyEffectiveTopmost();
      syncClickThrough();
      refreshTrayTooltipAndMenu();
      broadcastStatus();
    }
    return buildDesktopStatus();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SNAP_FLOATING_CORNER, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized snap corner request');
    }
    const corner = (payload as Record<string, unknown> | null)?.corner;
    if (
      corner !== 'top-left' &&
      corner !== 'top-right' &&
      corner !== 'bottom-left' &&
      corner !== 'bottom-right'
    ) {
      throw new TypeError('Invalid floating corner');
    }
    return snapFloatingCorner(corner);
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SET_FLOATING_SIZE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized floating size request');
    }
    const sizePreset = (payload as Record<string, unknown> | null)?.sizePreset;
    if (sizePreset !== 'small' && sizePreset !== 'medium' && sizePreset !== 'large') {
      throw new TypeError('Invalid floating size preset');
    }
    return setFloatingSizePreset(sizePreset);
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SET_FLOATING_HIDDEN, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized floating hide request');
    }
    const raw = (payload || {}) as Record<string, unknown>;
    return setFloatingHidden(Boolean(raw.hidden), typeof raw.reason === 'string' ? raw.reason : null);
  });

  ipcMain.on(NAINA_DESKTOP_CHANNELS.SET_FLOATING_HOVER, (event, payload: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      return;
    }
    const frameUrl = event.senderFrame?.url;
    if (!frameUrl || !getExpectedOrigins().has(originOf(frameUrl))) return;
    hoverInteractive = Boolean((payload as Record<string, unknown> | null)?.interactive);
    syncClickThrough();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SET_APPROVAL_PENDING, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized approval pending sync');
    }
    const pending = Boolean((payload as Record<string, unknown> | null)?.pending);
    approvalPending = pending;
    if (pending) {
      hoverInteractive = false;
      // Never allow click-through or hidden floating window during a permission approval dialog
      if (hiddenFloating) {
        setFloatingHidden(false, null);
      }
      if (windowMode === 'floating' || windowMode === 'compact') {
        applyFloatingMode(false);
      } else {
        syncClickThrough();
        refreshTrayTooltipAndMenu();
        broadcastStatus();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    } else {
      syncClickThrough();
      refreshTrayTooltipAndMenu();
      broadcastStatus();
    }
    return buildDesktopStatus();
  });

  ipcMain.on(NAINA_DESKTOP_CHANNELS.SET_SCREEN_SHARE_ACTIVE, (event, payload: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      return;
    }
    const frameUrl = event.senderFrame?.url;
    if (!frameUrl || !getExpectedOrigins().has(originOf(frameUrl))) return;
    screenShareActive = Boolean((payload as Record<string, unknown> | null)?.active);
    if (screenShareActive && hiddenFloating && hiddenReason === 'fullscreen') {
      setFloatingHidden(false, null);
    }
  });

  const revokeActiveFileScope = async () => {
    supervisor?.cancelP10Op();
    const prev = activeFileScope;
    activeFileScope = null;
    if (prev && supervisor) {
      try {
        await supervisor.executeP10Tool('p10_revoke_root', { root_handle: prev.rootHandle });
      } catch {
        // Ignore teardown errors
      }
    }
  };

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.FILES_PICK_ROOT, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized folder picker request');
    }
    if (!mainWindow || mainWindow.isDestroyed() || !supervisor) {
      return { ok: false, cancelled: true };
    }
    const pick = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose folder to authorize for Naina Files & Tools',
      properties: ['openDirectory'],
    });
    if (pick.canceled || !pick.filePaths[0]) {
      return { ok: false, cancelled: true };
    }
    // Revoke any previous grant BEFORE issuing the replacement root
    await revokeActiveFileScope();
    const res = await supervisor.executeP10Tool('p10_authorize_root', { path: pick.filePaths[0] });
    if (res.ok && typeof res.root_handle === 'string' && typeof res.grant_id === 'string') {
      activeFileScope = {
        rootHandle: res.root_handle,
        grantId: res.grant_id,
        label: String(res.label || 'Authorized folder'),
      };
    }
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.FILES_CANCEL_OP, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized Phase 10 cancel request');
    }
    const reqId =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).requestId === 'string'
        ? String((payload as Record<string, unknown>).requestId)
        : undefined;
    return { ok: true, ...(supervisor?.cancelP10Op(reqId) ?? { cancelled: 0 }) };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.FILES_RUN_TOOL, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized Phase 10 tool request');
    }
    if (!supervisor || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid Phase 10 payload');
    }
    const raw = payload as Record<string, unknown>;
    const tool = raw.tool;
    const args =
      raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args)
        ? { ...(raw.args as Record<string, unknown>) }
        : {};
    const requestId = typeof raw.requestId === 'string' && raw.requestId ? raw.requestId : undefined;
    if (typeof tool !== 'string' || !tool.startsWith('p10_')) {
      throw new Error('Disallowed tool name');
    }
    // Never allow arbitrary renderer-supplied filesystem paths through p10_authorize_root!
    if (tool === 'p10_authorize_root') {
      throw new Error('New folder roots must be chosen through the native picker.');
    }

    // Revoke, OCR capability probe & local pasted-text clipboard checks work even when PC Control is OFF
    if (tool === 'p10_revoke_root') {
      await revokeActiveFileScope();
      return { ok: true, revoked: true };
    }
    if (tool === 'p10_ocr_status' || tool === 'p10_clipboard_action') {
      return supervisor.executeP10Tool(tool, args, { requestId });
    }

    // Enforce authoritative desktop & live-session PC Control state at the trusted boundary
    const desktopCtrl = supervisor.getDesktopControlState();
    const pcState = supervisor.getPcControlState();
    if (!desktopCtrl.pcControlEnabled || (pcState.activeSessions > 0 && !pcState.anyEnabled)) {
      return {
        ok: false,
        status: 'pc_control_disabled',
        error: desktopCtrl.emergencyStopLatched
          ? 'Emergency Stop is latched. Resume PC Controls in Privacy & Safety or Tray first.'
          : 'PC Controls are paused. Resume PC Controls in Privacy & Safety or Tray first.',
      };
    }

    // Validate active native-picker folder scope & bind authoritative grant_id
    const suppliedHandle = typeof args.root_handle === 'string' ? args.root_handle : '';
    if (!activeFileScope || !suppliedHandle || suppliedHandle !== activeFileScope.rootHandle) {
      return {
        ok: false,
        status: 'scope_not_authorized',
        error: 'Folder scope is not authorized or has been revoked. Please pick a folder first.',
      };
    }
    args.root_handle = activeFileScope.rootHandle;
    args.grant_id = activeFileScope.grantId;

    return supervisor.executeP10Tool(tool, args, { requestId });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.DESKTOP_GET_CONTROL_STATE, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized desktop control query');
    }
    return {
      ok: true,
      ...(supervisor?.getDesktopControlState?.() ?? {
        pcControlEnabled: false,
        persistentEnabled: true,
        emergencyStopLatched: false,
        statusLabel: 'Agent unavailable',
      }),
    };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.DESKTOP_SET_CONTROL_STATE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized desktop control mutation');
    }
    const raw = (payload || {}) as Record<string, unknown>;
    const enabled = Boolean(raw.enabled);
    const explicitResume = Boolean(raw.explicitResume);
    const next = supervisor?.setDesktopControlState?.(enabled, explicitResume);
    refreshTrayTooltipAndMenu();
    broadcastStatus();
    return { ok: true, ...(next || {}) };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.BROWSER_RUN_TOOL, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized Phase 11 browser tool request');
    }
    if (!supervisor || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid Phase 11 payload');
    }
    const raw = payload as Record<string, unknown>;
    const tool = raw.tool;
    const args =
      raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args)
        ? { ...(raw.args as Record<string, unknown>) }
        : {};
    const requestId = typeof raw.requestId === 'string' && raw.requestId ? raw.requestId : undefined;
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
      'browser_fill_form_fields',
      'browser_extension_status',
      'browser_extension_register',
      'browser_extension_unregister',
      'browser_extension_open_folder',
      'disconnect_browser_bridge',
      'p14_save_research_to_obsidian',
      'p14_list_saved_research',
    ]);
    if (typeof tool !== 'string' || (!tool.startsWith('p11_') && !ALLOWED_P14_UI_TOOLS.has(tool))) {
      throw new Error('Disallowed browser tool name');
    }
    if (tool === 'browser_extension_open_folder') {
      const extDir = app.isPackaged
        ? path.join(resourcesDir, 'extension')
        : path.join(rootDir, 'extensions', 'naina-browser-bridge');
      if (!fs.existsSync(extDir)) {
        return { ok: false, error: `Extension folder not found: ${extDir}` };
      }
      const errMsg = await shell.openPath(extDir);
      return { ok: !errMsg, path: extDir, error: errMsg || null };
    }
    if (tool === 'p14_list_saved_research') {
      if (!memoryStore || !memoryStore.available) {
        return { ok: false, items: [], error: 'Memory store unavailable.' };
      }
      const items = (memoryStore as unknown as { searchResearchNotes?: (q: string) => unknown[] }).searchResearchNotes?.(
        typeof args.query === 'string' ? args.query : ''
      ) || [];
      return { ok: true, items };
    }
    if (tool === 'p14_save_research_to_obsidian') {
      if (!memoryService) {
        return { ok: false, error: 'Memory service unavailable.' };
      }
      const { BrowserContextManager } = await import('../server/browser/BrowserContextManager.mjs');
      const ctx = new BrowserContextManager();
      const saved = await ctx.saveResearchToObsidian({
        memoryService,
        title: typeof args.title === 'string' ? args.title : '',
        summary: typeof args.summary === 'string' ? args.summary : '',
        findings: Array.isArray(args.findings) ? args.findings.map(String) : [],
        sourceUrls: Array.isArray(args.sourceUrls) ? args.sourceUrls.map(String) : [],
        sourceTitles: Array.isArray(args.sourceTitles) ? args.sourceTitles.map(String) : [],
        relatedProject: typeof args.relatedProject === 'string' ? args.relatedProject : null,
        topicFolder: typeof args.topicFolder === 'string' ? args.topicFolder : 'Knowledge',
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        userNotes: typeof args.userNotes === 'string' ? args.userNotes : '',
        interpretation: typeof args.interpretation === 'string' ? args.interpretation : '',
      });
      if (saved.ok) emitMemoryChanged('web_research_saved');
      return saved;
    }
    // Bind Phase 10 root_handle & grant_id for report exports and authorized downloads
    if (tool === 'p11_export_report' || tool === 'browser_download_file') {
      if (!activeFileScope) {
        return {
          ok: false,
          status: 'scope_not_authorized',
          error: 'Pick a folder in Files & Tools before downloading or exporting.',
        };
      }
      args.root_handle = activeFileScope.rootHandle;
      args.grant_id = activeFileScope.grantId;
    }
    if (tool === 'p11_preview_download' && activeFileScope) {
      args.root_handle = activeFileScope.rootHandle;
    }
    return supervisor.executeP11Tool(tool, args, { requestId });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.BROWSER_OPEN_EXTERNAL, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized external link request');
    }
    const rawUrl =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).url === 'string'
        ? String((payload as Record<string, unknown>).url).trim()
        : '';
    if (!/^https?:\/\//i.test(rawUrl)) {
      return { ok: false, error: 'Only HTTP(S) URLs are allowed.' };
    }
    const { shell } = await import('electron');
    await shell.openExternal(rawUrl);
    return { ok: true, url: rawUrl };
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
    if (raw.localTtsEnabled !== undefined) {
      if (typeof raw.localTtsEnabled !== 'boolean') throw new TypeError('localTtsEnabled must be boolean');
      patch.localTtsEnabled = raw.localTtsEnabled;
    }
    if (raw.localTtsVoice !== undefined) {
      if (raw.localTtsVoice !== null && typeof raw.localTtsVoice !== 'string') {
        throw new TypeError('localTtsVoice must be string or null');
      }
      patch.localTtsVoice = raw.localTtsVoice === null ? null : raw.localTtsVoice.slice(0, 120);
    }
    if (raw.localTtsRate !== undefined) {
      if (typeof raw.localTtsRate !== 'number' || !Number.isFinite(raw.localTtsRate)) {
        throw new TypeError('localTtsRate must be a number');
      }
      patch.localTtsRate = raw.localTtsRate;
    }
    if (raw.localTtsVolume !== undefined) {
      if (typeof raw.localTtsVolume !== 'number' || !Number.isFinite(raw.localTtsVolume)) {
        throw new TypeError('localTtsVolume must be a number');
      }
      patch.localTtsVolume = raw.localTtsVolume;
    }
    if (raw.suggestMemoriesEnabled !== undefined) {
      if (typeof raw.suggestMemoriesEnabled !== 'boolean') throw new TypeError('suggestMemoriesEnabled must be boolean');
      patch.suggestMemoriesEnabled = raw.suggestMemoriesEnabled;
    }
    if (raw.memoryMode !== undefined) {
      if (raw.memoryMode !== 'manual' && raw.memoryMode !== 'suggest' && raw.memoryMode !== 'auto') {
        throw new TypeError('memoryMode must be manual, suggest, or auto');
      }
      patch.memoryMode = raw.memoryMode;
    }
    if (raw.dailySummariesEnabled !== undefined) {
      if (typeof raw.dailySummariesEnabled !== 'boolean') throw new TypeError('dailySummariesEnabled must be boolean');
      patch.dailySummariesEnabled = raw.dailySummariesEnabled;
    }
    if (raw.weeklySummariesEnabled !== undefined) {
      if (typeof raw.weeklySummariesEnabled !== 'boolean') throw new TypeError('weeklySummariesEnabled must be boolean');
      patch.weeklySummariesEnabled = raw.weeklySummariesEnabled;
    }
    if (raw.embeddingModelId !== undefined) {
      if (typeof raw.embeddingModelId !== 'string') throw new TypeError('embeddingModelId must be string');
      patch.embeddingModelId = raw.embeddingModelId;
    }
    if (raw.embeddingOptIn !== undefined) {
      if (typeof raw.embeddingOptIn !== 'boolean') throw new TypeError('embeddingOptIn must be boolean');
      patch.embeddingOptIn = raw.embeddingOptIn;
    }
    if (raw.vaultSyncPaused !== undefined) {
      if (typeof raw.vaultSyncPaused !== 'boolean') throw new TypeError('vaultSyncPaused must be boolean');
      patch.vaultSyncPaused = raw.vaultSyncPaused;
    }
    if (raw.saveConversationHistory !== undefined) {
      if (typeof raw.saveConversationHistory !== 'boolean') throw new TypeError('saveConversationHistory must be boolean');
      patch.saveConversationHistory = raw.saveConversationHistory;
    }
    if (raw.exportDailySummariesObsidian !== undefined) {
      if (typeof raw.exportDailySummariesObsidian !== 'boolean') throw new TypeError('exportDailySummariesObsidian must be boolean');
      patch.exportDailySummariesObsidian = raw.exportDailySummariesObsidian;
    }
    if (raw.exportFullConversationsObsidian !== undefined) {
      if (typeof raw.exportFullConversationsObsidian !== 'boolean') throw new TypeError('exportFullConversationsObsidian must be boolean');
      patch.exportFullConversationsObsidian = raw.exportFullConversationsObsidian;
    }
    if (raw.mcpLocalEnabled !== undefined) {
      if (typeof raw.mcpLocalEnabled !== 'boolean') throw new TypeError('mcpLocalEnabled must be boolean');
      patch.mcpLocalEnabled = raw.mcpLocalEnabled;
    }
    if (raw.mcpExternalServersJson !== undefined) {
      if (typeof raw.mcpExternalServersJson !== 'string') throw new TypeError('mcpExternalServersJson must be string');
      patch.mcpExternalServersJson = raw.mcpExternalServersJson.slice(0, 8192);
    }
    if (raw.providerPermissions !== undefined) {
      if (!raw.providerPermissions || typeof raw.providerPermissions !== 'object' || Array.isArray(raw.providerPermissions)) {
        throw new TypeError('providerPermissions must be an object');
      }
      const cleanPerms: Record<string, Record<string, boolean>> = {};
      for (const [prov, caps] of Object.entries(raw.providerPermissions as Record<string, unknown>)) {
        if (!/^[a-z0-9_-]{2,32}$/i.test(prov) || !caps || typeof caps !== 'object') continue;
        cleanPerms[prov] = {};
        for (const capKey of ['currentQuestion', 'recentHistory', 'memoryExcerpts', 'screenImages', 'documents', 'creativeUploads']) {
          const val = (caps as Record<string, unknown>)[capKey];
          if (typeof val === 'boolean') cleanPerms[prov][capKey] = val;
        }
      }
      patch.providerPermissions = cleanPerms;
    }
    const res = memoryService.updateConsentSettings(patch);
    if (patch.vaultSyncPaused === false) {
      memoryService.startVaultWatcher();
    } else if (patch.vaultSyncPaused === true) {
      memoryService.stopVaultWatcher();
    }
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

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SAVE_ITEM, async (event, payload: unknown) => {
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
    const res = await memoryService.addOrUpdateFromUi({
      id: (raw.id as string | null) ?? null,
      category: raw.category,
      normalizedKey: raw.normalizedKey,
      displayValue: raw.displayValue,
      expectedRevision: (raw.expectedRevision as number | null) ?? null,
      dueDate: typeof raw.dueDate === 'string' ? raw.dueDate.slice(0, 32) : null,
      completed: typeof raw.completed === 'boolean' ? raw.completed : null,
    });
    if (res.ok) emitMemoryChanged('item_saved');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_DELETE_ITEM, async (event, payload: unknown) => {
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
    const res = await memoryService.deleteFromUi(raw.id, (raw.expectedRevision as number | null) ?? null);
    if (res.ok) emitMemoryChanged('item_deleted');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_CLEAR_ALL, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory clear request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid clear payload');
    }
    if ((payload as Record<string, unknown>).confirm !== true) {
      return { ok: false, error: 'Explicit confirmation required to clear all memories.' };
    }
    const res = await memoryService.clearAllFromUi();
    if (res.ok) emitMemoryChanged('cleared_all');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_GET_VAULT_CANDIDATES, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized vault candidates request');
    }
    if (!memoryService) {
      return { ok: false, candidates: [] };
    }
    try {
      const desktopDir = app.getPath('desktop');
      const rawCandidates = memoryService.listDesktopVaultCandidates(desktopDir);
      pendingVaultCandidatesById = new Map();
      const candidates = rawCandidates.map(
        (c: { vaultPath: string; vaultLabel: string; relHint?: string; isNested?: boolean; disclosure: string }) => {
          const candidateId = crypto.randomUUID();
          pendingVaultCandidatesById.set(candidateId, c);
          return {
            candidateId,
            vaultLabel: c.vaultLabel,
            relHint: c.relHint || c.vaultLabel,
            isNested: Boolean(c.isNested),
            disclosure: c.disclosure,
          };
        }
      );
      return { ok: true, candidates };
    } catch {
      return { ok: false, candidates: [] };
    }
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SELECT_VAULT_CANDIDATE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized vault candidate select request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      return { ok: false, error: 'Memory service unavailable.' };
    }
    const candidateId = (payload as Record<string, unknown>).candidateId;
    if (typeof candidateId !== 'string' || !candidateId) {
      return { ok: false, code: 'invalid_candidate', error: 'Invalid vault selection.' };
    }
    const chosen = pendingVaultCandidatesById.get(candidateId);
    if (!chosen) {
      pendingVaultPathForConnect = null;
      return { ok: false, code: 'stale_candidate', error: 'Selection expired. Choose the vault folder again.' };
    }
    // Revalidate in main right before staging connect disclosure!
    const check = memoryService.validateVaultCandidate(chosen.vaultPath);
    if (!check.ok || !check.vaultPath) {
      pendingVaultPathForConnect = null;
      return check;
    }
    pendingVaultPathForConnect = check.vaultPath;
    return {
      ok: true,
      vaultLabel: check.vaultLabel,
      disclosure: check.disclosure,
      awaitingConfirm: true,
    };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_CHOOSE_VAULT, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized vault picker request');
    }
    if (!memoryService) {
      return { ok: false, error: 'Memory service unavailable.' };
    }
    const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const dialogRes = parentWin
      ? await dialog.showOpenDialog(parentWin, {
          title: 'Choose your Obsidian vault folder (contains .obsidian)',
          properties: ['openDirectory'],
        })
      : await dialog.showOpenDialog({
          title: 'Choose your Obsidian vault folder (contains .obsidian)',
          properties: ['openDirectory'],
        });
    if (dialogRes.canceled || !dialogRes.filePaths[0]) {
      pendingVaultPathForConnect = null;
      return { ok: false, cancelled: true };
    }
    const check = memoryService.validateVaultCandidate(dialogRes.filePaths[0]);
    if (!check.ok || !check.vaultPath) {
      pendingVaultPathForConnect = null;
      if (Array.isArray(check.suggestedChildren) && check.suggestedChildren.length > 0) {
        const publicChildren = check.suggestedChildren.map((child: { vaultPath: string; label: string }) => {
          const candidateId = crypto.randomUUID();
          pendingVaultCandidatesById.set(candidateId, {
            vaultPath: child.vaultPath,
            vaultLabel: child.label,
            disclosure:
              'Notes saved in "Naina Brain/" are readable plaintext Markdown and may sync through OneDrive if this folder is inside OneDrive. Connecting does NOT export existing encrypted memories or share vault notes with Gemini.',
          });
          return { candidateId, label: child.label };
        });
        return {
          ok: false,
          code: check.code,
          error: check.error,
          suggestedChildName: check.suggestedChildName || null,
          suggestedChildren: publicChildren,
        };
      }
      return {
        ok: false,
        code: check.code,
        error: check.error,
      };
    }
    // Keep validated path strictly in main process memory; renderer confirms disclosure only.
    pendingVaultPathForConnect = check.vaultPath;
    return {
      ok: true,
      vaultLabel: check.vaultLabel,
      disclosure: check.disclosure,
      awaitingConfirm: true,
    };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_CONNECT_VAULT, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized vault connect request');
    }
    if (!memoryService) {
      return { ok: false, error: 'Memory service unavailable.' };
    }
    const confirmedDisclosure =
      Boolean(payload && typeof payload === 'object' && (payload as Record<string, unknown>).confirmedDisclosure === true);
    if (!pendingVaultPathForConnect) {
      return { ok: false, code: 'no_vault_chosen', error: 'Choose an Obsidian vault folder first.' };
    }
    // Revalidate path right before connecting in case folder changed after selection
    const recheck = memoryService.validateVaultCandidate(pendingVaultPathForConnect);
    if (!recheck.ok || !recheck.vaultPath) {
      pendingVaultPathForConnect = null;
      return { ...recheck, state: memoryService.getPublicState() };
    }
    const res = memoryService.connectVault(recheck.vaultPath, { confirmedDisclosure });
    if (res.ok) {
      pendingVaultPathForConnect = null;
      pendingVaultCandidatesById.clear();
      emitMemoryChanged(res.switchedRoot ? 'vault_switched' : 'vault_connected');
    }
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_OPEN_VAULT_FOLDER, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized open connected vault request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const st = memoryService.getPublicState();
    const rawVaultPath = typeof st.vaultPathDisplay === 'string' ? st.vaultPathDisplay : '';
    if (!rawVaultPath) return { ok: false, code: 'vault_disconnected', error: 'Obsidian vault is not connected.' };
    const check = memoryService.validateVaultCandidate(rawVaultPath);
    if (!check.ok || !check.vaultPath) return { ok: false, error: check.error || 'Vault unavailable.' };
    const { shell } = await import('electron');
    const errStr = await shell.openPath(check.vaultPath);
    if (errStr) return { ok: false, error: errStr };
    return { ok: true, vaultLabel: check.vaultLabel };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_OPEN_BRAIN_FOLDER, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized open Naina Brain request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const info = memoryService.getBrainRootForOpen();
    if (!info.ok || !info.brainRoot) return info;
    const { shell } = await import('electron');
    const errStr = await shell.openPath(info.brainRoot);
    if (errStr) return { ok: false, error: errStr };
    return { ok: true, vaultLabel: info.vaultLabel };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SAVE_TEST_NOTE, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized test note request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const res = await memoryService.saveTestNote();
    if (res.ok) emitMemoryChanged('test_note_saved');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_DISCONNECT_VAULT, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized vault disconnect request');
    }
    pendingVaultPathForConnect = null;
    if (!memoryService) {
      return { ok: false, error: 'Memory service unavailable.' };
    }
    const res = memoryService.disconnectVault();
    emitMemoryChanged('vault_disconnected');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SYNC_NOW, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized vault sync request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const res = await memoryService.syncNow();
    emitMemoryChanged('vault_synced');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EXPORT_ITEM, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized export request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid export payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.memoryId !== 'string' || !raw.memoryId) {
      throw new TypeError('memoryId must be a non-empty string');
    }
    const res = await memoryService.exportItemToVault(raw.memoryId, {
      previewOnly: Boolean(raw.previewOnly),
    });
    if (res.ok && !raw.previewOnly) emitMemoryChanged('item_exported');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_RESOLVE_CONFLICT, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized conflict resolution request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid conflict resolution payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.conflictId !== 'string' || !raw.conflictId) {
      throw new TypeError('conflictId required');
    }
    if (raw.choice !== 'keep_naina' && raw.choice !== 'keep_obsidian') {
      throw new TypeError('Invalid conflict choice');
    }
    const res = await memoryService.resolveConflict(raw.conflictId, raw.choice);
    if (res.ok) emitMemoryChanged('conflict_resolved');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_OPEN_NOTE, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized open note request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid open note payload');
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.memoryId !== 'string' || !raw.memoryId) {
      throw new TypeError('memoryId required');
    }
    const info = memoryService.getNotePathForOpen(raw.memoryId);
    if (!info.ok || !info.fullPath) return info;
    const { shell } = await import('electron');
    if (raw.mode === 'reveal') {
      shell.showItemInFolder(info.fullPath);
      return { ok: true, action: 'revealed', relPath: info.relPath };
    }
    const obsidianUri = `obsidian://open?path=${encodeURIComponent(info.fullPath)}`;
    try {
      await shell.openExternal(obsidianUri);
      return { ok: true, action: 'opened_obsidian', relPath: info.relPath };
    } catch {
      shell.showItemInFolder(info.fullPath);
      return { ok: true, action: 'revealed_fallback', relPath: info.relPath };
    }
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_UNDO_LAST, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized undo request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const token =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).undoToken === 'string'
        ? ((payload as Record<string, unknown>).undoToken as string)
        : null;
    const res = await memoryService.undoLastSave(token);
    if (res.ok) emitMemoryChanged('undo_last');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_GENERATE_DAILY_SUMMARY, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized daily summary request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const rawDay =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).dayKey === 'string'
        ? ((payload as Record<string, unknown>).dayKey as string)
        : null;
    const dayKey = rawDay && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : null;
    const res = await memoryService.generateDailySummary(dayKey);
    if (res.ok) emitMemoryChanged('daily_summary_saved');
    return { ...res, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_GENERATE_WEEKLY_SUMMARY, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized weekly summary request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const rawWeek =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).weekKey === 'string'
        ? ((payload as Record<string, unknown>).weekKey as string)
        : null;
    const weekKey = rawWeek && /^\d{4}-W\d{2}$/.test(rawWeek) ? rawWeek : null;
    const res = await (memoryService as unknown as { generateWeeklySummary?: (k: string | null) => Promise<Record<string, unknown>> }).generateWeeklySummary?.(weekKey);
    if (res?.ok) emitMemoryChanged('weekly_summary_saved');
    return { ...(res || { ok: false }), state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_REBUILD_INDEXES, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized index rebuild request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const res = (memoryService as unknown as { rebuildIndexes?: () => Record<string, unknown> }).rebuildIndexes?.();
    emitMemoryChanged('indexes_rebuilt');
    return res || { ok: false };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_GET_HEALTH, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory health request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    return memoryService.getHealthSnapshot?.() || { ok: true, state: memoryService.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_PREVIEW_REPAIR, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized memory repair preview request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    return memoryService.previewRepair?.() || { ok: false, error: 'Repair preview unavailable.' };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_ARCHIVE_ITEM, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized archive request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid archive payload');
    }
    const memoryId = String((payload as Record<string, unknown>).memoryId || '');
    const res = await (memoryService as unknown as { archiveMemory?: (id: string) => Promise<Record<string, unknown>> }).archiveMemory?.(memoryId);
    if (res?.ok) emitMemoryChanged('memory_archived');
    return res || { ok: false };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_INSPECT_PROJECT_FOLDER, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized project folder inspection request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const pick = win
      ? await dialog.showOpenDialog(win, {
          title: 'Select project folder for read-only progress summary',
          properties: ['openDirectory'],
        })
      : await dialog.showOpenDialog({
          title: 'Select project folder for read-only progress summary',
          properties: ['openDirectory'],
        });
    if (pick.canceled || !pick.filePaths?.[0]) {
      return { ok: false, cancelled: true };
    }
    const info = (memoryService as unknown as { analyzeAuthorizedProjectFolder?: (p: string) => Record<string, unknown> }).analyzeAuthorizedProjectFolder?.(pick.filePaths[0]);
    if (!info?.ok) return info || { ok: false };
    const saved = await (memoryService as unknown as { saveProjectIntelligence?: (arg: Record<string, unknown>) => Promise<Record<string, unknown>> }).saveProjectIntelligence?.({
      projectSlug: info.projectSlug,
      name: info.name,
      overview: info.overview,
      currentPhase: info.currentPhase,
      techStack: info.techStack,
      linkedRepoPath: pick.filePaths[0],
    });
    if (saved?.ok) emitMemoryChanged('project_folder_imported');
    return saved || info;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_CLEANUP_LOCAL_INDEX, (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized cache cleanup request');
    }
    if (!memoryService) return { ok: false, error: 'Memory service unavailable.' };
    const res = memoryService.cleanupLocalVaultCache();
    if (res.ok) emitMemoryChanged('cache_cleaned');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_SUBMIT_TYPED, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized typed memory request');
    }
    if (!memoryService || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid typed memory payload');
    }
    const text = (payload as Record<string, unknown>).text;
    if (typeof text !== 'string') throw new TypeError('text must be a string');
    // Strictly memory-only route: ZERO Windows tool execution or PC Control authorization.
    const res = await memoryService.handleTypedMemoryCommand(text.slice(0, 400));
    if (res.ok && (res.status === 'saved_direct' || res.status === 'undone')) {
      emitMemoryChanged('typed_memory_saved');
    }
    return { ...res, state: memoryService.getPublicState() };
  });

  // --- Optional local ONNX embedding download/load/remove/benchmark IPC ---
  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_STATUS, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding status request');
    if (!supervisor) return { ok: false, runtimeAvailable: false, activeModelId: null, verified: false, models: [] };
    return supervisor.getEmbeddingStatus();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_DOWNLOAD, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding download request');
    if (!supervisor || !payload || typeof payload !== 'object') {
      return { ok: false, error: 'Supervisor unavailable.' };
    }
    const modelId = String((payload as Record<string, unknown>).modelId || '').slice(0, 80);
    return supervisor.downloadEmbeddingModel(modelId);
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_CANCEL, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding cancel request');
    if (!supervisor) return { ok: false };
    return supervisor.cancelEmbeddingDownload();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_LOAD, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding load request');
    if (!supervisor || !payload || typeof payload !== 'object') {
      return { ok: false, error: 'Supervisor unavailable.', activeModelId: null };
    }
    const modelId = String((payload as Record<string, unknown>).modelId || '').slice(0, 80);
    const res = await supervisor.loadEmbeddingModel(modelId);
    if (res.ok && res.verified && res.activeModelId && memoryService) {
      (memoryService as unknown as { retriever?: { setEmbeddingProvider?: (p: unknown) => void } }).retriever?.setEmbeddingProvider?.({
        modelId: String(res.activeModelId),
        verified: true,
        embed: (texts: string[], kind: 'query' | 'passage' = 'passage') => supervisor!.embedTexts(texts, kind),
      });
      memoryService.updateConsentSettings({ embeddingModelId: String(res.activeModelId), embeddingOptIn: true });
      emitMemoryChanged('embedding_loaded');
    }
    return { ...res, state: memoryService?.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_UNLOAD, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding unload request');
    const res = supervisor ? await supervisor.unloadEmbeddingModel() : { ok: true, activeModelId: null };
    if (memoryService) {
      (memoryService as unknown as { retriever?: { setEmbeddingProvider?: (p: unknown) => void } }).retriever?.setEmbeddingProvider?.(null);
      memoryService.updateConsentSettings({ embeddingModelId: 'builtin_hybrid_fts5_semantic_v1', embeddingOptIn: false });
      emitMemoryChanged('embedding_unloaded');
    }
    return { ...res, state: memoryService?.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_REMOVE, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding remove request');
    if (!supervisor || !payload || typeof payload !== 'object') {
      return { ok: false, error: 'Supervisor unavailable.' };
    }
    const modelId = String((payload as Record<string, unknown>).modelId || '').slice(0, 80);
    const res = await supervisor.removeEmbeddingModel(modelId);
    if (memoryService && memoryService.getPublicState().embeddingModelId === modelId) {
      (memoryService as unknown as { retriever?: { setEmbeddingProvider?: (p: unknown) => void } }).retriever?.setEmbeddingProvider?.(null);
      memoryService.updateConsentSettings({ embeddingModelId: 'builtin_hybrid_fts5_semantic_v1', embeddingOptIn: false });
      emitMemoryChanged('embedding_removed');
    }
    return { ...res, state: memoryService?.getPublicState() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_EMBEDDING_BENCHMARK, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized embedding benchmark request');
    const st = supervisor ? await supervisor.getEmbeddingStatus() : null;
    const activeId = st?.verified && typeof st.activeModelId === 'string' ? st.activeModelId : null;
    return benchmarkSemanticRetrieval({
      neuralEmbedder: activeId && supervisor
        ? {
            modelId: activeId,
            embed: (texts, kind) => supervisor!.embedTexts(texts, kind) as Promise<{ ok: boolean; modelId?: string; vectors?: number[][] }>,
          }
        : null,
    });
  });

  // --- Local on-device speech synthesis (Windows SAPI, strictly offline) ---
  const localTts = new LocalSpeechService();

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.LOCAL_TTS_GET_STATUS, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized local TTS status request');
    const force = Boolean(payload && typeof payload === 'object' && (payload as Record<string, unknown>).forceRefresh);
    return localTts.getStatus(force);
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.LOCAL_TTS_SPEAK, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized local TTS speak request');
    if (!payload || typeof payload !== 'object') throw new TypeError('Invalid TTS payload');
    const raw = payload as Record<string, unknown>;
    const text = typeof raw.text === 'string' ? raw.text : '';
    const lang = typeof raw.lang === 'string' ? raw.lang : 'hinglish';
    const requestId = typeof raw.requestId === 'string' ? raw.requestId : null;
    const isPreview = Boolean(raw.preview);
    const savedState = memoryService?.getPublicState();
    const voiceName =
      typeof raw.voiceName === 'string'
        ? raw.voiceName
        : raw.voiceName === null
          ? null
          : (savedState?.localTtsVoice ?? null);
    const rate =
      typeof raw.rate === 'number' && Number.isFinite(raw.rate)
        ? raw.rate
        : (savedState?.localTtsRate ?? 1.0);
    const volume =
      typeof raw.volume === 'number' && Number.isFinite(raw.volume)
        ? raw.volume
        : (savedState?.localTtsVolume ?? 85);
    if (memoryService?.isPrivateSession()) {
      return { ok: false, spoken: false, available: true, voiceName: null, reason: 'private_session', requestId };
    }
    if (isPreview) {
      return localTts.preview({ voiceName, rate, volume, text: text || undefined });
    }
    return localTts.speak(text, { lang, requestId, voiceName, rate, volume, renderAudio: raw.renderAudio === true });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.LOCAL_TTS_STOP, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized local TTS stop request');
    const reason =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).reason === 'string'
        ? String((payload as Record<string, unknown>).reason)
        : 'user';
    return localTts.stop(reason);
  });

  // --- Phase 12.6 & 12.7 Skills & Public API Manager IPC ---
  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_GET_CATALOG, (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized skills catalog request');
    if (!skillDispatcher) return { ok: false, error: 'Skills engine unavailable.' };
    return { ok: true, snapshot: skillDispatcher.getCatalogSnapshot() };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_QUERY, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized skills query request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') {
      return { handled: true, ok: false, status: 'unavailable', summary: 'Skills engine unavailable.' };
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.text !== 'string') throw new TypeError('text must be a string');
    return skillDispatcher.handleQuery({
      text: raw.text.slice(0, 400),
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId.slice(0, 64) : 'typed',
      turnId: typeof raw.turnId === 'string' || typeof raw.turnId === 'number' ? String(raw.turnId) : null,
      source: 'typed',
    });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_SET_ENABLED, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized skills toggle request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') {
      return { ok: false, error: 'Skills engine unavailable.' };
    }
    const raw = payload as Record<string, unknown>;
    if (typeof raw.skillId !== 'string' || typeof raw.enabled !== 'boolean') {
      throw new TypeError('skillId (string) and enabled (boolean) required');
    }
    return skillDispatcher.setSkillEnabled(raw.skillId.slice(0, 64), raw.enabled);
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_SET_PUBLIC_LOOKUPS, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized public lookup consent request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') {
      return { ok: false, error: 'Skills engine unavailable.' };
    }
    const enabled = (payload as Record<string, unknown>).enabled;
    if (typeof enabled !== 'boolean') throw new TypeError('enabled must be boolean');
    return skillDispatcher.setPublicLookupsEnabled(enabled);
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_CLEAR_CACHE, (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized cache clear request');
    if (!skillDispatcher) return { ok: false, error: 'Skills engine unavailable.' };
    return skillDispatcher.clearCache();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_CANCEL, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized skill cancel request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') return { ok: false };
    const reqId = (payload as Record<string, unknown>).requestId;
    return skillDispatcher.cancelRequest(typeof reqId === 'string' ? reqId : '');
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_QUIZ_ANSWER, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized quiz answer request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') {
      return { ok: false, summary: 'Skills engine unavailable.' };
    }
    const raw = payload as Record<string, unknown>;
    return skillDispatcher.answerQuiz({
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId.slice(0, 64) : 'typed',
      answer: typeof raw.answer === 'string' ? raw.answer.slice(0, 32) : '',
      action: raw.action === 'stop' ? 'stop' : 'answer',
    });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_SAVE_MEMORY_PREVIEW, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized save preview request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') return { ok: false };
    const rid = (payload as Record<string, unknown>).resultId;
    return skillDispatcher.previewSaveResultToMemory(typeof rid === 'string' ? rid : '');
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.SKILLS_SAVE_MEMORY_CONFIRM, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized save confirm request');
    if (!skillDispatcher || !payload || typeof payload !== 'object') return { ok: false };
    const rid = (payload as Record<string, unknown>).resultId;
    const res = await skillDispatcher.confirmSaveResultToMemory(typeof rid === 'string' ? rid : '');
    if (res && res.ok) emitMemoryChanged('skill_note_saved');
    return res;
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

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.WAKE_GET_STATUS, async (event) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized wake status request');
    }
    if (!supervisor) {
      return { available: false, engine: 'none', enModelPresent: false, hiModelPresent: false, loaded: false, enabled: false };
    }
    return supervisor.getWakeStatus();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.WAKE_CONFIGURE, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized wake configure request');
    }
    if (!supervisor || !payload || typeof payload !== 'object') {
      throw new TypeError('Invalid wake configure payload');
    }
    const raw = payload as Record<string, unknown>;
    const res = await supervisor.configureWake({
      enabled: Boolean(raw.enabled),
      testMode: Boolean(raw.testMode),
      suspended: Boolean(raw.suspended),
      generation: typeof raw.generation === 'number' && Number.isFinite(raw.generation) ? Math.floor(raw.generation) : 0,
      sensitivity: raw.sensitivity === 'low' || raw.sensitivity === 'high' ? raw.sensitivity : 'medium',
      phrases:
        raw.phrases && typeof raw.phrases === 'object'
          ? {
              heyNaina: Boolean((raw.phrases as Record<string, unknown>).heyNaina),
              sunoNaina: Boolean((raw.phrases as Record<string, unknown>).sunoNaina),
            }
          : { heyNaina: true, sunoNaina: true },
    });
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.WAKE_RESET, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized wake reset request');
    }
    const gen =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).generation === 'number'
        ? Math.floor((payload as Record<string, unknown>).generation as number)
        : undefined;
    return (await supervisor?.resetWake(gen)) ?? { ok: true };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.WAKE_DISABLE, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) {
      throw new Error('Unauthorized wake disable request');
    }
    wakeTrayLabel = '';
    const unload =
      payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).unload === 'boolean'
        ? Boolean((payload as Record<string, unknown>).unload)
        : true;
    return (await supervisor?.disableWake(unload)) ?? { ok: true };
  });

  ipcMain.on(NAINA_DESKTOP_CHANNELS.WAKE_FEED_PCM, (event, payload: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      return;
    }
    const frameUrl = event.senderFrame?.url;
    if (!frameUrl || !getExpectedOrigins().has(originOf(frameUrl))) return;
    if (!payload || typeof payload !== 'object') return;
    const raw = payload as Record<string, unknown>;
    const pcmBase64 = raw.pcmBase64;
    const generation = raw.generation;
    if (
      typeof pcmBase64 !== 'string' ||
      pcmBase64.length === 0 ||
      pcmBase64.length > 86_000 ||
      typeof generation !== 'number' ||
      !Number.isFinite(generation)
    ) {
      return;
    }
    supervisor?.feedWakePcm(pcmBase64, Math.floor(generation));
  });

  // --- Phase 14.13 Explicit Obsidian Note Import ---
  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_LIST_IMPORTABLE, (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized importable list request');
    if (!memoryService) return { ok: false, notes: [] };
    return (memoryService as unknown as { listImportableManagedNotes?: () => Record<string, unknown> }).listImportableManagedNotes?.() || { ok: false, notes: [] };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MEMORY_IMPORT_SELECTED, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized import selected request');
    if (!memoryService || !payload || typeof payload !== 'object') return { ok: false, importedCount: 0 };
    const relPaths = Array.isArray((payload as Record<string, unknown>).relPaths)
      ? ((payload as Record<string, unknown>).relPaths as unknown[]).map(String).slice(0, 50)
      : [];
    const fn = (memoryService as unknown as { importSelectedManagedNotes?: (r: string[]) => Promise<Record<string, unknown>> }).importSelectedManagedNotes;
    const res = fn ? await fn.call(memoryService, relPaths) : { ok: false, importedCount: 0 };
    if (res?.ok) emitMemoryChanged('obsidian_imported');
    return res;
  });

  // --- Phase 14.13 Permanent Conversations IPC ---
  const emitConversationsChanged = (reason: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.CONV_CHANGED, { reason });
    } catch {
      // Ignore closed window
    }
  };

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_LIST, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversations list request');
    if (!conversationService) return { ok: false, groups: [], conversations: [] };
    const p = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    return conversationService.listGrouped({
      query: typeof p.query === 'string' ? p.query.slice(0, 200) : '',
      includeArchived: Boolean(p.includeArchived),
      pinnedOnly: Boolean(p.pinnedOnly),
    });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_CREATE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation create request');
    if (!conversationService) return { ok: false };
    const p = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    const res = conversationService.startNewConversation({
      title: typeof p.title === 'string' ? p.title.slice(0, 120) : 'New Conversation',
      language: typeof p.language === 'string' ? p.language.slice(0, 24) : 'auto',
      projectSlug: typeof p.projectSlug === 'string' ? p.projectSlug.slice(0, 64) : null,
    });
    if (res.ok) {
      emitConversationsChanged('created');
      supervisor?.notifyMemoryChanged('conversation_switched');
    }
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_GET_RESTORE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation restore request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false, messages: [] };
    const p = payload as Record<string, unknown>;
    const res = conversationService.reopenConversation(String(p.conversationId || ''), {
      recentLimit: typeof p.recentLimit === 'number' ? p.recentLimit : 100,
    });
    if (res?.ok) {
      supervisor?.notifyMemoryChanged('conversation_switched');
    }
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_GET_MESSAGES, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation messages request');
    if (!conversationService || !payload || typeof payload !== 'object') return { messages: [], hasMore: false, totalCount: 0 };
    const p = payload as Record<string, unknown>;
    return conversationService.getMessagesPage(String(p.conversationId || ''), {
      limit: typeof p.limit === 'number' ? p.limit : 100,
      beforeSeq: typeof p.beforeSeq === 'number' ? p.beforeSeq : null,
    });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_RENAME, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation rename request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    const res = conversationService.rename(String(p.conversationId || ''), String(p.title || ''));
    if (res.ok) emitConversationsChanged('renamed');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_PIN, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation pin request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    const res = conversationService.pin(String(p.conversationId || ''), Boolean(p.pinned));
    if (res.ok) emitConversationsChanged('pinned');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_ARCHIVE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation archive request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    const res = conversationService.archive(String(p.conversationId || ''), Boolean(p.archived));
    if (res.ok) emitConversationsChanged('archived');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_DELETE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation delete request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    const res = conversationService.delete(String(p.conversationId || ''));
    if (res.ok) emitConversationsChanged('deleted');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_EXPORT_MARKDOWN, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized conversation export request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    const exported = conversationService.exportMarkdown(String(p.conversationId || ''));
    if (!exported) return { ok: false, error: 'Conversation not found.' };
    if (p.saveDialog !== false) {
      const safeName = exported.title.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'conversation';
      const pick = await dialog.showSaveDialog({
        title: 'Export conversation as Markdown',
        defaultPath: `${safeName}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (pick.canceled || !pick.filePath) {
        return { ok: true, cancelled: true, markdown: exported.markdown, title: exported.title };
      }
      fs.writeFileSync(pick.filePath, exported.markdown, 'utf8');
      return { ok: true, filePath: pick.filePath, title: exported.title, markdown: exported.markdown };
    }
    return { ok: true, title: exported.title, markdown: exported.markdown };
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_EXPORT_OBSIDIAN, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized Obsidian export request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    return conversationService.exportToObsidian(String(p.conversationId || ''), { explicitUserAction: true });
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_APPEND_MESSAGE, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized append message request');
    if (!conversationService || !payload || typeof payload !== 'object') return { ok: false };
    const res = conversationService.recordTurnMessage(payload as Record<string, unknown>);
    if (res.ok && !res.deduplicated) emitConversationsChanged('message_appended');
    return res;
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.CONV_RESUME_LAST, (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized resume last request');
    if (!conversationService) return { ok: false, messages: [] };
    const lim = payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).recentLimit === 'number'
      ? (payload as Record<string, unknown>).recentLimit as number
      : 100;
    const res = conversationService.resumeLastActive({ recentLimit: lim });
    if (res?.ok) {
      supervisor?.notifyMemoryChanged('conversation_switched');
    }
    return res;
  });

  // --- Phase 14.13 Real MCP Client & Server IPC ---
  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MCP_GET_STATUS, (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized MCP status request');
    if (!mcpClientManager) return { ok: false, status: 'disconnected', toolCount: 0, tools: [], externalServers: [], auditEvents: [] };
    return mcpClientManager.getStatusSnapshot();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MCP_CONNECT, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized MCP connect request');
    if (!mcpClientManager) return { ok: false, error: 'MCP manager unavailable.' };
    return mcpClientManager.connect();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MCP_RECONNECT, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized MCP reconnect request');
    if (!mcpClientManager) return { ok: false, error: 'MCP manager unavailable.' };
    return mcpClientManager.reconnect();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MCP_DISCONNECT, async (event) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized MCP disconnect request');
    if (!mcpClientManager) return { ok: false, status: 'disconnected' };
    return mcpClientManager.disconnect();
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MCP_CALL_TOOL, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized MCP tool call');
    if (!mcpClientManager || !payload || typeof payload !== 'object') return { ok: false, error: 'Invalid MCP call payload.' };
    const p = payload as Record<string, unknown>;
    return mcpClientManager.callTool(
      String(p.tool || '').slice(0, 80),
      p.args && typeof p.args === 'object' && !Array.isArray(p.args) ? (p.args as Record<string, unknown>) : {}
    );
  });

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.MCP_SET_CONFIG, async (event, payload: unknown) => {
    if (!isAuthorizedIpcEvent(event)) throw new Error('Unauthorized MCP config update');
    if (!memoryService || !payload || typeof payload !== 'object') return { ok: false };
    const p = payload as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    if (typeof p.mcpLocalEnabled === 'boolean') patch.mcpLocalEnabled = p.mcpLocalEnabled;
    if (typeof p.mcpExternalServersJson === 'string') patch.mcpExternalServersJson = p.mcpExternalServersJson.slice(0, 8192);
    const res = memoryService.updateConsentSettings(patch);
    if (mcpClientManager) {
      if (p.mcpLocalEnabled === false) await mcpClientManager.disconnect();
      else if (p.mcpLocalEnabled === true) void mcpClientManager.connect().catch(() => {});
    }
    emitMemoryChanged('mcp_config_updated');
    return { ...res, mcp: mcpClientManager?.getStatusSnapshot() || null };
  });

  ipcMain.on(NAINA_DESKTOP_CHANNELS.WAKE_SET_TRAY_STATE, (event, payload: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      return;
    }
    const frameUrl = event.senderFrame?.url;
    if (!frameUrl || !getExpectedOrigins().has(originOf(frameUrl))) return;
    if (!payload || typeof payload !== 'object') return;
    const label = String((payload as Record<string, unknown>).label || '').slice(0, 100);
    wakeTrayLabel = label;
    refreshTrayTooltipAndMenu();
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
    memoryService = new MemoryService({
      store: memoryStore,
      onVaultChanged: (reason: string) => {
        supervisor?.notifyMemoryChanged(reason);
        if (mainWindow && !mainWindow.isDestroyed() && memoryService) {
          try {
            mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.MEMORY_CHANGED, {
              reason,
              state: memoryService.getPublicState(),
            });
          } catch {
            // Ignore closed window
          }
        }
      },
    });
    memoryService.startVaultWatcher();
    conversationService = new ConversationService({
      memoryService,
      onChanged: (reason: string) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.CONV_CHANGED, { reason });
          } catch {
            // Ignore closed window
          }
        }
      },
    });
    mcpClientManager = new McpClientManager({ memoryService, conversationService });
    void mcpClientManager.connect().catch(() => {});
    void (memoryService as unknown as { ensureMissedSummariesOnStartup?: () => Promise<unknown> }).ensureMissedSummariesOnStartup?.().catch(() => {});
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

  try {
    const resolvedSkillsDir = app.isPackaged
      ? path.join(resourcesDir, 'skills')
      : path.join(rootDir, 'skills');
    const skillsPrefsPath = path.join(app.getPath('userData'), 'skills', 'skills-prefs.json');
    skillDispatcher = new SkillDispatcher({
      skillsDir: resolvedSkillsDir,
      prefsPath: skillsPrefsPath,
      memoryService,
    });
  } catch (err) {
    console.warn('[naina-desktop] Skills engine initialization failed gracefully:', err instanceof Error ? err.message : String(err));
    skillDispatcher = null;
  }

  const { ipcMain } = await import('electron');
  secretStore = new DesktopSecretStore({
    userDataDir: app.getPath('userData'),
    safeStorage,
    ...(friendDistributionProfile ? { envKeyReader: () => '' } : {}),
  });
  openRouterSecretStore = new DesktopSecretStore({
    userDataDir: app.getPath('userData'),
    safeStorage,
    secretFileName: 'openrouter-key.enc.json',
    envKeyReader: friendDistributionProfile ? () => '' : () => (process.env.OPENROUTER_API_KEY || '').trim(),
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
    onlineFirst: onlineFirstProfile,
    nonBlockingAgentStart: process.env.NAINA_DESKTOP_BLOCKING_AGENT === '1' ? false : true,
    memoryService,
    conversationService,
    skillDispatcher,
    getEnvApiKey: () => secretStore?.getEffectiveKey() || '',
    openRouterKeyReader: () => openRouterSecretStore?.getEffectiveKey() || '',
    saveOpenRouterKey: (apiKey) =>
      openRouterSecretStore?.saveKey(apiKey) ?? { ok: false, error: 'Secret store unavailable.' },
    removeOpenRouterKey: () => openRouterSecretStore?.removeKey() ?? { ok: false },
    getOpenRouterSecretStatus: () => openRouterSecretStore?.getStatus() ?? { available: false, hasSavedKey: false, source: 'none' },
    openExternalUrl: async (url) => {
      if (typeof url === 'string' && url.startsWith('https://openrouter.ai/auth?')) {
        await shell.openExternal(url);
      }
    },
    agentOptions: {
      ...(agentExeOption ? { agentExecutable: agentExeOption } : {}),
      ...(friendDistributionProfile || customUserData ? {
        envOverrides: {
          NAINA_DESKTOP_USER_DATA_DIR: app.getPath('userData'),
          NAINA_BROWSER_STATE_DIR: path.join(app.getPath('userData'), 'browser'),
          NAINA_EMBEDDING_MODELS_DIR: app.getPath('userData'),
        },
      } : {}),
    },
  });

  installNetworkSecurity();
  disposeMediaHandlers = registerDesktopMediaHandlers({
    session: session.defaultSession,
    distElectronDir,
    getMainWindow: () => mainWindow,
    getExpectedOrigins,
  });

  floatingStore = new FloatingConfigStore(app.getPath('userData'));
  floatingConfig = floatingStore.load();

  const initialBounds = centeredWorkAreaBounds(NORMAL_SIZE.width, NORMAL_SIZE.height);
  mainWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: NORMAL_SIZE.minWidth,
    minHeight: NORMAL_SIZE.minHeight,
    title: 'Naina — Voice Assistant',
    transparent: true,
    frame: false,
    thickFrame: true,
    hasShadow: false,
    backgroundColor: '#00000000',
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
  transparencySupported = process.platform === 'win32' || process.platform === 'darwin';

  mainWindow.on('move', () => schedulePersistFloatingBounds(true));
  mainWindow.on('resize', () => schedulePersistFloatingBounds(false));
  mainWindow.on('maximize', () => broadcastStatus());
  mainWindow.on('unmaximize', () => broadcastStatus());

  screen.on('display-removed', () => recoverFloatingBoundsOnDisplayChange());
  screen.on('display-metrics-changed', () => recoverFloatingBoundsOnDisplayChange());

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isStartupFallbackUrl(targetUrl)) return;
    if (getExpectedOrigins().has(originOf(targetUrl))) return;
    event.preventDefault();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    supervisor?.triggerEmergencyStop();
  revokeActiveFileScopeSync();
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

  disposeWakeSub = supervisor.subscribeWakeDetected((evt) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.WAKE_DETECTED, evt);
    } catch {
      // Ignore closed window
    }
  });

  powerMonitor.on('lock-screen', () => {
    emitWakeForceStop('screen_locked');
    supervisor?.triggerEmergencyStop();
  revokeActiveFileScopeSync();
  });
  powerMonitor.on('suspend', () => {
    emitWakeForceStop('system_suspend');
    supervisor?.triggerEmergencyStop();
  revokeActiveFileScopeSync();
  });

  const snap = await supervisor.start();
  loadAppOrFallback(snap);

  // Offline auto-load of previously opted-in & downloaded neural embedding model (never downloads silently)
  if (memoryService) {
    const st = memoryService.getPublicState();
    const optInModel = st.embeddingOptIn && st.embeddingModelId && st.embeddingModelId !== 'builtin_hybrid_fts5_semantic_v1'
      ? st.embeddingModelId
      : null;
    if (optInModel) {
      void supervisor.loadEmbeddingModel(optInModel).then((res) => {
        if (res.ok && res.verified && res.activeModelId && memoryService) {
          (memoryService as unknown as { retriever?: { setEmbeddingProvider?: (p: unknown) => void } }).retriever?.setEmbeddingProvider?.({
            modelId: String(res.activeModelId),
            verified: true,
            embed: (texts: string[], kind: 'query' | 'passage' = 'passage') => supervisor!.embedTexts(texts, kind),
          });
          if (mainWindow && !mainWindow.isDestroyed()) {
            try {
              mainWindow.webContents.send(NAINA_DESKTOP_CHANNELS.MEMORY_CHANGED, {
                reason: 'embedding_autoloaded',
                state: memoryService.getPublicState(),
              });
            } catch {
              // Ignore
            }
          }
        }
      }).catch(() => {});
    }
  }
}

bootstrap().catch((err) => {
  console.error('[naina-desktop] Fatal bootstrap error:', err);
  void shutdownAndQuit(1);
});
