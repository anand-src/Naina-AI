import { rest, type Mouth } from '../motion/speech';
import type { CharacterVisemeKey } from './characterTypes';

export interface LipSyncStepInput {
  allowLipSync: boolean;
  enabled: boolean;
  reducedMotion: boolean;
  mouth: Mouth | undefined;
  nowMs: number;
}

/**
 * Audio-playback-driven viseme mapper with temporal smoothing & immediate
 * interruption/Quiet reset. Never driven by mic input, transcript length,
 * or arbitrary looping timers.
 */
export class LipSyncController {
  private currentViseme: CharacterVisemeKey = 'rest';
  private lastSwitchMs = 0;
  private smoothedOpen = 0;
  private lastFrameMs = 0;

  reset(): CharacterVisemeKey {
    this.currentViseme = 'rest';
    this.smoothedOpen = 0;
    this.lastSwitchMs = 0;
    return 'rest';
  }

  step(input: LipSyncStepInput): CharacterVisemeKey {
    if (!input.allowLipSync || !input.enabled || input.reducedMotion) {
      return this.reset();
    }

    const raw = input.mouth ?? rest;
    const dtMs = this.lastFrameMs > 0 ? Math.min(100, Math.max(0, input.nowMs - this.lastFrameMs)) : 20;
    this.lastFrameMs = input.nowMs;

    // Asymmetric smoothing: opens briskly on syllable onset, closes cleanly without flicker
    const tau = raw.open > this.smoothedOpen ? 28 : 42;
    const alpha = 1 - Math.exp(-dtMs / tau);
    this.smoothedOpen = this.smoothedOpen + (raw.open - this.smoothedOpen) * alpha;

    const target = this.mapMouthToViseme(raw, this.smoothedOpen);

    // Immediate closure when speech genuinely drops to rest
    if (target === 'rest' && raw.open <= 0.02 && this.smoothedOpen < 0.045) {
      this.currentViseme = 'rest';
      this.lastSwitchMs = input.nowMs;
      return 'rest';
    }

    // 32ms minimum dwell prevents rapid frame-to-frame mouth chatter
    if (target !== this.currentViseme && input.nowMs - this.lastSwitchMs >= 32) {
      this.currentViseme = target;
      this.lastSwitchMs = input.nowMs;
    }

    return this.currentViseme;
  }

  private mapMouthToViseme(raw: Mouth, smoothedOpen: number): CharacterVisemeKey {
    if (smoothedOpen < 0.045 && raw.open < 0.04) {
      return 'rest';
    }
    switch (raw.viseme) {
      case 'MBP':
        return 'MBP';
      case 'FV':
        return 'FV';
      case 'O':
        return 'O';
      case 'U':
        return 'U';
      case 'E':
        return 'E';
      case 'I':
        return 'I';
      case 'A':
        return smoothedOpen > 0.56 ? 'A_wide' : 'A_mid';
      case 'rest':
      default:
        if (smoothedOpen >= 0.56) return 'A_wide';
        if (smoothedOpen >= 0.16) return 'A_mid';
        if (smoothedOpen >= 0.05) return 'MBP';
        return 'rest';
    }
  }

  getCurrentViseme(): CharacterVisemeKey {
    return this.currentViseme;
  }
}
