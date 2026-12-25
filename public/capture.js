/**
 * Naina AudioWorkletProcessor
 * Captures mono float32 frames at the device AudioContext sample rate (e.g. 44.1/48 kHz),
 * resamples continuously to 16 kHz via linear interpolation, and emits 40 ms frames
 * (640 samples / 1280 bytes) of signed 16-bit little-endian PCM plus input RMS level.
 */
class NainaCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const processorOptions = (options && options.processorOptions) || {};
    this.targetSampleRate = Number(processorOptions.targetSampleRate) || 16000;
    this.frameSamples = Number(processorOptions.frameSamples) || 640; // 40 ms @ 16 kHz
    this.sourceSampleRate = sampleRate;
    this.ratio = this.sourceSampleRate / this.targetSampleRate;

    this.inputQueue = new Float32Array(4096);
    this.inputLength = 0;
    this.readPhase = 0;

    this.outSamples = new Int16Array(this.frameSamples);
    this.outCount = 0;
    this.sumSquares = 0;
    this.stopped = false;

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'stop') {
        this.stopped = true;
      }
    };
  }

  appendInput(channelData) {
    const needed = this.inputLength + channelData.length;
    if (needed > this.inputQueue.length) {
      const next = new Float32Array(Math.max(needed, this.inputQueue.length * 2));
      next.set(this.inputQueue.subarray(0, this.inputLength), 0);
      this.inputQueue = next;
    }
    this.inputQueue.set(channelData, this.inputLength);
    this.inputLength = needed;
  }

  process(inputs) {
    if (this.stopped) {
      return false;
    }

    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    // Downmix to mono if multiple channels are ever provided; normally channelCount is 1.
    const ch0 = input[0];
    if (input.length === 1) {
      this.appendInput(ch0);
    } else {
      const mono = new Float32Array(ch0.length);
      for (let i = 0; i < ch0.length; i++) {
        let sum = 0;
        for (let c = 0; c < input.length; c++) {
          sum += input[c][i] || 0;
        }
        mono[i] = sum / input.length;
      }
      this.appendInput(mono);
    }

    // Continuous linear-interpolation resampling to 16 kHz.
    while (this.readPhase + 1 < this.inputLength) {
      const idx = Math.floor(this.readPhase);
      const frac = this.readPhase - idx;
      const s0 = this.inputQueue[idx];
      const s1 = this.inputQueue[idx + 1];
      const sample = s0 + (s1 - s0) * frac;

      const clamped = Math.max(-1, Math.min(1, sample));
      this.sumSquares += clamped * clamped;
      this.outSamples[this.outCount++] =
        clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);

      this.readPhase += this.ratio;

      if (this.outCount === this.frameSamples) {
        const rms = Math.sqrt(this.sumSquares / this.frameSamples);
        const frameBuffer = new ArrayBuffer(this.frameSamples * 2);
        const view = new DataView(frameBuffer);
        for (let i = 0; i < this.frameSamples; i++) {
          view.setInt16(i * 2, this.outSamples[i], true); // little-endian
        }
        this.port.postMessage(
          {
            type: 'pcm',
            buffer: frameBuffer,
            rms,
          },
          [frameBuffer]
        );
        this.outCount = 0;
        this.sumSquares = 0;
      }
    }

    const consumed = Math.min(this.inputLength, Math.floor(this.readPhase));
    if (consumed > 0) {
      const remaining = this.inputLength - consumed;
      if (remaining > 0) {
        this.inputQueue.copyWithin(0, consumed, this.inputLength);
      }
      this.inputLength = remaining;
      this.readPhase -= consumed;
    }

    return true;
  }
}

registerProcessor('naina-capture-processor', NainaCaptureProcessor);
