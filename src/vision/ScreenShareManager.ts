import { createEmptyScreenStats } from '../StateManager';
import type {
  NainaError,
  ScreenQualityPreset,
  ScreenShareConfig,
  ScreenShareStats,
  ScreenShareStatus,
} from '../types';
import { FrameProcessor, type ProcessedFrame } from './FrameProcessor';
import { ScreenCapture, type ScreenCaptureResult } from './ScreenCapture';
import { ScreenChangeDetector } from './ScreenChangeDetector';

export const MIN_CAPTURE_INTERVAL_MS = 1000; // <= 1 FPS documented Gemini Live limit
export const DEFAULT_CAPTURE_INTERVAL_MS = 1500;

export interface ScreenShareCallbacks {
  onStatusChange: (
    status: ScreenShareStatus,
    details?: { error?: NainaError | null; label?: string | null; resetStats?: boolean }
  ) => void;
  onStatsChange: (stats: ScreenShareStats) => void;
  onFrameReady: (frame: ProcessedFrame) => boolean;
  canSendFrame: () => boolean;
}

export interface ScreenShareDeps {
  capture?: ScreenCapture;
  processor?: FrameProcessor;
  detector?: ScreenChangeDetector;
  createVideoElement?: () => HTMLVideoElement;
}

export function normalizeCaptureInterval(intervalMs: number): number {
  if (!Number.isFinite(intervalMs)) return DEFAULT_CAPTURE_INTERVAL_MS;
  return Math.max(MIN_CAPTURE_INTERVAL_MS, Math.round(intervalMs));
}

export class ScreenShareManager {
  private readonly capture: ScreenCapture;
  private readonly processor: FrameProcessor;
  private readonly detector: ScreenChangeDetector;
  private readonly createVideoElement: () => HTMLVideoElement;

  private videoEl: HTMLVideoElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private callbacks: ScreenShareCallbacks | null = null;
  private config: ScreenShareConfig = {
    qualityPreset: 'standard',
    intervalMs: DEFAULT_CAPTURE_INTERVAL_MS,
    showPreview: true,
  };
  private status: ScreenShareStatus = 'off';
  private stats: ScreenShareStats = createEmptyScreenStats();
  private backpressureSteps = 0;
  private requestToken = 0;

  constructor(deps: ScreenShareDeps = {}) {
    this.capture = deps.capture ?? new ScreenCapture();
    this.processor = deps.processor ?? new FrameProcessor();
    this.detector = deps.detector ?? new ScreenChangeDetector();
    this.createVideoElement =
      deps.createVideoElement ??
      (() => {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.autoplay = true;
        return video;
      });
  }

  getStream(): MediaStream | null {
    return this.capture.getStream();
  }

  getStatus(): ScreenShareStatus {
    return this.status;
  }

  getStats(): ScreenShareStats {
    return { ...this.stats };
  }

  updateConfig(next: Partial<ScreenShareConfig>): void {
    const prevInterval = this.config.intervalMs;
    const nextInterval =
      next.intervalMs !== undefined
        ? normalizeCaptureInterval(next.intervalMs)
        : prevInterval;

    this.config = {
      ...this.config,
      ...next,
      intervalMs: nextInterval,
    };

    if (this.status === 'active' && nextInterval !== prevInterval) {
      this.restartTimer();
    }
  }

  async start(config: ScreenShareConfig, callbacks: ScreenShareCallbacks): Promise<boolean> {
    this.callbacks = callbacks;
    this.config = {
      ...config,
      intervalMs: normalizeCaptureInterval(config.intervalMs),
    };

    const token = ++this.requestToken;
    this.setStatus('requesting', { error: null, resetStats: true });

    let result: ScreenCaptureResult;
    try {
      result = await this.capture.start(() => this.handleBrowserEnded());
    } catch (err) {
      if (token !== this.requestToken) return false;
      const nainaErr = err as NainaError;
      const nextStatus: ScreenShareStatus =
        nainaErr.code === 'screen_denied' ? 'denied' : 'error';
      this.setStatus(nextStatus, { error: nainaErr, label: null });
      return false;
    }

    if (token !== this.requestToken) {
      this.capture.stop();
      return false;
    }

    this.stats = createEmptyScreenStats();
    this.backpressureSteps = 0;
    this.detector.reset();
    await this.attachVideoStream(result.stream);

    if (token !== this.requestToken) {
      this.stop('stopped');
      return false;
    }

    this.setStatus('active', { error: null, label: result.label });
    this.callbacks?.onStatsChange({ ...this.stats });

    // Start interval first, then schedule the prompt initial frame (restartTimer clears timers).
    this.restartTimer();
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      this.tickCapture();
    }, 120);
    return true;
  }

  async changeSource(): Promise<boolean> {
    if (this.status !== 'active' && this.status !== 'paused') {
      return false;
    }
    const previousStatus = this.status;
    const token = ++this.requestToken;

    let result: ScreenCaptureResult;
    try {
      result = await this.capture.replaceSource(() => this.handleBrowserEnded());
    } catch (err) {
      if (token !== this.requestToken) return false;
      // If user cancelled the source picker while sharing, keep previous active sharing running.
      const nainaErr = err as NainaError;
      if (nainaErr.code === 'screen_denied' && this.capture.getStream()) {
        return false;
      }
      this.stop('error', nainaErr);
      return false;
    }

    if (token !== this.requestToken) {
      this.capture.stop();
      return false;
    }

    this.detector.reset();
    this.backpressureSteps = 0;
    await this.attachVideoStream(result.stream);
    this.setStatus(previousStatus, { error: null, label: result.label });
    if (previousStatus === 'active') {
      this.tickCapture();
    }
    return true;
  }

  pause(): void {
    if (this.status !== 'active') return;
    this.clearTimers();
    this.setStatus('paused');
  }

  resume(): void {
    if (this.status !== 'paused') return;
    this.detector.reset();
    this.setStatus('active');
    this.tickCapture();
    this.restartTimer();
  }

  stop(
    finalStatus: Extract<ScreenShareStatus, 'off' | 'stopped' | 'error'> = 'stopped',
    error: NainaError | null = null
  ): void {
    this.requestToken += 1;
    this.clearTimers();
    this.capture.stop();

    if (this.videoEl) {
      try {
        this.videoEl.pause();
        this.videoEl.srcObject = null;
      } catch {
        // Ignore
      }
      this.videoEl = null;
    }

    this.processor.dispose();
    this.detector.reset();
    this.backpressureSteps = 0;

    if (this.status !== finalStatus || error) {
      this.setStatus(finalStatus, { error, label: null });
    }
  }

  /** Exposed for deterministic unit/integration ticks without waiting for timers. */
  tickCapture(presetOverride?: ScreenQualityPreset): void {
    if (this.status !== 'active' || !this.videoEl || !this.callbacks) {
      return;
    }

    if (!this.callbacks.canSendFrame()) {
      this.stats.framesDroppedBackpressure += 1;
      this.backpressureSteps = Math.min(3, this.backpressureSteps + 1);
      this.callbacks.onStatsChange({ ...this.stats });
      return;
    }

    const frame = this.processor.captureFrame(
      this.videoEl,
      presetOverride ?? this.config.qualityPreset,
      this.backpressureSteps
    );
    if (!frame) return;

    this.stats.framesCaptured += 1;

    const change = this.detector.evaluate(frame.lumaSample);
    if (change.isDuplicate) {
      this.stats.framesSkippedDuplicate += 1;
      this.callbacks.onStatsChange({ ...this.stats });
      return;
    }

    const accepted = this.callbacks.onFrameReady(frame);
    if (!accepted) {
      this.stats.framesDroppedBackpressure += 1;
      this.backpressureSteps = Math.min(3, this.backpressureSteps + 1);
    } else {
      this.stats.framesSent += 1;
      this.stats.lastFrameBytes = frame.byteLength;
      this.stats.lastFrameWidth = frame.width;
      this.stats.lastFrameHeight = frame.height;
      this.stats.lastAdaptiveQuality = frame.quality;
      this.backpressureSteps = Math.max(0, this.backpressureSteps - 1);
    }

    this.callbacks.onStatsChange({ ...this.stats });
  }

  private async attachVideoStream(stream: MediaStream): Promise<void> {
    if (!this.videoEl) {
      this.videoEl = this.createVideoElement();
    }
    this.videoEl.srcObject = stream;
    try {
      await this.videoEl.play();
    } catch {
      // Headless/mocked video elements may resolve or throw harmlessly
    }
  }

  private handleBrowserEnded(): void {
    if (this.status === 'off' || this.status === 'stopped') return;
    this.stop('stopped');
  }

  private restartTimer(): void {
    this.clearTimers();
    const interval = normalizeCaptureInterval(this.config.intervalMs);
    this.timer = setInterval(() => {
      this.tickCapture();
    }, interval);
  }

  private clearTimers(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private setStatus(
    status: ScreenShareStatus,
    details?: { error?: NainaError | null; label?: string | null; resetStats?: boolean }
  ): void {
    this.status = status;
    this.callbacks?.onStatusChange(status, details);
  }
}
