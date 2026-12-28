import type {
  CharacterV2Settings,
  EnvironmentPreference,
  FloatingPresentationStyle,
  FloatingSizeOption,
} from './characterTypes';

export const CHARACTER_V2_SETTINGS_KEY = 'naina.companion.v2.settings';

export const DEFAULT_CHARACTER_V2_SETTINGS: CharacterV2Settings = {
  animationsEnabled: true,
  naturalBlinking: true,
  lipSync: true,
  handGestures: true,
  backgroundMode: 'auto',
  floatingStyle: 'compact',
  floatingSize: 'medium',
  reducedMotion: false,
};

const VALID_BG = new Set<EnvironmentPreference>(['auto', 'morning', 'night']);
const VALID_STYLE = new Set<FloatingPresentationStyle>(['compact', 'fullbody']);
const VALID_SIZE = new Set<FloatingSizeOption>(['small', 'medium', 'large']);

export function sanitizeCharacterV2Settings(raw: unknown): CharacterV2Settings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CHARACTER_V2_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    animationsEnabled:
      typeof obj.animationsEnabled === 'boolean'
        ? obj.animationsEnabled
        : DEFAULT_CHARACTER_V2_SETTINGS.animationsEnabled,
    naturalBlinking:
      typeof obj.naturalBlinking === 'boolean'
        ? obj.naturalBlinking
        : DEFAULT_CHARACTER_V2_SETTINGS.naturalBlinking,
    lipSync:
      typeof obj.lipSync === 'boolean'
        ? obj.lipSync
        : DEFAULT_CHARACTER_V2_SETTINGS.lipSync,
    handGestures:
      typeof obj.handGestures === 'boolean'
        ? obj.handGestures
        : DEFAULT_CHARACTER_V2_SETTINGS.handGestures,
    backgroundMode:
      typeof obj.backgroundMode === 'string' && VALID_BG.has(obj.backgroundMode as EnvironmentPreference)
        ? (obj.backgroundMode as EnvironmentPreference)
        : DEFAULT_CHARACTER_V2_SETTINGS.backgroundMode,
    floatingStyle:
      typeof obj.floatingStyle === 'string' && VALID_STYLE.has(obj.floatingStyle as FloatingPresentationStyle)
        ? (obj.floatingStyle as FloatingPresentationStyle)
        : DEFAULT_CHARACTER_V2_SETTINGS.floatingStyle,
    floatingSize:
      typeof obj.floatingSize === 'string' && VALID_SIZE.has(obj.floatingSize as FloatingSizeOption)
        ? (obj.floatingSize as FloatingSizeOption)
        : DEFAULT_CHARACTER_V2_SETTINGS.floatingSize,
    reducedMotion:
      typeof obj.reducedMotion === 'boolean'
        ? obj.reducedMotion
        : DEFAULT_CHARACTER_V2_SETTINGS.reducedMotion,
  };
}

export function loadCharacterV2Settings(
  storage: Pick<Storage, 'getItem'> | null | undefined = globalThis?.localStorage
): CharacterV2Settings {
  if (!storage) return { ...DEFAULT_CHARACTER_V2_SETTINGS };
  try {
    const raw = storage.getItem(CHARACTER_V2_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_CHARACTER_V2_SETTINGS };
    return sanitizeCharacterV2Settings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CHARACTER_V2_SETTINGS };
  }
}

export function saveCharacterV2Settings(
  settings: CharacterV2Settings,
  storage: Pick<Storage, 'setItem'> | null | undefined = globalThis?.localStorage
): void {
  if (!storage) return;
  try {
    storage.setItem(
      CHARACTER_V2_SETTINGS_KEY,
      JSON.stringify(sanitizeCharacterV2Settings(settings))
    );
  } catch {
    // ignore storage quota errors
  }
}
