export type VisemeShape = 'rest' | 'A' | 'E' | 'I' | 'O' | 'U' | 'MBP' | 'FV';

export type Mouth = {
  open: number;
  round: number;
  wide: number;
  viseme?: VisemeShape;
};

export const rest: Mouth = Object.freeze({ open: 0, round: 0, wide: 0, viseme: 'rest' });
export const unit = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Acoustic envelope + three spectral band approximation for Hindi/English playback audio.
 * Note: This is acoustic spectral-band estimation (not exact ASR phoneme alignment),
 * intentionally independent of network/transcript delays and never driven by microphone input.
 */
export function articulation(samples: Float32Array, rate: number): Mouth {
  let low = 0,
    mid = 0,
    bass = 0,
    vowels = 0,
    hiss = 0,
    energy = 0;
  const a = 1 - Math.exp((-2 * Math.PI * 520) / rate);
  const b = 1 - Math.exp((-2 * Math.PI * 2350) / rate);
  for (const v of samples) {
    low += (v - low) * a;
    mid += (v - mid) * b;
    bass += low * low;
    vowels += (mid - low) ** 2;
    hiss += (v - mid) ** 2;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / Math.max(1, samples.length));
  if (rms <= 0.004) return rest;

  const total = bass + vowels + hiss + 1e-9;
  const bassRatio = bass / total;
  const vowelRatio = vowels / total;
  const hissRatio = hiss / total;

  const sibilant = unit((hissRatio - 0.18) * 2);
  let wide = unit((vowelRatio - 0.24) * 2 + sibilant * 0.7);
  let round = unit((bassRatio - 0.48) * 2.3);
  let open = unit(Math.log1p((rms - 0.004) * 23) / 1.55) * (1 - 0.76 * sibilant);

  let viseme: VisemeShape = 'A';
  if (rms < 0.014 && bassRatio > 0.55) {
    // Low-energy voiced murmur / bilabial closure approximation (M / B / P)
    viseme = 'MBP';
    open *= 0.22;
    wide *= 0.55;
  } else if (sibilant > 0.36 && open < 0.35) {
    // Labiodental / soft fricative approximation (F / V)
    viseme = 'FV';
    open *= 0.52;
    wide = Math.max(wide, 0.48);
  } else if (round > 0.45 && bassRatio > 0.62) {
    viseme = open > 0.48 ? 'O' : 'U';
  } else if (wide > 0.58) {
    viseme = open > 0.45 ? 'E' : 'I';
  } else {
    viseme = 'A';
  }

  return { open, round, wide, viseme };
}

export class SpeechTrack {
  private frames: Mouth[] = [];
  readonly duration: number;
  constructor(audio: Float32Array, rate: number) {
    this.duration = audio.length / rate;
    const stride = Math.round(rate * 0.02);
    for (let i = 0; i < audio.length; i += stride) {
      this.frames.push(articulation(audio.subarray(i, i + stride), rate));
    }
  }
  at(seconds: number): Mouth {
    if (seconds < 0 || seconds >= this.duration) return rest;
    const index = Math.floor(seconds * 50);
    return this.frames[index] ?? rest;
  }
}
