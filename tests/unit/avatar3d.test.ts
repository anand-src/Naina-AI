import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NAINA_3D_CLIPS,
  NAINA_3D_MORPH_NAMES,
  mapExpressionAndAudioToRig,
  selectNaina3DClip,
} from '../../src/avatar3d/rigMapping';
import {
  DEFAULT_CHARACTER_SETTINGS,
  loadCharacterSettings,
  saveCharacterSettings,
} from '../../src/motion/animationController';
import { EXPRESSION_PRESETS, type ExpressionState } from '../../src/motion/emotion';
import { rest } from '../../src/motion/speech';

describe('Phase 4C 3D Avatar Rig Mapping & Asset Manifest', () => {
  it('permanently defaults avatarStyle to static 2D anime portrait and migrates obsolete values (incl. 3d) safely', () => {
    expect(DEFAULT_CHARACTER_SETTINGS.avatarStyle).toBe('anime');
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };

    store.set('naina.character.settings.v1', JSON.stringify({ avatarStyle: '2d', intensity: 'expressive' }));
    const migratedFrom2d = loadCharacterSettings(storage);
    expect(migratedFrom2d.avatarStyle).toBe('anime');
    expect(migratedFrom2d.intensity).toBe('expressive');

    store.set('naina.character.settings.v1', JSON.stringify({ avatarStyle: '3d', brightness: 1.2 }));
    const migratedFrom3d = loadCharacterSettings(storage);
    expect(migratedFrom3d.avatarStyle).toBe('anime');
    expect(migratedFrom3d.brightness).toBe(1.2);

    saveCharacterSettings({ ...DEFAULT_CHARACTER_SETTINGS, avatarStyle: 'anime' }, storage);
    expect(loadCharacterSettings(storage).avatarStyle).toBe('anime');
  });

  it('maps all 15 expression states to valid bounded morph weights and clips', () => {
    const states = Object.keys(EXPRESSION_PRESETS) as ExpressionState[];
    expect(states.length).toBe(15);

    const signatures = new Set<string>();
    for (const expr of states) {
      const target = mapExpressionAndAudioToRig({
        expression: expr,
        intensity: 'natural',
        mode: expr === 'muted' ? 'muted' : expr === 'listening' ? 'listening' : expr === 'thinking' ? 'thinking' : 'idle',
        reducedMotion: false,
        quietModeActive: false,
        lipSyncEnabled: true,
        naturalBlinkingEnabled: true,
        headMovementEnabled: true,
        handGesturesEnabled: true,
        blinkWeight: 0,
        mouth: rest,
        activeGesture: expr === 'greeting' ? 'wave' : null,
        timeSec: 1.2,
        audioLevel: 0,
      });

      for (const mName of NAINA_3D_MORPH_NAMES) {
        const w = target.morphs[mName];
        expect(Number.isFinite(w)).toBe(true);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
      }
      expect(NAINA_3D_CLIPS).toContain(target.clip);
      signatures.add(
        `${target.clip}:${target.morphs.mouthSmileLeft.toFixed(2)}:${target.morphs.mouthFrownLeft.toFixed(2)}:${target.morphs.browInnerUp.toFixed(2)}:${target.morphs.browDownLeft.toFixed(2)}:${target.morphs.mouthOpen.toFixed(2)}`
      );
    }
    expect(signatures.size).toBeGreaterThanOrEqual(8);
  });

  it('drives distinct acoustic visemes while speaking and resets cleanly in Quiet mode or barge-in', () => {
    const shapes = [
      { viseme: 'A' as const, key: 'viseme_AA' as const },
      { viseme: 'E' as const, key: 'viseme_E' as const },
      { viseme: 'I' as const, key: 'viseme_I' as const },
      { viseme: 'O' as const, key: 'viseme_O' as const },
      { viseme: 'U' as const, key: 'viseme_U' as const },
      { viseme: 'MBP' as const, key: 'viseme_PP' as const },
      { viseme: 'FV' as const, key: 'viseme_FF' as const },
    ];

    for (const s of shapes) {
      const speakingTarget = mapExpressionAndAudioToRig({
        expression: 'happy',
        intensity: 'natural',
        mode: 'speaking',
        reducedMotion: false,
        quietModeActive: false,
        lipSyncEnabled: true,
        naturalBlinkingEnabled: false,
        headMovementEnabled: true,
        handGesturesEnabled: true,
        blinkWeight: 0,
        mouth: { open: 0.72, round: 0.75, wide: 0.55, viseme: s.viseme },
        activeGesture: 'explain',
        timeSec: 0.5,
        audioLevel: 0.6,
      });
      expect(speakingTarget.morphs[s.key]).toBeGreaterThan(0.35);

      // Quiet mode MUST clamp speech visemes to 0 immediately even if mouth packets keep arriving
      const quietTarget = mapExpressionAndAudioToRig({
        expression: 'happy',
        intensity: 'natural',
        mode: 'speaking',
        reducedMotion: false,
        quietModeActive: true,
        lipSyncEnabled: true,
        naturalBlinkingEnabled: false,
        headMovementEnabled: true,
        handGesturesEnabled: true,
        blinkWeight: 0,
        mouth: { open: 0.85, round: 0.8, wide: 0.7, viseme: s.viseme },
        activeGesture: 'wave',
        timeSec: 0.5,
        audioLevel: 0.8,
      });
      expect(quietTarget.morphs[s.key]).toBe(0);
      expect(quietTarget.morphs.jawOpen).toBe(0);
      expect(quietTarget.clip).toBe('Idle');
    }

    // Reduced motion and disabled hand/head settings suppress baked arm & head clips cleanly
    expect(
      selectNaina3DClip('idle', 'greeting', 'wave', {
        quietModeActive: false,
        handGesturesEnabled: false,
      })
    ).toBe('Idle');
    expect(
      selectNaina3DClip('speaking', 'happy', null, {
        quietModeActive: false,
        handGesturesEnabled: false,
      })
    ).toBe('Idle');
    expect(
      selectNaina3DClip('thinking', 'thinking', null, {
        quietModeActive: false,
        handGesturesEnabled: false,
      })
    ).toBe('Idle');
    expect(
      selectNaina3DClip('idle', 'success', 'nod', {
        quietModeActive: false,
        handGesturesEnabled: true,
        headMovementEnabled: false,
      })
    ).toBe('Idle');

    // Animation OFF freezes pose cleanly to static Idle with 0 speech and 0 head sway
    const staticOff = mapExpressionAndAudioToRig({
      expression: 'excited',
      intensity: 'expressive',
      mode: 'speaking',
      animationEnabled: false,
      reducedMotion: false,
      quietModeActive: false,
      lipSyncEnabled: true,
      naturalBlinkingEnabled: true,
      headMovementEnabled: true,
      handGesturesEnabled: true,
      blinkWeight: 0.9,
      mouth: { open: 0.9, round: 0.5, wide: 0.4, viseme: 'A' },
      activeGesture: 'wave',
      timeSec: 1.5,
      audioLevel: 0.8,
    });
    expect(staticOff.clip).toBe('Idle');
    expect(staticOff.allowSpeech).toBe(false);
    expect(staticOff.morphs.viseme_AA).toBe(0);
    expect(staticOff.morphs.eyeBlinkLeft).toBe(0);
    expect(staticOff.headRotation).toEqual({ x: 0, y: 0, z: 0 });

    // Microphone mute ('muted' expression) stays independent of assistant speech playback
    const micMutedAssistantSpeaking = mapExpressionAndAudioToRig({
      expression: 'muted',
      intensity: 'natural',
      mode: 'speaking',
      animationEnabled: true,
      reducedMotion: false,
      quietModeActive: false,
      lipSyncEnabled: true,
      naturalBlinkingEnabled: true,
      headMovementEnabled: true,
      handGesturesEnabled: true,
      blinkWeight: 0,
      mouth: { open: 0.8, round: 0.2, wide: 0.2, viseme: 'A' },
      activeGesture: null,
      timeSec: 0.4,
      audioLevel: 0.5,
    });
    expect(micMutedAssistantSpeaking.allowSpeech).toBe(true);
    expect(micMutedAssistantSpeaking.morphs.viseme_AA).toBeGreaterThan(0.5);
    // Avoid excessive jawOpen + viseme_AA double-stacking
    expect(micMutedAssistantSpeaking.morphs.jawOpen).toBeLessThanOrEqual(0.15);
  });

  it('validates exported GLB and rig manifest geometry, bones, actions, and nonzero morphs', () => {
    const root = path.resolve(__dirname, '../..');
    const glbPath = path.join(root, 'public', 'avatars', 'naina', 'Naina_4C.glb');
    const manifestPath = path.join(root, 'art', 'naina-3d', 'naina_rig_manifest.json');

    expect(fs.existsSync(glbPath)).toBe(true);
    const glbStat = fs.statSync(glbPath);
    expect(glbStat.size).toBeGreaterThan(500_000);
    expect(glbStat.size).toBeLessThanOrEqual(15 * 1024 * 1024);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.visible_triangles).toBeLessThan(100_000);
    for (const clip of NAINA_3D_CLIPS) {
      expect(manifest.actions).toContain(clip);
    }
    for (const morph of NAINA_3D_MORPH_NAMES) {
      expect(manifest.morphs[morph]).toBeDefined();
      expect(manifest.morphs[morph].vertices_affected).toBeGreaterThan(0);
      expect(manifest.morphs[morph].max_delta).toBeGreaterThan(0);
    }
  });
});
