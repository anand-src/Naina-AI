import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeScaledDimensions,
  extractBase64FromJpegDataUrl,
  FINGERPRINT_HEIGHT,
  FINGERPRINT_WIDTH,
  FrameProcessor,
  rgbaToLumaFingerprint,
} from '../../src/vision/FrameProcessor';
import { ScreenCapture } from '../../src/vision/ScreenCapture';
import { ScreenChangeDetector } from '../../src/vision/ScreenChangeDetector';
import {
  MIN_CAPTURE_INTERVAL_MS,
  normalizeCaptureInterval,
  ScreenShareManager,
} from '../../src/vision/ScreenShareManager';

function makeFakeStream(label = 'VS Code', surface = 'window') {
  let stopped = false;
  const videoTrack = {
    kind: 'video',
    label,
    onended: null as (() => void) | null,
    getSettings: () => ({ displaySurface: surface }),
    stop: vi.fn(() => {
      stopped = true;
    }),
  };
  const stream = {
    getTracks: () => [videoTrack],
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [],
    removeTrack: vi.fn(),
  } as unknown as MediaStream;

  return {
    stream,
    videoTrack,
    isStopped: () => stopped,
  };
}

describe('FrameProcessor & ScreenChangeDetector', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scales dimensions preserving aspect ratio without upscaling small frames', () => {
    expect(computeScaledDimensions(1920, 1080, 960)).toEqual({ width: 960, height: 540 });
    expect(computeScaledDimensions(1080, 1920, 960)).toEqual({ width: 540, height: 960 });
    expect(computeScaledDimensions(1920, 1080, 1440)).toEqual({ width: 1440, height: 810 });
    expect(computeScaledDimensions(800, 600, 960)).toEqual({ width: 800, height: 600 });
  });

  it('extracts image/jpeg base64 frames, lowers quality under backpressure, and disposes canvases', () => {
    const thumbPixels = new Uint8ClampedArray(FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT * 4).fill(120);
    const createdCanvases: Array<{ width: number; height: number; qualities: number[] }> = [];

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'canvas') return origCreateElement(tag);
      const record = { width: 0, height: 0, qualities: [] as number[] };
      createdCanvases.push(record);
      const fakeCanvas = {
        get width() {
          return record.width;
        },
        set width(v: number) {
          record.width = v;
        },
        get height() {
          return record.height;
        },
        set height(v: number) {
          record.height = v;
        },
        getContext: () => ({
          drawImage: vi.fn(),
          getImageData: () => ({ data: thumbPixels }),
        }),
        toDataURL: (mime: string, quality: number) => {
          expect(mime).toBe('image/jpeg');
          record.qualities.push(quality);
          return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
        },
      };
      return fakeCanvas as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);

    const processor = new FrameProcessor();
    const frame = processor.captureFrame(
      { readyState: 2, videoWidth: 1920, videoHeight: 1080 },
      'standard',
      0
    );
    expect(frame).not.toBeNull();
    expect(frame!.mimeType).toBe('image/jpeg');
    expect(frame!.width).toBe(960);
    expect(frame!.height).toBe(540);
    expect(frame!.quality).toBe(0.65);
    expect(frame!.base64.startsWith('/9j/')).toBe(true);
    expect(frame!.lumaSample.length).toBe(FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT);

    const bpFrame = processor.captureFrame(
      { readyState: 2, videoWidth: 1920, videoHeight: 1080 },
      'standard',
      2
    );
    expect(bpFrame!.quality).toBe(0.45);

    processor.dispose();
    expect(createdCanvases[0].width).toBe(0);
    expect(createdCanvases[0].height).toBe(0);
  });

  it('rejects non-JPEG data URLs', () => {
    expect(() => extractBase64FromJpegDataUrl('data:image/png;base64,AAA')).toThrow();
  });

  it('detects duplicate frames and meaningful screen changes accurately', () => {
    const detector = new ScreenChangeDetector();
    const f1 = new Uint8Array(64).fill(50);
    const f1Duplicate = new Uint8Array(64).fill(51);
    const f2Changed = new Uint8Array(64).fill(50);
    for (let i = 0; i < 20; i++) f2Changed[i] = 190;

    const e1 = detector.evaluate(f1);
    expect(e1.isDuplicate).toBe(false);
    expect(e1.isMeaningfulChange).toBe(true);

    const e2 = detector.evaluate(f1Duplicate);
    expect(e2.isDuplicate).toBe(true);

    const e3 = detector.evaluate(f2Changed);
    expect(e3.isDuplicate).toBe(false);
    expect(e3.isMeaningfulChange).toBe(true);

    const luma = rgbaToLumaFingerprint(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]));
    expect(Array.from(luma)).toEqual([255, 0]);
  });
});

describe('ScreenCapture & ScreenShareManager lifecycle', () => {
  const origMediaDevices = navigator.mediaDevices;

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: origMediaDevices,
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('requests video-only display media without audio and maps permission denial', async () => {
    const first = makeFakeStream('Explorer', 'window');
    const getDisplayMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockRejectedValueOnce(Object.assign(new Error('Denied'), { name: 'NotAllowedError' }));

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia },
    });

    const capture = new ScreenCapture();
    const onEnded = vi.fn();
    const res = await capture.start(onEnded);
    expect(getDisplayMedia).toHaveBeenCalledWith({
      video: { frameRate: { ideal: 2, max: 5 } },
      audio: false,
    });
    expect(res.label).toBe('Window · Explorer');

    capture.stop();
    expect(first.isStopped()).toBe(true);

    await expect(capture.start(onEnded)).rejects.toMatchObject({ code: 'screen_denied' });
  });

  it('keeps existing stream if source change is cancelled, replaces on selection, and emits zero frames after stop', async () => {
    vi.useFakeTimers();

    const s1 = makeFakeStream('Folder One', 'window');
    const s2 = makeFakeStream('VS Code', 'window');
    const getDisplayMedia = vi
      .fn()
      .mockResolvedValueOnce(s1.stream)
      .mockRejectedValueOnce(Object.assign(new Error('Cancelled'), { name: 'AbortError' }))
      .mockResolvedValueOnce(s2.stream);

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia },
    });

    let sampleByte = 40;
    const fakeProcessor = {
      captureFrame: vi.fn(() => ({
        base64: 'ZmFrZV9qcGVn',
        mimeType: 'image/jpeg' as const,
        byteLength: 9,
        width: 960,
        height: 540,
        quality: 0.65,
        lumaSample: new Uint8Array(16).fill(sampleByte),
        capturedAt: Date.now(),
      })),
      dispose: vi.fn(),
    } as unknown as FrameProcessor;

    const fakeVideo = {
      srcObject: null as MediaStream | null,
      readyState: 2,
      videoWidth: 1920,
      videoHeight: 1080,
      play: vi.fn(async () => {}),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;

    const sentFrames: unknown[] = [];
    const statuses: string[] = [];
    let allowSend = true;

    const manager = new ScreenShareManager({
      processor: fakeProcessor,
      createVideoElement: () => fakeVideo,
    });

    expect(normalizeCaptureInterval(200)).toBe(MIN_CAPTURE_INTERVAL_MS);

    const started = await manager.start(
      { qualityPreset: 'standard', intervalMs: 1500, showPreview: true },
      {
        onStatusChange: (st) => statuses.push(st),
        onStatsChange: () => {},
        canSendFrame: () => allowSend,
        onFrameReady: (frame) => {
          sentFrames.push(frame);
          return true;
        },
      }
    );

    expect(started).toBe(true);
    expect(statuses).toEqual(['requesting', 'active']);

    // Initial tick fires at 120 ms
    vi.advanceTimersByTime(150);
    expect(sentFrames.length).toBe(1);

    // Same luma sample -> skipped as duplicate
    vi.advanceTimersByTime(1500);
    expect(sentFrames.length).toBe(1);
    expect(manager.getStats().framesSkippedDuplicate).toBe(1);

    // Changed content + backpressure -> dropped cleanly
    sampleByte = 200;
    allowSend = false;
    vi.advanceTimersByTime(1500);
    expect(sentFrames.length).toBe(1);
    expect(manager.getStats().framesDroppedBackpressure).toBe(1);
    allowSend = true;

    // Cancelling source change preserves active s1 stream
    const cancelledChange = await manager.changeSource();
    expect(cancelledChange).toBe(false);
    expect(s1.isStopped()).toBe(false);

    // Selecting new source stops s1 and resets detector
    const changed = await manager.changeSource();
    expect(changed).toBe(true);
    expect(s1.isStopped()).toBe(true);
    expect(sentFrames.length).toBe(2);

    // Pause stops ticks; resume restarts
    manager.pause();
    expect(manager.getStatus()).toBe('paused');
    sampleByte = 90;
    vi.advanceTimersByTime(3000);
    expect(sentFrames.length).toBe(2);

    manager.resume();
    expect(manager.getStatus()).toBe('active');
    expect(sentFrames.length).toBe(3);

    // Browser-level "Stop sharing" ends capture and produces zero frames afterwards
    s2.videoTrack.onended?.();
    expect(manager.getStatus()).toBe('stopped');
    expect(s2.isStopped()).toBe(true);
    expect(fakeProcessor.dispose).toHaveBeenCalled();

    sampleByte = 10;
    vi.advanceTimersByTime(5000);
    manager.tickCapture();
    expect(sentFrames.length).toBe(3);
  });
});
