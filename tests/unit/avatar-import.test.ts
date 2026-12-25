import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AvatarLibraryStore, BUILTIN_VOICEORB_ID } from '../../electron/avatarLibrary.ts';
import { validateGlbBuffer, validatePngBuffer } from '../../electron/glbValidator.ts';
import { mapExpressionAndAudioToRig } from '../../src/avatar3d/rigMapping.ts';
import {
  DEFAULT_CHARACTER_SETTINGS,
  loadCharacterSettings,
} from '../../src/motion/animationController.ts';

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const hasModel = fs.existsSync(path.join(ROOT_DIR, 'public/avatars/naina/Naina_4C.glb'));
const hasPortrait = ['naina.png', 'naina-hands.png', 'naina-room.png'].every(
  (file) => fs.existsSync(path.join(ROOT_DIR, 'public', file)),
);
const tempDirs: string[] = [];

function makeTempDir(prefix = 'naina-avatar-lib-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildMinimalGlb(gltfObj: Record<string, unknown>, binByteLen = 64): Buffer {
  const jsonText = JSON.stringify(gltfObj);
  const jsonPad = (4 - (Buffer.byteLength(jsonText) % 4)) % 4;
  const jsonBuf = Buffer.from(jsonText + ' '.repeat(jsonPad), 'utf8');

  const binPad = (4 - (binByteLen % 4)) % 4;
  const binBuf = Buffer.alloc(binByteLen + binPad, 0);

  const totalLen = 12 + 8 + jsonBuf.length + (binByteLen > 0 ? 8 + binBuf.length : 0);
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); // glTF
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);

  let offset = 12;
  out.writeUInt32LE(jsonBuf.length, offset);
  out.writeUInt32LE(0x4e4f534a, offset + 4); // JSON
  jsonBuf.copy(out, offset + 8);
  offset += 8 + jsonBuf.length;

  if (binByteLen > 0) {
    out.writeUInt32LE(binBuf.length, offset);
    out.writeUInt32LE(0x004e4942, offset + 4); // BIN
    binBuf.copy(out, offset + 8);
  }
  return out;
}

afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('— GLB & PNG Validators', () => {
  it.skipIf(!hasModel)('validates real Naina_4C.glb as full multi-primitive facial rig with zero external URIs', () => {
    const glbPath = path.join(ROOT_DIR, 'public', 'avatars', 'naina', 'Naina_4C.glb');
    const buf = fs.readFileSync(glbPath);
    const res = validateGlbBuffer(buf);

    expect(res.ok).toBe(true);
    expect(res.hasFullNainaRig).toBe(true);
    expect(res.rigMode).toBe('full_naina_rig');
    expect(res.morphTargetCount).toBe(29);
    expect(res.triangles).toBeGreaterThan(75_000);
    expect(res.embeddedImageCount).toBeGreaterThan(0);
    expect(res.clipNames).toContain('Idle');
    expect(res.clipNames).toContain('Greeting');
  });

  it('allows valid non-Naina 3D GLB in limited_fallback mode and rejects external URIs or malformed headers', () => {
    const minimalValid = buildMinimalGlb({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 64 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 64 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    });
    const okRes = validateGlbBuffer(minimalValid);
    expect(okRes.ok).toBe(true);
    expect(okRes.rigMode).toBe('limited_fallback');
    expect(okRes.triangles).toBe(1);

    const externalImageGlb = buildMinimalGlb({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 64 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 64 }],
      images: [{ uri: 'https://evil.example.com/tex.png' }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    });
    const blockedRes = validateGlbBuffer(externalImageGlb);
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.error).toMatch(/external texture URI/i);

    const badMagic = validateGlbBuffer(Buffer.from('not-a-glb-file-at-all'));
    expect(badMagic.ok).toBe(false);
  });

  it.skipIf(!hasPortrait)('validates real Naina PNG layers and rejects bad PNG signatures', () => {
    for (const file of ['naina.png', 'naina-hands.png', 'naina-room.png']) {
      const check = validatePngBuffer(fs.readFileSync(path.join(ROOT_DIR, 'public', file)));
      expect(check.ok).toBe(true);
      expect(check.width).toBeGreaterThanOrEqual(64);
    }
    expect(validatePngBuffer(Buffer.from('fake-png-bytes')).ok).toBe(false);
  });
});

describe('— Local AvatarLibraryStore Lifecycle & Missing Asset Recovery', () => {
  it.skipIf(!hasModel || !hasPortrait)('defaults to VoiceOrb, imports 2D & 3D independently of source dir, persists across restart, and recovers missing assets', () => {
    const userDataDir = makeTempDir('naina-userdata-');
    const sourceScratchDir = makeTempDir('naina-source-copy-');

    // Copy real Naina assets into a temporary source directory that we will delete after import
    for (const png of ['naina.png', 'naina-hands.png', 'naina-room.png']) {
      fs.copyFileSync(path.join(ROOT_DIR, 'public', png), path.join(sourceScratchDir, png));
    }
    const glbCopyPath = path.join(sourceScratchDir, 'Naina_4C.glb');
    fs.copyFileSync(path.join(ROOT_DIR, 'public', 'avatars', 'naina', 'Naina_4C.glb'), glbCopyPath);

    const store1 = new AvatarLibraryStore({ userDataDir });
    const initial = store1.getCatalog();
    expect(initial.activeId).toBe(BUILTIN_VOICEORB_ID);
    expect(initial.activeKind).toBe('voiceorb');

    // Import 2D set
    const import2d = store1.import2dSet(
      ['naina.png', 'naina-hands.png', 'naina-room.png'].map((f) => path.join(sourceScratchDir, f)),
      { name: 'My Naina 2D' }
    );
    expect(import2d.ok).toBe(true);
    expect(import2d.catalog.activeKind).toBe('2d');
    const id2d = import2d.item!.id;

    // Import 3D GLB
    const import3d = store1.import3dGlb(glbCopyPath, { name: 'My Naina 3D' });
    expect(import3d.ok).toBe(true);
    expect(import3d.catalog.activeKind).toBe('3d');
    expect(import3d.item!.rigMode).toBe('full_naina_rig');
    const id3d = import3d.item!.id;

    // Delete original source directory completely to prove independence from dev/source path
    fs.rmSync(sourceScratchDir, { recursive: true, force: true });

    // Simulate app restart with fresh AvatarLibraryStore instance
    const store2 = new AvatarLibraryStore({ userDataDir });
    const persisted = store2.getCatalog();
    expect(persisted.activeId).toBe(id3d);
    expect(persisted.items.map((i) => i.id)).toEqual([BUILTIN_VOICEORB_ID, id2d, id3d]);

    const glbAsset = store2.readAssetBytes(id3d, 'glb');
    expect(glbAsset.ok).toBe(true);
    expect(glbAsset.bytes!.byteLength).toBeGreaterThan(1_000_000);

    // Rename & activate 2D set
    expect(store2.rename(id2d, 'Naina Studio 2D').ok).toBe(true);
    expect(store2.activate(id2d).catalog.activeId).toBe(id2d);

    // Corrupt/delete active 2D asset on disk -> verify safe recovery back to VoiceOrb
    fs.unlinkSync(path.join(store2.getAvatarsDir(), id2d, 'naina.png'));
    const recovered = store2.getCatalog();
    expect(recovered.activeId).toBe(BUILTIN_VOICEORB_ID);
    expect(recovered.activeKind).toBe('voiceorb');
    expect(recovered.fallbackReason).toMatch(/missing/i);

    // Remove imported entries and protect VoiceOrb from removal
    expect(store2.remove(BUILTIN_VOICEORB_ID).ok).toBe(false);
    expect(store2.remove(id2d).ok).toBe(true);
    expect(store2.remove(id3d).ok).toBe(true);
    expect(store2.getCatalog().items.length).toBe(1);
  });
});

describe('— CharacterSettings & Lip-Sync Calibration', () => {
  it('sanitizes camera/lighting/lipSyncGain ranges and scales speaking visemes cleanly', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    store.set(
      'naina.character.settings.v1',
      JSON.stringify({ lipSyncGain: 99, cameraZoom: -5, brightness: 0.1, cameraVerticalOffset: 10 })
    );
    const loaded = loadCharacterSettings(storage);
    expect(loaded.lipSyncGain).toBe(1.8);
    expect(loaded.cameraZoom).toBe(0.75);
    expect(loaded.brightness).toBe(0.65);
    expect(loaded.cameraVerticalOffset).toBe(0.12);
    expect(DEFAULT_CHARACTER_SETTINGS.lipSyncGain).toBe(1.0);

    const lowGain = mapExpressionAndAudioToRig({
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
    const highGain = mapExpressionAndAudioToRig({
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
    expect(highGain.morphs.viseme_AA).toBeGreaterThan(lowGain.morphs.viseme_AA);
  });
});
