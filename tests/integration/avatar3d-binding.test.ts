import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  NAINA_3D_MORPH_NAMES,
  emptyMorphs,
} from '../../src/avatar3d/rigMapping';
import {
  applyMorphWeightsToBindings,
  bindAvatarPrimitives,
  verifyCriticalFaceBindings,
} from '../../src/avatar3d/Naina3DRenderer';

async function loadRealNainaGlb() {
  const root = path.resolve(__dirname, '../..');
  const glbPath = path.join(root, 'public', 'avatars', 'naina', 'Naina_4C.glb');
  const buf = fs.readFileSync(glbPath);
  const copy = new Uint8Array(buf.length);
  copy.set(buf);

  const prevLoad = THREE.ImageLoader.prototype.load;
  THREE.ImageLoader.prototype.load = function (_url: string, onLoad?: (img: any) => void) {
    const img = { width: 4, height: 4 } as any;
    onLoad?.(img);
    return img;
  };
  try {
    const loader = new GLTFLoader();
    return await new Promise<any>((resolve, reject) => {
      loader.parse(copy.buffer, '', resolve, reject);
    });
  } finally {
    THREE.ImageLoader.prototype.load = prevLoad;
  }
}

function measureRegionMaxDisplacement(
  mesh: THREE.Mesh,
  morphName: string,
  regionFn: (x: number, y: number, z: number) => boolean
): number {
  const dict = mesh.morphTargetDictionary!;
  const infl = mesh.morphTargetInfluences!;
  const idx = dict[morphName];
  const weight = infl[idx];
  const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
  const deltaAttr = (mesh.geometry.morphAttributes.position as THREE.BufferAttribute[])[idx];
  let maxDisp = 0;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    if (!regionFn(x, y, z)) continue;
    const dx = deltaAttr.getX(i) * weight;
    const dy = deltaAttr.getY(i) * weight;
    const dz = deltaAttr.getZ(i) * weight;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > maxDisp) maxDisp = dist;
  }
  return maxDisp;
}

describe.skipIf(!fs.existsSync(path.resolve(__dirname, '../../public/avatars/naina/Naina_4C.glb')))('Multi-Primitive GLB Binding & Face Deformation', () => {
  it('binds all 3 morphable Naina_Body primitives regardless of child order and deforms lips, eyelid & smile on Naina_PBR', async () => {
    const gltf = await loadRealNainaGlb();

    // Intentionally reverse Naina_Body child primitive order before running production binder
    const bodyGroup = gltf.scene.getObjectByName('Naina_Body');
    expect(bodyGroup).toBeDefined();
    if (bodyGroup && bodyGroup.children.length > 1) {
      bodyGroup.children.reverse();
    }

    const rig = bindAvatarPrimitives(gltf.scene);
    const check = verifyCriticalFaceBindings(rig.bindings);

    expect(check.ok).toBe(true);
    expect(check.skinBindingCount).toBe(1);
    expect(rig.bindings.length).toBe(3);
    expect(rig.uniqueMorphs.size).toBe(NAINA_3D_MORPH_NAMES.length); // 29 unique, NOT 87!
    expect(rig.glowMaterials.map((m) => m.name)).toEqual(['Naina_HeadsetGlow']);

    // Apply viseme_AA, eyeBlinkLeft, mouthSmileLeft through production helper
    const weights = emptyMorphs();
    weights.viseme_AA = 1;
    weights.eyeBlinkLeft = 1;
    weights.mouthSmileLeft = 1;
    applyMorphWeightsToBindings(rig.bindings, weights);

    const tuples = Object.fromEntries(
      rig.bindings.map((b) => [
        b.materialNames.join('+'),
        ['viseme_AA', 'eyeBlinkLeft', 'mouthSmileLeft'].map(
          (k) => b.mesh.morphTargetInfluences![b.morphIndices.get(k as any)!]
        ),
      ])
    );
    expect(tuples.Naina_PBR).toEqual([1, 1, 1]);
    expect(tuples.Naina_MouthInterior).toEqual([1, 1, 1]);
    expect(tuples.Naina_Teeth).toEqual([1, 1, 1]);

    // Verify real nonzero 3D millimeter displacement on visible skin primitive Naina_PBR (glTF Y-up, +Z front)
    const skinBinding = rig.bindings.find((b) => b.isPrimarySkin)!;
    const lipDisp = measureRegionMaxDisplacement(
      skinBinding.mesh,
      'viseme_AA',
      (x, y, z) => Math.abs(x) < 0.025 && y > 1.375 && y < 1.396 && z > 0.075
    );
    const lidDisp = measureRegionMaxDisplacement(
      skinBinding.mesh,
      'eyeBlinkLeft',
      (x, y, z) => x > 0.014 && x < 0.050 && y > 1.430 && y < 1.460 && z > 0.065
    );
    const smileDisp = measureRegionMaxDisplacement(
      skinBinding.mesh,
      'mouthSmileLeft',
      (x, y, z) => x > 0.010 && x < 0.042 && y > 1.380 && y < 1.404 && z > 0.070
    );

    expect(lipDisp).toBeGreaterThan(0.008);
    expect(lidDisp).toBeGreaterThan(0.008);
    expect(smileDisp).toBeGreaterThan(0.003);
  });

  it('detects missing critical facial skin binding cleanly for 2D fallback', async () => {
    const gltf = await loadRealNainaGlb();
    const rig = bindAvatarPrimitives(gltf.scene);
    // Pass only interior/teeth primitives (missing Naina_PBR visible skin)
    const nonSkinOnly = rig.bindings.filter((b) => !b.isPrimarySkin);
    const check = verifyCriticalFaceBindings(nonSkinOnly);
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/skin primitive/i);
  });
});
