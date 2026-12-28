import { AudioStreamer } from '../AudioStreamer';
import { arrayBufferToBase64 } from '../audio/pcm';
import type { DesktopWakeDetectedEvent, DesktopWakeEngineStatus } from '../../electron/types';
import { playWakeCue } from './wakeChime';

export type WakeState =
  | 'off'
  | 'arming'
  | 'locally_listening'
  | 'connecting'
  | 'live'
  | 'suspended'
  | 'cooldown'
  | 'error';

export type WakeSensitivity = 'low' | 'medium' | 'high';

export interface WakeSettings {
  enabled: boolean;
  testMode: boolean;
  phrases: {
    heyNaina: boolean;
    sunoNaina: boolean;
  };
  sensitivity: WakeSensitivity;
  soundCue: boolean;
  pushToTalkEnabled: boolean;
}

export interface WakeSnapshot {
  state: WakeState;
  settings: WakeSettings;
  engineStatus: DesktopWakeEngineStatus | null;
  micLevel: number;
  error: string | null;
  localTestCount: number;
  lastDetectedPhrase: string | null;
  lastDetectedAt: number | null;
  lastConfidence: number | null;
  rearmRequired: boolean;
  generation: number;
  pushToTalkActive: boolean;
}

export const WAKE_SETTINGS_STORAGE_KEY = 'naina.wake.settings.v1';

export const DEFAULT_WAKE_SETTINGS: WakeSettings = {
  enabled: false,
  testMode: false,
  phrases: {
    heyNaina: true,
    sunoNaina: true,
  },
  sensitivity: 'medium',
  soundCue: true,
  pushToTalkEnabled: false,
};

export function loadWakeSettings(
  storage: Pick<Storage, 'getItem'> | null | undefined = globalThis?.localStorage
): WakeSettings {
  if (!storage) return { ...DEFAULT_WAKE_SETTINGS, phrases: { ...DEFAULT_WAKE_SETTINGS.phrases } };
  try {
    const raw = storage.getItem(WAKE_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WAKE_SETTINGS, phrases: { ...DEFAULT_WAKE_SETTINGS.phrases } };
    const parsed = JSON.parse(raw) as Partial<WakeSettings>;
    const sens =
      parsed.sensitivity === 'low' || parsed.sensitivity === 'medium' || parsed.sensitivity === 'high'
        ? parsed.sensitivity
        : DEFAULT_WAKE_SETTINGS.sensitivity;
    return {
      // Never auto-enable on startup if user disabled or never opted in
      enabled: parsed.enabled === true,
      testMode: parsed.testMode === true,
      phrases: {
        heyNaina: parsed.phrases?.heyNaina !== false,
        sunoNaina: parsed.phrases?.sunoNaina !== false,
      },
      sensitivity: sens,
      soundCue: parsed.soundCue !== false,
      pushToTalkEnabled: parsed.pushToTalkEnabled === true,
    };
  } catch {
    return { ...DEFAULT_WAKE_SETTINGS, phrases: { ...DEFAULT_WAKE_SETTINGS.phrases } };
  }
}

export function saveWakeSettings(
  settings: WakeSettings,
  storage: Pick<Storage, 'setItem'> | null | undefined = globalThis?.localStorage
): void {
  if (!storage) return;
  try {
    storage.setItem(WAKE_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export interface WakeBackendAdapter {
  isAvailable(): boolean;
  getStatus(): Promise<DesktopWakeEngineStatus>;
  configure(options: Record<string, unknown>): Promise<{ ok: boolean; error?: string; status?: DesktopWakeEngineStatus }>;
  feedPcm(pcmBase64: string, generation: number): void;
  reset(generation?: number): Promise<{ ok: boolean }>;
  disable(unload?: boolean): Promise<{ ok: boolean }>;
  setTrayState(label: string): void;
  onDetected(listener: (evt: DesktopWakeDetectedEvent) => void): () => void;
  onForceStop(listener: (evt: { reason: string }) => void): () => void;
}

export interface WakeWordManagerDeps {
  backend: WakeBackendAdapter;
  createStreamer?: () => AudioStreamer;
  playCue?: () => Promise<void>;
  onWakeActivate: (evt: DesktopWakeDetectedEvent, generation: number) => Promise<void> | void;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  cooldownMs?: number;
}

/**
 * Single-mic-owner local wake-word state machine.
 * Guarantees pre-wake audio never enters Gemini or any cloud transport,
 * releases local mic before starting a live session, cancels stale results via generation,
 * and requires explicit re-arming after Emergency Stop, Disable, Lock, or mic revocation.
 */
export class WakeWordManager {
  private readonly backend: WakeBackendAdapter;
  private readonly createStreamer: () => AudioStreamer;
  private readonly playCue: () => Promise<void>;
  private readonly onWakeActivate: WakeWordManagerDeps['onWakeActivate'];
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
  private readonly cooldownMs: number;

  private listeners = new Set<(snap: WakeSnapshot) => void>();
  private streamer: AudioStreamer | null = null;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubDetected: (() => void) | null = null;
  private unsubForceStop: (() => void) | null = null;
  private disposed = false;
  private activationInFlight = false;
  private sessionBusy = false;
  private quietSuspended = false;
  private pttActive = false;

  private state: WakeState = 'off';
  private settings: WakeSettings;
  private engineStatus: DesktopWakeEngineStatus | null = null;
  private micLevel = 0;
  private error: string | null = null;
  private localTestCount = 0;
  private lastDetectedPhrase: string | null = null;
  private lastDetectedAt: number | null = null;
  private lastConfidence: number | null = null;
  private rearmRequired = false;
  private generation = 0;

  constructor(deps: WakeWordManagerDeps) {
    this.backend = deps.backend;
    this.createStreamer = deps.createStreamer ?? (() => new AudioStreamer());
    this.playCue = deps.playCue ?? playWakeCue;
    this.onWakeActivate = deps.onWakeActivate;
    this.storage = deps.storage ?? (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
    this.cooldownMs = deps.cooldownMs ?? 1500;
    this.settings = loadWakeSettings(this.storage);

    this.unsubDetected = this.backend.onDetected((evt) => {
      void this.handleBackendDetection(evt);
    });
    this.unsubForceStop = this.backend.onForceStop((evt) => {
      void this.forceStopAndRequireRearm(evt?.reason || 'force_stop');
    });
  }

  subscribe(listener: (snap: WakeSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): WakeSnapshot {
    return {
      state: this.state,
      settings: {
        ...this.settings,
        phrases: { ...this.settings.phrases },
      },
      engineStatus: this.engineStatus ? { ...this.engineStatus } : null,
      micLevel: this.micLevel,
      error: this.error,
      localTestCount: this.localTestCount,
      lastDetectedPhrase: this.lastDetectedPhrase,
      lastDetectedAt: this.lastDetectedAt,
      lastConfidence: this.lastConfidence,
      rearmRequired: this.rearmRequired,
      generation: this.generation,
      pushToTalkActive: this.pttActive,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    const trayText =
      this.state === 'locally_listening'
        ? this.settings.testMode
          ? 'Wake test mode (local only)'
          : 'Listening locally for Hey Naina / सुनो नैना'
        : this.state === 'live'
          ? 'In live call'
          : this.state === 'connecting'
            ? 'Connecting…'
            : this.state === 'suspended'
              ? 'Wake paused'
              : '';
    this.backend.setTrayState(trayText);
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private clearCooldown(): void {
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }

  async refreshEngineStatus(): Promise<DesktopWakeEngineStatus> {
    const status = await this.backend.getStatus();
    this.engineStatus = status;
    this.emit();
    return status;
  }

  async updateSettings(patch: Partial<WakeSettings>): Promise<void> {
    const next: WakeSettings = {
      ...this.settings,
      ...patch,
      phrases: {
        ...this.settings.phrases,
        ...(patch.phrases ?? {}),
      },
    };
    if (!next.phrases.heyNaina && !next.phrases.sunoNaina) {
      next.enabled = false;
    }
    this.settings = next;
    saveWakeSettings(next, this.storage);

    if (!next.enabled) {
      await this.disableCompletely('user_disabled');
      return;
    }

    this.rearmRequired = false;
    this.error = null;
    if (this.sessionBusy || this.quietSuspended || this.pttActive) {
      this.state = 'suspended';
      this.emit();
      return;
    }
    await this.armLocalListening();
  }

  async armLocalListening(): Promise<void> {
    if (this.disposed || !this.settings.enabled || this.rearmRequired) return;
    if (this.sessionBusy || this.quietSuspended || this.pttActive) {
      await this.releaseStreamerOnly();
      this.state = 'suspended';
      this.emit();
      return;
    }
    if (!this.backend.isAvailable()) {
      this.state = 'error';
      this.error = 'Local offline wake word requires the Naina Desktop app.';
      this.emit();
      return;
    }

    this.clearCooldown();
    await this.releaseStreamerOnly();
    const myGen = ++this.generation;
    this.state = 'arming';
    this.error = null;
    this.micLevel = 0;
    this.emit();

    const cfgRes = await this.backend.configure({
      enabled: true,
      testMode: this.settings.testMode,
      suspended: false,
      generation: myGen,
      sensitivity: this.settings.sensitivity,
      phrases: this.settings.phrases,
    });

    if (this.disposed || myGen !== this.generation || !this.settings.enabled) {
      void this.backend.disable(true);
      return;
    }

    if (!cfgRes.ok) {
      this.state = 'error';
      this.error = cfgRes.error || 'Could not initialize offline wake-word engine.';
      this.emit();
      return;
    }

    if (cfgRes.status) {
      this.engineStatus = cfgRes.status;
    }

    const streamer = this.createStreamer();
    this.streamer = streamer;
    try {
      await streamer.start(
        {
          onLevel: (rms) => {
            if (myGen !== this.generation || this.state !== 'locally_listening') return;
            this.micLevel = rms;
            this.emit();
          },
          onFrame: (pcmBuffer) => {
            // Strictly local IPC to offline Vosk worker — NEVER sent to WebSocket/Gemini!
            if (myGen !== this.generation || this.state !== 'locally_listening') return;
            this.backend.feedPcm(arrayBufferToBase64(pcmBuffer), myGen);
          },
          onError: (err) => {
            if (myGen !== this.generation) return;
            void this.handleCaptureLoss(err.message || 'Microphone access error.');
          },
          onEnded: () => {
            if (myGen !== this.generation) return;
            void this.handleCaptureLoss('Microphone disconnected or permission revoked.');
          },
        },
        'live'
      );
    } catch (err) {
      if (myGen !== this.generation) return;
      await this.releaseStreamerOnly();
      await this.backend.disable(true);
      this.rearmRequired = true;
      this.settings = { ...this.settings, enabled: false };
      saveWakeSettings(this.settings, this.storage);
      this.state = 'error';
      this.error = err instanceof Error ? err.message : 'Microphone unavailable for wake listening.';
      this.emit();
      return;
    }

    if (this.disposed || myGen !== this.generation || !this.settings.enabled) {
      await this.releaseStreamerOnly();
      return;
    }

    this.state = 'locally_listening';
    this.emit();
  }

  private async handleCaptureLoss(message: string): Promise<void> {
    this.generation += 1;
    await this.releaseStreamerOnly();
    await this.backend.disable(true);
    // Revocation / device loss disables automatic reconnection until safe user action
    this.rearmRequired = true;
    this.settings = { ...this.settings, enabled: false };
    saveWakeSettings(this.settings, this.storage);
    this.state = 'error';
    this.error = message;
    this.micLevel = 0;
    this.emit();
  }

  private async releaseStreamerOnly(): Promise<void> {
    const s = this.streamer;
    this.streamer = null;
    this.micLevel = 0;
    if (s) {
      try {
        await s.stop();
      } catch {
        // Ignore
      }
    }
  }

  async handleBackendDetection(evt: DesktopWakeDetectedEvent): Promise<void> {
    if (this.disposed) return;
    if (this.state !== 'locally_listening') return;
    if (!this.settings.enabled || this.rearmRequired || this.sessionBusy || this.quietSuspended || this.pttActive) {
      return;
    }
    if (evt.generation !== this.generation) {
      // Drop delayed stale trigger from a previous generation
      return;
    }
    if (this.activationInFlight) {
      return;
    }

    this.lastDetectedPhrase = evt.label;
    this.lastDetectedAt = Date.now();
    this.lastConfidence = evt.confidence;

    if (this.settings.testMode) {
      this.localTestCount += 1;
      await this.backend.reset(this.generation);
      if (this.settings.soundCue) {
        // Suspend momentarily so chime never self-triggers
        const prevGen = this.generation;
        this.state = 'cooldown';
        this.emit();
        await this.playCue();
        if (this.generation === prevGen && this.settings.enabled && this.settings.testMode) {
          this.state = 'locally_listening';
          this.emit();
        }
      } else {
        this.emit();
      }
      return;
    }

    // Real activation path: invalidate generation, release local mic FIRST, optional cue, then start ONE live session
    this.activationInFlight = true;
    const activationGen = ++this.generation;
    this.state = 'connecting';
    this.emit();

    try {
      await this.releaseStreamerOnly();
      await this.backend.disable(false);
      if (this.settings.soundCue) {
        await this.playCue();
      }
      if (this.disposed || activationGen !== this.generation || this.rearmRequired) {
        return;
      }
      await this.onWakeActivate(evt, activationGen);
    } catch (err) {
      if (activationGen === this.generation) {
        this.state = 'error';
        this.error = err instanceof Error ? err.message : 'Failed to start voice session.';
        this.emit();
      }
    } finally {
      this.activationInFlight = false;
    }
  }

  /** Notify WakeWordManager when manual Start, Test mic, Live call, or Disconnect changes. */
  async notifySessionStatus(status: 'idle' | 'connecting' | 'live' | 'mic_testing' | 'error'): Promise<void> {
    if (this.disposed) return;

    if (status === 'connecting') {
      this.sessionBusy = true;
      this.clearCooldown();
      if (this.state !== 'connecting') {
        this.generation += 1;
        await this.releaseStreamerOnly();
        await this.backend.disable(false);
      }
      this.state = 'connecting';
      this.emit();
      return;
    }

    if (status === 'live' || status === 'mic_testing') {
      this.sessionBusy = true;
      this.clearCooldown();
      if (this.streamer) {
        this.generation += 1;
        await this.releaseStreamerOnly();
        await this.backend.disable(false);
      }
      this.state = status === 'live' ? 'live' : 'suspended';
      this.emit();
      return;
    }

    // Returned to idle / error
    this.sessionBusy = false;
    if (status === 'error') {
      if (this.settings.enabled && !this.rearmRequired) {
        this.state = 'suspended';
        this.emit();
      }
      return;
    }

    if (!this.settings.enabled || this.rearmRequired) {
      await this.releaseStreamerOnly();
      this.state = 'off';
      this.emit();
      return;
    }

    if (this.quietSuspended || this.pttActive) {
      this.state = 'suspended';
      this.emit();
      return;
    }

    // Brief cooldown after a call ends so speaker tail cannot self-trigger
    this.clearCooldown();
    this.state = 'cooldown';
    this.emit();
    const expectedGen = this.generation;
    this.cooldownTimer = setTimeout(() => {
      this.cooldownTimer = null;
      if (
        !this.disposed &&
        expectedGen === this.generation &&
        this.settings.enabled &&
        !this.rearmRequired &&
        !this.sessionBusy &&
        !this.quietSuspended &&
        !this.pttActive
      ) {
        void this.armLocalListening();
      }
    }, this.cooldownMs);
  }

  async setQuietSuspended(active: boolean): Promise<void> {
    if (this.quietSuspended === active) return;
    this.quietSuspended = active;
    if (active) {
      this.clearCooldown();
      this.generation += 1;
      await this.releaseStreamerOnly();
      await this.backend.disable(false);
      if (this.settings.enabled) {
        this.state = 'suspended';
        this.emit();
      }
      return;
    }
    if (this.settings.enabled && !this.rearmRequired && !this.sessionBusy && !this.pttActive) {
      await this.armLocalListening();
    }
  }

  async setPushToTalkActive(active: boolean): Promise<void> {
    if (this.pttActive === active) return;
    this.pttActive = active;
    if (active) {
      this.clearCooldown();
      this.generation += 1;
      await this.releaseStreamerOnly();
      await this.backend.disable(false);
      if (this.settings.enabled) {
        this.state = 'suspended';
        this.emit();
      }
      return;
    }
    this.emit();
  }

  async disableCompletely(_reason = 'user_stop'): Promise<void> {
    this.clearCooldown();
    this.generation += 1;
    this.activationInFlight = false;
    this.settings = { ...this.settings, enabled: false };
    saveWakeSettings(this.settings, this.storage);
    await this.releaseStreamerOnly();
    await this.backend.disable(true);
    this.error = null;
    this.state = 'off';
    this.emit();
  }

  async forceStopAndRequireRearm(reason: string): Promise<void> {
    this.clearCooldown();
    this.generation += 1;
    this.activationInFlight = false;
    this.rearmRequired = true;
    this.pttActive = false;
    this.settings = { ...this.settings, enabled: false };
    saveWakeSettings(this.settings, this.storage);
    await this.releaseStreamerOnly();
    await this.backend.disable(true);
    this.state = 'off';
    this.error =
      reason === 'emergency_stop' || reason === 'tray_emergency_stop'
        ? 'Stopped by Emergency Stop — re-enable manually when ready.'
        : reason === 'screen_locked' || reason === 'system_suspend'
          ? 'Stopped because Windows locked or slept — re-enable manually.'
          : null;
    this.emit();
  }

  resetLocalTestCounter(): void {
    this.localTestCount = 0;
    this.lastDetectedPhrase = null;
    this.lastDetectedAt = null;
    this.lastConfidence = null;
    this.emit();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.clearCooldown();
    this.generation += 1;
    this.unsubDetected?.();
    this.unsubForceStop?.();
    this.unsubDetected = null;
    this.unsubForceStop = null;
    await this.releaseStreamerOnly();
    await this.backend.disable(true);
    this.listeners.clear();
  }
}
