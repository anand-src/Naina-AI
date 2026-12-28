import type { CharacterGesturePose } from './characterTypes';

export interface GestureCheckContext {
  enabled: boolean;
  reducedMotion: boolean;
  isLiveCall: boolean;
  isSpeaking: boolean;
  isListening: boolean;
  isQuiet: boolean;
  isMicMuted: boolean;
  pendingApprovalCount: number;
  emergencyStopped: boolean;
}

/**
 * Context-aware hand gesture gate.
 * - Greeting triggers once at the start of a genuine conversation, never loops.
 * - Explaining triggers selectively on longer assistant explanations with cooldown.
 * - Strictly suppressed when idle, listening, quiet, disconnected, muted without call,
 *   waiting for approval, or Emergency Stop is active.
 */
export class CompanionGestureController {
  private current: CharacterGesturePose = 'none';
  private expiresAtMs = 0;
  private greetedThisCall = false;
  private lastExplainAtMs = -100_000;
  private lastAnyGestureAtMs = -100_000;

  resetForDisconnect(): void {
    this.current = 'none';
    this.expiresAtMs = 0;
    this.greetedThisCall = false;
  }

  stopImmediately(): void {
    this.current = 'none';
    this.expiresAtMs = 0;
  }

  tryTriggerGreeting(nowMs: number, ctx: GestureCheckContext): boolean {
    if (!this.canUseGestures(ctx)) return false;
    if (this.greetedThisCall) return false;
    if (nowMs - this.lastAnyGestureAtMs < 3500) return false;
    this.greetedThisCall = true;
    this.current = 'greeting';
    this.expiresAtMs = nowMs + 2400;
    this.lastAnyGestureAtMs = nowMs;
    return true;
  }

  tryTriggerExplaining(nowMs: number, replyText: string, ctx: GestureCheckContext): boolean {
    if (!this.canUseGestures(ctx) || !ctx.isSpeaking) return false;
    // Do not activate on every short reply; require genuine longer explanation
    const clean = replyText.trim();
    if (clean.length < 140) return false;
    if (nowMs - this.lastExplainAtMs < 20_000) return false;
    if (nowMs - this.lastAnyGestureAtMs < 5000) return false;
    this.lastExplainAtMs = nowMs;
    this.current = 'explaining';
    this.expiresAtMs = nowMs + 2700;
    this.lastAnyGestureAtMs = nowMs;
    return true;
  }

  resolve(nowMs: number, ctx: GestureCheckContext): CharacterGesturePose {
    if (
      !ctx.enabled ||
      ctx.reducedMotion ||
      !ctx.isLiveCall ||
      ctx.isQuiet ||
      ctx.isListening ||
      ctx.pendingApprovalCount > 0 ||
      ctx.emergencyStopped ||
      (ctx.isMicMuted && !ctx.isSpeaking)
    ) {
      this.current = 'none';
      return 'none';
    }
    if (this.current !== 'none' && nowMs >= this.expiresAtMs) {
      this.current = 'none';
    }
    return this.current;
  }

  private canUseGestures(ctx: GestureCheckContext): boolean {
    return (
      ctx.enabled &&
      !ctx.reducedMotion &&
      ctx.isLiveCall &&
      !ctx.isQuiet &&
      !ctx.isListening &&
      ctx.pendingApprovalCount === 0 &&
      !ctx.emergencyStopped &&
      (!ctx.isMicMuted || ctx.isSpeaking)
    );
  }
}
