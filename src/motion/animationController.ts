import type { AnimationQuality, ExpressionIntensity, ExpressionState } from './emotion';

export type AvatarStyle = 'anime' | '2d' | '3d';

export interface CharacterSettings {
  enabled: boolean;
  avatarStyle: AvatarStyle;
  intensity: ExpressionIntensity;
  handGestures: boolean;
  naturalBlinking: boolean;
  lipSync: boolean;
  headMovement: boolean;
  quality: AnimationQuality;
  lipSyncGain: number;
  cameraZoom: number;
  cameraVerticalOffset: number;
  brightness: number;
}

export const DEFAULT_CAMERA_SETTINGS = {
  cameraZoom: 1.0,
  cameraVerticalOffset: 0.0,
} as const;

export const DEFAULT_CHARACTER_SETTINGS: CharacterSettings = {
  enabled: true,
  avatarStyle: 'anime',
  intensity: 'natural',
  handGestures: false,
  naturalBlinking: false,
  lipSync: false,
  headMovement: false,
  quality: 'balanced',
  lipSyncGain: 1.0,
  cameraZoom: DEFAULT_CAMERA_SETTINGS.cameraZoom,
  cameraVerticalOffset: DEFAULT_CAMERA_SETTINGS.cameraVerticalOffset,
  brightness: 1.0,
};

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val * 100) / 100));
}

export const CHARACTER_SETTINGS_STORAGE_KEY = 'naina.character.settings.v1';

export const PREVIEWABLE_EXPRESSIONS: { state: ExpressionState; label: string }[] = [
  { state: 'happy', label: 'Happy' },
  { state: 'thinking', label: 'Thinking' },
  { state: 'listening', label: 'Listening' },
  { state: 'surprised', label: 'Surprised' },
  { state: 'concerned', label: 'Concerned' },
  { state: 'playful', label: 'Playful' },
  { state: 'greeting', label: 'Greeting' },
  { state: 'success', label: 'Success' },
  { state: 'error', label: 'Error' },
];

export function loadCharacterSettings(storage: Pick<Storage, 'getItem'> | null | undefined = globalThis?.localStorage): CharacterSettings {
  if (!storage) return { ...DEFAULT_CHARACTER_SETTINGS };
  try {
    const raw = storage.getItem(CHARACTER_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CHARACTER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<CharacterSettings>;
    // Final Anime Portrait migration: always default to the approved static 2D anime portrait
    // on first launch AND upgrade (including profiles previously set to '3d' or '2d').
    // Zero artificial gestures, blinking, head movement, or lip-warp loops by default.
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_CHARACTER_SETTINGS.enabled,
      avatarStyle: 'anime',
      intensity:
        parsed.intensity === 'subtle' ||
        parsed.intensity === 'natural' ||
        parsed.intensity === 'expressive'
          ? parsed.intensity
          : DEFAULT_CHARACTER_SETTINGS.intensity,
      handGestures: false,
      naturalBlinking: false,
      lipSync: false,
      headMovement: false,
      quality:
        parsed.quality === 'low' || parsed.quality === 'balanced' || parsed.quality === 'high'
          ? parsed.quality
          : DEFAULT_CHARACTER_SETTINGS.quality,
      lipSyncGain: clampFinite(parsed.lipSyncGain, 0.5, 1.8, DEFAULT_CHARACTER_SETTINGS.lipSyncGain),
      cameraZoom: clampFinite(parsed.cameraZoom, 0.75, 1.45, DEFAULT_CHARACTER_SETTINGS.cameraZoom),
      cameraVerticalOffset: clampFinite(
        parsed.cameraVerticalOffset,
        -0.12,
        0.12,
        DEFAULT_CHARACTER_SETTINGS.cameraVerticalOffset
      ),
      brightness: clampFinite(parsed.brightness, 0.65, 1.45, DEFAULT_CHARACTER_SETTINGS.brightness),
    };
  } catch {
    return { ...DEFAULT_CHARACTER_SETTINGS };
  }
}

export function saveCharacterSettings(
  settings: CharacterSettings,
  storage: Pick<Storage, 'setItem'> | null | undefined = globalThis?.localStorage
): void {
  if (!storage) return;
  try {
    storage.setItem(CHARACTER_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function frameIntervalForQuality(quality: AnimationQuality, speaking: boolean): number {
  if (quality === 'low') return speaking ? 36 : 55;
  if (quality === 'high') return speaking ? 16 : 22;
  return speaking ? 24 : 33;
}
