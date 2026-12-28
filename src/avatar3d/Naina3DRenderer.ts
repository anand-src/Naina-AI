import type * as ThreeNS from 'three';
import {
  frameIntervalForQuality,
  type CharacterSettings,
} from '../motion/animationController';
import type { ExpressionState } from '../motion/emotion';
import type { Gesture } from '../motion/gestureController';
import { rest, type Mouth } from '../motion/speech';
import {
  NAINA_3D_GLB_URL,
  NAINA_3D_MORPH_NAMES,
  ONE_SHOT_3D_CLIPS,
  SPEECH_MORPH_KEYS,
  mapExpressionAndAudioToRig,
  type Naina3DClipName,
  type Naina3DMorphName,
} from './rigMapping';

export interface MorphPrimitiveBinding {
  mesh: ThreeNS.Mesh;
  name: string;
  materialNames: string[];
  vertexCount: number;
  isPrimarySkin: boolean;
  morphIndices: Map<Naina3DMorphName, number>;
  morphDeltaMax: Map<Naina3DMorphName, number>;
}

export interface BoundAvatarRig {
  bindings: MorphPrimitiveBinding[];
  glowMaterials: ThreeNS.MeshStandardMaterial[];
  headBone: ThreeNS.Bone | null;
  neckBone: ThreeNS.Bone | null;
  eyeLBone: ThreeNS.Bone | null;
  eyeRBone: ThreeNS.Bone | null;
  triangles: number;
  uniqueMorphs: Set<Naina3DMorphName>;
}

export interface CriticalBindingCheckResult {
  ok: boolean;
  reason?: string;
  skinBindingCount: number;
  primitiveSummary: Array<{
    name: string;
    materials: string[];
    vertexCount: number;
    isPrimarySkin: boolean;
    boundMorphs: number;
  }>;
}

export interface Avatar3DMountProps {
  container: HTMLElement;
  glbUrl?: string;
  getState: () => {
    mode: 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'connecting';
    expression: ExpressionState;
    activeGesture: Gesture | null;
    gestureNonce: number;
    quietModeActive: boolean;
    reducedMotion: boolean;
    floatingMode?: boolean;
    paused?: boolean;
    level: number;
    readMouth: () => Mouth;
    settings: CharacterSettings;
  };
  onReady: (info: Avatar3DDebugInfo) => void;
  onThumbnail?: (dataUrl: string) => void;
  onFailure: (reason: string) => void;
}

export interface Avatar3DDebugInfo {
  rendererInfo: string;
  triangles: number;
  morphCount: number;
  boundPrimitives: number;
  criticalSkinBound: boolean;
  rigMode: 'full_naina_rig' | 'limited_fallback';
  clipCount: number;
  activeClip: Naina3DClipName;
  frameMsAvg: number;
  displayedIntervalMsAvg: number;
}

function measureMorphDeltaMax(geometry: ThreeNS.BufferGeometry, morphIndex: number): number {
  const posList = geometry?.morphAttributes?.position;
  if (!Array.isArray(posList)) return 0;
  const attr = posList[morphIndex];
  if (!attr || !attr.count) return 0;
  let maxLenSq = 0;
  for (let i = 0; i < attr.count; i++) {
    const dx = attr.getX(i);
    const dy = attr.getY(i);
    const dz = attr.getZ(i);
    const lenSq = dx * dx + dy * dy + dz * dz;
    if (lenSq > maxLenSq) maxLenSq = lenSq;
  }
  return Math.sqrt(maxLenSq);
}

/**
 * Bind all morphable Naina avatar primitives independently by material & morph capabilities
 * rather than assuming child order or overwriting a single bodyMesh reference.
 */
export function bindAvatarPrimitives(root: ThreeNS.Object3D): BoundAvatarRig {
  const bindings: MorphPrimitiveBinding[] = [];
  const seenMeshes = new Set<ThreeNS.Mesh>();
  const seenGlowMats = new Set<ThreeNS.MeshStandardMaterial>();
  const glowMaterials: ThreeNS.MeshStandardMaterial[] = [];
  const uniqueMorphs = new Set<Naina3DMorphName>();

  let headBone: ThreeNS.Bone | null = null;
  let neckBone: ThreeNS.Bone | null = null;
  let eyeLBone: ThreeNS.Bone | null = null;
  let eyeRBone: ThreeNS.Bone | null = null;
  let triangles = 0;

  root.traverse((obj) => {
    const mesh = obj as ThreeNS.Mesh;
    if (mesh.isMesh && !seenMeshes.has(mesh)) {
      seenMeshes.add(mesh);
      mesh.frustumCulled = false;

      const vertexCount = mesh.geometry?.attributes?.position?.count ?? 0;
      if (mesh.geometry) {
        const index = mesh.geometry.index;
        triangles += index
          ? Math.floor(index.count / 3)
          : Math.floor(vertexCount / 3);
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const materialNames: string[] = [];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.name) materialNames.push(mat.name);
        const std = mat as ThreeNS.MeshStandardMaterial;
        if (std.name === 'Naina_HeadsetGlow' && !seenGlowMats.has(std)) {
          seenGlowMats.add(std);
          glowMaterials.push(std);
        }
      }

      if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
        const morphIndices = new Map<Naina3DMorphName, number>();
        const morphDeltaMax = new Map<Naina3DMorphName, number>();

        for (const mName of NAINA_3D_MORPH_NAMES) {
          const idx = mesh.morphTargetDictionary[mName];
          if (typeof idx === 'number' && idx >= 0 && idx < mesh.morphTargetInfluences.length) {
            morphIndices.set(mName, idx);
            morphDeltaMax.set(mName, measureMorphDeltaMax(mesh.geometry, idx));
            uniqueMorphs.add(mName);
          }
        }

        if (morphIndices.size > 0) {
          const isInternalOnly = materialNames.every(
            (n) => n === 'Naina_MouthInterior' || n === 'Naina_Teeth'
          );
          const isPrimarySkin =
            materialNames.includes('Naina_PBR') || (!isInternalOnly && vertexCount >= 1000);
          bindings.push({
            mesh,
            name: mesh.name || 'unnamed_primitive',
            materialNames,
            vertexCount,
            isPrimarySkin,
            morphIndices,
            morphDeltaMax,
          });
        }
      }
    }

    const bone = obj as ThreeNS.Bone;
    if (bone.isBone) {
      if (bone.name === 'Head' && !headBone) headBone = bone;
      else if (bone.name === 'Neck' && !neckBone) neckBone = bone;
      else if (bone.name === 'Eye_L' && !eyeLBone) eyeLBone = bone;
      else if (bone.name === 'Eye_R' && !eyeRBone) eyeRBone = bone;
    }
  });

  return {
    bindings,
    glowMaterials,
    headBone,
    neckBone,
    eyeLBone,
    eyeRBone,
    triangles,
    uniqueMorphs,
  };
}

export function verifyCriticalFaceBindings(
  bindings: readonly MorphPrimitiveBinding[]
): CriticalBindingCheckResult {
  const primitiveSummary = bindings.map((b) => ({
    name: b.name,
    materials: b.materialNames,
    vertexCount: b.vertexCount,
    isPrimarySkin: b.isPrimarySkin,
    boundMorphs: b.morphIndices.size,
  }));

  const skinBindings = bindings.filter((b) => b.isPrimarySkin);
  if (skinBindings.length === 0) {
    return {
      ok: false,
      reason: 'Missing visible facial skin primitive binding (Naina_PBR).',
      skinBindingCount: 0,
      primitiveSummary,
    };
  }

  const hasUsableLip = skinBindings.some(
    (b) =>
      (b.morphDeltaMax.get('viseme_AA') ?? 0) > 0.001 ||
      (b.morphDeltaMax.get('jawOpen') ?? 0) > 0.001
  );
  const hasUsableBlink = skinBindings.some(
    (b) =>
      (b.morphDeltaMax.get('eyeBlinkLeft') ?? 0) > 0.001 ||
      (b.morphDeltaMax.get('eyeBlinkRight') ?? 0) > 0.001
  );

  if (!hasUsableLip || !hasUsableBlink) {
    return {
      ok: false,
      reason: 'Visible skin primitive lacks nonzero lip or eyelid blink morph deltas.',
      skinBindingCount: skinBindings.length,
      primitiveSummary,
    };
  }

  return {
    ok: true,
    skinBindingCount: skinBindings.length,
    primitiveSummary,
  };
}

export function applyMorphWeightsToBindings(
  bindings: readonly MorphPrimitiveBinding[],
  weights: Partial<Record<Naina3DMorphName, number>>
): void {
  for (const binding of bindings) {
    const influences = binding.mesh.morphTargetInfluences;
    if (!influences) continue;
    for (const [mName, idx] of binding.morphIndices.entries()) {
      const w = weights[mName];
      if (typeof w === 'number' && Number.isFinite(w)) {
        influences[idx] = w;
      }
    }
  }
}

export class Naina3DRenderer {
  private disposed = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private renderer: ThreeNS.WebGLRenderer | null = null;
  private scene: ThreeNS.Scene | null = null;
  private camera: ThreeNS.PerspectiveCamera | null = null;
  private mixer: ThreeNS.AnimationMixer | null = null;
  private actions = new Map<string, ThreeNS.AnimationAction>();
  private currentClip: Naina3DClipName = 'Idle';
  private activeOneShotClip: Naina3DClipName | null = null;
  private lastHandledOneShotKey = '';
  private morphBindings: MorphPrimitiveBinding[] = [];
  private currentMorphWeights: Partial<Record<Naina3DMorphName, number>> = {};
  private headBone: ThreeNS.Bone | null = null;
  private neckBone: ThreeNS.Bone | null = null;
  private eyeLBone: ThreeNS.Bone | null = null;
  private eyeRBone: ThreeNS.Bone | null = null;
  private rootObject: ThreeNS.Object3D | null = null;
  private rigMode: 'full_naina_rig' | 'limited_fallback' = 'full_naina_rig';
  private baseCamPos = { x: 0, y: 1.36, z: 1.48 };
  private baseLookAt = { x: 0, y: 1.27, z: 0 };
  private lights: {
    hemi: ThreeNS.HemisphereLight;
    key: ThreeNS.DirectionalLight;
    fill: ThreeNS.DirectionalLight;
    rim: ThreeNS.DirectionalLight;
  } | null = null;
  private headRestQuat: ThreeNS.Quaternion | null = null;
  private neckRestQuat: ThreeNS.Quaternion | null = null;
  private lastClipHeadQuat: ThreeNS.Quaternion | null = null;
  private glowMaterials: ThreeNS.MeshStandardMaterial[] = [];
  private mixerFinishedHandler: ((e: { action: ThreeNS.AnimationAction }) => void) | null = null;
  private contextLostHandler: ((e: Event) => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private lastDrawMs = 0;
  private lastTickMs = 0;
  private wasAllowingSpeech = false;
  private wasAnimationEnabled = true;
  private blinkNextSec = 2.1;
  private blinkStartSec = -10;
  private frameMsAvg = 0;
  private displayedIntervalMsAvg = 0;
  private debugBase: Omit<
    Avatar3DDebugInfo,
    'activeClip' | 'frameMsAvg' | 'displayedIntervalMsAvg'
  > = {
    rendererInfo: 'webgl',
    triangles: 0,
    morphCount: 0,
    boundPrimitives: 0,
    criticalSkinBound: false,
    rigMode: 'full_naina_rig',
    clipCount: 0,
  };

  async mount(opts: Avatar3DMountProps): Promise<void> {
    try {
      const THREE = await import('three');
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      if (this.disposed) return;

      const width = Math.max(240, opts.container.clientWidth || 640);
      const height = Math.max(240, opts.container.clientHeight || 640);

      const renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: opts.getState().settings.quality !== 'low',
        powerPreference:
          opts.getState().settings.quality === 'low' ? 'low-power' : 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(this.pixelRatioFor(opts.getState().settings.quality));
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.domElement.setAttribute('data-testid', 'avatar-3d-canvas');
      renderer.domElement.setAttribute('aria-hidden', 'true');

      this.contextLostHandler = (e: Event) => {
        e.preventDefault();
        if (!this.disposed) {
          this.dispose();
          opts.onFailure('3D WebGL context lost');
        }
      };
      renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler);
      this.renderer = renderer;

      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererInfo = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'webgl')
        : String(gl.getParameter(gl.RENDERER) || 'webgl');

      const scene = new THREE.Scene();
      this.scene = scene;

      const camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 20);
      camera.position.set(0, 1.36, 1.48);
      camera.lookAt(0, 1.27, 0);
      this.camera = camera;

      const hemi = new THREE.HemisphereLight(0xeee5ff, 0x936579, 0.92);
      const key = new THREE.DirectionalLight(0xfff4eb, 1.68);
      key.position.set(0.95, 1.18, 1.8);
      const fill = new THREE.DirectionalLight(0x9a86ff, 0.76);
      fill.position.set(-1.25, 0.94, 1.45);
      const rim = new THREE.DirectionalLight(0xc992ff, 1.05);
      rim.position.set(-0.35, 1.85, -1.35);
      scene.add(hemi, key, fill, rim);
      this.lights = { hemi, key, fill, rim };

      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(opts.glbUrl ?? NAINA_3D_GLB_URL);
      if (this.disposed) {
        this.disposeSceneResources(gltf.scene);
        return;
      }

      const root = gltf.scene;
      scene.add(root);
      this.rootObject = root;

      const bound = bindAvatarPrimitives(root);
      if (bound.triangles <= 0) {
        this.dispose();
        opts.onFailure('3D GLB model contains no renderable geometry.');
        return;
      }

      const check = verifyCriticalFaceBindings(bound.bindings);
      this.rigMode = check.ok ? 'full_naina_rig' : 'limited_fallback';
      if (check.ok) {
        this.baseCamPos = { x: 0, y: 1.36, z: 1.48 };
        this.baseLookAt = { x: 0, y: 1.27, z: 0 };
      } else {
        // Auto-frame arbitrary third-party 3D models cleanly using world bounding box
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z, 0.4);
        const targetY = center.y + size.y * 0.14;
        const dist = Math.max(0.9, maxDim * 1.65);
        this.baseCamPos = { x: center.x, y: targetY + size.y * 0.04, z: center.z + dist };
        this.baseLookAt = { x: center.x, y: targetY, z: center.z };
      }

      this.morphBindings = bound.bindings;
      this.glowMaterials = bound.glowMaterials;
      this.headBone = bound.headBone;
      this.neckBone = bound.neckBone;
      this.eyeLBone = bound.eyeLBone;
      this.eyeRBone = bound.eyeRBone;
      this.headRestQuat = bound.headBone ? bound.headBone.quaternion.clone() : null;
      this.neckRestQuat = bound.neckBone ? bound.neckBone.quaternion.clone() : null;
      this.lastClipHeadQuat = bound.headBone ? bound.headBone.quaternion.clone() : null;

      for (const mName of bound.uniqueMorphs) {
        this.currentMorphWeights[mName] = 0;
      }
      applyMorphWeightsToBindings(this.morphBindings, this.currentMorphWeights);

      const mixer = new THREE.AnimationMixer(root);
      this.mixer = mixer;
      for (const clip of gltf.animations) {
        const action = mixer.clipAction(clip);
        const clipName = clip.name as Naina3DClipName;
        if (ONE_SHOT_3D_CLIPS.has(clipName)) {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = false;
        } else {
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.clampWhenFinished = false;
        }
        this.actions.set(clip.name, action);
      }

      this.mixerFinishedHandler = (ev) => {
        if (this.disposed) return;
        const finishedName = ev.action.getClip()?.name as Naina3DClipName | undefined;
        if (finishedName && ONE_SHOT_3D_CLIPS.has(finishedName)) {
          if (this.activeOneShotClip === finishedName) {
            this.activeOneShotClip = null;
          }
        }
      };
      mixer.addEventListener('finished', this.mixerFinishedHandler as any);

      const idle = this.actions.get('Idle');
      if (idle) {
        idle.play();
        this.currentClip = 'Idle';
      }

      opts.container.replaceChildren(renderer.domElement);

      this.resizeObserver = new ResizeObserver(() => {
        if (!this.renderer || !this.camera || this.disposed) return;
        const w = Math.max(240, opts.container.clientWidth || 640);
        const h = Math.max(240, opts.container.clientHeight || 640);
        const q = opts.getState().settings.quality;
        this.renderer.setPixelRatio(this.pixelRatioFor(q));
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
      });
      this.resizeObserver.observe(opts.container);

      this.visibilityHandler = () => {
        this.lastTickMs = performance.now();
        this.lastDrawMs = 0;
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);

      this.debugBase = {
        rendererInfo,
        triangles: bound.triangles,
        morphCount: bound.uniqueMorphs.size,
        boundPrimitives: bound.bindings.length,
        criticalSkinBound: check.ok,
        rigMode: this.rigMode,
        clipCount: this.actions.size,
      };

      // Perform immediate initial pose/render synchronously so first visible frame is valid.
      this.stepFrame(performance.now(), opts.getState(), true, THREE);
      if (opts.onThumbnail) {
        try {
          const thumbCanvas = document.createElement('canvas');
          thumbCanvas.width = 160;
          thumbCanvas.height = 160;
          const tctx = thumbCanvas.getContext('2d');
          if (tctx) {
            const srcW = renderer.domElement.width;
            const srcH = renderer.domElement.height;
            const side = Math.min(srcW, srcH);
            const sx = Math.max(0, Math.floor((srcW - side) * 0.5));
            const sy = Math.max(0, Math.floor((srcH - side) * 0.25));
            tctx.fillStyle = '#15152a';
            tctx.fillRect(0, 0, 160, 160);
            tctx.drawImage(renderer.domElement, sx, sy, side, side, 0, 0, 160, 160);
            const url = thumbCanvas.toDataURL('image/png');
            if (url.startsWith('data:image/png;base64,')) {
              opts.onThumbnail(url);
            }
          }
        } catch {
          // Ignore thumbnail capture failures
        }
      }
      opts.onReady(this.getDebugInfo());

      const loop = (nowMs: number) => {
        if (this.disposed) return;
        this.rafId = requestAnimationFrame(loop);
        const snap = opts.getState();
        if (document.hidden || snap.paused) return;
        const baseInterval = frameIntervalForQuality(
          snap.settings.quality,
          snap.mode === 'speaking'
        );
        const interval = snap.reducedMotion ? baseInterval * 1.5 : baseInterval;
        if (this.lastDrawMs > 0 && nowMs - this.lastDrawMs < interval) return;
        this.stepFrame(nowMs, snap, false, THREE);
      };
      this.rafId = requestAnimationFrame(loop);
    } catch (err) {
      if (!this.disposed) {
        const message = err instanceof Error ? err.message : 'Unable to initialize 3D avatar';
        this.dispose();
        opts.onFailure(message);
      }
    }
  }

  getDebugInfo(): Avatar3DDebugInfo {
    return {
      ...this.debugBase,
      activeClip: this.currentClip,
      frameMsAvg: Math.round(this.frameMsAvg * 100) / 100,
      displayedIntervalMsAvg: Math.round(this.displayedIntervalMsAvg * 100) / 100,
    };
  }

  private pixelRatioFor(q: CharacterSettings['quality']): number {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (q === 'low') return Math.min(dpr, 1.0);
    if (q === 'balanced') return Math.min(dpr, 1.5);
    return Math.min(dpr, 2.0);
  }

  private switchClip(
    nextClip: Naina3DClipName,
    reducedMotion: boolean,
    forceReplayOneShot: boolean
  ): void {
    const nextAction = this.actions.get(nextClip) ?? this.actions.get('Idle');
    if (!nextAction) return;
    if (nextClip === this.currentClip && !forceReplayOneShot) return;

    const prevAction = this.actions.get(this.currentClip);
    const fade = reducedMotion ? 0.08 : 0.24;
    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1);
    nextAction.play();
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, fade, true);
    }
    this.currentClip = nextClip;
    this.activeOneShotClip = ONE_SHOT_3D_CLIPS.has(nextClip) ? nextClip : null;
  }

  private stepFrame(
    nowMs: number,
    snap: ReturnType<Avatar3DMountProps['getState']>,
    immediate: boolean,
    THREE: typeof ThreeNS
  ): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    const t0 = performance.now();
    if (!immediate && this.lastDrawMs > 0) {
      const intervalMs = nowMs - this.lastDrawMs;
      this.displayedIntervalMsAvg =
        this.displayedIntervalMsAvg === 0
          ? intervalMs
          : this.displayedIntervalMsAvg * 0.85 + intervalMs * 0.15;
    }
    const dt = this.lastTickMs > 0 ? Math.min(0.1, (nowMs - this.lastTickMs) / 1000) : 0.016;
    this.lastTickMs = nowMs;
    this.lastDrawMs = nowMs;
    const timeSec = nowMs / 1000;

    const animationEnabled = snap.settings.enabled;

    // Apply live camera zoom/framing & brightness/lighting calibration
    const zoom =
      typeof snap.settings.cameraZoom === 'number' && Number.isFinite(snap.settings.cameraZoom)
        ? Math.max(0.75, Math.min(1.45, snap.settings.cameraZoom))
        : 1.0;
    const vOffset =
      typeof snap.settings.cameraVerticalOffset === 'number' &&
      Number.isFinite(snap.settings.cameraVerticalOffset)
        ? Math.max(-0.12, Math.min(0.12, snap.settings.cameraVerticalOffset))
        : 0.0;
    const bright =
      typeof snap.settings.brightness === 'number' && Number.isFinite(snap.settings.brightness)
        ? Math.max(0.65, Math.min(1.45, snap.settings.brightness))
        : 1.0;

    // Frame face, headset, hair bun, and waving hand cleanly in tall-narrow floating mode
    const floatZoom = snap.floatingMode ? 0.78 : 1.0;
    const floatYShift = snap.floatingMode ? 0.015 : 0.014;

    this.camera.position.set(
      this.baseCamPos.x,
      this.baseCamPos.y + vOffset + floatYShift,
      this.baseCamPos.z / (zoom * floatZoom)
    );
    this.camera.lookAt(
      this.baseLookAt.x,
      this.baseLookAt.y + vOffset + floatYShift,
      this.baseLookAt.z
    );
    this.renderer.toneMappingExposure = 1.12 * bright;
    if (this.lights) {
      this.lights.hemi.intensity = 0.92 * bright;
      this.lights.key.intensity = 1.68 * bright;
      this.lights.fill.intensity = 0.76 * bright;
      this.lights.rim.intensity = 1.05 * bright;
    }

    let blinkWeight = 0;
    if (animationEnabled && snap.settings.naturalBlinking && !snap.reducedMotion) {
      if (timeSec >= this.blinkNextSec) {
        this.blinkStartSec = timeSec;
        this.blinkNextSec = timeSec + 3.0 + (Math.sin(timeSec * 1.7) + 1) * 1.4;
      }
      const bAge = timeSec - this.blinkStartSec;
      if (bAge >= 0 && bAge < 0.19) {
        blinkWeight = Math.sin((bAge / 0.19) * Math.PI);
      }
    }

    const mouth =
      snap.quietModeActive || !animationEnabled || !snap.settings.lipSync
        ? rest
        : snap.readMouth();

    const target = mapExpressionAndAudioToRig({
      expression: animationEnabled ? snap.expression : 'neutral',
      intensity: snap.settings.intensity,
      mode: snap.mode,
      animationEnabled,
      reducedMotion: snap.reducedMotion || !animationEnabled,
      quietModeActive: snap.quietModeActive,
      lipSyncEnabled: animationEnabled && snap.settings.lipSync,
      lipSyncGain: snap.settings.lipSyncGain,
      naturalBlinkingEnabled: animationEnabled && snap.settings.naturalBlinking,
      headMovementEnabled: animationEnabled && snap.settings.headMovement,
      handGesturesEnabled: animationEnabled && snap.settings.handGestures,
      blinkWeight,
      mouth,
      activeGesture: snap.activeGesture,
      timeSec,
      audioLevel: snap.level,
    });

    // Manage one-shot event clips vs steady loops without looping Greeting/Nod/Shake endlessly
    let desiredClip: Naina3DClipName = target.clip;
    let forceReplayOneShot = false;
    if (!animationEnabled) {
      desiredClip = 'Idle';
      this.activeOneShotClip = null;
    } else if (ONE_SHOT_3D_CLIPS.has(target.clip)) {
      const oneShotKey = `${target.clip}:${snap.gestureNonce}:${snap.expression}`;
      if (oneShotKey !== this.lastHandledOneShotKey) {
        this.lastHandledOneShotKey = oneShotKey;
        forceReplayOneShot = true;
      } else if (this.activeOneShotClip !== target.clip) {
        // One-shot already finished cleanly; return to steady state while preview/reaction remains visible
        desiredClip = snap.mode === 'listening' || snap.expression === 'listening' ? 'Listening' : 'Idle';
      }
    } else {
      this.lastHandledOneShotKey = '';
      if (this.activeOneShotClip) {
        desiredClip = this.activeOneShotClip;
      }
    }

    // Restore un-offset clip head orientation BEFORE mixer update so procedural head offsets never accumulate
    if (this.headBone && this.lastClipHeadQuat) {
      this.headBone.quaternion.copy(this.lastClipHeadQuat);
    }

    if (!animationEnabled) {
      if (this.wasAnimationEnabled && this.mixer) {
        const idleAction = this.actions.get('Idle');
        this.mixer.stopAllAction();
        if (idleAction) {
          idleAction.reset();
          idleAction.enabled = true;
          idleAction.setEffectiveWeight(1);
          idleAction.play();
        }
        this.currentClip = 'Idle';
        this.mixer.update(0);
      }
      if (this.headBone && this.headRestQuat) {
        this.headBone.quaternion.copy(this.headRestQuat);
        this.lastClipHeadQuat = this.headBone.quaternion.clone();
      }
      if (this.neckBone && this.neckRestQuat) {
        this.neckBone.quaternion.copy(this.neckRestQuat);
      }
    } else {
      this.switchClip(desiredClip, snap.reducedMotion, forceReplayOneShot);
      if (this.mixer) {
        const animSpeed = snap.reducedMotion ? 0.35 : 1.0;
        this.mixer.update(dt * animSpeed);
      }
      if (this.headBone) {
        this.lastClipHeadQuat = this.headBone.quaternion.clone();
      }
      if (!snap.settings.headMovement) {
        if (this.headBone && this.headRestQuat) {
          this.headBone.quaternion.copy(this.headRestQuat);
        }
        if (this.neckBone && this.neckRestQuat) {
          this.neckBone.quaternion.copy(this.neckRestQuat);
        }
      } else if (this.headBone) {
        const deltaQuat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(target.headRotation.x, target.headRotation.y, target.headRotation.z, 'XYZ')
        );
        this.headBone.quaternion.multiply(deltaQuat);
      }
    }
    this.wasAnimationEnabled = animationEnabled;

    if (this.eyeLBone && this.eyeRBone) {
      const ex = animationEnabled ? target.eyeRotation.x : 0;
      const ey = animationEnabled ? target.eyeRotation.y : 0;
      this.eyeLBone.rotation.x = ex;
      this.eyeLBone.rotation.y = ey;
      this.eyeRBone.rotation.x = ex;
      this.eyeRBone.rotation.y = ey;
    }

    // Immediate speech reset on Quiet mode, Animation OFF, Lip-sync OFF, or barge-in/stop transition
    const immediateSpeechZero =
      snap.quietModeActive ||
      !animationEnabled ||
      !snap.settings.lipSync ||
      (this.wasAllowingSpeech && !target.allowSpeech);
    this.wasAllowingSpeech = target.allowSpeech;

    for (const mName of NAINA_3D_MORPH_NAMES) {
      if (!(mName in this.currentMorphWeights)) continue;
      const goal = target.morphs[mName] ?? 0;
      const cur = this.currentMorphWeights[mName] ?? 0;
      const isSpeechKey = (SPEECH_MORPH_KEYS as readonly string[]).includes(mName);
      if (immediateSpeechZero && isSpeechKey) {
        this.currentMorphWeights[mName] = 0;
        continue;
      }
      const isFast =
        immediate ||
        isSpeechKey ||
        mName.startsWith('eyeBlink');
      const alpha = immediate ? 1 : Math.min(1, dt * (isFast ? 24 : 9));
      this.currentMorphWeights[mName] = cur + (goal - cur) * alpha;
    }

    applyMorphWeightsToBindings(this.morphBindings, this.currentMorphWeights);

    for (const mat of this.glowMaterials) {
      mat.emissiveIntensity = target.glowStrength;
    }

    if (this.rootObject && this.rigMode === 'limited_fallback' && !this.headBone && this.actions.size === 0) {
      const bob =
        animationEnabled && !snap.reducedMotion
          ? Math.sin(timeSec * 1.4) * 0.008 + (snap.mode === 'speaking' ? snap.level * 0.01 : 0)
          : 0;
      this.rootObject.position.y = bob;
    }

    this.renderer.render(this.scene, this.camera);
    const frameMs = performance.now() - t0;
    this.frameMsAvg = this.frameMsAvg === 0 ? frameMs : this.frameMsAvg * 0.9 + frameMs * 0.1;
  }

  private disposeSceneResources(root: ThreeNS.Object3D): void {
    root.traverse((obj) => {
      const mesh = obj as ThreeNS.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          for (const val of Object.values(m)) {
            if (val && typeof val === 'object' && 'isTexture' in val && (val as ThreeNS.Texture).isTexture) {
              (val as ThreeNS.Texture).dispose();
            }
          }
          m.dispose();
        }
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.contextLostHandler && this.renderer?.domElement) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLostHandler);
      this.contextLostHandler = null;
    }

    if (this.mixer && this.mixerFinishedHandler) {
      this.mixer.removeEventListener('finished', this.mixerFinishedHandler as any);
      this.mixerFinishedHandler = null;
    }

    // Clear stale morph weights before releasing mesh bindings
    for (const mName of NAINA_3D_MORPH_NAMES) {
      if (mName in this.currentMorphWeights) {
        this.currentMorphWeights[mName] = 0;
      }
    }
    applyMorphWeightsToBindings(this.morphBindings, this.currentMorphWeights);

    this.mixer?.stopAllAction();
    this.actions.clear();
    this.mixer = null;
    this.morphBindings = [];
    this.currentMorphWeights = {};
    this.headBone = null;
    this.neckBone = null;
    this.eyeLBone = null;
    this.eyeRBone = null;
    this.headRestQuat = null;
    this.neckRestQuat = null;
    this.lastClipHeadQuat = null;
    this.glowMaterials = [];
    this.rootObject = null;
    this.lights = null;

    if (this.scene) {
      this.disposeSceneResources(this.scene);
      this.scene = null;
    }

    if (this.renderer) {
      this.renderer.domElement?.remove();
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
