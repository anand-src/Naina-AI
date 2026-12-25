import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioPlayer } from '../../src/AudioPlayer';
import { encodeFloat32ToPcm16LE } from '../../src/audio/pcm';
import { createNainaError, StateManager } from '../../src/StateManager';

class FakeAudioBuffer {
  readonly duration: number;
  readonly sampleRate: number;
  readonly length: number;
  private data: Float32Array;

  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.data = new Float32Array(length);
  }

  copyToChannel(src: Float32Array): void {
    this.data.set(src);
  }
}

class FakeAudioBufferSourceNode {
  buffer: FakeAudioBuffer | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stopped = false;
  disconnected = false;

  connect(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
  start(when = 0): void {
    this.startedAt = when;
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeAudioContext {
  currentTime = 1.0;
  state: AudioContextState = 'running';
  createdSources: FakeAudioBufferSourceNode[] = [];
  closed = false;

  async resume(): Promise<void> {
    this.state = 'running';
  }
  createBuffer(_channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(length, sampleRate);
  }
  createBufferSource(): FakeAudioBufferSourceNode {
    const src = new FakeAudioBufferSourceNode();
    this.createdSources.push(src);
    return src;
  }
  async close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
  }
}

describe('StateManager', () => {
  it('enforces valid lifecycle transitions and ignores stale generation callbacks', () => {
    const sm = new StateManager();
    expect(sm.getState().status).toBe('disconnected');

    const g1 = sm.nextGeneration();
    expect(sm.startConnecting(g1)).toBe(true);
    expect(sm.getState().status).toBe('connecting');

    expect(sm.markSetupReady(g1)).toBe(true);
    expect(sm.getState().status).toBe('listening');

    sm.setSpeaking(true, g1);
    expect(sm.getState().status).toBe('speaking');

    sm.setMuted(true, g1);
    expect(sm.getState().muted).toBe(true);

    // Advance generation (simulates reconnect/end); old generation callbacks must be ignored
    const g2 = sm.nextGeneration();
    sm.disconnect(g2);
    expect(sm.getState().status).toBe('disconnected');

    sm.setSpeaking(true, g1);
    sm.appendCaption('naina', 'stale caption', true, g1);
    sm.fail(createNainaError('connection_dropped', 'stale error'), g1);
    expect(sm.getState().status).toBe('disconnected');
    expect(sm.getState().captions).toHaveLength(0);
    expect(sm.getState().error).toBeNull();
  });
});

describe('AudioPlayer', () => {
  const originalAudioContext = globalThis.AudioContext;

  afterEach(() => {
    globalThis.AudioContext = originalAudioContext;
    vi.restoreAllMocks();
  });

  it('schedules 24 kHz chunks in strict order, tracks end-of-queue speaking state, and flushes on interrupt', async () => {
    let fakeCtx!: FakeAudioContext;
    globalThis.AudioContext = class extends FakeAudioContext {
      constructor() {
        super();
        fakeCtx = this;
      }
    } as unknown as typeof AudioContext;

    const speakingEvents: boolean[] = [];
    const levels: number[] = [];
    const player = new AudioPlayer({
      onPlaybackStateChange: (playing) => speakingEvents.push(playing),
      onPlaybackLevel: (rms) => levels.push(rms),
    });

    const chunkSamples = new Float32Array(2400).fill(0.4); // 100 ms @ 24 kHz
    const pcmChunk = encodeFloat32ToPcm16LE(chunkSamples);

    player.enqueuePcm16(pcmChunk);
    player.enqueuePcm16(pcmChunk);
    player.enqueuePcm16(pcmChunk);

    expect(player.isPlaying()).toBe(true);
    expect(player.getActiveSourceCount()).toBe(3);
    expect(speakingEvents).toEqual([true]);
    expect(levels[0]).toBeGreaterThan(0.2);

    const [s0, s1, s2] = fakeCtx.createdSources;
    expect(s0.startedAt).toBeCloseTo(1.015, 3);
    expect(s1.startedAt).toBeCloseTo(1.115, 3);
    expect(s2.startedAt).toBeCloseTo(1.215, 3);

    // Finish first two sources: still speaking until queue drains
    s0.onended?.();
    s1.onended?.();
    expect(player.isPlaying()).toBe(true);
    expect(player.getActiveSourceCount()).toBe(1);

    // Finish last source: speaking ends cleanly
    s2.onended?.();
    expect(player.isPlaying()).toBe(false);
    expect(speakingEvents).toEqual([true, false]);

    // Queue new chunks then interrupt mid-playback
    player.enqueuePcm16(pcmChunk);
    player.enqueuePcm16(pcmChunk);
    expect(player.isPlaying()).toBe(true);
    expect(player.getActiveSourceCount()).toBe(2);

    const s3 = fakeCtx.createdSources[3];
    const s4 = fakeCtx.createdSources[4];
    player.interrupt();

    expect(s3.stopped).toBe(true);
    expect(s4.stopped).toBe(true);
    expect(player.isPlaying()).toBe(false);
    expect(player.getActiveSourceCount()).toBe(0);

    await player.dispose();
    expect(fakeCtx.closed).toBe(true);
  });
});
