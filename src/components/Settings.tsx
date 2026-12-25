import { useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type { AvatarCatalogState, DesktopSecretStatus } from '../../electron/types';
import {
  DEFAULT_CAMERA_SETTINGS,
  DEFAULT_CHARACTER_SETTINGS,
  PREVIEWABLE_EXPRESSIONS,
  type AvatarStyle,
  type CharacterSettings,
} from '../motion/animationController';
import type { AnimationQuality, ExpressionIntensity, ExpressionState } from '../motion/emotion';
import type {
  LanguagePreference,
  MemoryPublicState,
  ScreenQualityPreset,
  ScreenShareConfig,
  SessionConfig,
  VoiceName,
} from '../types';
import { AvatarLibrarySection } from './AvatarLibrarySection';
import { MemoryPrivacyPanel } from './MemoryPrivacyPanel';

interface SettingsProps {
  open: boolean;
  disabled: boolean;
  isLive?: boolean;
  config: SessionConfig;
  screenConfig: ScreenShareConfig;
  characterSettings?: CharacterSettings;
  avatar3dAvailable?: boolean;
  portraitAvailable?: boolean;
  avatar3dError?: string | null;
  avatarCatalog?: AvatarCatalogState | null;
  previewAvatarId?: string | null;
  previewExpression?: ExpressionState | null;
  memoryState?: MemoryPublicState | null;
  highlightMemoryReview?: boolean;
  serverHasEnvKey: boolean | null;
  secretStatus?: DesktopSecretStatus | null;
  onSecretStatusChange?: (status: DesktopSecretStatus) => void;
  onAvatarCatalogChange?: (next: AvatarCatalogState) => void;
  onPreviewAvatar?: (id: string | null) => void;
  onRestoreDefaultAvatar?: () => void;
  onChange: (next: SessionConfig) => void;
  onScreenConfigChange: (next: Partial<ScreenShareConfig>) => void;
  onCharacterSettingsChange?: (next: CharacterSettings) => void;
  onRetry3DAvatar?: () => void;
  onPreviewExpression?: (expr: ExpressionState | null) => void;
  onSyncMemoryState?: (state: MemoryPublicState) => void;
  onTogglePrivateSession?: (enabled: boolean) => void;
  onStartCleanSession?: () => void;
  onClose: () => void;
}

export const VOICES: VoiceName[] = ['Aoede', 'Puck', 'Kore', 'Charon', 'Fenrir'];

export const LANGUAGES: { value: LanguagePreference; label: string }[] = [
  { value: 'auto', label: 'Auto (Hindi / Hinglish / English)' },
  { value: 'hinglish', label: 'Hinglish primary' },
  { value: 'hi', label: 'Hindi primary' },
  { value: 'en', label: 'English primary' },
];

export function Settings({
  open,
  disabled,
  isLive = false,
  config,
  screenConfig,
  characterSettings = DEFAULT_CHARACTER_SETTINGS,
  avatar3dAvailable = true,
  portraitAvailable = true,
  avatar3dError = null,
  avatarCatalog = null,
  previewAvatarId = null,
  previewExpression = null,
  memoryState = null,
  highlightMemoryReview = false,
  serverHasEnvKey,
  secretStatus = null,
  onSecretStatusChange,
  onAvatarCatalogChange,
  onPreviewAvatar,
  onRestoreDefaultAvatar,
  onChange,
  onScreenConfigChange,
  onCharacterSettingsChange,
  onRetry3DAvatar,
  onPreviewExpression,
  onSyncMemoryState,
  onTogglePrivateSession,
  onStartCleanSession,
  onClose,
}: SettingsProps) {
  const [protectedKeyDraft, setProtectedKeyDraft] = useState('');
  const [secretBusy, setSecretBusy] = useState(false);
  const [secretNotice, setSecretNotice] = useState<string | null>(null);
  const hasDesktopSecrets = desktopBridge.hasDesktopSecrets();

  if (!open) return null;

  const handleSaveProtectedKey = async () => {
    setSecretBusy(true);
    setSecretNotice(null);
    try {
      const res = await desktopBridge.secrets.setKey(protectedKeyDraft);
      onSecretStatusChange?.(res.status);
      if (res.ok) {
        setProtectedKeyDraft('');
        setSecretNotice('API key encrypted with Windows DPAPI and saved on this Windows user account.');
      } else {
        setSecretNotice(res.error || 'Could not save protected API key.');
      }
    } finally {
      setSecretBusy(false);
    }
  };

  const handleRemoveProtectedKey = async () => {
    setSecretBusy(true);
    setSecretNotice(null);
    try {
      const res = await desktopBridge.secrets.removeKey();
      onSecretStatusChange?.(res.status);
      setSecretNotice('Saved protected API key removed.');
    } finally {
      setSecretBusy(false);
    }
  };

  return (
    <section
      aria-label="Assistant settings"
      className="w-full rounded-2xl border border-line bg-surface p-3.5 shadow-sm sm:p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">Settings</h2>
          <p className="text-xs text-soft">
            {disabled
              ? 'Voice, language, and API key lock during an active call. Screen quality can adjust live.'
              : 'Configure language, voice, screen vision quality, captions, or a session-only key.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-raised"
        >
          Close
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="naina-language" className="text-xs font-semibold text-ink">
            Language
          </label>
          <select
            id="naina-language"
            disabled={disabled}
            value={config.language}
            onChange={(e) =>
              onChange({ ...config, language: e.target.value as LanguagePreference })
            }
            className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink disabled:bg-inset disabled:text-soft"
          >
            {LANGUAGES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="naina-voice" className="text-xs font-semibold text-ink">
            Voice
          </label>
          <select
            id="naina-voice"
            disabled={disabled}
            value={config.voice}
            onChange={(e) =>
              onChange({ ...config, voice: e.target.value as VoiceName })
            }
            className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink disabled:bg-inset disabled:text-soft"
          >
            {VOICES.map((voice) => (
              <option key={voice} value={voice}>
                {voice}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="naina-screen-quality" className="text-xs font-semibold text-ink">
            Screen Quality Settings
          </label>
          <select
            id="naina-screen-quality"
            value={screenConfig.qualityPreset}
            onChange={(e) =>
              onScreenConfigChange({
                qualityPreset: e.target.value as ScreenQualityPreset,
              })
            }
            className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink"
          >
            <option value="standard">Standard (960px · 0.65 JPEG)</option>
            <option value="high_detail">High detail (1440px · 0.80 JPEG for code/text)</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="naina-screen-interval" className="text-xs font-semibold text-ink">
            Screen Capture Interval
          </label>
          <select
            id="naina-screen-interval"
            value={String(screenConfig.intervalMs)}
            onChange={(e) =>
              onScreenConfigChange({ intervalMs: Number(e.target.value) })
            }
            className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink"
          >
            <option value="1500">Every 1.5 seconds (Recommended)</option>
            <option value="2000">Every 2.0 seconds (Lower bandwidth)</option>
            <option value="3000">Every 3.0 seconds (Minimal CPU)</option>
          </select>
        </div>

        {hasDesktopSecrets && (
          <div
            className="flex flex-col gap-2 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
            data-testid="protected-key-panel"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="naina-protected-api-key" className="text-xs font-semibold text-ink">
                Protected Gemini API key (Windows DPAPI)
              </label>
              <span
                data-testid="protected-key-status"
                className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs text-accent"
              >
                {secretStatus?.hasSavedKey
                  ? 'Saved (DPAPI protected)'
                  : secretStatus?.available === false
                    ? 'OS encryption unavailable'
                    : 'Not saved'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                id="naina-protected-api-key"
                data-testid="protected-key-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                disabled={disabled || secretBusy || secretStatus?.available === false}
                value={protectedKeyDraft}
                placeholder={
                  secretStatus?.hasSavedKey
                    ? 'Enter a new key to replace saved protected key'
                    : 'Enter Gemini API key to protect via Windows DPAPI'
                }
                onChange={(e) => setProtectedKeyDraft(e.target.value)}
                className="min-h-10 min-w-[200px] flex-1 rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-soft disabled:bg-inset"
              />
              <button
                type="button"
                data-testid="protected-key-save"
                disabled={
                  disabled ||
                  secretBusy ||
                  secretStatus?.available === false ||
                  protectedKeyDraft.trim().length < 10
                }
                onClick={() => void handleSaveProtectedKey()}
                className="rounded-lg bg-action px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {secretStatus?.hasSavedKey ? 'Replace key' : 'Save key'}
              </button>
              {secretStatus?.hasSavedKey && !disabled && (
                <button
                  type="button"
                  data-testid="protected-key-remove"
                  disabled={secretBusy}
                  onClick={() => void handleRemoveProtectedKey()}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-raised"
                >
                  Remove saved key
                </button>
              )}
            </div>
            {secretNotice && (
              <p data-testid="protected-key-notice" className="text-xs text-accent">
                {secretNotice}
              </p>
            )}
            <p className="text-xs text-soft">
              {secretStatus?.protectionLabel ||
                'Encrypted using Windows safeStorage/DPAPI outside workspace, browser storage, and SQLite memory.'}
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="naina-api-key" className="text-xs font-semibold text-ink">
              Session-only Gemini API key (optional)
            </label>
            {serverHasEnvKey !== null && (
              <span className="text-xs text-soft">
                {serverHasEnvKey
                  ? 'Server .env.local key detected'
                  : 'No server key configured'}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <input
              id="naina-api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              value={config.apiKey ?? ''}
              placeholder="Sent only to 127.0.0.1 relay in memory (never stored)"
              onChange={(e) => onChange({ ...config, apiKey: e.target.value })}
              className="min-h-10 flex-1 rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-soft disabled:bg-inset"
            />
            {config.apiKey && !disabled && (
              <button
                type="button"
                onClick={() => onChange({ ...config, apiKey: '' })}
                className="rounded-lg border border-line px-3 text-xs font-medium text-ink hover:bg-raised"
              >
                Clear key
              </button>
            )}
          </div>
          <p className="text-xs text-soft">
            Kept in page memory only during this tab session. Prefer putting{' '}
            <code>GEMINI_API_KEY</code> in <code>.env.local</code> on the server.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-inset px-3 py-2.5 sm:col-span-2">
          <div>
            <label htmlFor="naina-captions-toggle" className="text-sm font-medium text-ink">
              Live captions
            </label>
            <p className="text-xs text-soft">
              Session-only transcripts when supported by the Gemini Live model.
            </p>
          </div>
          <input
            id="naina-captions-toggle"
            type="checkbox"
            disabled={disabled}
            checked={config.captionsEnabled}
            onChange={(e) =>
              onChange({ ...config, captionsEnabled: e.target.checked })
            }
            className="h-5 w-5 accent-accent"
          />
        </div>

        <section
          aria-label="Character animation settings"
          data-testid="character-settings-section"
          className="flex flex-col gap-3 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">Character &amp; Expressions</h3>
              <p className="text-xs text-soft">
                Local animation preferences only — works offline without mic or Gemini calls.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Character animation"
              aria-checked={characterSettings.enabled}
              data-testid="character-animation-toggle"
              className="switch"
              onClick={() =>
                onCharacterSettingsChange?.({
                  ...characterSettings,
                  enabled: !characterSettings.enabled,
                })
              }
            />
          </div>

          <AvatarLibrarySection
            catalog={avatarCatalog}
            previewAvatarId={previewAvatarId}
            portraitAvailable={portraitAvailable}
            avatar3dAvailable={avatar3dAvailable}
            onCatalogChange={(next) => onAvatarCatalogChange?.(next)}
            onPreviewAvatar={(id) => onPreviewAvatar?.(id)}
            onRestoreDefault={() => onRestoreDefaultAvatar?.()}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="naina-avatar-style" className="text-xs font-semibold text-ink">
                Avatar style
              </label>
              <div className="flex items-center gap-2">
                <select
                  id="naina-avatar-style"
                  data-testid="avatar-style-select"
                  value={avatar3dAvailable ? characterSettings.avatarStyle : '2d'}
                  onChange={(e) =>
                    onCharacterSettingsChange?.({
                      ...characterSettings,
                      avatarStyle: e.target.value as AvatarStyle,
                    })
                  }
                  className="min-h-9 flex-1 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                >
                  <option value="2d">
                    {portraitAvailable ? '2D Classic (Default)' : 'VoiceOrb (Cleared release fallback)'}
                  </option>
                  {avatar3dAvailable && <option value="3d">3D Preview (Optional)</option>}
                </select>
                {avatar3dAvailable && avatar3dError && (
                  <button
                    type="button"
                    data-testid="retry-3d-avatar"
                    onClick={() => onRetry3DAvatar?.()}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-accent hover:bg-raised"
                  >
                    Retry 3D
                  </button>
                )}
              </div>
              {!avatar3dAvailable && (
                <p data-testid="avatar-release-note" className="text-xs text-soft">
                  Optional 3D preview is excluded in this build; VoiceOrb / 2D cleared mode is active.
                </p>
              )}
              {avatar3dError && (
                <p
                  role="status"
                  data-testid="avatar-3d-error"
                  className="text-xs text-amber-300"
                >
                  3D preview unavailable ({avatar3dError}). Returned to 2D Classic.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="naina-char-intensity" className="text-xs font-semibold text-ink">
                Expression intensity
              </label>
              <select
                id="naina-char-intensity"
                data-testid="character-intensity-select"
                value={characterSettings.intensity}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    intensity: e.target.value as ExpressionIntensity,
                  })
                }
                className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
              >
                <option value="subtle">Subtle</option>
                <option value="natural">Natural</option>
                <option value="expressive">Expressive</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="naina-char-quality" className="text-xs font-semibold text-ink">
                Animation quality
              </label>
              <select
                id="naina-char-quality"
                data-testid="character-quality-select"
                value={characterSettings.quality}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    quality: e.target.value as AnimationQuality,
                  })
                }
                className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
              >
                <option value="low">Low</option>
                <option value="balanced">Balanced</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
              <span>Hand gestures</span>
              <input
                type="checkbox"
                data-testid="character-gestures-toggle"
                checked={characterSettings.handGestures}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    handGestures: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-accent"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
              <span>Natural blinking</span>
              <input
                type="checkbox"
                data-testid="character-blink-toggle"
                checked={characterSettings.naturalBlinking}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    naturalBlinking: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-accent"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
              <span>Lip sync</span>
              <input
                type="checkbox"
                data-testid="character-lipsync-toggle"
                checked={characterSettings.lipSync}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    lipSync: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-accent"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
              <span>Head movement</span>
              <input
                type="checkbox"
                data-testid="character-head-toggle"
                checked={characterSettings.headMovement}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    headMovement: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-accent"
              />
            </label>
          </div>

          <div className="grid gap-2.5 rounded-lg border border-line bg-surface p-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between font-medium text-ink">
                <span>Lip sync calibration</span>
                <span className="text-soft">{characterSettings.lipSyncGain.toFixed(2)}x</span>
              </span>
              <input
                type="range"
                min="0.5"
                max="1.8"
                step="0.05"
                data-testid="character-lipsync-gain"
                value={characterSettings.lipSyncGain}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    lipSyncGain: Number(e.target.value),
                  })
                }
                className="accent-accent"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between font-medium text-ink">
                <span>Brightness &amp; lighting</span>
                <span className="text-soft">{Math.round(characterSettings.brightness * 100)}%</span>
              </span>
              <input
                type="range"
                min="0.65"
                max="1.45"
                step="0.05"
                data-testid="character-brightness"
                value={characterSettings.brightness}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    brightness: Number(e.target.value),
                  })
                }
                className="accent-accent"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between font-medium text-ink">
                <span>Camera zoom</span>
                <span className="text-soft">{characterSettings.cameraZoom.toFixed(2)}x</span>
              </span>
              <input
                type="range"
                min="0.75"
                max="1.45"
                step="0.05"
                data-testid="character-camera-zoom"
                value={characterSettings.cameraZoom}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    cameraZoom: Number(e.target.value),
                  })
                }
                className="accent-accent"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="flex justify-between font-medium text-ink">
                <span>Camera framing</span>
                <span className="text-soft">
                  {characterSettings.cameraVerticalOffset >= 0 ? '+' : ''}
                  {characterSettings.cameraVerticalOffset.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min="-0.12"
                max="0.12"
                step="0.01"
                data-testid="character-camera-offset"
                value={characterSettings.cameraVerticalOffset}
                onChange={(e) =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    cameraVerticalOffset: Number(e.target.value),
                  })
                }
                className="accent-accent"
              />
            </label>

            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <button
                type="button"
                data-testid="character-restore-camera-btn"
                onClick={() =>
                  onCharacterSettingsChange?.({
                    ...characterSettings,
                    cameraZoom: DEFAULT_CAMERA_SETTINGS.cameraZoom,
                    cameraVerticalOffset: DEFAULT_CAMERA_SETTINGS.cameraVerticalOffset,
                  })
                }
                className="rounded-lg border border-line bg-inset px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised"
              >
                Restore default camera
              </button>
              <button
                type="button"
                data-testid="character-reset-settings-btn"
                onClick={() => {
                  onPreviewExpression?.(null);
                  onCharacterSettingsChange?.({
                    ...DEFAULT_CHARACTER_SETTINGS,
                    avatarStyle: characterSettings.avatarStyle,
                  });
                }}
                className="rounded-lg border border-line bg-inset px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised"
              >
                Reset character settings
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Preview expressions</span>
              {previewExpression && (
                <button
                  type="button"
                  data-testid="preview-expression-clear"
                  onClick={() => onPreviewExpression?.(null)}
                  className="text-xs font-medium text-accent underline"
                >
                  Clear ({previewExpression})
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PREVIEWABLE_EXPRESSIONS.map((item) => (
                <button
                  key={item.state}
                  type="button"
                  data-testid={`preview-expr-${item.state}`}
                  aria-pressed={previewExpression === item.state}
                  onClick={() =>
                    onPreviewExpression?.(
                      previewExpression === item.state ? null : item.state
                    )
                  }
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    previewExpression === item.state
                      ? 'border-accent bg-action text-white'
                      : 'border-line bg-surface text-ink hover:bg-raised'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <MemoryPrivacyPanel
          isLive={isLive}
          memoryState={memoryState}
          highlightReview={highlightMemoryReview}
          onSyncMemoryState={(nextMem) => onSyncMemoryState?.(nextMem)}
          onTogglePrivateSession={(enabled) => onTogglePrivateSession?.(enabled)}
          onStartCleanSession={() => onStartCleanSession?.()}
        />
      </div>
    </section>
  );
}
