export type CharacterLifecycleState =
  | 'IDLE'
  | 'LISTENING'
  | 'THINKING'
  | 'SPEAKING'
  | 'HAPPY'
  | 'CONCERNED'
  | 'SURPRISED'
  | 'GREETING'
  | 'EXPLAINING'
  | 'QUIET'
  | 'MUTED'
  | 'DISCONNECTED'
  | 'ERROR'
  | 'HIDDEN';

export type CharacterFacialExpression =
  | 'neutral'
  | 'listening'
  | 'thinking'
  | 'happy'
  | 'concerned'
  | 'surprised';

export type CharacterGesturePose = 'none' | 'greeting' | 'explaining';

export type CharacterVisemeKey =
  | 'rest'
  | 'A_mid'
  | 'A_wide'
  | 'E'
  | 'I'
  | 'O'
  | 'U'
  | 'MBP'
  | 'FV';

export type CharacterBlinkFrame = 'open' | 'blink_38' | 'blink_72' | 'blink_100';

export type EnvironmentPreference = 'auto' | 'morning' | 'night';
export type ResolvedEnvironment = 'morning' | 'night';

export type FloatingPresentationStyle = 'compact' | 'fullbody';
export type FloatingSizeOption = 'small' | 'medium' | 'large';

export interface CharacterV2Settings {
  animationsEnabled: boolean;
  naturalBlinking: boolean;
  lipSync: boolean;
  handGestures: boolean;
  backgroundMode: EnvironmentPreference;
  floatingStyle: FloatingPresentationStyle;
  floatingSize: FloatingSizeOption;
  reducedMotion: boolean;
}

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CharacterAnchors {
  canvasWidth: number;
  canvasHeight: number;
  leftEye: { x: number; y: number };
  rightEye: { x: number; y: number };
  nose: { x: number; y: number };
  mouth: { x: number; y: number };
  chin: { x: number; y: number };
  headCenter: { x: number; y: number };
  shoulders: { x: number; y: number };
  eyesOverlayBox: RectBox;
  mouthOverlayBox: RectBox;
  expressionOverlayBox: RectBox;
}

export interface CharacterStateSnapshot {
  state: CharacterLifecycleState;
  expression: CharacterFacialExpression;
  gesture: CharacterGesturePose;
  blink: CharacterBlinkFrame;
  viseme: CharacterVisemeKey;
  environment: ResolvedEnvironment;
  hidden: boolean;
  speaking: boolean;
  quiet: boolean;
  micMuted: boolean;
}
