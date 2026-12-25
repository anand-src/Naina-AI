export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
export const CAPTURE_FRAME_MS = 40;
export const CAPTURE_FRAME_SAMPLES = (INPUT_SAMPLE_RATE * CAPTURE_FRAME_MS) / 1000; // 640 samples

/** Clamp float sample to [-1, 1] and convert to signed 16-bit integer. */
export function floatToPcm16(sample: number): number {
  if (!Number.isFinite(sample)) return 0;
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
}

/** Encode Float32 PCM samples into signed 16-bit little-endian ArrayBuffer (raw PCM, no header). */
export function encodeFloat32ToPcm16LE(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(i * 2, floatToPcm16(samples[i]), true);
  }
  return buffer;
}

/** Decode signed 16-bit little-endian PCM bytes into normalized Float32Array [-1, 1]. */
export function decodePcm16LEToFloat32(buffer: ArrayBuffer): Float32Array<ArrayBuffer> {
  const usableBytes = buffer.byteLength - (buffer.byteLength % 2);
  const sampleCount = usableBytes / 2;
  const out = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(buffer);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    out[i] = int16 < 0 ? int16 / 32768 : int16 / 32767;
  }
  return out;
}

/** Linear-interpolation sample-rate converter for arbitrary rates (e.g., 44100/48000 -> 16000). */
export function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (input.length === 0 || fromRate <= 0 || toRate <= 0) {
    return new Float32Array(0);
  }
  if (fromRate === toRate) {
    return new Float32Array(input);
  }

  const ratio = fromRate / toRate;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    output[i] = s0 + (s1 - s0) * frac;
  }
  return output;
}

/** Compute normalized RMS amplitude [0, 1]. */
export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / samples.length));
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}
