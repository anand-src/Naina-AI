import { computeRms, decodePcm16LEToFloat32, OUTPUT_SAMPLE_RATE } from './audio/pcm';
import { SpeechTrack, rest } from './motion/speech';

export interface AudioPlayerCallbacks {
  onPlaybackStateChange?: (isPlaying: boolean) => void;
  onPlaybackLevel?: (rms: number) => void;
}

export class AudioPlayer {
  private context: AudioContext | null = null;
  private outputGain: GainNode | null = null;
  private muted = false;
  private activeSources = new Set<AudioBufferSourceNode>();
  private cues = new Map<AudioBufferSourceNode, { start: number; track: SpeechTrack }>();
  private nextStartTime = 0;
  private playing = false;
  private callbacks: AudioPlayerCallbacks;
  private levelTimer: ReturnType<typeof setInterval> | null = null;
  private currentRms = 0;

  constructor(callbacks: AudioPlayerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private ensureContext(): AudioContext {
    if (!this.context || this.context.state === 'closed') {
      this.context = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
      this.outputGain = typeof this.context.createGain === 'function' ? this.context.createGain() : null;
      if (this.outputGain) {
        this.outputGain.gain.value = this.muted ? 0 : 1;
        this.outputGain.connect(this.context.destination);
      }
    }
    return this.context;
  }

  setOutputMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    if (this.outputGain) {
      this.outputGain.gain.value = this.muted ? 0 : this.gainLevel;
    }
  }

  private gainLevel = 1.0;

  setVolumeGain(gain: number): number {
    const clamped = Math.max(0.25, Math.min(2.0, Number(gain) || 1.0));
    this.gainLevel = clamped;
    if (this.outputGain && !this.muted) {
      this.outputGain.gain.value = clamped;
    }
    return this.gainLevel;
  }

  getVolumeGain(): number {
    return this.gainLevel;
  }

  async prime(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  }

  enqueuePcm16(pcmBuffer: ArrayBuffer): void {
    const samples = decodePcm16LEToFloat32(pcmBuffer);
    if (samples.length === 0) return;

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const audioBuffer = ctx.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(samples, 0);
    this.enqueueBuffer(ctx, audioBuffer, samples);
  }

  async enqueueWav(wavBuffer: ArrayBuffer, canPlay: () => boolean): Promise<void> {
    const ctx = this.ensureContext();
    const decoded = await ctx.decodeAudioData(wavBuffer);
    if (this.context !== ctx || !canPlay() || !decoded.length) return;
    if (ctx.state === 'suspended') await ctx.resume();
    if (this.context !== ctx || !canPlay()) return;
    this.enqueueBuffer(ctx, decoded, decoded.getChannelData(0));
  }

  private enqueueBuffer(ctx: AudioContext, audioBuffer: AudioBuffer, samples: Float32Array): void {
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.outputGain ?? ctx.destination);

    // Schedule strictly in order without gaps or overlaps.
    const leadMargin = 0.015;
    const startAt = Math.max(ctx.currentTime + leadMargin, this.nextStartTime);
    const duration = audioBuffer.duration;
    this.nextStartTime = startAt + duration;

    const chunkRms = computeRms(samples);
    this.currentRms = Math.max(this.currentRms * 0.4, chunkRms);

    this.activeSources.add(source);
    this.cues.set(source, { start: startAt, track: new SpeechTrack(samples, audioBuffer.sampleRate || OUTPUT_SAMPLE_RATE) });
    if (!this.playing) {
      this.playing = true;
      this.callbacks.onPlaybackStateChange?.(true);
    }
    this.callbacks.onPlaybackLevel?.(this.currentRms);
    this.startLevelDecay();

    source.onended = () => {
      source.disconnect();
      this.activeSources.delete(source);
      this.cues.delete(source);
      if (this.activeSources.size === 0) {
        this.nextStartTime = 0;
        this.currentRms = 0;
        this.stopLevelDecay();
        if (this.playing) {
          this.playing = false;
          this.callbacks.onPlaybackLevel?.(0);
          this.callbacks.onPlaybackStateChange?.(false);
        }
      }
    };

    source.start(startAt);
  }

  /** Immediately stop all active & queued playback for barge-in interruption. */
  interrupt(): void {
    const sources = Array.from(this.activeSources);
    this.activeSources.clear();
    this.cues.clear();
    this.nextStartTime = 0;
    this.currentRms = 0;
    this.stopLevelDecay();

    for (const source of sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Source may have already stopped
      }
      try {
        source.disconnect();
      } catch {
        // Ignore
      }
    }

    if (this.playing) {
      this.playing = false;
      this.callbacks.onPlaybackLevel?.(0);
      this.callbacks.onPlaybackStateChange?.(false);
    } else {
      this.callbacks.onPlaybackLevel?.(0);
    }
  }

  readMouth() {
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running') return rest;
    // Use the audio clock so queued responses cannot move the lips prematurely.
    const now = ctx.currentTime - Math.max(0, (ctx.outputLatency || 0) - .025);
    for (const {start, track} of this.cues.values()) {
      if (now < start) break;
      if (now < start + track.duration) return track.at(now - start);
    }
    return rest;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getActiveSourceCount(): number {
    return this.activeSources.size;
  }

  async dispose(): Promise<void> {
    this.interrupt();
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

  private startLevelDecay(): void {
    if (this.levelTimer) return;
    this.levelTimer = setInterval(() => {
      if (!this.playing) {
        this.stopLevelDecay();
        return;
      }
      this.currentRms *= 0.85;
      this.callbacks.onPlaybackLevel?.(this.currentRms);
    }, 60);
  }

  private stopLevelDecay(): void {
    if (this.levelTimer) {
      clearInterval(this.levelTimer);
      this.levelTimer = null;
    }
  }
}
