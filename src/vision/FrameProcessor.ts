import type { ScreenQualityPreset } from '../types';

export interface FrameScaleResult {
  width: number;
  height: number;
}

export interface FramePresetSettings {
  maxLongestEdge: number;
  baseQuality: number;
  minQuality: number;
}

export const SCREEN_PRESETS: Record<ScreenQualityPreset, FramePresetSettings> = {
  standard: {
    maxLongestEdge: 960,
    baseQuality: 0.65,
    minQuality: 0.38,
  },
  high_detail: {
    maxLongestEdge: 1440,
    baseQuality: 0.8,
    minQuality: 0.45,
  },
};

export const MAX_IMAGE_BASE64_BYTES = 460 * 1024;
export const FINGERPRINT_WIDTH = 32;
export const FINGERPRINT_HEIGHT = 18;

export interface ProcessedFrame {
  base64: string;
  mimeType: 'image/jpeg';
  byteLength: number;
  width: number;
  height: number;
  quality: number;
  lumaSample: Uint8Array;
  capturedAt: number;
}

export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongestEdge: number
): FrameScaleResult {
  if (srcWidth <= 0 || srcHeight <= 0 || maxLongestEdge <= 0) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(srcWidth, srcHeight);
  if (longest <= maxLongestEdge) {
    return {
      width: Math.max(1, Math.round(srcWidth)),
      height: Math.max(1, Math.round(srcHeight)),
    };
  }
  const scale = maxLongestEdge / longest;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export function extractBase64FromJpegDataUrl(dataUrl: string): string {
  const prefix = 'data:image/jpeg;base64,';
  if (!dataUrl.startsWith(prefix)) {
    throw new Error('Expected image/jpeg base64 data URL');
  }
  return dataUrl.slice(prefix.length);
}

export function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function rgbaToLumaFingerprint(rgba: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
  const pixelCount = Math.floor(rgba.length / 4);
  const luma = new Uint8Array(new ArrayBuffer(pixelCount));
  for (let i = 0; i < pixelCount; i++) {
    const offset = i * 4;
    // Standard Rec.601 luma approximation
    luma[i] = Math.round(
      0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2]
    );
  }
  return luma;
}

export interface FrameVideoSource {
  videoWidth: number;
  videoHeight: number;
  readyState: number;
}

export class FrameProcessor {
  private mainCanvas: HTMLCanvasElement | null = null;
  private thumbCanvas: HTMLCanvasElement | null = null;

  private getMainCanvas(): HTMLCanvasElement {
    if (!this.mainCanvas) {
      this.mainCanvas = document.createElement('canvas');
    }
    return this.mainCanvas;
  }

  private getThumbCanvas(): HTMLCanvasElement {
    if (!this.thumbCanvas) {
      this.thumbCanvas = document.createElement('canvas');
      this.thumbCanvas.width = FINGERPRINT_WIDTH;
      this.thumbCanvas.height = FINGERPRINT_HEIGHT;
    }
    return this.thumbCanvas;
  }

  captureFrame(
    source: FrameVideoSource,
    preset: ScreenQualityPreset,
    backpressureSteps = 0
  ): ProcessedFrame | null {
    if (source.readyState < 2 || source.videoWidth <= 0 || source.videoHeight <= 0) {
      return null;
    }

    const settings = SCREEN_PRESETS[preset] ?? SCREEN_PRESETS.standard;
    const { width, height } = computeScaledDimensions(
      source.videoWidth,
      source.videoHeight,
      settings.maxLongestEdge
    );
    if (width <= 0 || height <= 0) return null;

    const canvas = this.getMainCanvas();
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source as unknown as CanvasImageSource, 0, 0, width, height);

    // Lightweight 32x18 luma fingerprint for change detection
    const thumb = this.getThumbCanvas();
    const thumbCtx = thumb.getContext('2d', { willReadFrequently: true });
    let lumaSample: Uint8Array = new Uint8Array(
      new ArrayBuffer(FINGERPRINT_WIDTH * FINGERPRINT_HEIGHT)
    );
    if (thumbCtx) {
      thumbCtx.drawImage(canvas, 0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
      const imageData = thumbCtx.getImageData(0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
      lumaSample = rgbaToLumaFingerprint(imageData.data);
    }

    // Adaptive quality under backpressure or oversized frame
    let quality = Math.max(
      settings.minQuality,
      Number((settings.baseQuality - backpressureSteps * 0.1).toFixed(2))
    );
    let base64 = extractBase64FromJpegDataUrl(canvas.toDataURL('image/jpeg', quality));

    while (base64.length > MAX_IMAGE_BASE64_BYTES && quality > settings.minQuality) {
      quality = Math.max(settings.minQuality, Number((quality - 0.1).toFixed(2)));
      base64 = extractBase64FromJpegDataUrl(canvas.toDataURL('image/jpeg', quality));
      if (quality === settings.minQuality) break;
    }

    return {
      base64,
      mimeType: 'image/jpeg',
      byteLength: estimateBase64Bytes(base64),
      width,
      height,
      quality,
      lumaSample,
      capturedAt: Date.now(),
    };
  }

  dispose(): void {
    if (this.mainCanvas) {
      this.mainCanvas.width = 0;
      this.mainCanvas.height = 0;
      this.mainCanvas = null;
    }
    if (this.thumbCanvas) {
      this.thumbCanvas.width = 0;
      this.thumbCanvas.height = 0;
      this.thumbCanvas = null;
    }
  }
}
