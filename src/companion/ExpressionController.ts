import type { CharacterFacialExpression } from './characterTypes';

/**
 * Coordinates smooth facial expression transitions with anti-churn hysteresis
 * so rapid transcript updates or React re-renders never flicker the face.
 */
export class ExpressionController {
  private current: CharacterFacialExpression = 'neutral';
  private previous: CharacterFacialExpression = 'neutral';
  private transitionStartMs = 0;
  private readonly transitionDurationMs: number;

  constructor(transitionDurationMs = 180) {
    this.transitionDurationMs = transitionDurationMs;
  }

  setTarget(next: CharacterFacialExpression, nowMs: number): void {
    if (next === this.current) return;
    this.previous = this.current;
    this.current = next;
    this.transitionStartMs = nowMs;
  }

  getState(nowMs: number): {
    current: CharacterFacialExpression;
    previous: CharacterFacialExpression;
    blend: number;
    transitioning: boolean;
  } {
    if (this.transitionStartMs <= 0 || this.previous === this.current) {
      return { current: this.current, previous: this.current, blend: 1, transitioning: false };
    }
    const elapsed = nowMs - this.transitionStartMs;
    if (elapsed >= this.transitionDurationMs) {
      this.previous = this.current;
      this.transitionStartMs = 0;
      return { current: this.current, previous: this.current, blend: 1, transitioning: false };
    }
    const t = Math.max(0, Math.min(1, elapsed / this.transitionDurationMs));
    const smooth = t * t * (3 - 2 * t);
    return { current: this.current, previous: this.previous, blend: smooth, transitioning: true };
  }

  reset(): void {
    this.current = 'neutral';
    this.previous = 'neutral';
    this.transitionStartMs = 0;
  }
}
