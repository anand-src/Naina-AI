export type DesktopRelayState =
  | 'starting'
  | 'ready'
  | 'degraded_voice_only'
  | 'port_conflict'
  | 'missing_build'
  | 'error'
  | 'stopped';

export interface DesktopAgentSummary {
  status: 'offline' | 'starting' | 'online' | 'error';
  message: string;
  hotkeyRegistered?: boolean;
  hotkeyReason?: string;
}

export interface DesktopStatusSnapshot {
  isDesktop: true;
  compact: boolean;
  alwaysOnTop: boolean;
  hiddenToTray: boolean;
  relayState: DesktopRelayState;
  relayPort: number;
  hasConflict: boolean;
  conflictMessage: string | null;
  buildMissing: boolean;
  errorMessage: string | null;
  agent: DesktopAgentSummary;
  rendererCrashCount: number;
}

export interface DesktopPickerSource {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  thumbnailDataUrl: string;
}

export interface DesktopPickerPayload {
  pickerToken: string;
  sources: DesktopPickerSource[];
}

export interface DesktopSecretStatus {
  available: boolean;
  hasSavedKey: boolean;
  source: 'dpapi_safestorage' | 'env' | 'none';
  updatedAt: number | null;
  protectionLabel: string;
}

export type AvatarKind = 'voiceorb' | '2d' | '3d';
export type AvatarRigMode = 'voiceorb' | '2d_layered' | 'full_naina_rig' | 'limited_fallback';
export type AvatarAssetRole = 'glb' | 'face' | 'hands' | 'room';

export interface AvatarValidationMeta {
  triangles: number;
  textureCount: number;
  morphTargetCount: number;
  boneCount: number;
  hasFullNainaRig: boolean;
  clipNames: string[];
  layers: string[];
}

export interface AvatarLibraryItem {
  id: string;
  kind: AvatarKind;
  name: string;
  builtin: boolean;
  active: boolean;
  createdAt: number;
  rigMode: AvatarRigMode;
  validation: AvatarValidationMeta;
  missingAssets: boolean;
  thumbnailDataUrl: string | null;
}

export interface AvatarCatalogState {
  activeId: string;
  activeKind: AvatarKind;
  items: AvatarLibraryItem[];
  fallbackReason: string | null;
}

export const NAINA_DESKTOP_CHANNELS = {
  GET_STATUS: 'naina-desktop:get-status',
  SET_COMPACT: 'naina-desktop:set-compact',
  SET_ALWAYS_ON_TOP: 'naina-desktop:set-always-on-top',
  HIDE_TO_TRAY: 'naina-desktop:hide-to-tray',
  EMERGENCY_STOP: 'naina-desktop:emergency-stop',
  RETRY_STARTUP: 'naina-desktop:retry-startup',
  STATUS_CHANGED: 'naina-desktop:status-changed',
  REVOKE_SESSION: 'naina-desktop:revoke-session',
  PICKER_INIT: 'naina-desktop:picker-init',
  PICKER_SELECT: 'naina-desktop:picker-select',
  PICKER_CANCEL: 'naina-desktop:picker-cancel',
  MEMORY_GET_STATE: 'naina-desktop:memory-get-state',
  MEMORY_UPDATE_SETTINGS: 'naina-desktop:memory-update-settings',
  MEMORY_SET_PRIVATE_SESSION: 'naina-desktop:memory-set-private-session',
  MEMORY_LIST: 'naina-desktop:memory-list',
  MEMORY_SAVE_ITEM: 'naina-desktop:memory-save-item',
  MEMORY_DELETE_ITEM: 'naina-desktop:memory-delete-item',
  MEMORY_CLEAR_ALL: 'naina-desktop:memory-clear-all',
  MEMORY_CHANGED: 'naina-desktop:memory-changed',
  SECRETS_GET_STATUS: 'naina-desktop:secrets-get-status',
  SECRETS_SET_KEY: 'naina-desktop:secrets-set-key',
  SECRETS_REMOVE_KEY: 'naina-desktop:secrets-remove-key',
  SECRETS_CHANGED: 'naina-desktop:secrets-changed',
  AVATAR_GET_CATALOG: 'naina-desktop:avatar-get-catalog',
  AVATAR_IMPORT_2D: 'naina-desktop:avatar-import-2d',
  AVATAR_IMPORT_3D: 'naina-desktop:avatar-import-3d',
  AVATAR_ACTIVATE: 'naina-desktop:avatar-activate',
  AVATAR_RENAME: 'naina-desktop:avatar-rename',
  AVATAR_REMOVE: 'naina-desktop:avatar-remove',
  AVATAR_RESTORE_DEFAULT: 'naina-desktop:avatar-restore-default',
  AVATAR_SAVE_THUMBNAIL: 'naina-desktop:avatar-save-thumbnail',
  AVATAR_READ_ASSET: 'naina-desktop:avatar-read-asset',
  AVATAR_CHANGED: 'naina-desktop:avatar-changed',
} as const;
