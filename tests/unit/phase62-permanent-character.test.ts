import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapExpressionAndAudioToRig } from '../../src/avatar3d/rigMapping';
import { NAINA_3D_GLB_URL } from '../../src/avatar3d/rigMapping';
import {
  DEFAULT_CHARACTER_SETTINGS,
  loadCharacterSettings,
} from '../../src/motion/animationController';
import { createRelayServer } from '../../server/relay.mjs';

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const EXPECTED_GLB_SHA256 =
  '4f31007e5b2d2b5e25f58af6c1187c2aedeea915678825538df7514998fd01c0';

describe('Final Anime Portrait & Legacy 3D Backup Integrity', () => {
  it('defaults to approved static 2D anime portrait while preserving Naina_4C.glb backup digest', () => {
    expect(NAINA_3D_GLB_URL).toBe('/avatars/naina/Naina_4C.glb');
    const glbPath = path.join(ROOT_DIR, 'public', 'avatars', 'naina', 'Naina_4C.glb');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(glbPath)).digest('hex');
    expect(hash).toBe(EXPECTED_GLB_SHA256);
    expect(DEFAULT_CHARACTER_SETTINGS.avatarStyle).toBe('anime');
    expect(DEFAULT_CHARACTER_SETTINGS.handGestures).toBe(false);
    expect(DEFAULT_CHARACTER_SETTINGS.naturalBlinking).toBe(false);
    expect(DEFAULT_CHARACTER_SETTINGS.lipSync).toBe(false);
    expect(DEFAULT_CHARACTER_SETTINGS.headMovement).toBe(false);
  });

  it('migrates old 3d/2d localStorage avatar preferences to static anime portrait while preserving unrelated keys', () => {
    const store = new Map<string, string>();
    store.set('naina.unrelated.pref', 'keep-me');
    store.set(
      'naina.character.settings.v1',
      JSON.stringify({
        avatarStyle: '3d',
        importedAvatarId: 'naina-3d-old',
        handGestures: true,
        naturalBlinking: true,
        lipSync: true,
        headMovement: true,
        lipSyncGain: 1.35,
        cameraZoom: 1.15,
        cameraVerticalOffset: -0.04,
        brightness: 1.1,
        intensity: 'subtle',
        enabled: false,
      })
    );
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const loaded = loadCharacterSettings(storage);
    expect(loaded.avatarStyle).toBe('anime');
    expect(loaded.handGestures).toBe(false);
    expect(loaded.naturalBlinking).toBe(false);
    expect(loaded.lipSync).toBe(false);
    expect(loaded.headMovement).toBe(false);
    expect(loaded.lipSyncGain).toBe(1.35);
    expect(loaded.cameraZoom).toBe(1.15);
    expect(loaded.cameraVerticalOffset).toBe(-0.04);
    expect(loaded.brightness).toBe(1.1);
    expect(loaded.intensity).toBe('subtle');
    expect(loaded.enabled).toBe(false);
    expect(store.get('naina.unrelated.pref')).toBe('keep-me');
  });

  it('scales speaking visemes via lipSyncGain and clamps invalid values safely', () => {
    const store = new Map<string, string>([
      [
        'naina.character.settings.v1',
        JSON.stringify({ lipSyncGain: 99, cameraZoom: -2, brightness: 0.1, cameraVerticalOffset: 10 }),
      ],
    ]);
    const clamped = loadCharacterSettings({
      getItem: (k: string) => store.get(k) ?? null,
    });
    expect(clamped.lipSyncGain).toBe(1.8);
    expect(clamped.cameraZoom).toBe(0.75);
    expect(clamped.brightness).toBe(0.65);
    expect(clamped.cameraVerticalOffset).toBe(0.12);

    const low = mapExpressionAndAudioToRig({
      expression: 'neutral',
      intensity: 'natural',
      mode: 'speaking',
      reducedMotion: false,
      quietModeActive: false,
      lipSyncEnabled: true,
      lipSyncGain: 0.6,
      naturalBlinkingEnabled: false,
      headMovementEnabled: false,
      handGesturesEnabled: false,
      blinkWeight: 0,
      mouth: { open: 0.5, round: 0, wide: 0, viseme: 'A' },
      timeSec: 1,
      audioLevel: 0.4,
    });
    const high = mapExpressionAndAudioToRig({
      expression: 'neutral',
      intensity: 'natural',
      mode: 'speaking',
      reducedMotion: false,
      quietModeActive: false,
      lipSyncEnabled: true,
      lipSyncGain: 1.6,
      naturalBlinkingEnabled: false,
      headMovementEnabled: false,
      handGesturesEnabled: false,
      blinkWeight: 0,
      mouth: { open: 0.5, round: 0, wide: 0, viseme: 'A' },
      timeSec: 1,
      audioLevel: 0.4,
    });
    expect(high.morphs.viseme_AA).toBeGreaterThan(low.morphs.viseme_AA);
  });

  it('serves .glb with model/gltf-binary MIME type and returns 404 for missing static assets', async () => {
    const relay = createRelayServer({
      port: 0,
      serveDist: true,
      distDir: path.join(ROOT_DIR, 'public'),
      enableAgent: false,
    });
    const { port } = await relay.start();
    try {
      const glbRes = await new Promise<{ status: number; contentType: string }>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: '/avatars/naina/Naina_4C.glb' }, (res) => {
            res.resume();
            resolve({
              status: res.statusCode ?? 0,
              contentType: String(res.headers['content-type'] || ''),
            });
          })
          .on('error', reject);
      });
      expect(glbRes.status).toBe(200);
      expect(glbRes.contentType).toBe('model/gltf-binary');

      const missingRes = await new Promise<{ status: number; contentType: string }>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: '/avatars/naina/missing.glb' }, (res) => {
            res.resume();
            resolve({
              status: res.statusCode ?? 0,
              contentType: String(res.headers['content-type'] || ''),
            });
          })
          .on('error', reject);
      });
      expect(missingRes.status).toBe(404);
      expect(missingRes.contentType).toContain('application/json');
    } finally {
      await relay.stop();
    }
  });
});
