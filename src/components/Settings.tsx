import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type {
  DesktopSecretStatus,
  FloatingCorner,
  FloatingSizePreset,
  FloatingStateSnapshot,
} from '../../electron/types';
import { DEFAULT_CHARACTER_SETTINGS, type CharacterSettings } from '../motion/animationController';
import type { ExpressionState } from '../motion/emotion';
import {
  DEFAULT_CHARACTER_V2_SETTINGS,
} from '../companion/characterSettings';
import type {
  CharacterLifecycleState,
  CharacterV2Settings,
  EnvironmentPreference,
  FloatingPresentationStyle,
} from '../companion/characterTypes';
import type {
  AgentStatus,
  HotkeyStatus,
  InstalledAppCatalogEntry,
  LanguagePreference,
  LocalModelStatus,
  MemoryPublicState,
  PcControlDiagnosticResult,
  PcControlSyncStatus,
  PcPermissionMode,
  ScreenQualityPreset,
  ScreenShareConfig,
  ScreenShareStatus,
  SessionConfig,
  VoiceName,
} from '../types';
import { MemoryPrivacyPanel } from './MemoryPrivacyPanel';
import { FloatingSettingsSection } from './FloatingSettingsSection';
import { SystemControlsPanel } from './SystemControlsPanel';
import { FilesToolsPanel } from './FilesToolsPanel';
import { BrowserResearchPanel } from './BrowserResearchPanel';
import { RoutinesPanel } from './RoutinesPanel';
import { SkillsSettingsPanel } from './SkillsSettingsPanel';
import { VoiceActivationSettings } from './VoiceActivationSettings';
import { McpSettingsSection } from './McpSettingsSection';
import { AiEngineSettingsPanel } from './AiEngineSettingsPanel';
import { Icon } from './Icon';
type IconName = ComponentProps<typeof Icon>['name'];
import type { RoutineTemplate, TaskExecutionResult, TaskPlan } from '../routines/routineTypes';
import type { BrowserScopeService, BrowserScopeState } from '../browser/browserScopeService';
import type { FileScopeService, FilesScopeState } from '../files/fileScopeService';
import type { WakeSettings, WakeSnapshot } from '../wake/WakeWordManager';

declare const __APP_VERSION__: string | undefined;
const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '0.1.33';

export type SettingsSectionId =
  | 'general'
  | 'pc_control'
  | 'appearance'
  | 'privacy'
  | 'advanced'
  | 'skills'
  | 'tasks'
  | 'files'
  | 'browser';

interface SettingsNavItem {
  id: SettingsSectionId;
  label: string;
  icon: IconName;
  group: 'primary' | 'tools';
}

const SETTINGS_NAV: SettingsNavItem[] = [
  { id: 'general', label: 'General', icon: 'settings', group: 'primary' },
  { id: 'appearance', label: 'Personalization', icon: 'sliders', group: 'primary' },
  { id: 'privacy', label: 'Memory', icon: 'brain', group: 'primary' },
  { id: 'browser', label: 'Apps & Browser', icon: 'globe', group: 'tools' },
  { id: 'skills', label: 'Skills & APIs', icon: 'sliders', group: 'tools' },
  { id: 'pc_control', label: 'Privacy & Safety', icon: 'pc', group: 'primary' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks', group: 'tools' },
  { id: 'files', label: 'Files', icon: 'paperclip', group: 'tools' },
  { id: 'advanced', label: 'Advanced', icon: 'sliders', group: 'primary' },
];

interface SettingsProps {
  open: boolean;
  initialSection?: SettingsSectionId;
  disabled: boolean;
  isLive?: boolean;
  agentStatus?: AgentStatus;
  agentMessage?: string;
  hotkeyStatus?: HotkeyStatus | null;
  config: SessionConfig;
  activeEngine?: string | null;
  onlineFirst?: boolean;
  localModelStatus?: LocalModelStatus;
  offlineVoiceReady?: boolean;
  screenConfig: ScreenShareConfig;
  characterSettings?: CharacterSettings;
  characterV2Settings?: CharacterV2Settings;
  previewCharacterState?: CharacterLifecycleState | null;
  avatar3dError?: string | null;
  previewExpression?: ExpressionState | null;
  memoryState?: MemoryPublicState | null;
  highlightMemoryReview?: boolean;
  wakeSnapshot?: WakeSnapshot | null;
  isDesktop?: boolean;
  fileScopeService?: FileScopeService;
  fileScopeState?: FilesScopeState;
  autoExpandFiles?: boolean;
  screenStatus?: ScreenShareStatus;
  onTrySkillExample?: (exampleText: string) => void;
  screenLabel?: string | null;
  browserService?: BrowserScopeService;
  browserState?: BrowserScopeState;
  routineTemplates?: RoutineTemplate[];
  activeTaskPlan?: TaskPlan | null;
  activeTaskResult?: TaskExecutionResult | null;
  taskRunning?: boolean;
  pcControlEnabled?: boolean;
  pcControlSyncStatus?: PcControlSyncStatus;
  permissionMode?: PcPermissionMode;
  askBeforeOpeningApps?: boolean;
  quickControlsPreference?: boolean;
  backendModeSynced?: boolean;
  installedApps?: InstalledAppCatalogEntry[];
  installedAppsBusy?: boolean;
  onRefreshInstalledApps?: () => void;
  pcControlDiagnostic?: PcControlDiagnosticResult | null;
  pcControlDiagnosticBusy?: boolean;
  contextSyncLabel?: string | null;
  onTogglePcControl?: (enabled: boolean) => void;
  onChangePermissionMode?: (mode: PcPermissionMode) => void;
  onToggleAskBeforeOpenApps?: (ask: boolean) => void;
  onToggleQuickControls?: (enabled: boolean) => void;
  onRunDiagnostic?: () => void;
  onTestNotepad?: () => void;
  onUpdateRoutineTemplates?: (next: RoutineTemplate[]) => void;
  onResetRoutineTemplates?: () => void;
  onPreviewRoutine?: (template: RoutineTemplate) => void;
  onRunRoutine?: (plan: TaskPlan) => void;
  onCancelTask?: () => void;
  onDismissTaskPreview?: () => void;
  onStopScreenShare?: () => void;
  onEmergencyStop?: () => void;
  serverHasEnvKey: boolean | null;
  secretStatus?: DesktopSecretStatus | null;
  onSecretStatusChange?: (status: DesktopSecretStatus) => void;
  onWakeSettingsChange?: (patch: Partial<WakeSettings>) => void;
  onWakeStopCompletely?: () => void;
  onWakeResetTestCount?: () => void;
  floatingState?: FloatingStateSnapshot | null;
  isFloating?: boolean;
  onToggleFloating?: (floating: boolean) => void;
  onFloatingSizeChange?: (size: FloatingSizePreset) => void;
  onFloatingCornerChange?: (corner: FloatingCorner) => void;
  onFloatingOptionsChange?: (patch: Partial<FloatingStateSnapshot>) => void;
  onChange: (next: SessionConfig) => void;
  onScreenConfigChange: (next: Partial<ScreenShareConfig>) => void;
  onCharacterSettingsChange?: (next: CharacterSettings) => void;
  onCharacterV2SettingsChange?: (next: CharacterV2Settings) => void;
  onPreviewCharacterState?: (state: CharacterLifecycleState | null) => void;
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
  initialSection = 'general',
  disabled,
  isLive = false,
  agentStatus = 'offline',
  agentMessage = '',
  hotkeyStatus = null,
  config,
  activeEngine = null,
  onlineFirst = false,
  localModelStatus = 'missing',
  offlineVoiceReady = false,
  screenConfig,
  characterV2Settings = DEFAULT_CHARACTER_V2_SETTINGS,
  previewCharacterState = null,
  memoryState = null,
  highlightMemoryReview = false,
  wakeSnapshot = null,
  isDesktop = false,
  fileScopeService,
  fileScopeState,
  screenStatus = 'off',
  screenLabel = null,
  onTrySkillExample,
  browserService,
  browserState,
  routineTemplates = [],
  activeTaskPlan = null,
  activeTaskResult = null,
  taskRunning = false,
  pcControlEnabled = false,
  pcControlSyncStatus = 'disabled',
  permissionMode = 'smart',
  askBeforeOpeningApps = false,
  quickControlsPreference = true,
  backendModeSynced = false,
  installedApps = [],
  installedAppsBusy = false,
  onRefreshInstalledApps,
  pcControlDiagnostic = null,
  pcControlDiagnosticBusy = false,
  contextSyncLabel = null,
  onTogglePcControl,
  onChangePermissionMode,
  onToggleAskBeforeOpenApps,
  onToggleQuickControls,
  onRunDiagnostic,
  onTestNotepad,
  onUpdateRoutineTemplates = () => {},
  onResetRoutineTemplates = () => {},
  onPreviewRoutine = () => {},
  onRunRoutine = () => {},
  onCancelTask = () => {},
  onDismissTaskPreview = () => {},
  onStopScreenShare = () => {},
  onEmergencyStop = () => {},
  serverHasEnvKey,
  secretStatus = null,
  onSecretStatusChange,
  onWakeSettingsChange,
  onWakeStopCompletely,
  onWakeResetTestCount,
  floatingState = null,
  isFloating = false,
  onToggleFloating,
  onFloatingSizeChange,
  onFloatingCornerChange,
  onFloatingOptionsChange,
  onChange,
  onScreenConfigChange,
  onCharacterV2SettingsChange,
  onPreviewCharacterState,
  onSyncMemoryState,
  onTogglePrivateSession,
  onStartCleanSession,
  onClose,
}: SettingsProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(initialSection);
  const [appsQuery, setAppsQuery] = useState('');
  const [protectedKeyDraft, setProtectedKeyDraft] = useState('');
  const [secretBusy, setSecretBusy] = useState(false);
  const [secretNotice, setSecretNotice] = useState<string | null>(null);
  const scrollPaneRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<SettingsSectionId, HTMLButtonElement | null>>>({});
  const hasDesktopSecrets = desktopBridge.hasDesktopSecrets();

  useEffect(() => {
    if (open) {
      setActiveSection(initialSection);
    }
  }, [open, initialSection]);

  useEffect(() => {
    if (scrollPaneRef.current) {
      scrollPaneRef.current.scrollTop = 0;
    }
  }, [activeSection]);

  if (!open) return null;

  const handleSaveProtectedKey = async () => {
    setSecretBusy(true);
    setSecretNotice(null);
    try {
      const res = await desktopBridge.secrets.setKey(protectedKeyDraft);
      onSecretStatusChange?.(res.status);
      if (res.ok) {
        setProtectedKeyDraft('');
        if (config.apiKey) onChange({ ...config, apiKey: '' });
        setSecretNotice('Key saved on this PC. Start a chat or call to connect.');
      } else {
        setSecretNotice(res.error || 'Could not save protected API key.');
      }
    } catch {
      setSecretNotice('Could not save the key. Try session-only access below.');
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

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = SETTINGS_NAV.length;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % count;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + count) % count;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = count - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      const target = SETTINGS_NAV[nextIdx];
      setActiveSection(target.id);
      tabRefs.current[target.id]?.focus();
    }
  };

  const connectionSummary = isLive
    ? agentStatus === 'online'
      ? 'Live · Agent ready'
      : 'Live · Voice only'
    : agentStatus === 'online'
      ? 'Agent ready'
      : 'Offline';

  const backendSyncText =
    pcControlSyncStatus === 'enabling'
      ? 'Syncing…'
      : pcControlSyncStatus === 'connection_lost'
        ? 'Connection lost'
        : pcControlSyncStatus === 'agent_unavailable'
          ? 'Agent unavailable'
          : isLive && backendModeSynced
            ? 'Synced with backend'
            : isLive
              ? 'Sync pending'
              : 'Saved locally (connect to sync)';

  const primaryNav = SETTINGS_NAV.filter((n) => n.group === 'primary');
  const toolNav = SETTINGS_NAV.filter((n) => n.group === 'tools');
  const activeMeta = SETTINGS_NAV.find((n) => n.id === activeSection) ?? SETTINGS_NAV[0];

  return (
    <section
      aria-label="Assistant settings"
      data-testid="settings-shell"
      className="tn-settings-shell"
    >
      <header className="tn-settings-header">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">Settings</h2>
            <span
              data-testid="settings-version-label"
              className="rounded-full border border-line bg-inset px-2 py-0.5 font-mono text-[10px] text-soft"
            >
              v{APP_VERSION}
            </span>
          </div>
          <p className="truncate text-xs text-soft">{activeMeta.label}</p>
        </div>
        <button
          type="button"
          data-testid="settings-close-btn"
          onClick={onClose}
          className="shrink-0 rounded-lg border border-line bg-inset px-3 py-1.5 text-xs font-medium text-ink hover:bg-raised"
        >
          Close
        </button>
      </header>

      <div className="tn-settings-layout">
        <nav
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          className="tn-settings-nav"
        >
          {primaryNav.map((item) => {
            const idx = SETTINGS_NAV.findIndex((n) => n.id === item.id);
            const selected = activeSection === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[item.id] = el;
                }}
                type="button"
                role="tab"
                id={`settings-tab-${item.id}`}
                aria-selected={selected}
                aria-controls={`settings-pane-${item.id}`}
                tabIndex={selected ? 0 : -1}
                data-testid={`settings-tab-${item.id}`}
                className="tn-settings-tab"
                onClick={() => setActiveSection(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                <Icon name={item.icon} size={16} />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="tn-settings-nav-sep" aria-hidden="true" />
          <span className="tn-settings-nav-label">Tools</span>

          {toolNav.map((item) => {
            const idx = SETTINGS_NAV.findIndex((n) => n.id === item.id);
            const selected = activeSection === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[item.id] = el;
                }}
                type="button"
                role="tab"
                id={`settings-tab-${item.id}`}
                aria-selected={selected}
                aria-controls={`settings-pane-${item.id}`}
                tabIndex={selected ? 0 : -1}
                data-testid={`settings-tab-${item.id}`}
                className="tn-settings-tab"
                onClick={() => setActiveSection(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                <Icon name={item.icon} size={16} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div
          ref={scrollPaneRef}
          role="tabpanel"
          id={`settings-pane-${activeSection}`}
          aria-labelledby={`settings-tab-${activeSection}`}
          data-testid={`settings-pane-${activeSection}`}
          className="tn-settings-pane"
        >
          {activeSection === 'general' && (
            <div className="space-y-4">
              {hasDesktopSecrets && (
                <div
                  className="flex flex-col gap-2 rounded-xl border border-line bg-inset p-3.5"
                  data-testid="protected-key-panel"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="naina-protected-api-key" className="text-xs font-semibold text-ink">
                      Gemini API key · Windows encrypted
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
                </div>
              )}

              <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-inset p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="naina-api-key" className="text-xs font-semibold text-ink">
                    Session-only Gemini API key (optional)
                  </label>
                  {serverHasEnvKey !== null && (
                    <span className="text-[11px] text-soft">
                      {serverHasEnvKey ? 'Key detected' : 'No server key'}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="naina-api-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={disabled}
                    value={config.apiKey ?? ''}
                    placeholder="Kept in memory only during this session"
                    onChange={(e) => onChange({ ...config, apiKey: e.target.value })}
                    className="min-h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-xs text-ink placeholder:text-soft disabled:bg-inset"
                  />
                  {config.apiKey && !disabled && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...config, apiKey: '' })}
                      className="rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-raised"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-inset px-3.5 py-2.5">
                <div>
                  <span className="text-xs font-semibold text-ink">Connection status</span>
                  <p className="text-[11px] text-soft">
                    {pcControlEnabled
                      ? `PC Control ON (${permissionMode === 'smart' ? 'Smart' : permissionMode === 'ask' ? 'Ask every time' : 'Custom'})`
                      : 'PC Control OFF (session-only)'}
                  </p>
                </div>
                <span
                  data-testid="settings-connection-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isLive ? 'bg-emerald-400' : agentStatus === 'online' ? 'bg-sky-400' : 'bg-slate-400'
                    }`}
                  />
                  {connectionSummary}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="naina-voice" className="text-xs font-semibold text-ink">
                    Voice
                  </label>
                  <select
                    id="naina-voice"
                    disabled={disabled}
                    value={config.voice}
                    onChange={(e) => onChange({ ...config, voice: e.target.value as VoiceName })}
                    className="min-h-10 rounded-lg border border-line bg-inset px-3 text-sm text-ink disabled:opacity-60"
                  >
                    {VOICES.map((voice) => (
                      <option key={voice} value={voice}>
                        {voice}
                      </option>
                    ))}
                  </select>
                </div>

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
                    className="min-h-10 rounded-lg border border-line bg-inset px-3 text-sm text-ink disabled:opacity-60"
                  >
                    {LANGUAGES.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-inset px-3.5 py-3">
                <div>
                  <label htmlFor="naina-captions-toggle" className="text-sm font-medium text-ink">
                    Live captions
                  </label>
                  <p className="text-xs text-soft">
                    Session-only transcripts shown in Live Chat.
                  </p>
                </div>
                <input
                  id="naina-captions-toggle"
                  type="checkbox"
                  disabled={disabled}
                  checked={config.captionsEnabled}
                  onChange={(e) => onChange({ ...config, captionsEnabled: e.target.checked })}
                  className="h-5 w-5 accent-accent"
                />
              </div>

              <div className="grid gap-3 rounded-xl border border-line bg-inset p-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="naina-screen-quality" className="text-xs font-semibold text-ink">
                    Screen vision quality
                  </label>
                  <select
                    id="naina-screen-quality"
                    value={screenConfig.qualityPreset}
                    onChange={(e) =>
                      onScreenConfigChange({ qualityPreset: e.target.value as ScreenQualityPreset })
                    }
                    className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                  >
                    <option value="standard">Standard (960px)</option>
                    <option value="high_detail">High detail (1440px)</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="naina-screen-interval" className="text-xs font-semibold text-ink">
                    Capture interval
                  </label>
                  <select
                    id="naina-screen-interval"
                    value={String(screenConfig.intervalMs)}
                    onChange={(e) =>
                      onScreenConfigChange({ intervalMs: Number(e.target.value) })
                    }
                    className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                  >
                    <option value="1500">Every 1.5 s (Recommended)</option>
                    <option value="2000">Every 2.0 s</option>
                    <option value="3000">Every 3.0 s</option>
                  </select>
                </div>
              </div>

              <AiEngineSettingsPanel
                isDesktop={isDesktop}
                isLive={isLive}
                disabled={disabled}
                config={config}
                activeEngine={activeEngine}
                onlineFirst={onlineFirst}
                localModelStatus={localModelStatus}
                offlineVoiceReady={offlineVoiceReady}
                onChangeConfig={onChange}
                showAdvancedProviders={false}
                secretStatus={secretStatus}
              />

              {disabled && (
                <p className="text-[11px] text-soft">
                  Voice, language, and captions lock during an active call. Screen quality updates live.
                </p>
              )}
            </div>
          )}

          {activeSection === 'pc_control' && (
            <div className="space-y-4" data-testid="settings-pc-control-pane">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-inset p-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    {isDesktop ? 'Desktop Control & Safety Policy' : 'PC Control (browser session)'}
                  </h3>
                  <p className="text-xs text-soft">
                    {isDesktop
                      ? 'Starts ready automatically for the desktop owner across launches and reconnects. Use Pause Controls or Ctrl+Alt+Shift+X anytime to latch Emergency Stop.'
                      : 'Browser sessions start OFF for safety. Turn ON for this session if authorized.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="PC Control for this session"
                  aria-checked={pcControlEnabled}
                  data-testid="settings-pc-control-toggle"
                  disabled={(!isDesktop && !isLive && !pcControlEnabled) || pcControlSyncStatus === 'enabling'}
                  className="switch"
                  onClick={() => onTogglePcControl?.(!pcControlEnabled)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-soft">
                  Backend sync:{' '}
                  <strong data-testid="settings-backend-sync" className="text-ink">
                    {backendSyncText}
                  </strong>
                </span>
                {permissionMode === 'custom' && (
                  <button
                    type="button"
                    data-testid="settings-custom-indicator"
                    onClick={() => setActiveSection('advanced')}
                    className="rounded-full border border-amber-400/50 bg-inset px-2.5 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-raised"
                  >
                    Custom (legacy) · Manage in Advanced
                  </button>
                )}
              </div>

              <fieldset className="space-y-2.5">
                <legend className="text-xs font-semibold text-ink">Permission mode</legend>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors ${
                    permissionMode === 'smart'
                      ? 'border-accent bg-action/15'
                      : 'border-line bg-inset hover:bg-raised/60'
                  }`}
                >
                  <input
                    type="radio"
                    name="naina-permission-mode"
                    value="smart"
                    data-testid="mode-radio-smart"
                    checked={permissionMode === 'smart'}
                    onChange={() => onChangePermissionMode?.('smart')}
                    className="mt-1 h-4 w-4 accent-accent"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">
                        Smart — Ask only for sensitive actions
                      </span>
                      <span className="rounded-full bg-action/30 px-2 py-0.5 text-[10px] font-semibold text-accent">
                        Recommended
                      </span>
                    </div>
                    <p className="text-xs text-soft">
                      <strong className="text-ink">Runs directly:</strong> Open, focus, or close one clean app window; Wi-Fi / Display / Battery Saver Settings; volume, brightness, mute, media &amp; battery checks.
                    </p>
                    <p className="text-xs text-soft">
                      <strong className="text-ink">Still confirms:</strong> Restart/shutdown, unsaved work / multiple tabs / active transfer close, file writes, external sends &amp; UI automation.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors ${
                    permissionMode === 'ask'
                      ? 'border-accent bg-action/15'
                      : 'border-line bg-inset hover:bg-raised/60'
                  }`}
                >
                  <input
                    type="radio"
                    name="naina-permission-mode"
                    value="ask"
                    data-testid="mode-radio-ask"
                    checked={permissionMode === 'ask'}
                    onChange={() => onChangePermissionMode?.('ask')}
                    className="mt-1 h-4 w-4 accent-accent"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="text-sm font-semibold text-ink">Ask every time</span>
                    <p className="text-xs text-soft">
                      Every Windows action requests an Allow once confirmation before running.
                    </p>
                  </div>
                </label>
              </fieldset>

              <p className="text-[11px] text-soft">
                Only your selected mode is remembered across restarts. Live PC Control authorization is never saved.
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-inset px-3.5 py-2.5 text-xs">
                <span className="text-soft">
                  Emergency hotkey:{' '}
                  <strong className="font-mono text-ink">
                    {hotkeyStatus?.combo || 'Ctrl+Alt+Shift+X'}
                  </strong>
                </span>
                {pcControlEnabled && (
                  <button
                    type="button"
                    data-testid="settings-emergency-stop-btn"
                    onClick={onEmergencyStop}
                    className="rounded-lg bg-[#ac304e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#cc4162]"
                  >
                    Emergency stop
                  </button>
                )}
              </div>

              <section
                data-testid="pc-apps-catalog-section"
                className="space-y-2 rounded-xl border border-line bg-inset p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-ink">
                      Installed Apps &amp; Browsers ({installedApps.length})
                    </h4>
                    <p className="text-[11px] text-soft">
                      Local Start Menu &amp; Store catalog. Refreshes cleanly without scanning personal folders.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="pc-apps-refresh-btn"
                    disabled={installedAppsBusy}
                    onClick={() => onRefreshInstalledApps?.()}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-60"
                  >
                    {installedAppsBusy ? 'Refreshing...' : 'Refresh apps'}
                  </button>
                </div>
                <input
                  type="search"
                  data-testid="pc-apps-search"
                  placeholder="Search installed apps (e.g. Chrome, WhatsApp)..."
                  value={appsQuery}
                  onChange={(e) => setAppsQuery(e.target.value)}
                  className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
                />
                <ul className="max-h-40 space-y-1 overflow-y-auto pr-1 text-[11px]">
                  {installedApps
                    .filter((a) => {
                      const q = appsQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        a.name.toLowerCase().includes(q) ||
                        (a.aliases || []).some((al) => al.toLowerCase().includes(q))
                      );
                    })
                    .slice(0, 30)
                    .map((appItem) => (
                      <li
                        key={appItem.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-surface px-2.5 py-1.5"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-medium text-ink">{appItem.name}</span>
                          {appItem.edition && (
                            <span className="ml-1.5 rounded bg-inset px-1.5 py-0 text-[10px] text-soft">
                              {appItem.edition}
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 rounded-full border border-line bg-inset px-2 py-0 text-[10px] text-soft">
                          {!appItem.installed
                            ? 'Not installed'
                            : appItem.browserId
                              ? 'Open & tabs'
                              : appItem.kind === 'store'
                                ? 'Store ready'
                                : 'Window control'}
                        </span>
                      </li>
                    ))}
                  {installedApps.length === 0 && (
                    <li className="text-soft">
                      {agentStatus === 'online'
                        ? 'Click Refresh apps to load discovered Windows apps.'
                        : 'Start or connect the Windows desktop agent to view installed apps.'}
                    </li>
                  )}
                </ul>
              </section>
            </div>
          )}

          {activeSection === 'appearance' && (
            <div className="space-y-4" data-testid="personalization-pane">
              <section
                aria-label="Naina personalization settings"
                data-testid="character-settings-section"
                className="space-y-3 rounded-xl border border-line bg-inset p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <img
                      src="/assets/naina-v2/icons/naina_avatar_96.webp"
                      alt="Naina"
                      className="h-14 w-14 shrink-0 rounded-full border border-accent/40 object-cover"
                    />
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-ink">Naina Companion</h3>
                      <p className="text-xs text-soft">
                        Natural facial expressions, blinking, playback lip sync, and room lighting.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="pref-restore-defaults-btn"
                    onClick={() => {
                      onCharacterV2SettingsChange?.({ ...DEFAULT_CHARACTER_V2_SETTINGS });
                      onFloatingSizeChange?.(DEFAULT_CHARACTER_V2_SETTINGS.floatingSize);
                    }}
                    className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-raised"
                  >
                    Restore defaults
                  </button>
                </div>

                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Character animations</span>
                    <input
                      type="checkbox"
                      data-testid="pref-animations-toggle"
                      checked={characterV2Settings.animationsEnabled}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          animationsEnabled: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-accent"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Natural blinking</span>
                    <input
                      type="checkbox"
                      data-testid="pref-blinking-toggle"
                      disabled={!characterV2Settings.animationsEnabled || characterV2Settings.reducedMotion}
                      checked={characterV2Settings.naturalBlinking}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          naturalBlinking: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-accent disabled:opacity-50"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Lip sync</span>
                    <input
                      type="checkbox"
                      data-testid="pref-lipsync-toggle"
                      disabled={!characterV2Settings.animationsEnabled || characterV2Settings.reducedMotion}
                      checked={characterV2Settings.lipSync}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          lipSync: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-accent disabled:opacity-50"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Hand gestures</span>
                    <input
                      type="checkbox"
                      data-testid="pref-gestures-toggle"
                      disabled={!characterV2Settings.animationsEnabled || characterV2Settings.reducedMotion}
                      checked={characterV2Settings.handGestures}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          handGestures: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-accent disabled:opacity-50"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Background</span>
                    <select
                      data-testid="pref-background-select"
                      value={characterV2Settings.backgroundMode}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          backgroundMode: e.target.value as EnvironmentPreference,
                        })
                      }
                      className="rounded border border-line bg-inset px-2 py-1 text-xs text-ink"
                    >
                      <option value="auto">Automatic</option>
                      <option value="morning">Morning</option>
                      <option value="night">Night</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Reduced motion</span>
                    <input
                      type="checkbox"
                      data-testid="pref-reduced-motion-toggle"
                      checked={characterV2Settings.reducedMotion}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          reducedMotion: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-accent"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Floating style</span>
                    <select
                      data-testid="pref-floating-style-select"
                      value={characterV2Settings.floatingStyle}
                      onChange={(e) =>
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          floatingStyle: e.target.value as FloatingPresentationStyle,
                        })
                      }
                      className="rounded border border-line bg-inset px-2 py-1 text-xs text-ink"
                    >
                      <option value="compact">Compact</option>
                      <option value="fullbody">Full body</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Floating size</span>
                    <select
                      data-testid="pref-floating-size-select"
                      value={characterV2Settings.floatingSize}
                      onChange={(e) => {
                        const sz = e.target.value as FloatingSizePreset;
                        onCharacterV2SettingsChange?.({
                          ...characterV2Settings,
                          floatingSize: sz,
                        });
                        onFloatingSizeChange?.(sz);
                      }}
                      className="rounded border border-line bg-inset px-2 py-1 text-xs text-ink"
                    >
                      <option value="small">Small</option>
                      <option value="medium">Medium</option>
                      <option value="large">Large</option>
                    </select>
                  </label>
                </div>
              </section>

              {floatingState && (
                <FloatingSettingsSection
                  isDesktop={isDesktop}
                  isFloating={isFloating}
                  floatingState={floatingState}
                  onToggleFloating={(v) => onToggleFloating?.(v)}
                  onSetSizePreset={(s) => {
                    onCharacterV2SettingsChange?.({
                      ...characterV2Settings,
                      floatingSize: s,
                    });
                    onFloatingSizeChange?.(s);
                  }}
                  onSnapCorner={(c) => onFloatingCornerChange?.(c)}
                  onUpdateOptions={(p) => onFloatingOptionsChange?.(p)}
                />
              )}
            </div>
          )}

          {activeSection === 'privacy' && (
            <div className="space-y-4">
              <MemoryPrivacyPanel
                isLive={isLive}
                memoryState={memoryState}
                highlightReview={highlightMemoryReview}
                onSyncMemoryState={(nextMem) => onSyncMemoryState?.(nextMem)}
                onTogglePrivateSession={(enabled) => onTogglePrivateSession?.(enabled)}
                onStartCleanSession={() => onStartCleanSession?.()}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-inset px-3.5 py-2.5 text-xs">
                <div>
                  <strong className="text-ink">Screen vision consent</strong>
                  <p className="text-[11px] text-soft">
                    Read-only sharing only while explicitly active. Sharing never grants clicking or typing permission.
                  </p>
                </div>
                <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 font-medium text-ink">
                  {screenStatus === 'active'
                    ? 'Sharing active'
                    : screenStatus === 'paused'
                      ? 'Paused'
                      : 'Off'}
                </span>
              </div>

            </div>
          )}

          {activeSection === 'advanced' && (
            <div className="space-y-3" data-testid="settings-advanced-pane">
              <details
                className="rounded-xl border border-line bg-inset p-3"
                open={permissionMode === 'custom'}
              >
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                  Custom / Legacy permission overrides ({permissionMode})
                </summary>
                <div className="mt-3 space-y-2.5 text-xs">
                  <p className="text-soft">
                    Legacy mixed preferences are preserved honestly here. Switch to Smart or Ask every time under PC Control for everyday simplicity.
                  </p>
                  <label className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
                    <div>
                      <span className="font-semibold text-ink">Ask before opening applications</span>
                      <span className="block text-[11px] text-soft">
                        Prompts Allow once before opening or closing apps &amp; Settings pages.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      data-testid="ask-before-open-toggle"
                      checked={askBeforeOpeningApps}
                      onChange={(e) => onToggleAskBeforeOpenApps?.(e.target.checked)}
                      className="h-4 w-4 accent-accent"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
                    <div>
                      <span className="font-semibold text-ink">Quick device controls</span>
                      <span className="block text-[11px] text-soft">
                        Volume, brightness, mute, media &amp; battery checks run without popups.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      data-testid="custom-quick-controls-toggle"
                      checked={quickControlsPreference}
                      onChange={(e) => onToggleQuickControls?.(e.target.checked)}
                      className="h-4 w-4 accent-accent"
                    />
                  </label>
                  {permissionMode === 'custom' && (
                    <button
                      type="button"
                      onClick={() => onChangePermissionMode?.('smart')}
                      className="rounded-lg border border-accent bg-action/20 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-action/30"
                    >
                      Switch to Smart mode
                    </button>
                  )}
                </div>
              </details>

              <details className="rounded-xl border border-line bg-inset p-3">
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                  Diagnostics &amp; troubleshooting
                </summary>
                <div className="mt-3 space-y-2.5 text-xs">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="test-pc-control-details-button"
                      disabled={!isLive || pcControlDiagnosticBusy}
                      onClick={onRunDiagnostic}
                      className="rounded-md border border-line bg-surface px-2.5 py-1.5 font-semibold text-ink hover:bg-raised disabled:opacity-50"
                    >
                      Test PC Control
                    </button>
                    <button
                      type="button"
                      data-testid="test-notepad-details-button"
                      disabled={!isLive || !pcControlEnabled || pcControlDiagnosticBusy}
                      onClick={onTestNotepad}
                      className="rounded-md border border-line bg-surface px-2.5 py-1.5 font-semibold text-ink hover:bg-raised disabled:opacity-50"
                    >
                      Test Notepad
                    </button>
                  </div>
                  {pcControlDiagnostic && (
                    <p
                      data-testid="pc-control-diagnostic-result"
                      className={`text-xs font-medium ${pcControlDiagnostic.ok ? 'text-emerald-300' : 'text-rose-300'}`}
                    >
                      {pcControlDiagnostic.summary}
                      {` (WS:${pcControlDiagnostic.checks.websocket || 'n_a'} · PC:${pcControlDiagnostic.checks.pcControl || 'n_a'} · Agent:${pcControlDiagnostic.checks.agent || 'n_a'} · Target:${pcControlDiagnostic.checks.appLauncherTarget || 'n_a'})`}
                    </p>
                  )}
                  <p className="text-soft">
                    <strong>Agent:</strong> {agentStatus} {agentMessage ? `(${agentMessage})` : ''}
                  </p>
                  {contextSyncLabel && (
                    <p className="text-soft" data-testid="context-sync-status">
                      <strong>Model context sync:</strong> {contextSyncLabel}
                    </p>
                  )}
                  <p className="text-soft">
                    <strong>Build:</strong> Naina AI v{APP_VERSION} ({isDesktop ? 'Desktop' : 'Browser'})
                  </p>
                </div>
              </details>

              {wakeSnapshot && (
                <details className="rounded-xl border border-line bg-inset p-3" data-testid="advanced-wake-details">
                  <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                    Wake word &amp; push-to-talk
                  </summary>
                  <div className="mt-3">
                    <VoiceActivationSettings
                      snapshot={wakeSnapshot}
                      isDesktop={isDesktop}
                      onUpdateSettings={(patch) => onWakeSettingsChange?.(patch)}
                      onStopCompletely={() => onWakeStopCompletely?.()}
                      onResetTestCount={() => onWakeResetTestCount?.()}
                    />
                  </div>
                </details>
              )}

              <details className="rounded-xl border border-line bg-inset p-3" data-testid="advanced-ai-providers-details">
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                  AI Providers, OpenRouter, Meta Muse &amp; Local Model Manager
                </summary>
                <div className="mt-3">
                  <AiEngineSettingsPanel
                    isDesktop={isDesktop}
                    isLive={isLive}
                    disabled={disabled}
                    config={config}
                    activeEngine={activeEngine}
                    onlineFirst={onlineFirst}
                    localModelStatus={localModelStatus}
                    offlineVoiceReady={offlineVoiceReady}
                    onChangeConfig={onChange}
                    showAdvancedProviders={true}
                    secretStatus={secretStatus}
                  />
                </div>
              </details>

              <details className="rounded-xl border border-line bg-inset p-3" data-testid="advanced-capabilities-details">
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                  Windows capability matrix
                </summary>
                <div className="mt-3">
                  <SystemControlsPanel isDesktop={isDesktop} />
                </div>
              </details>

              <details className="rounded-xl border border-line bg-inset p-3" data-testid="advanced-mcp-details">
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                  Model Context Protocol (MCP) &amp; Memory Server
                </summary>
                <div className="mt-3">
                  <McpSettingsSection isDesktop={isDesktop} />
                </div>
              </details>

              <details
                className="rounded-xl border border-line bg-inset p-3"
                data-testid="advanced-character-calibration"
                open={Boolean(previewCharacterState)}
              >
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink">
                  Character state calibration &amp; preview
                </summary>
                <div className="mt-3 space-y-2 text-xs">
                  <p className="text-soft">
                    Preview character expressions and poses without changing live conversation state.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['IDLE', 'Idle'],
                        ['LISTENING', 'Listening'],
                        ['SPEAKING', 'Speaking'],
                        ['THINKING', 'Thinking'],
                        ['HAPPY', 'Happy'],
                        ['CONCERNED', 'Concerned'],
                        ['SURPRISED', 'Surprised'],
                        ['GREETING', 'Greeting'],
                        ['EXPLAINING', 'Explaining'],
                        ['QUIET', 'Quiet'],
                      ] as Array<[CharacterLifecycleState, string]>
                    ).map(([st, label]) => (
                      <button
                        key={st}
                        type="button"
                        data-testid={`preview-state-${st.toLowerCase()}`}
                        aria-pressed={previewCharacterState === st}
                        onClick={() =>
                          onPreviewCharacterState?.(previewCharacterState === st ? null : st)
                        }
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                          previewCharacterState === st
                            ? 'border-accent bg-action/30 text-ink'
                            : 'border-line bg-surface text-soft hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </details>
            </div>
          )}

          {activeSection === 'skills' && (
            <SkillsSettingsPanel onTryExample={onTrySkillExample} />
          )}

          {activeSection === 'tasks' && (
            <RoutinesPanel
              templates={routineTemplates}
              activePlan={activeTaskPlan}
              activeResult={activeTaskResult}
              isRunning={taskRunning}
              pcControlEnabled={pcControlEnabled}
              hasAuthorizedFolder={Boolean(fileScopeState?.rootHandle)}
              onUpdateTemplates={onUpdateRoutineTemplates}
              onResetTemplates={onResetRoutineTemplates}
              onPreviewRoutine={onPreviewRoutine}
              onRunRoutine={onRunRoutine}
              onCancelTask={onCancelTask}
              onDismissPreview={onDismissTaskPreview}
            />
          )}

          {activeSection === 'files' && fileScopeService && fileScopeState && (
            <FilesToolsPanel
              isDesktop={isDesktop}
              service={fileScopeService}
              scopeState={fileScopeState}
              defaultExpanded={true}
            />
          )}

          {activeSection === 'browser' && (
            <BrowserResearchPanel
              isDesktop={isDesktop}
              screenStatus={screenStatus}
              screenLabel={screenLabel}
              hasAuthorizedFolder={Boolean(fileScopeState?.rootHandle)}
              browserService={browserService}
              browserState={browserState}
              onStopScreenShare={onStopScreenShare}
              onEmergencyStop={onEmergencyStop}
            />
          )}
        </div>
      </div>
    </section>
  );
}

// Keep unused reference check happy if callers import defaults from Settings
export { DEFAULT_CHARACTER_SETTINGS };
