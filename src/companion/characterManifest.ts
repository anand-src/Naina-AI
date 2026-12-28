import type {
  CharacterAnchors,
  CharacterBlinkFrame,
  CharacterFacialExpression,
  CharacterGesturePose,
  CharacterVisemeKey,
  FloatingSizeOption,
  ResolvedEnvironment,
} from './characterTypes';

export const NAINA_V2_ANCHORS: CharacterAnchors = {
  canvasWidth: 1532,
  canvasHeight: 2048,
  leftEye: { x: 686, y: 552 },
  rightEye: { x: 937, y: 576 },
  nose: { x: 796, y: 686 },
  mouth: { x: 780, y: 756 },
  chin: { x: 793, y: 834 },
  headCenter: { x: 790, y: 590 },
  shoulders: { x: 766, y: 1020 },
  eyesOverlayBox: { x: 610, y: 505, width: 405, height: 127 },
  mouthOverlayBox: { x: 704, y: 714, width: 152, height: 90 },
  expressionOverlayBox: { x: 585, y: 495, width: 420, height: 310 },
};

export type AssetPriority = 'essential' | 'secondary';

export interface CharacterAssetEntry {
  id: string;
  url: string;
  priority: AssetPriority;
  width: number;
  height: number;
}

const BASE = '/assets/naina-v2';

export const NAINA_V2_ASSETS = {
  masterIdle: {
    id: 'masterIdle',
    url: `${BASE}/character/naina_master_idle.webp`,
    priority: 'essential',
    width: 1532,
    height: 2048,
  },
  avatarIcon: {
    id: 'avatarIcon',
    url: `${BASE}/icons/naina_avatar_96.webp`,
    priority: 'essential',
    width: 96,
    height: 96,
  },
  backgrounds: {
    night: {
      id: 'bg_night',
      url: `${BASE}/backgrounds/bedroom_night.webp`,
      priority: 'essential',
      width: 2048,
      height: 1707,
    },
    morning: {
      id: 'bg_morning',
      url: `${BASE}/backgrounds/bedroom_morning.webp`,
      priority: 'secondary',
      width: 2048,
      height: 1707,
    },
  } satisfies Record<ResolvedEnvironment, CharacterAssetEntry>,
  expressions: {
    listening: {
      id: 'expr_listening',
      url: `${BASE}/expressions/expr_listening.webp`,
      priority: 'essential',
      width: 420,
      height: 310,
    },
    thinking: {
      id: 'expr_thinking',
      url: `${BASE}/expressions/expr_thinking.webp`,
      priority: 'essential',
      width: 420,
      height: 310,
    },
    happy: {
      id: 'expr_happy',
      url: `${BASE}/expressions/expr_happy.webp`,
      priority: 'secondary',
      width: 420,
      height: 310,
    },
    concerned: {
      id: 'expr_concerned',
      url: `${BASE}/expressions/expr_concerned.webp`,
      priority: 'secondary',
      width: 420,
      height: 310,
    },
    surprised: {
      id: 'expr_surprised',
      url: `${BASE}/expressions/expr_surprised.webp`,
      priority: 'secondary',
      width: 420,
      height: 310,
    },
  } satisfies Record<Exclude<CharacterFacialExpression, 'neutral'>, CharacterAssetEntry>,
  blinks: {
    blink_38: {
      id: 'blink_38',
      url: `${BASE}/face/blink_38.webp`,
      priority: 'essential',
      width: 405,
      height: 127,
    },
    blink_72: {
      id: 'blink_72',
      url: `${BASE}/face/blink_72.webp`,
      priority: 'essential',
      width: 405,
      height: 127,
    },
    blink_100: {
      id: 'blink_100',
      url: `${BASE}/face/blink_100.webp`,
      priority: 'essential',
      width: 405,
      height: 127,
    },
  } satisfies Record<Exclude<CharacterBlinkFrame, 'open'>, CharacterAssetEntry>,
  visemes: {
    rest: {
      id: 'mouth_rest',
      url: `${BASE}/face/mouth_rest.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    A_mid: {
      id: 'mouth_A_mid',
      url: `${BASE}/face/mouth_A_mid.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    A_wide: {
      id: 'mouth_A_wide',
      url: `${BASE}/face/mouth_A_wide.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    E: {
      id: 'mouth_E',
      url: `${BASE}/face/mouth_E.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    I: {
      id: 'mouth_I',
      url: `${BASE}/face/mouth_I.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    O: {
      id: 'mouth_O',
      url: `${BASE}/face/mouth_O.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    U: {
      id: 'mouth_U',
      url: `${BASE}/face/mouth_U.webp`,
      priority: 'secondary',
      width: 152,
      height: 90,
    },
    MBP: {
      id: 'mouth_MBP',
      url: `${BASE}/face/mouth_MBP.webp`,
      priority: 'essential',
      width: 152,
      height: 90,
    },
    FV: {
      id: 'mouth_FV',
      url: `${BASE}/face/mouth_FV.webp`,
      priority: 'secondary',
      width: 152,
      height: 90,
    },
  } satisfies Record<CharacterVisemeKey, CharacterAssetEntry>,
  gestures: {
    greeting: {
      id: 'gesture_greeting',
      url: `${BASE}/gestures/gesture_greeting.webp`,
      priority: 'secondary',
      width: 1532,
      height: 2048,
    },
    explaining: {
      id: 'gesture_explaining',
      url: `${BASE}/gestures/gesture_explaining.webp`,
      priority: 'secondary',
      width: 1532,
      height: 2048,
    },
  } satisfies Record<Exclude<CharacterGesturePose, 'none'>, CharacterAssetEntry>,
  floating: {
    small: {
      id: 'floating_small',
      url: `${BASE}/floating/naina_floating_224x310.png`,
      priority: 'secondary',
      width: 224,
      height: 310,
    },
    medium: {
      id: 'floating_medium',
      url: `${BASE}/floating/naina_floating_288x396.png`,
      priority: 'secondary',
      width: 288,
      height: 396,
    },
    large: {
      id: 'floating_large',
      url: `${BASE}/floating/naina_floating_368x500.png`,
      priority: 'secondary',
      width: 368,
      height: 500,
    },
    hd: {
      id: 'floating_hd',
      url: `${BASE}/floating/naina_floating_hd.webp`,
      priority: 'secondary',
      width: 766,
      height: 1024,
    },
  },
  fullbody: {
    overlay: {
      id: 'fullbody_overlay',
      url: `${BASE}/fullbody/naina_fullbody_overlay.webp`,
      priority: 'secondary',
      width: 1152,
      height: 2048,
    },
  },
} as const;

export function getBackgroundAsset(env: ResolvedEnvironment): CharacterAssetEntry {
  return NAINA_V2_ASSETS.backgrounds[env];
}

export function getExpressionAsset(
  expr: CharacterFacialExpression
): CharacterAssetEntry | null {
  if (expr === 'neutral') return null;
  return NAINA_V2_ASSETS.expressions[expr] ?? null;
}

export function getBlinkAsset(frame: CharacterBlinkFrame): CharacterAssetEntry | null {
  if (frame === 'open') return null;
  return NAINA_V2_ASSETS.blinks[frame] ?? null;
}

export function getVisemeAsset(viseme: CharacterVisemeKey): CharacterAssetEntry {
  return NAINA_V2_ASSETS.visemes[viseme] ?? NAINA_V2_ASSETS.visemes.rest;
}

export function getGestureAsset(
  gesture: CharacterGesturePose
): CharacterAssetEntry | null {
  if (gesture === 'none') return null;
  return NAINA_V2_ASSETS.gestures[gesture] ?? null;
}

export function getFloatingPresetAsset(
  size: FloatingSizeOption
): CharacterAssetEntry {
  return NAINA_V2_ASSETS.floating[size] ?? NAINA_V2_ASSETS.floating.medium;
}

export function listAllEssentialAssets(): CharacterAssetEntry[] {
  const out: CharacterAssetEntry[] = [
    NAINA_V2_ASSETS.masterIdle,
    NAINA_V2_ASSETS.avatarIcon,
    NAINA_V2_ASSETS.backgrounds.night,
  ];
  for (const item of Object.values(NAINA_V2_ASSETS.expressions)) {
    if (item.priority === 'essential') out.push(item);
  }
  for (const item of Object.values(NAINA_V2_ASSETS.blinks)) {
    if (item.priority === 'essential') out.push(item);
  }
  for (const item of Object.values(NAINA_V2_ASSETS.visemes)) {
    if (item.priority === 'essential') out.push(item);
  }
  return out;
}

export function listAllSecondaryAssets(): CharacterAssetEntry[] {
  const out: CharacterAssetEntry[] = [
    NAINA_V2_ASSETS.backgrounds.morning,
    ...Object.values(NAINA_V2_ASSETS.gestures),
    NAINA_V2_ASSETS.floating.medium,
    NAINA_V2_ASSETS.fullbody.overlay,
  ];
  for (const item of Object.values(NAINA_V2_ASSETS.expressions)) {
    if (item.priority === 'secondary') out.push(item);
  }
  for (const item of Object.values(NAINA_V2_ASSETS.visemes)) {
    if (item.priority === 'secondary') out.push(item);
  }
  return out;
}
