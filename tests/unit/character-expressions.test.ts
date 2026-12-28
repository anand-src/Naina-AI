import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHARACTER_SETTINGS,
  frameIntervalForQuality,
  loadCharacterSettings,
  saveCharacterSettings,
} from '../../src/motion/animationController';
import {
  EXPRESSION_PRESETS,
  interpolatePose,
  resolveExpressionPriority,
  scalePoseForIntensity,
} from '../../src/motion/emotion';
import {
  analyzeUtteranceForExpression,
  reactionForToolOutcome,
} from '../../src/motion/expressionEngine';
import { GestureController } from '../../src/motion/gestureController';
import { articulation, rest } from '../../src/motion/speech';

describe('Phase 4B Character Emotion, Lip Sync, Gestures & Settings', () => {
  it('defines all 15 expressions cleanly and blends smoothly without jumps', () => {
    const states = Object.keys(EXPRESSION_PRESETS);
    expect(states).toHaveLength(15);
    expect(states).toEqual(
      expect.arrayContaining([
        'neutral',
        'happy',
        'excited',
        'listening',
        'thinking',
        'confused',
        'surprised',
        'concerned',
        'sad',
        'playful',
        'greeting',
        'success',
        'error',
        'idle',
        'muted',
      ])
    );

    const subtle = scalePoseForIntensity(EXPRESSION_PRESETS.happy, 'subtle');
    const expressive = scalePoseForIntensity(EXPRESSION_PRESETS.happy, 'expressive');
    expect(expressive.smile).toBeGreaterThan(subtle.smile);

    const mid = interpolatePose(EXPRESSION_PRESETS.neutral, EXPRESSION_PRESETS.surprised, 0.14, 0.28);
    expect(mid.eyeOpen).toBeGreaterThan(EXPRESSION_PRESETS.neutral.eyeOpen);
    expect(mid.eyeOpen).toBeLessThan(EXPRESSION_PRESETS.surprised.eyeOpen);
  });

  it('connects Hindi, Hinglish, and English conversation context safely to expressions and gestures', () => {
    expect(analyzeUtteranceForExpression('Hi Naina', 'user')).toMatchObject({
      expression: 'greeting',
      gesture: 'wave',
    });
    expect(analyzeUtteranceForExpression('Tum kaisi ho?', 'user')?.expression).toBe('happy');
    expect(analyzeUtteranceForExpression('Aaj mera exam bahut achha gaya', 'user')?.expression).toBe(
      'excited'
    );
    expect(analyzeUtteranceForExpression('Aaj mera mood kharab hai', 'user')?.expression).toBe(
      'concerned'
    );
    expect(analyzeUtteranceForExpression('Ek minute soch kar batao', 'user')?.expression).toBe(
      'thinking'
    );
    expect(analyzeUtteranceForExpression('Mujhe samajh nahi aaya', 'user')?.expression).toBe(
      'confused'
    );
    expect(analyzeUtteranceForExpression('Whoa sach mein?!', 'user')?.expression).toBe('surprised');
    expect(analyzeUtteranceForExpression('Thank you Naina', 'user')).toMatchObject({
      expression: 'happy',
      gesture: 'nod',
    });
    expect(analyzeUtteranceForExpression('Haha very funny joke', 'user')).toMatchObject({
      expression: 'playful',
      gesture: 'wink',
    });
    expect(analyzeUtteranceForExpression('Bye Naina', 'user')).toMatchObject({
      expression: 'greeting',
      gesture: 'goodbye_wave',
    });

    // Never celebrates failed, cancelled, or pending approval outcomes
    expect(reactionForToolOutcome('completed')?.expression).toBe('success');
    expect(reactionForToolOutcome('verified')?.expression).toBe('success');
    expect(reactionForToolOutcome('failed')?.expression).toBe('concerned');
    expect(reactionForToolOutcome('cancelled')?.expression).toBe('concerned');
    expect(reactionForToolOutcome('waiting_approval')?.expression).not.toBe('success');
  });

  it('enforces 7-level expression priority and suppresses celebratory poses on critical states', () => {
    const base = {
      previewExpression: null,
      hasCriticalError: false,
      emergencyStopped: false,
      isMuted: false,
      interrupted: false,
      sessionStatus: 'speaking' as const,
      pendingApprovalCount: 0,
      isExecutingTool: false,
      contextualReaction: 'excited' as const,
      speakingEmotion: 'happy' as const,
      isIdleInactive: false,
    };

    expect(resolveExpressionPriority({ ...base, emergencyStopped: true })).toBe('error');
    expect(resolveExpressionPriority({ ...base, isMuted: true })).toBe('muted');
    expect(resolveExpressionPriority({ ...base, interrupted: true })).toBe('listening');
    expect(resolveExpressionPriority({ ...base, pendingApprovalCount: 1 })).toBe('concerned');
    expect(resolveExpressionPriority({ ...base, isExecutingTool: true })).toBe('thinking');
    expect(resolveExpressionPriority({ ...base, previewExpression: 'playful' })).toBe('playful');
  });

  it('produces acoustic approximate viseme shapes and respects silence & gesture cooldowns', () => {
    const silence = new Float32Array(480);
    expect(articulation(silence, 24000)).toEqual(rest);

    const bassWave = new Float32Array(480);
    for (let i = 0; i < bassWave.length; i++) {
      bassWave[i] = Math.sin((2 * Math.PI * 180 * i) / 24000) * 0.25;
    }
    const bassMouth = articulation(bassWave, 24000);
    expect(bassMouth.open).toBeGreaterThan(0.2);
    expect(['O', 'U', 'A']).toContain(bassMouth.viseme);

    const gc = new GestureController();
    expect(gc.trigger('wave', 10)).toBe(true);
    expect(gc.trigger('point', 12)).toBe(false); // Cooldown active!
    expect(gc.trigger('point', 22)).toBe(true); // Cooldown elapsed!
    expect(gc.trigger('wave', 23, { allowHands: false })).toBe(false);
  });

  it('persists CharacterSettings safely and chooses quality frame intervals', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    const custom = {
      ...DEFAULT_CHARACTER_SETTINGS,
      intensity: 'expressive' as const,
      handGestures: false,
      quality: 'low' as const,
    };
    saveCharacterSettings(custom, storage);
    expect(loadCharacterSettings(storage)).toEqual(custom);
    expect(frameIntervalForQuality('low', false)).toBeGreaterThan(
      frameIntervalForQuality('high', false)
    );
  });
});
