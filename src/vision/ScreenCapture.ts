import { createNainaError } from '../StateManager';
import type { NainaError } from '../types';

export interface ScreenCaptureResult {
  stream: MediaStream;
  label: string;
}

export function mapScreenError(err: unknown): NainaError {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'AbortError') {
    return createNainaError(
      'screen_denied',
      'Screen sharing permission was cancelled or denied.'
    );
  }
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return createNainaError(
      'screen_unsupported',
      message || 'Screen sharing (getDisplayMedia) is not supported in this browser.'
    );
  }
  return createNainaError(
    'screen_capture_error',
    message || 'Could not start screen capture.'
  );
}

export function describeDisplayTrack(track: MediaStreamTrack | undefined): string {
  if (!track) return 'Shared screen';
  const settings = typeof track.getSettings === 'function' ? track.getSettings() : {};
  const surface = (settings as { displaySurface?: string }).displaySurface;
  if (surface === 'monitor') return 'Entire screen';
  if (surface === 'window') return track.label ? `Window · ${track.label}` : 'Application window';
  if (surface === 'browser') return track.label ? `Tab · ${track.label}` : 'Browser tab';
  return track.label || 'Shared screen';
}

export class ScreenCapture {
  private stream: MediaStream | null = null;
  private onBrowserEnded: (() => void) | null = null;

  static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getDisplayMedia)
    );
  }

  getStream(): MediaStream | null {
    return this.stream;
  }

  async start(onBrowserEnded: () => void): Promise<ScreenCaptureResult> {
    if (!ScreenCapture.isSupported()) {
      throw createNainaError(
        'screen_unsupported',
        'getDisplayMedia is unavailable in this browser.'
      );
    }

    const nextStream = await this.acquireDisplayStream();
    this.stop();
    return this.attachStream(nextStream, onBrowserEnded);
  }

  /** Prompt user for a new source; keeps current stream alive if picker is cancelled. */
  async replaceSource(onBrowserEnded: () => void): Promise<ScreenCaptureResult> {
    if (!ScreenCapture.isSupported()) {
      throw createNainaError(
        'screen_unsupported',
        'getDisplayMedia is unavailable in this browser.'
      );
    }

    const nextStream = await this.acquireDisplayStream();
    this.stop();
    return this.attachStream(nextStream, onBrowserEnded);
  }

  private async acquireDisplayStream(): Promise<MediaStream> {
    try {
      // Phase 2 strict privacy: video only, NEVER request system audio or camera.
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 2, max: 5 },
        },
        audio: false,
      });

      // Ensure no unexpected audio tracks remain even if browser returns one.
      for (const audioTrack of stream.getAudioTracks()) {
        try {
          audioTrack.stop();
          stream.removeTrack(audioTrack);
        } catch {
          // Ignore
        }
      }
      return stream;
    } catch (err) {
      throw mapScreenError(err);
    }
  }

  private attachStream(
    stream: MediaStream,
    onBrowserEnded: () => void
  ): ScreenCaptureResult {
    this.stream = stream;
    this.onBrowserEnded = onBrowserEnded;

    const videoTracks = stream.getVideoTracks();
    for (const track of videoTracks) {
      track.onended = () => {
        const cb = this.onBrowserEnded;
        this.stop();
        cb?.();
      };
    }

    return {
      stream,
      label: describeDisplayTrack(videoTracks[0]),
    };
  }

  stop(): void {
    this.onBrowserEnded = null;
    if (!this.stream) return;

    const current = this.stream;
    this.stream = null;

    for (const track of current.getTracks()) {
      track.onended = null;
      try {
        track.stop();
      } catch {
        // Ignore teardown errors
      }
    }
  }
}
