import crypto from 'node:crypto';
import path from 'node:path';
import {
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  type DesktopCapturerSource,
  type Session,
} from 'electron';
import { NAINA_DESKTOP_CHANNELS, type DesktopPickerSource } from './types.js';

export interface MediaPermissionsOptions {
  session: Session;
  distElectronDir: string;
  getMainWindow: () => BrowserWindow | null;
  getExpectedOrigins: () => Set<string>;
}

const EXCLUDED_NAINA_TITLES = [
  'naina — voice assistant',
  'naina — choose screen or window to share',
  'naina ai',
  'naina voice',
  'naina assistance',
];

function originOf(urlValue: string | undefined): string {
  if (!urlValue) return '';
  try {
    return new URL(urlValue).origin;
  } catch {
    return '';
  }
}

function isNainaOwnSource(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return EXCLUDED_NAINA_TITLES.some((marker) => lower.includes(marker));
}

export function registerDesktopMediaHandlers(options: MediaPermissionsOptions): () => void {
  const { session, distElectronDir, getMainWindow, getExpectedOrigins } = options;

  interface PendingPickerSession {
    token: string;
    expiresAt: number;
    sourcesById: Map<string, DesktopCapturerSource>;
    pickerWindow: BrowserWindow;
    resolve: (result: { video?: DesktopCapturerSource }) => void;
    settled: boolean;
  }

  let activePicker: PendingPickerSession | null = null;

  const cleanupPicker = (result: { video?: DesktopCapturerSource }) => {
    const current = activePicker;
    if (!current || current.settled) return;
    current.settled = true;
    activePicker = null;
    current.sourcesById.clear();
    try {
      current.resolve(result);
    } catch {
      // Ignore
    }
    if (!current.pickerWindow.isDestroyed()) {
      try {
        current.pickerWindow.close();
      } catch {
        // Ignore
      }
    }
  };

  const isAuthorizedPickerSender = (
    senderId: number,
    senderFrameUrl: string | undefined
  ): boolean => {
    if (!activePicker || activePicker.settled) return false;
    if (activePicker.pickerWindow.isDestroyed()) return false;
    if (senderId !== activePicker.pickerWindow.webContents.id) return false;
    return typeof senderFrameUrl === 'string' && senderFrameUrl.startsWith('file://');
  };

  ipcMain.handle(NAINA_DESKTOP_CHANNELS.PICKER_INIT, (event) => {
    if (!isAuthorizedPickerSender(event.sender.id, event.senderFrame?.url)) {
      throw new Error('Unauthorized picker init');
    }
    const current = activePicker!;
    const sources: DesktopPickerSource[] = [];
    for (const src of current.sourcesById.values()) {
      sources.push({
        id: src.id,
        name: src.name,
        kind: src.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnailDataUrl: src.thumbnail.toDataURL(),
      });
    }
    return {
      pickerToken: current.token,
      sources,
    };
  });

  ipcMain.handle(
    NAINA_DESKTOP_CHANNELS.PICKER_SELECT,
    (event, payload: { pickerToken?: unknown; sourceId?: unknown }) => {
      if (!isAuthorizedPickerSender(event.sender.id, event.senderFrame?.url)) {
        throw new Error('Unauthorized picker select');
      }
      const current = activePicker!;
      if (
        !payload ||
        typeof payload.pickerToken !== 'string' ||
        typeof payload.sourceId !== 'string' ||
        payload.pickerToken !== current.token ||
        Date.now() > current.expiresAt
      ) {
        cleanupPicker({});
        return { ok: false };
      }
      const chosen = current.sourcesById.get(payload.sourceId);
      if (!chosen) {
        cleanupPicker({});
        return { ok: false };
      }
      cleanupPicker({ video: chosen });
      return { ok: true };
    }
  );

  ipcMain.handle(
    NAINA_DESKTOP_CHANNELS.PICKER_CANCEL,
    (event, payload: { pickerToken?: unknown }) => {
      if (!isAuthorizedPickerSender(event.sender.id, event.senderFrame?.url)) {
        return { ok: false };
      }
      const current = activePicker!;
      if (!payload || payload.pickerToken === current.token) {
        cleanupPicker({});
      }
      return { ok: true };
    }
  );

  session.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return false;
    if (!webContents || webContents.id !== mainWin.webContents.id) return false;
    if (!getExpectedOrigins().has(requestingOrigin)) return false;
    if (permission !== 'media' && permission !== 'display-capture') return false;
    if (permission === 'media' && process.env.NAINA_DESKTOP_TEST_DENY_MIC === '1') return false;
    return true;
  });

  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed() || webContents.id !== mainWin.webContents.id) {
      callback(false);
      return;
    }

    const reqOrigin = originOf(details.requestingUrl || webContents.getURL());
    if (!getExpectedOrigins().has(reqOrigin)) {
      callback(false);
      return;
    }

    if (details.isMainFrame === false) {
      callback(false);
      return;
    }

    if (permission === 'display-capture') {
      // Allow reaching setDisplayMediaRequestHandler only, which enforces the explicit picker + Cancel.
      callback(true);
      return;
    }

    if (permission !== 'media') {
      callback(false);
      return;
    }

    const mediaTypes = Array.isArray((details as { mediaTypes?: unknown }).mediaTypes)
      ? ((details as { mediaTypes: string[] }).mediaTypes ?? [])
      : [];

    // Strict voice-only mic permission: never grant camera/video through getUserMedia.
    if (mediaTypes.includes('video')) {
      callback(false);
      return;
    }

    if (process.env.NAINA_DESKTOP_TEST_DENY_MIC === '1') {
      callback(false);
      return;
    }

    callback(true);
  });

  session.setDisplayMediaRequestHandler(async (request, callback) => {
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed() || !request.videoRequested) {
      callback({});
      return;
    }

    const frameOrigin = originOf(
      request.securityOrigin || request.frame?.url || mainWin.webContents.getURL()
    );
    const mainFrame = mainWin.webContents.mainFrame;
    const sameMainFrame =
      !request.frame ||
      !mainFrame ||
      (request.frame.routingId === mainFrame.routingId &&
        request.frame.processId === mainFrame.processId);

    if (!getExpectedOrigins().has(frameOrigin) || !sameMainFrame) {
      callback({});
      return;
    }

    if (activePicker) {
      cleanupPicker({});
    }

    let sources: DesktopCapturerSource[] = [];
    try {
      sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: false,
      });
    } catch {
      callback({});
      return;
    }

    const eligibleSources = sources.filter((src) => src.name && !isNainaOwnSource(src.name));
    if (!eligibleSources.length) {
      callback({});
      return;
    }

    const sourcesById = new Map<string, DesktopCapturerSource>();
    for (const src of eligibleSources) {
      sourcesById.set(src.id, src);
    }

    const token = crypto.randomBytes(16).toString('hex');
    const pickerWindow = new BrowserWindow({
      parent: mainWin,
      modal: true,
      width: 660,
      height: 540,
      minWidth: 460,
      minHeight: 400,
      resizable: true,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true,
      show: true,
      title: 'Naina — Choose Screen or Window to Share',
      backgroundColor: '#131223',
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: false,
        preload: path.join(distElectronDir, 'picker-preload.cjs'),
      },
    });

    pickerWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    pickerWindow.webContents.on('will-navigate', (ev, targetUrl) => {
      if (!targetUrl.startsWith('file://')) {
        ev.preventDefault();
      }
    });

    const expiresAt = Date.now() + 60_000;
    const timeout = setTimeout(() => {
      cleanupPicker({});
    }, 60_000);

    const selection = await new Promise<{ video?: DesktopCapturerSource }>((resolve) => {
      activePicker = {
        token,
        expiresAt,
        sourcesById,
        pickerWindow,
        settled: false,
        resolve: (res) => {
          clearTimeout(timeout);
          resolve(res);
        },
      };

      pickerWindow.once('closed', () => {
        cleanupPicker({});
      });

      void pickerWindow.loadFile(path.join(distElectronDir, 'picker.html')).catch(() => {
        cleanupPicker({});
      });
    });

    if (selection.video) {
      // Never auto-enable loopback/system audio on display capture.
      callback({ video: selection.video });
    } else {
      callback({});
    }
  });

  return () => {
    cleanupPicker({});
    ipcMain.removeHandler(NAINA_DESKTOP_CHANNELS.PICKER_INIT);
    ipcMain.removeHandler(NAINA_DESKTOP_CHANNELS.PICKER_SELECT);
    ipcMain.removeHandler(NAINA_DESKTOP_CHANNELS.PICKER_CANCEL);
    try {
      session.setPermissionCheckHandler(null);
      session.setPermissionRequestHandler(null);
    } catch {
      // Ignore cleanup errors on already-disposed session
    }
  };
}
