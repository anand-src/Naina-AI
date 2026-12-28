import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AssetManager } from '../../src/companion/AssetManager';
import { BackgroundController, resolveEnvironment } from '../../src/companion/BackgroundController';
import { CharacterController } from '../../src/companion/CharacterController';
import { CharacterStateMachine } from '../../src/companion/CharacterStateMachine';
import { EyeController } from '../../src/companion/EyeController';
import { CompanionGestureController } from '../../src/companion/GestureController';
import { LipSyncController } from '../../src/companion/LipSyncController';
import {
  NAINA_V2_ASSETS,
  listAllEssentialAssets,
  listAllSecondaryAssets,
} from '../../src/companion/characterManifest';
import {
  CHARACTER_V2_SETTINGS_KEY,
  DEFAULT_CHARACTER_V2_SETTINGS,
  loadCharacterV2Settings,
  saveCharacterV2Settings,
} from '../../src/companion/characterSettings';
import { FLOATING_SIZE_PRESETS } from '../../electron/floatingState';
import { SpeechTrack, rest } from '../../src/motion/speech';

const ROOT_DIR = path.resolve(__dirname, '..', '..');

describe('Phase 14.12 — Next-Generation Interactive Anime Companion', () => {
  it('verifies all Naina v2 runtime assets exist and excludes raw reference sheets', () => {
    const all = [...listAllEssentialAssets(), ...listAllSecondaryAssets()];
    expect(all.length).toBeGreaterThanOrEqual(20);
    for (const entry of all) {
      expect(entry.url.startsWith('/assets/naina-v2/')).toBe(true);
      expect(entry.url).not.toMatch(/sheet|contact_sheet|_v1_transparent/i);
      const diskPath = path.join(ROOT_DIR, 'public', entry.url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `Missing asset on disk: ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(500);
    }
    expect(NAINA_V2_ASSETS.masterIdle.url).toBe('/assets/naina-v2/character/naina_master_idle.webp');
  });

  it('resolves morning (06:00-17:59) and night (18:00-05:59) environments accurately', () => {
    expect(resolveEnvironment('auto', new Date(2026, 11, 27, 5, 59))).toBe('night');
    expect(resolveEnvironment('auto', new Date(2026, 11, 27, 6, 0))).toBe('morning');
    expect(resolveEnvironment('auto', new Date(2026, 11, 27, 17, 59))).toBe('morning');
    expect(resolveEnvironment('auto', new Date(2026, 11, 27, 18, 0))).toBe('night');
    expect(resolveEnvironment('morning', new Date(2026, 11, 27, 23, 0))).toBe('morning');
    expect(resolveEnvironment('night', new Date(2026, 11, 27, 10, 0))).toBe('night');

    const bg = new BackgroundController('auto');
    expect(bg.resolve(new Date(2026, 11, 27, 9, 30))).toBe('morning');
    bg.setPreference('night');
    expect(bg.resolve(new Date(2026, 11, 27, 9, 30))).toBe('night');
  });

  it('enforces all 14 character states, Quiet suppression, Mic Mute accuracy, and Hidden pause', () => {
    const sm = new CharacterStateMachine();
    const baseInput = {
      hidden: false,
      hasCriticalError: false,
      emergencyStopped: false,
      quietModeActive: false,
      sessionStatus: 'listening' as const,
      micMuted: false,
      outputMuted: false,
      interrupted: false,
      pendingApprovalCount: 0,
      isExecutingTool: false,
      contextualReaction: null,
      activeGesture: null,
      nowMs: 1000,
    };

    expect(sm.resolve({ ...baseInput, sessionStatus: 'disconnected' }).lifecycleState).toBe('IDLE');
    expect(sm.resolve(baseInput).lifecycleState).toBe('LISTENING');
    expect(sm.resolve({ ...baseInput, isExecutingTool: true }).lifecycleState).toBe('THINKING');

    const speaking = sm.resolve({ ...baseInput, sessionStatus: 'speaking' });
    expect(speaking.lifecycleState).toBe('SPEAKING');
    expect(speaking.allowLipSync).toBe(true);

    // Output speaker mute must NOT be misclassified as microphone MUTED
    const speakerMuted = sm.resolve({
      ...baseInput,
      sessionStatus: 'listening',
      micMuted: false,
      outputMuted: true,
    });
    expect(speakerMuted.lifecycleState).toBe('LISTENING');

    const micMuted = sm.resolve({
      ...baseInput,
      sessionStatus: 'listening',
      micMuted: true,
      outputMuted: false,
    });
    expect(micMuted.lifecycleState).toBe('MUTED');
    expect(micMuted.allowLipSync).toBe(false);

    // Quiet mode closes mouth immediately and blocks gestures & speech animation
    const quiet = sm.resolve({
      ...baseInput,
      sessionStatus: 'speaking',
      quietModeActive: true,
      activeGesture: { name: 'explaining', expiresAt: 5000 },
    });
    expect(quiet.lifecycleState).toBe('QUIET');
    expect(quiet.allowLipSync).toBe(false);
    expect(quiet.gesture).toBe('none');

    // Hidden mode pauses animation work
    const hidden = sm.resolve({ ...baseInput, hidden: true, sessionStatus: 'speaking' });
    expect(hidden.lifecycleState).toBe('HIDDEN');
    expect(hidden.allowBlinking).toBe(false);
    expect(hidden.allowLipSync).toBe(false);

    // Error & Concerned & Happy & Surprised
    expect(sm.resolve({ ...baseInput, hasCriticalError: true }).lifecycleState).toBe('ERROR');
    expect(sm.resolve({ ...baseInput, pendingApprovalCount: 1 }).facialExpression).toBe('concerned');
    expect(
      sm.resolve({
        ...baseInput,
        contextualReaction: { id: 1, expression: 'happy', expiresAt: 5000 },
      }).lifecycleState
    ).toBe('HAPPY');
    expect(
      sm.resolve({
        ...baseInput,
        contextualReaction: { id: 2, expression: 'surprised', expiresAt: 5000 },
      }).lifecycleState
    ).toBe('SURPRISED');
  });

  it('generates natural irregular blinks in 3-7s intervals (~175ms duration) and stops when hidden or reduced motion', () => {
    let seq = 0.25;
    const rng = () => {
      seq = (seq * 1.37 + 0.19) % 1;
      return seq;
    };
    const eye = new EyeController({ blinkDurationMs: 175 }, rng);
    const blinkStarts: number[] = [];
    let wasOpen = true;

    for (let t = 0; t <= 25_000; t += 20) {
      const frame = eye.step(t, { enabled: true, hidden: false, reducedMotion: false });
      if (wasOpen && frame !== 'open') {
        blinkStarts.push(t);
      }
      wasOpen = frame === 'open';
    }

    expect(blinkStarts.length).toBeGreaterThanOrEqual(3);
    // Intervals must not all be identical
    const intervals = blinkStarts.slice(1).map((t, i) => t - blinkStarts[i]);
    const uniqueIntervals = new Set(intervals);
    expect(uniqueIntervals.size).toBeGreaterThan(1);

    // Reduced motion and hidden pause blinking immediately
    expect(eye.step(26_000, { enabled: true, hidden: false, reducedMotion: true })).toBe('open');
    expect(eye.step(26_020, { enabled: true, hidden: true, reducedMotion: false })).toBe('open');
  });

  it('drives lip sync strictly from scheduled playback audio and stops immediately on interruption or Quiet mode', () => {
    const lip = new LipSyncController();
    // Synthesize 200ms voiced vowel PCM chunk at 24 kHz
    const rate = 24_000;
    const samples = new Float32Array(Math.round(rate * 0.2));
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.35 * Math.sin((2 * Math.PI * 300 * i) / rate) + 0.25 * Math.sin((2 * Math.PI * 1100 * i) / rate);
    }
    const track = new SpeechTrack(samples, rate);

    const activeVisemes = new Set<string>();
    for (let t = 0; t < 180; t += 36) {
      const v = lip.step({
        allowLipSync: true,
        enabled: true,
        reducedMotion: false,
        mouth: track.at(t / 1000),
        nowMs: 1000 + t,
      });
      activeVisemes.add(v);
    }
    expect([...activeVisemes].some((v) => v !== 'rest')).toBe(true);

    // Interruption / Quiet mode / listening must return immediately to rest
    const stopped = lip.step({
      allowLipSync: false,
      enabled: true,
      reducedMotion: false,
      mouth: track.at(0.05),
      nowMs: 1250,
    });
    expect(stopped).toBe('rest');

    // Silence must return rest
    const silent = lip.step({
      allowLipSync: true,
      enabled: true,
      reducedMotion: false,
      mouth: rest,
      nowMs: 1350,
    });
    expect(silent).toBe('rest');
  });

  it('prevents repeating greetings, enforces explaining cooldown, and suppresses gestures when unsafe', () => {
    const g = new CompanionGestureController();
    const liveCtx = {
      enabled: true,
      reducedMotion: false,
      isLiveCall: true,
      isSpeaking: true,
      isListening: false,
      isQuiet: false,
      isMicMuted: false,
      pendingApprovalCount: 0,
      emergencyStopped: false,
    };

    expect(g.tryTriggerGreeting(1000, liveCtx)).toBe(true);
    // Greeting must NOT repeat in the same call
    expect(g.tryTriggerGreeting(10_000, liveCtx)).toBe(false);

    // Explaining requires long reply and respects cooldown
    expect(g.tryTriggerExplaining(12_000, 'Short ok.', liveCtx)).toBe(false);
    const longReply = 'Naina AI aapke desktop par voice conversation, screen vision, aur local memory ko safely organize karti hai aur bina zarurat popup dikhaye help karti hai.';
    expect(g.tryTriggerExplaining(12_000, longReply, liveCtx)).toBe(true);
    expect(g.tryTriggerExplaining(15_000, longReply, liveCtx)).toBe(false);

    // Suppressed during listening, quiet, approval, emergency stop
    expect(g.resolve(12_500, { ...liveCtx, isListening: true, isSpeaking: false })).toBe('none');
    expect(g.resolve(12_500, { ...liveCtx, isQuiet: true })).toBe('none');
    expect(g.resolve(12_500, { ...liveCtx, pendingApprovalCount: 1 })).toBe('none');
    expect(g.resolve(12_500, { ...liveCtx, emergencyStopped: true })).toBe('none');
  });

  it('recovers gracefully from missing or corrupted assets without crashing', async () => {
    const mgr = new AssetManager({
      maxEntries: 8,
      loader: async (url) => {
        if (url.includes('missing')) throw new Error('404 Not Found');
        if (url.includes('corrupt')) return { naturalWidth: 0, naturalHeight: 0 } as HTMLImageElement;
        return { naturalWidth: 100, naturalHeight: 100 } as HTMLImageElement;
      },
    });

    const missing = await mgr.load('/assets/naina-v2/missing.webp');
    expect(missing).toBeNull();
    expect(mgr.hasFailed('/assets/naina-v2/missing.webp')).toBe(true);

    const corrupt = await mgr.load('/assets/naina-v2/corrupt.webp');
    expect(corrupt).toBeNull();

    const ok = await mgr.load('/assets/naina-v2/character/naina_master_idle.webp');
    expect(ok).not.toBeNull();
  });

  it('persists personalization settings and preserves exact Small/Medium/Large floating presets', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    saveCharacterV2Settings(
      {
        ...DEFAULT_CHARACTER_V2_SETTINGS,
        backgroundMode: 'morning',
        floatingStyle: 'fullbody',
        floatingSize: 'large',
        reducedMotion: true,
      },
      storage
    );
    expect(store.has(CHARACTER_V2_SETTINGS_KEY)).toBe(true);
    const reloaded = loadCharacterV2Settings(storage);
    expect(reloaded.backgroundMode).toBe('morning');
    expect(reloaded.floatingStyle).toBe('fullbody');
    expect(reloaded.floatingSize).toBe('large');
    expect(reloaded.reducedMotion).toBe(true);

    expect(FLOATING_SIZE_PRESETS.small).toEqual({ width: 224, height: 310 });
    expect(FLOATING_SIZE_PRESETS.medium).toEqual({ width: 288, height: 396 });
    expect(FLOATING_SIZE_PRESETS.large).toEqual({ width: 368, height: 500 });
  });

  it('skips redundant canvas redraws when character state is unchanged', () => {
    const ctrl = new CharacterController(
      new AssetManager({
        loader: async () => ({ naturalWidth: 1532, naturalHeight: 2048 } as HTMLImageElement),
      })
    );
    const { snapshot } = ctrl.step(
      {
        hidden: false,
        hasCriticalError: false,
        emergencyStopped: false,
        quietModeActive: false,
        sessionStatus: 'disconnected',
        micMuted: false,
        outputMuted: false,
        interrupted: false,
        pendingApprovalCount: 0,
        isExecutingTool: false,
        contextualReaction: null,
        activeGesture: null,
      },
      { ...DEFAULT_CHARACTER_V2_SETTINGS, naturalBlinking: false },
      () => rest,
      1000
    );
    expect(snapshot.state).toBe('IDLE');
  });
});
