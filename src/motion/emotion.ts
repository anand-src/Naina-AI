export type ExpressionState =
  | 'neutral'
  | 'happy'
  | 'excited'
  | 'listening'
  | 'thinking'
  | 'confused'
  | 'surprised'
  | 'concerned'
  | 'sad'
  | 'playful'
  | 'greeting'
  | 'success'
  | 'error'
  | 'idle'
  | 'muted';

export type ExpressionIntensity = 'subtle' | 'natural' | 'expressive';
export type AnimationQuality = 'low' | 'balanced' | 'high';

export interface ExpressionPose {
  smile: number;       // -1 (concerned/sad downturn) to +1 (wide smile)
  browLeft: number;    // -1 (furrowed) to +1 (raised)
  browRight: number;   // -1 to +1
  eyeOpen: number;     // 0.65 (sleepy/sad) to 1.25 (surprised)
  happySquint: number; // 0 to 1
  blush: number;       // 0 to 1
  gazeBiasX: number;   // pixels in 2688x1512 canvas space
  gazeBiasY: number;   // pixels
  headTilt: number;    // radians (-0.08 to +0.08)
  leanBias: number;    // radians
  winkLeft: number;    // 0 to 1
  winkRight: number;   // 0 to 1
  breathRate: number;  // multiplier around 1.0
  motionScale: number; // multiplier around 1.0
}

export const EXPRESSION_PRESETS: Record<ExpressionState, ExpressionPose> = {
  neutral: {
    smile: 0.14,
    browLeft: 0,
    browRight: 0,
    eyeOpen: 1,
    happySquint: 0.05,
    blush: 0,
    gazeBiasX: 0,
    gazeBiasY: 0,
    headTilt: 0,
    leanBias: 0,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1,
    motionScale: 1,
  },
  happy: {
    smile: 0.72,
    browLeft: 0.2,
    browRight: 0.2,
    eyeOpen: 0.96,
    happySquint: 0.52,
    blush: 0.36,
    gazeBiasX: 0,
    gazeBiasY: -0.4,
    headTilt: 0.032,
    leanBias: 0.008,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1.08,
    motionScale: 1.08,
  },
  excited: {
    smile: 0.92,
    browLeft: 0.45,
    browRight: 0.45,
    eyeOpen: 1.1,
    happySquint: 0.38,
    blush: 0.45,
    gazeBiasX: 0,
    gazeBiasY: -0.6,
    headTilt: -0.028,
    leanBias: 0.014,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1.24,
    motionScale: 1.22,
  },
  listening: {
    smile: 0.2,
    browLeft: 0.12,
    browRight: 0.12,
    eyeOpen: 1.04,
    happySquint: 0.1,
    blush: 0.06,
    gazeBiasX: 0,
    gazeBiasY: -0.2,
    headTilt: 0.016,
    leanBias: 0.018,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1,
    motionScale: 0.95,
  },
  thinking: {
    smile: 0.02,
    browLeft: 0.18,
    browRight: -0.1,
    eyeOpen: 0.95,
    happySquint: 0,
    blush: 0,
    gazeBiasX: 3.8,
    gazeBiasY: -2.2,
    headTilt: 0.045,
    leanBias: -0.004,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.88,
    motionScale: 0.78,
  },
  confused: {
    smile: -0.16,
    browLeft: 0.38,
    browRight: -0.28,
    eyeOpen: 1.03,
    happySquint: 0,
    blush: 0,
    gazeBiasX: -2.2,
    gazeBiasY: -0.5,
    headTilt: -0.052,
    leanBias: 0.005,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.94,
    motionScale: 0.86,
  },
  surprised: {
    smile: 0.12,
    browLeft: 0.72,
    browRight: 0.72,
    eyeOpen: 1.22,
    happySquint: 0,
    blush: 0.14,
    gazeBiasX: 0,
    gazeBiasY: -0.8,
    headTilt: -0.015,
    leanBias: -0.012,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1.2,
    motionScale: 1.1,
  },
  concerned: {
    smile: -0.34,
    browLeft: -0.35,
    browRight: -0.28,
    eyeOpen: 0.9,
    happySquint: 0,
    blush: 0,
    gazeBiasX: 0,
    gazeBiasY: 0.8,
    headTilt: 0.025,
    leanBias: 0.012,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.88,
    motionScale: 0.72,
  },
  sad: {
    smile: -0.52,
    browLeft: -0.42,
    browRight: -0.42,
    eyeOpen: 0.82,
    happySquint: 0,
    blush: 0,
    gazeBiasX: -0.6,
    gazeBiasY: 2.3,
    headTilt: 0.036,
    leanBias: -0.006,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.76,
    motionScale: 0.52,
  },
  playful: {
    smile: 0.76,
    browLeft: 0.25,
    browRight: 0.08,
    eyeOpen: 0.98,
    happySquint: 0.35,
    blush: 0.32,
    gazeBiasX: 1.2,
    gazeBiasY: -0.4,
    headTilt: -0.042,
    leanBias: 0.008,
    winkLeft: 0,
    winkRight: 0.92,
    breathRate: 1.06,
    motionScale: 1.05,
  },
  greeting: {
    smile: 0.8,
    browLeft: 0.3,
    browRight: 0.3,
    eyeOpen: 1.04,
    happySquint: 0.45,
    blush: 0.34,
    gazeBiasX: 0,
    gazeBiasY: -0.3,
    headTilt: 0.026,
    leanBias: 0.01,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1.08,
    motionScale: 1.1,
  },
  success: {
    smile: 0.75,
    browLeft: 0.26,
    browRight: 0.26,
    eyeOpen: 1,
    happySquint: 0.48,
    blush: 0.28,
    gazeBiasX: 0,
    gazeBiasY: -0.2,
    headTilt: 0.022,
    leanBias: 0.008,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 1.04,
    motionScale: 1.02,
  },
  error: {
    smile: -0.38,
    browLeft: -0.42,
    browRight: -0.36,
    eyeOpen: 0.9,
    happySquint: 0,
    blush: 0,
    gazeBiasX: 0,
    gazeBiasY: 0.9,
    headTilt: 0.03,
    leanBias: 0.004,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.9,
    motionScale: 0.68,
  },
  idle: {
    smile: 0.1,
    browLeft: 0,
    browRight: 0,
    eyeOpen: 0.96,
    happySquint: 0.03,
    blush: 0,
    gazeBiasX: 0,
    gazeBiasY: 0.3,
    headTilt: 0,
    leanBias: 0,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.82,
    motionScale: 0.58,
  },
  muted: {
    smile: 0.06,
    browLeft: -0.05,
    browRight: -0.05,
    eyeOpen: 0.95,
    happySquint: 0.02,
    blush: 0,
    gazeBiasX: 0,
    gazeBiasY: 0.2,
    headTilt: 0,
    leanBias: -0.004,
    winkLeft: 0,
    winkRight: 0,
    breathRate: 0.85,
    motionScale: 0.45,
  },
};

export const INTENSITY_MULTIPLIERS: Record<ExpressionIntensity, number> = {
  subtle: 0.6,
  natural: 1.0,
  expressive: 1.32,
};

export function createNeutralPose(): ExpressionPose {
  return { ...EXPRESSION_PRESETS.neutral };
}

export function scalePoseForIntensity(
  base: ExpressionPose,
  intensity: ExpressionIntensity
): ExpressionPose {
  const k = INTENSITY_MULTIPLIERS[intensity] ?? 1;
  return {
    smile: Math.max(-1, Math.min(1, base.smile * k)),
    browLeft: Math.max(-1, Math.min(1, base.browLeft * k)),
    browRight: Math.max(-1, Math.min(1, base.browRight * k)),
    eyeOpen: 1 + (base.eyeOpen - 1) * k,
    happySquint: Math.max(0, Math.min(1, base.happySquint * k)),
    blush: Math.max(0, Math.min(1, base.blush * k)),
    gazeBiasX: base.gazeBiasX * Math.min(1.2, k),
    gazeBiasY: base.gazeBiasY * Math.min(1.2, k),
    headTilt: Math.max(-0.085, Math.min(0.085, base.headTilt * k)),
    leanBias: base.leanBias * Math.min(1.25, k),
    winkLeft: base.winkLeft,
    winkRight: base.winkRight,
    breathRate: base.breathRate,
    motionScale: base.motionScale * Math.max(0.55, Math.min(1.25, k)),
  };
}

export function interpolatePose(
  current: ExpressionPose,
  target: ExpressionPose,
  dt: number,
  tau = 0.28
): ExpressionPose {
  const alpha = 1 - Math.exp(-Math.max(0, dt) / Math.max(0.05, tau));
  const lerp = (a: number, b: number) => a + (b - a) * alpha;
  return {
    smile: lerp(current.smile, target.smile),
    browLeft: lerp(current.browLeft, target.browLeft),
    browRight: lerp(current.browRight, target.browRight),
    eyeOpen: lerp(current.eyeOpen, target.eyeOpen),
    happySquint: lerp(current.happySquint, target.happySquint),
    blush: lerp(current.blush, target.blush),
    gazeBiasX: lerp(current.gazeBiasX, target.gazeBiasX),
    gazeBiasY: lerp(current.gazeBiasY, target.gazeBiasY),
    headTilt: lerp(current.headTilt, target.headTilt),
    leanBias: lerp(current.leanBias, target.leanBias),
    winkLeft: lerp(current.winkLeft, target.winkLeft),
    winkRight: lerp(current.winkRight, target.winkRight),
    breathRate: lerp(current.breathRate, target.breathRate),
    motionScale: lerp(current.motionScale, target.motionScale),
  };
}

export interface PriorityResolutionInput {
  previewExpression: ExpressionState | null;
  hasCriticalError: boolean;
  emergencyStopped: boolean;
  isMuted: boolean;
  interrupted: boolean;
  sessionStatus: 'disconnected' | 'connecting' | 'listening' | 'speaking' | 'mic_testing' | 'error';
  pendingApprovalCount: number;
  isExecutingTool: boolean;
  contextualReaction: ExpressionState | null;
  speakingEmotion: ExpressionState | null;
  isIdleInactive: boolean;
}

/**
 * Deterministic 7-level expression priority controller:
 * 1. Emergency stop & critical error
 * 2. Interrupted speech & user listening / muted
 * 3. Pending confirmation (never celebratory)
 * 4. Active tool execution
 * 5. Speaking emotion
 * 6. Short contextual reaction (1-4s)
 * 7. Idle / neutral animation
 */
export function resolveExpressionPriority(input: PriorityResolutionInput): ExpressionState {
  if (input.previewExpression) {
    return input.previewExpression;
  }
  if (input.emergencyStopped || input.hasCriticalError || input.sessionStatus === 'error') {
    return 'error';
  }
  if (input.isMuted) {
    return 'muted';
  }
  if (input.interrupted) {
    return 'listening';
  }
  if (input.pendingApprovalCount > 0) {
    // Pending confirmation must stay attentive/concerned, never celebratory.
    return 'concerned';
  }
  if (input.isExecutingTool) {
    return 'thinking';
  }
  if (input.sessionStatus === 'speaking') {
    if (
      input.contextualReaction &&
      input.contextualReaction !== 'success' &&
      input.contextualReaction !== 'idle'
    ) {
      return input.contextualReaction;
    }
    return input.speakingEmotion ?? 'happy';
  }
  if (input.contextualReaction) {
    return input.contextualReaction;
  }
  if (input.sessionStatus === 'listening' || input.sessionStatus === 'mic_testing') {
    return 'listening';
  }
  if (input.isIdleInactive) {
    return 'idle';
  }
  return 'neutral';
}
