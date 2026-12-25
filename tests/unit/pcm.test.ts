import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  CAPTURE_FRAME_SAMPLES,
  computeRms,
  decodePcm16LEToFloat32,
  encodeFloat32ToPcm16LE,
  floatToPcm16,
  INPUT_SAMPLE_RATE,
  resampleLinear,
} from '../../src/audio/pcm';

describe('PCM conversion and resampling', () => {
  it('clamps out-of-range float samples and converts to signed 16-bit integers', () => {
    expect(floatToPcm16(0)).toBe(0);
    expect(floatToPcm16(1)).toBe(32767);
    expect(floatToPcm16(1.8)).toBe(32767);
    expect(floatToPcm16(-1)).toBe(-32768);
    expect(floatToPcm16(-2.5)).toBe(-32768);
    expect(floatToPcm16(Number.NaN)).toBe(0);
    expect(floatToPcm16(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('encodes little-endian signed 16-bit PCM with no RIFF/WAV or WebM header', () => {
    const samples = new Float32Array([0, 1, -1, 0.5]);
    const buf = encodeFloat32ToPcm16LE(samples);
    const bytes = new Uint8Array(buf);

    expect(buf.byteLength).toBe(8);
    // 0 -> 0x00 0x00
    expect(bytes[0]).toBe(0x00);
    expect(bytes[1]).toBe(0x00);
    // 32767 (0x7FFF) little-endian -> 0xFF 0x7F
    expect(bytes[2]).toBe(0xff);
    expect(bytes[3]).toBe(0x7f);
    // -32768 (0x8000) little-endian -> 0x00 0x80
    expect(bytes[4]).toBe(0x00);
    expect(bytes[5]).toBe(0x80);

    // Ensure no RIFF header ("RIFF")
    expect(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])).not.toBe('RIFF');

    const decoded = decodePcm16LEToFloat32(buf);
    expect(decoded.length).toBe(4);
    expect(decoded[0]).toBeCloseTo(0, 4);
    expect(decoded[1]).toBeCloseTo(1, 4);
    expect(decoded[2]).toBeCloseTo(-1, 4);
    expect(decoded[3]).toBeCloseTo(0.5, 3);
  });

  it('resamples 48 kHz and 44.1 kHz 40 ms audio into 640-sample (1280-byte) 16 kHz frames', () => {
    // 40 ms at 48 kHz = 1920 samples
    const in48k = new Float32Array(1920);
    for (let i = 0; i < in48k.length; i++) {
      in48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    }
    const resampled48 = resampleLinear(in48k, 48000, INPUT_SAMPLE_RATE);
    expect(resampled48.length).toBe(CAPTURE_FRAME_SAMPLES);
    expect(encodeFloat32ToPcm16LE(resampled48).byteLength).toBe(1280);

    // 40 ms at 44.1 kHz = 1764 samples
    const in44k = new Float32Array(1764);
    for (let i = 0; i < in44k.length; i++) {
      in44k[i] = Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.5;
    }
    const resampled44 = resampleLinear(in44k, 44100, INPUT_SAMPLE_RATE);
    expect(resampled44.length).toBe(CAPTURE_FRAME_SAMPLES);
    expect(encodeFloat32ToPcm16LE(resampled44).byteLength).toBe(1280);
    expect(computeRms(resampled44)).toBeGreaterThan(0.3);
  });

  it('executes public/capture.js AudioWorkletProcessor at 48 kHz and 44.1 kHz emitting 1280-byte LE PCM frames', () => {
    const workletPath = path.resolve(process.cwd(), 'public/capture.js');
    const source = fs.readFileSync(workletPath, 'utf8');

    const runCaptureTest = (deviceRate: number) => {
      const posted: Array<{ type: string; buffer: ArrayBuffer; rms: number }> = [];
      type ProcessorCtor = new (opts: {
        processorOptions: { targetSampleRate: number; frameSamples: number };
      }) => { process: (inputs: Float32Array[][]) => boolean };
      let RegisteredCtor: ProcessorCtor | null = null;

      class FakeAudioWorkletProcessor {
        port: {
          onmessage: ((e: unknown) => void) | null;
          postMessage: (msg: { type: string; buffer: ArrayBuffer; rms: number }) => void;
        };
        constructor() {
          this.port = {
            onmessage: null,
            postMessage: (msg) => posted.push(msg),
          };
        }
      }

      const context = {
        sampleRate: deviceRate,
        AudioWorkletProcessor: FakeAudioWorkletProcessor,
        registerProcessor: (_name: string, ctor: ProcessorCtor) => {
          RegisteredCtor = ctor;
        },
        Float32Array,
        Int16Array,
        ArrayBuffer,
        DataView,
        Math,
        Number,
      };

      vm.runInNewContext(source, context);
      expect(RegisteredCtor).toBeTypeOf('function');

      const processor = new RegisteredCtor!({
        processorOptions: {
          targetSampleRate: 16000,
          frameSamples: 640,
        },
      });

      // Feed 2500 samples in 128-sample render quanta (~52-56 ms)
      let offset = 0;
      while (offset < 2500) {
        const block = new Float32Array(128);
        for (let i = 0; i < 128; i++) {
          block[i] = Math.sin((2 * Math.PI * 300 * (offset + i)) / deviceRate) * 0.6;
        }
        processor.process([[block]]);
        offset += 128;
      }

      expect(posted.length).toBeGreaterThanOrEqual(1);
      for (const frame of posted) {
        expect(frame.type).toBe('pcm');
        expect(frame.buffer).toBeInstanceOf(ArrayBuffer);
        expect(frame.buffer.byteLength).toBe(1280);
        expect(frame.rms).toBeGreaterThan(0.2);
        expect(frame.rms).toBeLessThanOrEqual(1);
      }
    };

    runCaptureTest(48000);
    runCaptureTest(44100);
  });
});
