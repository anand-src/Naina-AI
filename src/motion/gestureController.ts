export type Gesture =
  | 'wave'
  | 'goodbye_wave'
  | 'point'
  | 'explain'
  | 'nod'
  | 'shake'
  | 'tilt'
  | 'lean'
  | 'blink'
  | 'double_blink'
  | 'wink';

const HAND_GESTURES = new Set<Gesture>(['wave', 'goodbye_wave', 'point', 'explain']);

export class GestureController {
  private lastArmAt = -100;
  private lastHeadAt = -100;
  private nextBlinkAt = 1.8;
  private nextDoubleBlinkAt = -1;
  private handType: 'wave' | 'point' = 'wave';
  private armRaisedAt = -100;
  private armDuration = 2.4;
  private nodAt = -100;
  private shakeAt = -100;
  private winkAt = -100;
  private blinkAt = -100;

  trigger(
    name: Gesture,
    nowSec: number,
    options: { allowHands?: boolean; bypassCooldown?: boolean } = {}
  ): boolean {
    const allowHands = options.allowHands !== false;
    const bypassCooldown = Boolean(options.bypassCooldown);

    if (name === 'blink') {
      this.blinkAt = nowSec;
      return true;
    }
    if (name === 'double_blink') {
      this.blinkAt = nowSec;
      this.nextDoubleBlinkAt = nowSec + 0.24;
      return true;
    }
    if (name === 'wink') {
      if (!bypassCooldown && nowSec - this.winkAt < 6) return false;
      this.winkAt = nowSec;
      return true;
    }
    if (name === 'nod') {
      if (!bypassCooldown && nowSec - this.nodAt < 1.8) return false;
      this.nodAt = nowSec;
      this.lastHeadAt = nowSec;
      return true;
    }
    if (name === 'shake') {
      if (!bypassCooldown && nowSec - this.shakeAt < 2.5) return false;
      this.shakeAt = nowSec;
      this.lastHeadAt = nowSec;
      return true;
    }
    if (name === 'tilt' || name === 'lean') {
      this.lastHeadAt = nowSec;
      return true;
    }

    if (HAND_GESTURES.has(name)) {
      if (!allowHands) return false;
      const isWave = name === 'wave' || name === 'goodbye_wave';
      const minCooldown = isWave ? 8 : 11;
      if (!bypassCooldown && nowSec - this.lastArmAt < minCooldown) {
        return false;
      }
      this.handType = isWave ? 'wave' : 'point';
      this.armDuration = name === 'explain' ? 2.1 : 2.5;
      this.armRaisedAt = nowSec;
      this.lastArmAt = nowSec;
      if (isWave) {
        this.nodAt = nowSec + 0.15;
      }
      return true;
    }

    return false;
  }

  stepBlinks(nowSec: number, enabled: boolean): number {
    if (!enabled) return 0;
    if (this.nextDoubleBlinkAt > 0 && nowSec >= this.nextDoubleBlinkAt) {
      this.blinkAt = nowSec;
      this.nextDoubleBlinkAt = -1;
    }
    if (nowSec > this.nextBlinkAt) {
      this.blinkAt = nowSec;
      const triggerDouble = Math.random() < 0.14;
      this.nextBlinkAt = nowSec + (triggerDouble ? 2.9 : 2.4 + Math.random() * 3.6);
      if (triggerDouble) {
        this.nextDoubleBlinkAt = nowSec + 0.25;
      }
    }
    return nowSec - this.blinkAt;
  }

  getArmState(nowSec: number): { active: boolean; type: 'wave' | 'point'; elapsed: number } {
    const elapsed = nowSec - this.armRaisedAt;
    const active = elapsed >= 0 && elapsed < this.armDuration;
    return { active, type: this.handType, elapsed };
  }

  getNodElapsed(nowSec: number): number {
    return nowSec - this.nodAt;
  }

  getShakeElapsed(nowSec: number): number {
    return nowSec - this.shakeAt;
  }

  getWinkElapsed(nowSec: number): number {
    return nowSec - this.winkAt;
  }

  resetTransient(): void {
    this.armRaisedAt = -100;
    this.nodAt = -100;
    this.shakeAt = -100;
    this.winkAt = -100;
    this.nextDoubleBlinkAt = -1;
  }

  canTriggerSpeakingPoint(nowSec: number): boolean {
    return nowSec - this.lastArmAt >= 11.5 && nowSec - this.lastHeadAt >= 1.5;
  }
}
