import { Icon } from './Icon';
import type {
  AgentStatus as AgentStatusType,
  ContextSyncState,
  HotkeyStatus,
  PcControlDiagnosticResult,
  PcControlSyncStatus,
  PcPermissionMode,
  SilentRetryCandidate,
} from '../types';

interface PCControlSettingsProps {
  isDesktop?: boolean;
  isLive: boolean;
  pcControlEnabled: boolean;
  emergencyStopLatched?: boolean;
  pcControlSyncStatus: PcControlSyncStatus;
  permissionMode: PcPermissionMode;
  backendModeSynced: boolean;
  contextSyncState: ContextSyncState | null;
  silentRetryCandidate: SilentRetryCandidate | null;
  pcControlDiagnostic: PcControlDiagnosticResult | null;
  pcControlDiagnosticBusy: boolean;
  quickControlsEnabled: boolean;
  askBeforeOpeningApps: boolean;
  agentStatus: AgentStatusType;
  agentMessage: string;
  approvedLocations: Record<string, string>;
  hotkeyStatus: HotkeyStatus | null;
  toolStatusMessage: string | null;
  onTogglePcControl: (enabled: boolean) => void;
  onToggleQuickControls: (enabled: boolean) => void;
  onToggleAskBeforeOpenApps: (ask: boolean) => void;
  onOpenPcSettings?: () => void;
  onEmergencyStop: () => void;
  onResumeControls?: () => void;
  onRunDiagnostic: () => void;
  onTestNotepad: () => void;
  onRetrySilentOpenApp: (appName: string, turnId: number) => void;
}

const SYNC_STATUS_LABEL: Record<PcControlSyncStatus, string> = {
  disabled: 'Disabled',
  enabling: 'Enabling...',
  enabled: 'Enabled & confirmed',
  agent_unavailable: 'Agent unavailable',
  connection_lost: 'Connection lost',
};

export function PCControlSettings({
  isDesktop = false,
  isLive,
  pcControlEnabled,
  emergencyStopLatched = false,
  pcControlSyncStatus,
  permissionMode,
  backendModeSynced,
  silentRetryCandidate,
  pcControlDiagnosticBusy,
  agentStatus,
  hotkeyStatus,
  toolStatusMessage,
  onTogglePcControl,
  onOpenPcSettings,
  onEmergencyStop,
  onResumeControls,
  onRetrySilentOpenApp,
}: PCControlSettingsProps) {
  const modeSummary =
    permissionMode === 'smart'
      ? 'Smart mode · Everyday actions direct'
      : permissionMode === 'ask'
        ? 'Ask every time'
        : 'Custom mode (see Settings → Advanced)';

  const desktopBadge =
    emergencyStopLatched
      ? 'Controls paused'
      : !pcControlEnabled
        ? 'Controls paused'
        : agentStatus === 'online'
          ? 'PC Ready'
          : agentStatus === 'starting'
            ? 'Connecting'
            : 'Agent unavailable';

  return (
    <section aria-label="Windows PC control">
      <div className="option">
        <span className="tile pc"><Icon name="pc" /></span>
        <div className="option-text">
          <button
            type="button"
            className="rules-button"
            aria-label="PC Control settings"
            title="Open PC Control settings"
            onClick={() => onOpenPcSettings?.()}
          >
            {isDesktop ? 'Desktop Control' : 'PC Control'} <Icon name="down" size={15} />
          </button>
          <small data-testid="pc-control-sync-status">
            {isDesktop
              ? `${desktopBadge} · ${modeSummary}`
              : pcControlSyncStatus === 'enabling' ||
                  pcControlSyncStatus === 'connection_lost' ||
                  pcControlSyncStatus === 'agent_unavailable'
                ? SYNC_STATUS_LABEL[pcControlSyncStatus]
                : pcControlEnabled
                  ? `Enabled${backendModeSynced ? ' & synced' : ''} · ${modeSummary}`
                  : isLive
                    ? `Disabled · ${modeSummary}`
                    : 'Disabled · Control Windows by voice'}
          </small>
        </div>
        {isDesktop ? (
          <div className="flex items-center gap-1.5">
            <span
              data-testid="desktop-pc-status-pill"
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                desktopBadge === 'PC Ready'
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                  : desktopBadge === 'Controls paused'
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-line bg-inset text-soft'
              }`}
            >
              {desktopBadge}
            </span>
            {desktopBadge === 'Controls paused' && onResumeControls && (
              <button
                type="button"
                data-testid="resume-pc-controls-btn"
                onClick={onResumeControls}
                className="rounded border border-accent bg-action px-2 py-0.5 text-[10px] font-semibold text-white"
              >
                Resume
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            role="switch"
            aria-label="Toggle PC Control"
            className="switch"
            aria-checked={pcControlEnabled}
            data-testid="pc-control-toggle"
            disabled={(!isLive && !pcControlEnabled) || pcControlSyncStatus === 'enabling'}
            onClick={() => onTogglePcControl(!pcControlEnabled)}
          />
        )}
      </div>

      {pcControlEnabled && (
        <div className="pc-notice">
          <p className="text-xs text-soft">
            {permissionMode === 'smart'
              ? 'Open/close clean windows, Settings shortcuts, volume, brightness & media run directly. Sensitive actions still ask.'
              : permissionMode === 'ask'
                ? 'Every Windows action asks for Allow once confirmation.'
                : 'Custom legacy rules active. Adjust in Settings → PC Control or Advanced.'}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenPcSettings && (
              <button
                type="button"
                data-testid="open-pc-mode-settings-btn"
                onClick={onOpenPcSettings}
                className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-raised"
              >
                Mode settings
              </button>
            )}
            <button
              type="button"
              className="danger"
              data-testid="emergency-stop-button"
              onClick={onEmergencyStop}
            >
              Emergency stop
            </button>
          </div>
          <small className="text-[10px] text-soft">
            Hotkey: {hotkeyStatus?.combo || 'Ctrl+Alt+Shift+X'}
          </small>
        </div>
      )}

      {toolStatusMessage && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs font-medium text-soft" data-testid="tool-status-message">
            {toolStatusMessage}
          </p>
          {silentRetryCandidate && pcControlEnabled && (
            <button
              type="button"
              data-testid="retry-open-app-button"
              disabled={pcControlDiagnosticBusy}
              onClick={() =>
                onRetrySilentOpenApp(silentRetryCandidate.app, silentRetryCandidate.turnId)
              }
              className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-raised disabled:opacity-60"
            >
              {`Retry ${silentRetryCandidate.app}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
