import { CAPTURE_FRAME_SAMPLES, INPUT_SAMPLE_RATE } from './audio/pcm';
import { createNainaError } from './StateManager';
import type { NainaError } from './types';

export interface AudioStreamerCallbacks {
  onFrame?: (pcm16Buffer: ArrayBuffer, rms: number) => void;
  onLevel?: (rms: number) => void;
  onError?: (error: NainaError) => void;
  onEnded?: () => void;
}

export interface AudioStreamerOptions {
  workletUrl?: string;
  micTestTimeoutMs?: number;
}

export function mapMediaError(err: unknown): NainaError {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return createNainaError('mic_denied', 'Microphone access was blocked by the user or browser.');
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return createNainaError('no_mic', 'No active microphone input device was found.');
  }
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return createNainaError('unsupported_browser', message || 'Web Audio / AudioWorklet is unavailable.');
  }
  return createNainaError('unknown', message || 'Could not initialize microphone capture.');
}

export class AudioStreamer {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentSink: GainNode | null = null;
  private testTimer: ReturnType<typeof setTimeout> | null = null;
  private muted = false;
  private disposed = false;
  private readonly workletUrl: string;
  private readonly micTestTimeoutMs: number;

  constructor(options: AudioStreamerOptions = {}) {
    this.workletUrl = options.workletUrl ?? '/capture.js';
    this.micTestTimeoutMs = options.micTestTimeoutMs ?? 15000;
  }

  static isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof AudioContext !== 'undefined' &&
      typeof AudioWorkletNode !== 'undefined'
    );
  }

  async start(
    callbacks: AudioStreamerCallbacks,
    mode: 'live' | 'test' = 'live'
  ): Promise<void> {
    this.disposed = false;
    this.muted = false;

    if (!AudioStreamer.isSupported()) {
      const err = createNainaError(
        'unsupported_browser',
        'This browser does not support getUserMedia or AudioWorklet capture.'
      );
      callbacks.onError?.(err);
      throw err;
    }

    let mediaStream: MediaStream;
    try {
      // Request microphone ONLY (never camera, screen, or system audio).
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      const mapped = mapMediaError(err);
      if (!this.disposed) {
        callbacks.onError?.(mapped);
      }
      throw mapped;
    }

    // Handle Stop/Cancel called while microphone permission prompt was pending.
    if (this.disposed) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      return;
    }

    this.stream = mediaStream;

    for (const track of mediaStream.getAudioTracks()) {
      track.onended = () => {
        if (!this.disposed) {
          void this.stop();
          callbacks.onEnded?.();
        }
      };
    }

    try {
      const ctx = new AudioContext();
      this.context = ctx;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (this.disposed) {
        await this.stop();
        return;
      }

      await ctx.audioWorklet.addModule(this.workletUrl);
      if (this.disposed) {
        await this.stop();
        return;
      }

      const source = ctx.createMediaStreamSource(mediaStream);
      const worklet = new AudioWorkletNode(ctx, 'naina-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: {
          targetSampleRate: INPUT_SAMPLE_RATE,
          frameSamples: CAPTURE_FRAME_SAMPLES,
        },
      });

      // Keep audio graph alive without routing mic back to speakers.
      const sink = ctx.createGain();
      sink.gain.value = 0;

      worklet.port.onmessage = (event: MessageEvent<{ type: string; buffer?: ArrayBuffer; rms?: number }>) => {
        if (this.disposed || event.data?.type !== 'pcm' || !event.data.buffer) return;
        const rms = event.data.rms ?? 0;
        if (this.muted) {
          callbacks.onLevel?.(0);
          return;
        }
        callbacks.onLevel?.(rms);
        if (mode === 'live') {
          callbacks.onFrame?.(event.data.buffer, rms);
        }
      };

      source.connect(worklet);
      worklet.connect(sink);
      sink.connect(ctx.destination);

      this.sourceNode = source;
      this.workletNode = worklet;
      this.silentSink = sink;

      if (mode === 'test' && this.micTestTimeoutMs > 0) {
        this.testTimer = setTimeout(() => {
          if (!this.disposed) {
            void this.stop().then(() => callbacks.onEnded?.());
          }
        }, this.micTestTimeoutMs);
      }
    } catch (err) {
      await this.stop();
      const mapped = mapMediaError(err);
      callbacks.onError?.(mapped);
      throw mapped;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  async stop(): Promise<void> {
    this.disposed = true;
    this.muted = false;

    if (this.testTimer) {
      clearTimeout(this.testTimer);
      this.testTimer = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'stop' });
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore teardown errors
      }
      this.workletNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }

    if (this.silentSink) {
      try {
        this.silentSink.disconnect();
      } catch {
        // Ignore
      }
      this.silentSink = null;
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.stream = null;
    }

    if (this.context) {
      const ctx = this.context;
      this.context = null;
      if (ctx.state !== 'closed') {
        try {
          await ctx.close();
        } catch {
          // Ignore
        }
      }
    }
  }
}
