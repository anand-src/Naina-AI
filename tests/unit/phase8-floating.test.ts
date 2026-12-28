import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLOATING_CONFIG,
  FLOATING_MAX_SIZE,
  FLOATING_MIN_SIZE,
  FloatingConfigStore,
  clampBoundsToDisplay,
  computeCornerBounds,
  maybeSnapBoundsToCorner,
  resolveFloatingBounds,
  sanitizeFloatingConfig,
  type DisplayInfo,
} from '../../electron/floatingState';
import { classifyFloatingVoiceIntent } from '../../src/floating/floatingIntent';

const DISPLAY_100: DisplayInfo = {
  id: 101,
  scaleFactor: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1032 },
};

const DISPLAY_125: DisplayInfo = {
  id: 102,
  scaleFactor: 1.25,
  bounds: { x: 1920, y: 0, width: 1536, height: 864 },
  workArea: { x: 1920, y: 0, width: 1536, height: 824 },
};

const DISPLAY_150_SMALL: DisplayInfo = {
  id: 103,
  scaleFactor: 1.5,
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
  workArea: { x: 0, y: 0, width: 1280, height: 672 },
};

describe('Phase 8 FloatingState geometry, DPI, multi-monitor & persistence', () => {
  it('computes bounded size presets and snaps cleanly to all 4 corners across 100%, 125%, and 150% DPI displays', () => {
    for (const disp of [DISPLAY_100, DISPLAY_125, DISPLAY_150_SMALL]) {
      for (const preset of ['small', 'medium', 'large'] as const) {
        for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
          const b = computeCornerBounds(corner, preset, disp);
          expect(b.displayId).toBe(disp.id);
          expect(b.width).toBeGreaterThanOrEqual(FLOATING_MIN_SIZE.width);
          expect(b.height).toBeGreaterThanOrEqual(FLOATING_MIN_SIZE.height);
          expect(b.width).toBeLessThanOrEqual(FLOATING_MAX_SIZE.width);
          expect(b.height).toBeLessThanOrEqual(FLOATING_MAX_SIZE.height);
          expect(b.x).toBeGreaterThanOrEqual(disp.workArea.x);
          expect(b.y).toBeGreaterThanOrEqual(disp.workArea.y);
          expect(b.x + b.width).toBeLessThanOrEqual(disp.workArea.x + disp.workArea.width);
          expect(b.y + b.height).toBeLessThanOrEqual(disp.workArea.y + disp.workArea.height);
        }
      }
    }
  });

  it('clamps oversized and off-screen coordinates safely inside display workArea', () => {
    const clamped = clampBoundsToDisplay(
      { x: -500, y: 9999, width: 900, height: 900 },
      DISPLAY_100
    );
    expect(clamped.width).toBe(FLOATING_MAX_SIZE.width);
    expect(clamped.height).toBe(FLOATING_MAX_SIZE.height);
    expect(clamped.x).toBe(DISPLAY_100.workArea.x);
    expect(clamped.y + clamped.height).toBe(DISPLAY_100.workArea.y + DISPLAY_100.workArea.height);
  });

  it('snaps near corners and leaves mid-screen positions unsnapped', () => {
    const nearBR = maybeSnapBoundsToCorner(
      { x: 1920 - 288 - 25, y: 1032 - 396 - 10, width: 288, height: 396 },
      DISPLAY_100
    );
    expect(nearBR.snappedCorner).toBe('bottom-right');
    expect(nearBR.bounds.x).toBe(1920 - 288 - 18);

    const center = maybeSnapBoundsToCorner(
      { x: 700, y: 300, width: 288, height: 396 },
      DISPLAY_100
    );
    expect(center.snappedCorner).toBeNull();
    expect(center.bounds.x).toBe(700);
    expect(center.bounds.y).toBe(300);
  });

  it('recovers gracefully to primary monitor when saved external monitor is unplugged', () => {
    const cfg = sanitizeFloatingConfig({
      ...DEFAULT_FLOATING_CONFIG,
      positionsByDisplay: {
        '102': { x: 2400, y: 120, width: 288, height: 396, displayId: 102 },
      },
    });
    // Monitor 102 present -> restores exact spot on 102
    const restored = resolveFloatingBounds(cfg, [DISPLAY_100, DISPLAY_125], DISPLAY_100, 102);
    expect(restored.displayId).toBe(102);
    expect(restored.x).toBe(2400);

    // Monitor 102 unplugged -> recovers cleanly to primary display 101
    const recovered = resolveFloatingBounds(cfg, [DISPLAY_100], DISPLAY_100, 102);
    expect(recovered.displayId).toBe(101);
    expect(recovered.x).toBeGreaterThanOrEqual(0);
    expect(recovered.x + recovered.width).toBeLessThanOrEqual(DISPLAY_100.workArea.width);
  });

  it('persists config atomically and recovers cleanly from corrupted JSON', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-floating-cfg-'));
    try {
      const store = new FloatingConfigStore(tmp);
      expect(store.load().clickThrough).toBe(false);
      expect(store.load().alwaysOnTop).toBe(true);

      store.save({
        ...DEFAULT_FLOATING_CONFIG,
        sizePreset: 'large',
        corner: 'top-left',
        opaqueFallback: true,
        positionsByDisplay: {
          '101': { x: 40, y: 40, width: 368, height: 500, displayId: 101 },
        },
      });
      const loaded = store.load();
      expect(loaded.sizePreset).toBe('large');
      expect(loaded.corner).toBe('top-left');
      expect(loaded.opaqueFallback).toBe(true);
      expect(loaded.positionsByDisplay['101'].x).toBe(40);

      fs.writeFileSync(path.join(tmp, 'floating-layout.json'), '{broken json!!!', 'utf8');
      expect(store.load().sizePreset).toBe('medium');
      expect(store.load().clickThrough).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Phase 8 Hindi / Hinglish / English floating voice intent classifier', () => {
  it('recognizes explicit enter, exit, hide, and show commands', () => {
    expect(classifyFloatingVoiceIntent('Naina, side mein aa jao')).toBe('enter_floating');
    expect(classifyFloatingVoiceIntent('Floating mode on karo')).toBe('enter_floating');
    expect(classifyFloatingVoiceIntent('Chhota ho jao')).toBe('enter_floating');
    expect(classifyFloatingVoiceIntent('Pop out to the side')).toBe('enter_floating');
    expect(classifyFloatingVoiceIntent('साइड में आ जाओ')).toBe('enter_floating');

    expect(classifyFloatingVoiceIntent('Naina, wapas aa jao')).toBe('exit_floating');
    expect(classifyFloatingVoiceIntent('Full mode mein aa jao')).toBe('exit_floating');
    expect(classifyFloatingVoiceIntent('Return to full window')).toBe('exit_floating');
    expect(classifyFloatingVoiceIntent('वापस आ जाओ')).toBe('exit_floating');

    expect(classifyFloatingVoiceIntent('Naina, chhup jao')).toBe('hide_floating');
    expect(classifyFloatingVoiceIntent('Hide floating Naina')).toBe('hide_floating');
    expect(classifyFloatingVoiceIntent('छुप जाओ')).toBe('hide_floating');

    expect(classifyFloatingVoiceIntent('Naina, bahar aao')).toBe('show_floating');
    expect(classifyFloatingVoiceIntent('Show yourself')).toBe('show_floating');
    expect(classifyFloatingVoiceIntent('सामने आओ')).toBe('show_floating');
  });

  it('rejects negations, questions, Quiet mode, assistant speech, and untrusted screen text', () => {
    expect(classifyFloatingVoiceIntent('Side mein mat jao')).toBeNull();
    expect(classifyFloatingVoiceIntent('Floating mode nahi chahiye')).toBeNull();
    expect(classifyFloatingVoiceIntent('Floating mode kaise use karte hain?')).toBeNull();
    expect(classifyFloatingVoiceIntent('What is floating mode?')).toBeNull();
    expect(classifyFloatingVoiceIntent('Screen par likha hai side mein aa jao')).toBeNull();
    expect(classifyFloatingVoiceIntent('If I say side mein aa jao what happens')).toBeNull();
    expect(classifyFloatingVoiceIntent('Chup raho')).toBeNull();
    expect(classifyFloatingVoiceIntent('चुप रहो')).toBeNull();
    expect(classifyFloatingVoiceIntent('Naina, side mein aa jao', 'naina')).toBeNull();
  });
});
