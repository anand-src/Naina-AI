export interface HandsFreeVadOptions {
  sampleRate?: number;
  frameSamples?: number;
  preRollFrames?: number;
  minSpeechRms?: number;
  bargeInRms?: number;
  bargeInFrames?: number;
  echoTailMs?: number;
  minVoicedMs?: number;
  hangoverMs?: number;
  maxDurationMs?: number;
  maxBytes?: number;
}

export interface VadSpeechStartEvent {
  bargeIn: boolean;
  rms: number;
  atMs: number;
}

export interface VadUtteranceEvent {
  pcmBuffer: ArrayBuffer;
  durationMs: number;
  voicedMs: number;
  avgRms: number;
  peakRms: number;
  bargeIn: boolean;
  endpointVerified: boolean;
}

export interface HandsFreeVadCallbacks {
  onSpeechStart?: (event: VadSpeechStartEvent) => void;
  onUtteranceEnd?: (event: VadUtteranceEvent) => void;
}

/**
 * Bounded in-memory Voice Activity Detection (VAD) and Speech Endpoint Detector
 * for natural hands-free voice turns over the single authoritative 16 kHz PCM stream.
 *
 * - Adaptive noise-floor tracking
 * - Pre-roll ring buffer so leading syllables are never clipped
 * - Assistant playback echo suppression + deliberate barge-in detection
 * - Hangover silence endpointing; hits max duration with `endpointVerified: false`
 *   so incomplete speech is never executed blindly on timeout
 */
export class HandsFreeVad {
  private readonly sampleRate: number;
  private readonly frameSamples: number;
  private readonly frameMs: number;
  private readonly preRollFrames: number;
  private readonly minSpeechRms: number;
  private readonly bargeInRms: number;
  private readonly bargeInFramesRequired: number;
  private readonly echoTailMs: number;
  private readonly minVoicedMs: number;
  private readonly hangoverFramesRequired: number;
  private readonly maxDurationMs: number;
  private readonly maxBytes: number;

  private preRoll: ArrayBuffer[] = [];
  private frames: ArrayBuffer[] = [];
  private totalBytes = 0;
  private inSpeech = false;
  private speechStartAt = 0;
  private voicedFrames = 0;
  private silenceFrames = 0;
  private rmsSum = 0;
  private peakRms = 0;
  private bargeInStarted = false;
  private consecutiveBargeInFrames = 0;
  private noiseFloor = 0.003;
  private lastAssistantSpeakingAt = 0;

  constructor(options: HandsFreeVadOptions = {}) {
    this.sampleRate = options.sampleRate ?? 16000;
    this.frameSamples = options.frameSamples ?? 640;
    this.frameMs = Math.round((this.frameSamples / this.sampleRate) * 1000);
    this.preRollFrames = options.preRollFrames ?? 8;
    this.minSpeechRms = options.minSpeechRms ?? 0.012;
    this.bargeInRms = options.bargeInRms ?? 0.045;
    this.bargeInFramesRequired = options.bargeInFrames ?? 2;
    this.echoTailMs = options.echoTailMs ?? 320;
    this.minVoicedMs = options.minVoicedMs ?? 240;
    this.hangoverFramesRequired = Math.max(4, Math.ceil((options.hangoverMs ?? 640) / this.frameMs));
    this.maxDurationMs = options.maxDurationMs ?? 8000;
    this.maxBytes = options.maxBytes ?? 256_000;
  }

  isCapturing(): boolean {
    return this.inSpeech;
  }

  getNoiseFloor(): number {
    return this.noiseFloor;
  }

  reset(): void {
    this.preRoll = [];
    this.frames = [];
    this.totalBytes = 0;
    this.inSpeech = false;
    this.speechStartAt = 0;
    this.voicedFrames = 0;
    this.silenceFrames = 0;
    this.rmsSum = 0;
    this.peakRms = 0;
    this.bargeInStarted = false;
    this.consecutiveBargeInFrames = 0;
  }

  processFrame(
    pcm16Buffer: ArrayBuffer,
    rms: number,
    nowMs: number,
    context: { assistantSpeaking?: boolean } = {},
    callbacks: HandsFreeVadCallbacks = {}
  ): void {
    if (!pcm16Buffer || pcm16Buffer.byteLength === 0) return;

    const speakingNow = Boolean(context.assistantSpeaking);
    if (speakingNow) {
      this.lastAssistantSpeakingAt = nowMs;
    }
    const inEchoSuppressionWindow =
      speakingNow || (this.lastAssistantSpeakingAt > 0 && nowMs - this.lastAssistantSpeakingAt < this.echoTailMs);

    const speechThreshold = Math.max(this.minSpeechRms, this.noiseFloor * 2.6);

    if (!this.inSpeech) {
      if (inEchoSuppressionWindow) {
        if (rms >= this.bargeInRms) {
          this.consecutiveBargeInFrames += 1;
          this.pushPreRoll(pcm16Buffer);
          if (this.consecutiveBargeInFrames >= this.bargeInFramesRequired) {
            this.beginUtterance(nowMs, rms, true, callbacks);
          }
        } else {
          this.consecutiveBargeInFrames = 0;
          this.pushPreRoll(pcm16Buffer);
        }
        return;
      }

      this.consecutiveBargeInFrames = 0;
      if (rms >= speechThreshold) {
        this.pushPreRoll(pcm16Buffer);
        this.beginUtterance(nowMs, rms, false, callbacks);
      } else {
        // Slowly adapt noise floor only during genuine quiet periods
        this.noiseFloor = Math.min(0.015, Math.max(0.001, this.noiseFloor * 0.94 + rms * 0.06));
        this.pushPreRoll(pcm16Buffer);
      }
      return;
    }

    // Active speech buffering
    if (this.totalBytes + pcm16Buffer.byteLength > this.maxBytes || nowMs - this.speechStartAt >= this.maxDurationMs) {
      // Max duration reached without silence endpoint: emit with endpointVerified=false so incomplete commands never execute blindly
      this.finishUtterance(nowMs, false, callbacks);
      return;
    }

    this.frames.push(pcm16Buffer);
    this.totalBytes += pcm16Buffer.byteLength;
    this.rmsSum += rms;
    if (rms > this.peakRms) this.peakRms = rms;

    const activeThreshold = inEchoSuppressionWindow ? this.bargeInRms * 0.75 : speechThreshold * 0.82;
    if (rms >= activeThreshold) {
      this.voicedFrames += 1;
      this.silenceFrames = 0;
    } else {
      this.silenceFrames += 1;
      if (this.silenceFrames >= this.hangoverFramesRequired) {
        const voicedMs = this.voicedFrames * this.frameMs;
        if (voicedMs >= this.minVoicedMs) {
          this.finishUtterance(nowMs, true, callbacks);
        } else {
          // Short transient noise spike (cough/click) — discard cleanly
          this.reset();
        }
      }
    }
  }

  private pushPreRoll(frame: ArrayBuffer): void {
    this.preRoll.push(frame);
    while (this.preRoll.length > this.preRollFrames) {
      this.preRoll.shift();
    }
  }

  private beginUtterance(
    nowMs: number,
    rms: number,
    bargeIn: boolean,
    callbacks: HandsFreeVadCallbacks
  ): void {
    this.inSpeech = true;
    this.speechStartAt = nowMs;
    this.voicedFrames = Math.max(1, this.consecutiveBargeInFrames);
    this.silenceFrames = 0;
    this.bargeInStarted = bargeIn;
    this.consecutiveBargeInFrames = 0;
    this.frames = [...this.preRoll];
    this.preRoll = [];
    this.totalBytes = this.frames.reduce((sum, f) => sum + f.byteLength, 0);
    this.rmsSum = rms;
    this.peakRms = rms;
    callbacks.onSpeechStart?.({ bargeIn, rms, atMs: nowMs });
  }

  private finishUtterance(
    nowMs: number,
    endpointVerified: boolean,
    callbacks: HandsFreeVadCallbacks
  ): void {
    const frames = this.frames;
    const totalBytes = this.totalBytes;
    const voicedMs = this.voicedFrames * this.frameMs;
    const durationMs = Math.max(this.frameMs, Math.round(nowMs - this.speechStartAt));
    const avgRms = frames.length > 0 ? this.rmsSum / frames.length : 0;
    const peakRms = this.peakRms;
    const bargeIn = this.bargeInStarted;

    this.reset();

    if (totalBytes === 0 || frames.length === 0) return;

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const f of frames) {
      merged.set(new Uint8Array(f), offset);
      offset += f.byteLength;
    }

    callbacks.onUtteranceEnd?.({
      pcmBuffer: merged.buffer,
      durationMs,
      voicedMs,
      avgRms,
      peakRms,
      bargeIn,
      endpointVerified,
    });
  }
}
