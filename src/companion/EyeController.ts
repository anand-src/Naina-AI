import type { CharacterBlinkFrame } from './characterTypes';

export interface EyeBlinkConfig {
  minIntervalMs: number;   // default 3000 ms
  maxIntervalMs: number;   // default 7000 ms
  blinkDurationMs: number; // default 175 ms (within 120-220 ms)
  doubleBlinkChance: number;
}

export const DEFAULT_BLINK_CONFIG: EyeBlinkConfig = {
  minIntervalMs: 3000,
  maxIntervalMs: 7000,
  blinkDurationMs: 175,
  doubleBlinkChance: 0.14,
};

/**
 * Natural irregular eye blink scheduler (no robotic loops, no rectangle patches,
 * respects reduced motion and hidden surface state).
 */
export class EyeController {
  private readonly cfg: EyeBlinkConfig;
  private readonly rng: () => number;
  private nextBlinkAtMs = 0;
  private blinkStartMs = -1;
  private doubleBlinkPending = false;
  private initialized = false;

  constructor(
    config: Partial<EyeBlinkConfig> = {},
    rng: () => number = Math.random
  ) {
    this.cfg = { ...DEFAULT_BLINK_CONFIG, ...config };
    this.rng = rng;
  }

  private scheduleNext(nowMs: number, isDoubleFollowUp = false): number {
    if (isDoubleFollowUp) {
      // Natural quick second blink ~220-290ms after first
      return nowMs + 220 + this.rng() * 70;
    }
    const span = Math.max(200, this.cfg.maxIntervalMs - this.cfg.minIntervalMs);
    return nowMs + this.cfg.minIntervalMs + this.rng() * span;
  }

  reset(nowMs = 0): void {
    this.initialized = false;
    this.blinkStartMs = -1;
    this.doubleBlinkPending = false;
    this.nextBlinkAtMs = nowMs;
  }

  triggerBlinkNow(nowMs: number): void {
    this.initialized = true;
    this.blinkStartMs = nowMs;
    this.doubleBlinkPending = false;
    this.nextBlinkAtMs = this.scheduleNext(nowMs, false);
  }

  closure(nowMs: number) {
    if (this.blinkStartMs < 0) return 0;
    const t = (nowMs - this.blinkStartMs) / this.cfg.blinkDurationMs;
    const k = Math.min(1, Math.max(0, Math.min(t/.39,(1-t)/.47)));
    return k*k*(3-2*k);
  }

  step(
    nowMs: number,
    options: { enabled: boolean; hidden: boolean; reducedMotion: boolean }
  ): CharacterBlinkFrame {
    if (!options.enabled || options.hidden || options.reducedMotion) {
      this.blinkStartMs = -1;
      this.doubleBlinkPending = false;
      return 'open';
    }

    if (!this.initialized) {
      this.initialized = true;
      // Initial relaxed delay 1.8 - 4.2s
      this.nextBlinkAtMs = nowMs + 1800 + this.rng() * 2400;
    }

    const dur = Math.max(120, Math.min(220, this.cfg.blinkDurationMs));

    if (this.blinkStartMs < 0 && nowMs >= this.nextBlinkAtMs) {
      this.blinkStartMs = nowMs;
      if (this.doubleBlinkPending) {
        this.doubleBlinkPending = false;
        this.nextBlinkAtMs = this.scheduleNext(nowMs, false);
      } else if (this.rng() < this.cfg.doubleBlinkChance) {
        this.doubleBlinkPending = true;
        this.nextBlinkAtMs = nowMs + dur + 140 + this.rng() * 70;
      } else {
        this.nextBlinkAtMs = this.scheduleNext(nowMs, false);
      }
    }

    if (this.blinkStartMs >= 0) {
      const elapsed = nowMs - this.blinkStartMs;
      if (elapsed >= dur) {
        this.blinkStartMs = -1;
        return 'open';
      }
      const p = elapsed / dur;
      // Fast close (0..0.42), brief closed hold (0.42..0.60), softer open (0.60..1.0)
      if (p < 0.2) return 'blink_38';
      if (p < 0.38) return 'blink_72';
      if (p < 0.62) return 'blink_100';
      if (p < 0.82) return 'blink_72';
      return 'blink_38';
    }

    return 'open';
  }

  msUntilNextChange(nowMs: number, options: { enabled: boolean; hidden: boolean; reducedMotion: boolean }): number {
    if (!options.enabled || options.hidden || options.reducedMotion) return 1000;
    if (this.blinkStartMs >= 0) return 24;
    if (!this.initialized) return 1000;
    return Math.max(24, Math.min(1000, this.nextBlinkAtMs - nowMs));
  }
}
