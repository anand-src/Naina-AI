import {
  EXPRESSION_PRESETS,
  type ExpressionIntensity,
  type ExpressionState,
} from '../motion/emotion';
import type { Gesture } from '../motion/gestureController';
import { rest, type Mouth } from '../motion/speech';

export const NAINA_3D_GLB_URL = '/avatars/naina/Naina_4C.glb';

export const NAINA_3D_CLIPS = [
  'Idle',
  'Listening',
  'Thinking',
  'Greeting',
  'GoodbyeWave',
  'Nod',
  'Shake',
  'Explain',
] as const;

export type Naina3DClipName = (typeof NAINA_3D_CLIPS)[number];

export const ONE_SHOT_3D_CLIPS = new Set<Naina3DClipName>([
  'Greeting',
  'GoodbyeWave',
  'Nod',
  'Shake',
]);

export const ARM_ANIMATED_3D_CLIPS = new Set<Naina3DClipName>([
  'Greeting',
  'GoodbyeWave',
  'Explain',
  'Thinking',
]);

export const HEAD_ONLY_GESTURE_CLIPS = new Set<Naina3DClipName>(['Nod', 'Shake']);

export const NAINA_3D_MORPH_NAMES = [
  'eyeBlinkLeft',
  'eyeBlinkRight',
  'eyeSquintLeft',
  'eyeSquintRight',
  'eyeWideLeft',
  'eyeWideRight',
  'browInnerUp',
  'browDownLeft',
  'browDownRight',
  'browOuterUpLeft',
  'browOuterUpRight',
  'mouthSmileLeft',
  'mouthSmileRight',
  'mouthFrownLeft',
  'mouthFrownRight',
  'cheekSquintLeft',
  'cheekSquintRight',
  'jawOpen',
  'mouthOpen',
  'mouthPucker',
  'mouthFunnel',
  'mouthClose',
  'viseme_AA',
  'viseme_E',
  'viseme_I',
  'viseme_O',
  'viseme_U',
  'viseme_PP',
  'viseme_FF',
] as const;

export type Naina3DMorphName = (typeof NAINA_3D_MORPH_NAMES)[number];

export const SPEECH_MORPH_KEYS: readonly Naina3DMorphName[] = [
  'jawOpen',
  'mouthOpen',
  'mouthPucker',
  'mouthFunnel',
  'mouthClose',
  'viseme_AA',
  'viseme_E',
  'viseme_I',
  'viseme_O',
  'viseme_U',
  'viseme_PP',
  'viseme_FF',
];

export interface Naina3DRigInput {
  expression: ExpressionState;
  intensity: ExpressionIntensity;
  mode: 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'connecting';
  animationEnabled?: boolean;
  reducedMotion: boolean;
  quietModeActive: boolean;
  lipSyncEnabled: boolean;
  lipSyncGain?: number;
  naturalBlinkingEnabled: boolean;
  headMovementEnabled: boolean;
  handGesturesEnabled: boolean;
  blinkWeight: number;
  mouth: Mouth;
  activeGesture?: Gesture | null;
  timeSec: number;
  audioLevel: number;
}

export interface Naina3DRigTarget {
  morphs: Record<Naina3DMorphName, number>;
  clip: Naina3DClipName;
  headRotation: { x: number; y: number; z: number };
  eyeRotation: { x: number; y: number };
  glowStrength: number;
  allowSpeech: boolean;
}

const INTENSITY_SCALE: Record<ExpressionIntensity, number> = {
  subtle: 0.65,
  natural: 1.0,
  expressive: 1.28,
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function emptyMorphs(): Record<Naina3DMorphName, number> {
  return {
    eyeBlinkLeft: 0,
    eyeBlinkRight: 0,
    eyeSquintLeft: 0,
    eyeSquintRight: 0,
    eyeWideLeft: 0,
    eyeWideRight: 0,
    browInnerUp: 0,
    browDownLeft: 0,
    browDownRight: 0,
    browOuterUpLeft: 0,
    browOuterUpRight: 0,
    mouthSmileLeft: 0,
    mouthSmileRight: 0,
    mouthFrownLeft: 0,
    mouthFrownRight: 0,
    cheekSquintLeft: 0,
    cheekSquintRight: 0,
    jawOpen: 0,
    mouthOpen: 0,
    mouthPucker: 0,
    mouthFunnel: 0,
    mouthClose: 0,
    viseme_AA: 0,
    viseme_E: 0,
    viseme_I: 0,
    viseme_O: 0,
    viseme_U: 0,
    viseme_PP: 0,
    viseme_FF: 0,
  };
}

export function selectNaina3DClip(
  mode: Naina3DRigInput['mode'],
  expression: ExpressionState,
  activeGesture: Gesture | null | undefined,
  options: {
    animationEnabled?: boolean;
    quietModeActive: boolean;
    handGesturesEnabled: boolean;
    headMovementEnabled?: boolean;
  }
): Naina3DClipName {
  if (
    options.animationEnabled === false ||
    options.quietModeActive ||
    expression === 'muted' ||
    (mode === 'muted' && expression !== 'greeting')
  ) {
    return 'Idle';
  }
  if (options.handGesturesEnabled) {
    if (activeGesture === 'goodbye_wave') return 'GoodbyeWave';
    if (activeGesture === 'wave' || expression === 'greeting') return 'Greeting';
    if (activeGesture === 'explain' || activeGesture === 'point') return 'Explain';
  }
  if (options.headMovementEnabled !== false) {
    if (activeGesture === 'nod' || expression === 'success') return 'Nod';
    if (activeGesture === 'shake' || expression === 'confused' || expression === 'error') {
      return 'Shake';
    }
  }
  if ((mode === 'thinking' || expression === 'thinking') && options.handGesturesEnabled) {
    return 'Thinking';
  }
  if (mode === 'listening' || expression === 'listening') return 'Listening';
  if (mode === 'speaking' && options.handGesturesEnabled) return 'Explain';
  return 'Idle';
}

export function mapExpressionAndAudioToRig(input: Naina3DRigInput): Naina3DRigTarget {
  const morphs = emptyMorphs();
  const animationEnabled = input.animationEnabled !== false;
  const pose = animationEnabled
    ? (EXPRESSION_PRESETS[input.expression] ?? EXPRESSION_PRESETS.neutral)
    : EXPRESSION_PRESETS.neutral;
  const scale = animationEnabled ? (INTENSITY_SCALE[input.intensity] ?? 1.0) : 0.4;

  // 1. Facial expression baseline (subtle to expressive; gentle static neutral when Animation OFF)
  const smilePos = clamp01(pose.smile * scale);
  const frownPos = clamp01(-pose.smile * scale);
  morphs.mouthSmileLeft = smilePos;
  morphs.mouthSmileRight = smilePos;
  morphs.mouthFrownLeft = frownPos;
  morphs.mouthFrownRight = frownPos;
  morphs.cheekSquintLeft = clamp01(pose.happySquint * 0.85 * scale);
  morphs.cheekSquintRight = clamp01(pose.happySquint * 0.85 * scale);

  if (pose.browLeft >= 0) {
    morphs.browInnerUp = clamp01(pose.browLeft * 0.85 * scale);
    morphs.browOuterUpLeft = clamp01(pose.browLeft * 0.72 * scale);
  } else {
    morphs.browDownLeft = clamp01(-pose.browLeft * 0.85 * scale);
  }
  if (pose.browRight >= 0) {
    morphs.browInnerUp = Math.max(morphs.browInnerUp, clamp01(pose.browRight * 0.85 * scale));
    morphs.browOuterUpRight = clamp01(pose.browRight * 0.72 * scale);
  } else {
    morphs.browDownRight = clamp01(-pose.browRight * 0.85 * scale);
  }

  if (pose.eyeOpen > 1.02) {
    const wide = clamp01((pose.eyeOpen - 1.0) * 2.8 * scale);
    morphs.eyeWideLeft = wide;
    morphs.eyeWideRight = wide;
  } else if (pose.eyeOpen < 0.94) {
    const squint = clamp01((1.0 - pose.eyeOpen) * 1.4 * scale);
    morphs.eyeSquintLeft = Math.max(morphs.eyeSquintLeft, squint);
    morphs.eyeSquintRight = Math.max(morphs.eyeSquintRight, squint);
  }

  if (animationEnabled && input.expression === 'surprised') {
    morphs.mouthOpen = Math.max(morphs.mouthOpen, clamp01(0.32 * scale));
  } else if (animationEnabled && input.expression === 'thinking') {
    morphs.mouthPucker = clamp01(0.18 * scale);
  }

  // 2. Blink + wink (natural blinking zeroed when Animation OFF)
  const autoBlink =
    animationEnabled && input.naturalBlinkingEnabled ? clamp01(input.blinkWeight) : 0;
  morphs.eyeBlinkLeft = clamp01(Math.max(autoBlink, animationEnabled ? pose.winkLeft : 0));
  morphs.eyeBlinkRight = clamp01(Math.max(autoBlink, animationEnabled ? pose.winkRight : 0));

  // 3. Real-time acoustic approximate speech visemes
  // Microphone mute is independent of assistant playback: only Quiet mode / disabled lipSync / non-speaking suppress speech mouth.
  const allowSpeech =
    animationEnabled &&
    input.lipSyncEnabled &&
    !input.quietModeActive &&
    input.mode === 'speaking';
  const m = allowSpeech ? input.mouth : rest;
  const gain =
    typeof input.lipSyncGain === 'number' && Number.isFinite(input.lipSyncGain)
      ? Math.max(0.5, Math.min(1.8, input.lipSyncGain))
      : 1.0;
  const open = clamp01(m.open * gain);

  if (allowSpeech && open > 0.01) {
    const vis = m.viseme ?? 'A';
    // Avoid double-stacking jawOpen onto already jaw-dropping vowel morphs (keep combined chin drop <= ~1.0x)
    if (vis === 'A') {
      morphs.viseme_AA = clamp01(open * 0.92);
      morphs.jawOpen = open > 0.65 ? clamp01((open - 0.65) * 0.35) : 0;
    } else if (vis === 'E') {
      morphs.viseme_E = clamp01(open * 0.88);
    } else if (vis === 'I') {
      morphs.viseme_I = clamp01(open * 0.86);
    } else if (vis === 'O') {
      morphs.viseme_O = clamp01(Math.max(open, m.round) * 0.88);
      morphs.mouthFunnel = clamp01(m.round * 0.38);
    } else if (vis === 'U') {
      morphs.viseme_U = clamp01(Math.max(open * 0.65, m.round) * 0.88);
      morphs.mouthPucker = Math.max(morphs.mouthPucker, clamp01(m.round * 0.44));
    } else if (vis === 'MBP') {
      morphs.viseme_PP = clamp01(0.76);
      morphs.mouthClose = clamp01(0.55);
    } else if (vis === 'FV') {
      morphs.viseme_FF = clamp01(Math.max(0.45, open * 0.88));
    }
    const dampen = 1 - open * 0.52;
    morphs.mouthSmileLeft *= dampen;
    morphs.mouthSmileRight *= dampen;
  }

  // 4. Micro head & eye tracking (strictly zeroed when Animation OFF or Head movement OFF)
  const motionFactor = !animationEnabled || !input.headMovementEnabled
    ? 0
    : input.reducedMotion
      ? 0.2
      : pose.motionScale;
  const microRoll = motionFactor * Math.sin(input.timeSec * 0.72) * 0.014;
  const microYaw = motionFactor * Math.sin(input.timeSec * 0.48) * 0.022;
  const microPitch = motionFactor * (Math.cos(input.timeSec * 0.95) * 0.012 + pose.leanBias * 0.55);

  const headRotation = {
    x: microPitch + (animationEnabled && input.headMovementEnabled ? -pose.leanBias * 0.35 : 0),
    y: microYaw,
    z:
      microRoll +
      (animationEnabled && input.headMovementEnabled
        ? pose.headTilt * (input.reducedMotion ? 0.45 : 0.9)
        : 0),
  };

  const eyeScale = !animationEnabled ? 0 : input.reducedMotion ? 0.35 : 1.0;
  const eyeRotation = {
    x: Math.max(-0.1, Math.min(0.1, pose.gazeBiasY * 0.022 * eyeScale)),
    y: Math.max(-0.14, Math.min(0.14, pose.gazeBiasX * 0.022 * eyeScale)),
  };

  const clip = selectNaina3DClip(input.mode, input.expression, input.activeGesture, {
    animationEnabled,
    quietModeActive: input.quietModeActive,
    handGesturesEnabled: input.handGesturesEnabled,
    headMovementEnabled: input.headMovementEnabled,
  });

  const glowBase = !animationEnabled
    ? 0.55
    : input.quietModeActive || (input.expression === 'muted' && input.mode !== 'speaking')
      ? 0.28
      : input.mode === 'speaking'
        ? 1.15 + clamp01(input.audioLevel) * 1.4
        : input.mode === 'listening'
          ? 1.25
          : 0.72;

  return {
    morphs,
    clip,
    headRotation,
    eyeRotation,
    glowStrength: glowBase,
    allowSpeech,
  };
}
