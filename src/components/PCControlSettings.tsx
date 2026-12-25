import { Icon } from './Icon';
import { useState } from 'react';
import type {
  AgentStatus as AgentStatusType,
  ContextSyncState,
  HotkeyStatus,
  PcControlDiagnosticResult,
  PcControlSyncStatus,
  SilentRetryCandidate,
} from '../types';

interface PCControlSettingsProps {
  isLive: boolean;
  pcControlEnabled: boolean;
  pcControlSyncStatus: PcControlSyncStatus;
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
  onEmergencyStop: () => void;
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
  isLive,
  pcControlEnabled,
  pcControlSyncStatus,
  contextSyncState,
  silentRetryCandidate,
  pcControlDiagnostic,
  pcControlDiagnosticBusy,
  quickControlsEnabled,
  askBeforeOpeningApps,
  agentStatus,
  agentMessage,
  approvedLocations,
  hotkeyStatus,
  toolStatusMessage,
  onTogglePcControl,
  onToggleQuickControls,
  onToggleAskBeforeOpenApps,
  onEmergencyStop,
  onRunDiagnostic,
  onTestNotepad,
  onRetrySilentOpenApp,
}: PCControlSettingsProps) {
  const [showBoundaries, setShowBoundaries] = useState(false);

  return (
    <section aria-label="Windows PC control">
      <div className="option">
        <span className="tile pc"><Icon name="pc"/></span>
        <div className="option-text">
          <button type="button" className="rules-button" aria-label="PC Control settings"
            title="PC Control settings" onClick={() => setShowBoundaries(prev => !prev)}
            aria-expanded={showBoundaries}>
            PC Control <Icon name="down" size={15}/>
          </button>
          <small data-testid="pc-control-sync-status">
            {pcControlSyncStatus === 'enabling' || pcControlSyncStatus === 'connection_lost' || pcControlSyncStatus === 'agent_unavailable'
              ? SYNC_STATUS_LABEL[pcControlSyncStatus]
              : pcControlEnabled
                ? askBeforeOpeningApps
                  ? 'Enabled & confirmed · Ask before every action'
                  : 'Enabled & confirmed · Approved apps open directly'
                : isLive
                  ? 'Disabled · Allow voice commands on Windows'
                  : 'Disabled · Control Windows by voice'}
          </small>
        </div>
        <button type="button" role="switch" aria-label="Toggle PC Control"
          className="switch" aria-checked={pcControlEnabled} data-testid="pc-control-toggle"
          disabled={(!isLive && !pcControlEnabled) || pcControlSyncStatus === 'enabling'}
          onClick={() => onTogglePcControl(!pcControlEnabled)} />
      </div>
      {pcControlEnabled && <div className="pc-notice">
        <div className="flex w-full items-center justify-between gap-2 text-xs">
          <div>
            <strong className="text-ink">Quick controls</strong>
            <span className="block text-[11px] text-soft">
              Volume, brightness, battery & media controls
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Toggle Quick controls"
            data-testid="quick-controls-toggle"
            aria-checked={quickControlsEnabled}
            className="switch"
            onClick={() => onToggleQuickControls(!quickControlsEnabled)}
          />
        </div>
        <p>{quickControlsEnabled
          ? (askBeforeOpeningApps
              ? 'Volume, brightness & media run directly. App launches & sensitive actions ask first.'
              : 'Approved apps, volume, brightness & media run directly. Restart/shutdown, files & UI actions confirm.')
          : 'Confirmations required for routine volume, brightness & media controls.'}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="test-pc-control-button"
            disabled={pcControlDiagnosticBusy}
            onClick={onRunDiagnostic}
            className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-raised disabled:opacity-60"
          >
            Test PC Control
          </button>
          <button
            type="button"
            data-testid="test-notepad-button"
            disabled={pcControlDiagnosticBusy}
            onClick={onTestNotepad}
            className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-raised disabled:opacity-60"
          >
            Test Notepad
          </button>
          <button type="button" className="danger" data-testid="emergency-stop-button"
            onClick={onEmergencyStop}>Emergency stop</button>
        </div>
      </div>}
      {pcControlDiagnostic && (
        <p
          data-testid="pc-control-diagnostic-result"
          className={`mt-2 text-xs font-medium ${pcControlDiagnostic.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}
        >
          {pcControlDiagnostic.summary}
          {` (WS:${pcControlDiagnostic.checks.websocket || 'n_a'} · PC:${pcControlDiagnostic.checks.pcControl || 'n_a'} · Agent:${pcControlDiagnostic.checks.agent || 'n_a'} · Target:${pcControlDiagnostic.checks.appLauncherTarget || 'n_a'})`}
        </p>
      )}
      {showBoundaries && agentStatus !== 'online' && <small>{agentMessage}</small>}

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
              onClick={() => onRetrySilentOpenApp(silentRetryCandidate.app, silentRetryCandidate.turnId)}
              className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-raised disabled:opacity-60"
            >
              {`Retry ${silentRetryCandidate.app}`}
            </button>
          )}
        </div>
      )}

      {showBoundaries && (
        <div
          data-testid="pc-control-details"
          className="mt-3 space-y-2.5 rounded-xl border border-line bg-inset p-3 text-xs text-ink"
        >
          <label className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
            <div>
              <span className="font-semibold text-ink">
                Ask before opening applications
              </span>
              <p className="text-xs text-soft">
                Default OFF. When OFF, direct voice requests open allowlisted apps immediately.
              </p>
            </div>
            <input
              type="checkbox"
              data-testid="ask-before-open-toggle"
              checked={askBeforeOpeningApps}
              onChange={(e) => onToggleAskBeforeOpenApps(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="test-pc-control-details-button"
              disabled={!isLive || pcControlDiagnosticBusy}
              onClick={onRunDiagnostic}
              className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-raised disabled:opacity-50"
            >
              Test PC Control
            </button>
            <button
              type="button"
              data-testid="test-notepad-details-button"
              disabled={!isLive || !pcControlEnabled || pcControlDiagnosticBusy}
              onClick={onTestNotepad}
              className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-raised disabled:opacity-50"
            >
              Test Notepad
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              <strong>Power actions:</strong> Always confirm (Restart & Shutdown)
            </span>
            <span>
              <strong>Emergency stop:</strong>{' '}
              {hotkeyStatus?.registered
                ? `${hotkeyStatus.combo} (active)`
                : hotkeyStatus?.reason || 'Ctrl+Alt+Shift+X'}
            </span>
          </div>
          {contextSyncState && (
            <p className="text-xs text-soft" data-testid="context-sync-status">
              <strong>Model Context Sync:</strong>{' '}
              {contextSyncState.status === 'sent_unconfirmed'
                ? 'Sent (unconfirmed by live provider)'
                : contextSyncState.status === 'failed'
                  ? `Failed (${contextSyncState.reasonCode})`
                  : contextSyncState.status === 'unsupported'
                    ? `Unsupported (${contextSyncState.reasonCode})`
                    : 'Idle'}
            </p>
          )}

          <ul className="list-disc space-y-0.5 pl-4">
            <li>
              <strong>Approved Apps (Direct Launch):</strong> Chrome, Edge, Notepad, Calculator,
              File Explorer, VS Code, Antigravity, Windows Settings, Paint.
            </li>
            <li>
              <strong>UI Automation:</strong> Bounded clicks, Unicode typing, scrolling (1–5 steps),
              and harmless navigation shortcuts inside the user-selected window only.
            </li>
            <li className="[overflow-wrap:anywhere]">
              <strong>Files:</strong> Create/list only (no overwrites, no deletion, no executables) in{' '}
              {Object.keys(approvedLocations).length > 0
                ? Object.entries(approvedLocations)
                    .map(([k, v]) => `${k} (${v})`)
                    .join(', ')
                : 'Desktop, Documents, Downloads, Naina Workspace'}
              .
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}
