import { Icon } from './Icon';
import type {
  NainaError,
  ScreenQualityPreset,
  ScreenShareConfig,
  ScreenShareStats,
  ScreenShareStatus,
} from '../types';

interface ScreenShareControlsProps {
  isLive: boolean;
  screenStatus: ScreenShareStatus;
  screenLabel: string | null;
  screenError: NainaError | null;
  screenStats: ScreenShareStats;
  screenConfig: ScreenShareConfig;
  onStartShare: () => void;
  onStopShare: () => void;
  onPauseShare: () => void;
  onResumeShare: () => void;
  onChangeSource: () => void;
  onTogglePreview: () => void;
  onUpdateScreenConfig: (next: Partial<ScreenShareConfig>) => void;
}

const SCREEN_STATUS_TEXT: Record<ScreenShareStatus, string> = {
  off: 'Screen sharing OFF',
  requesting: 'Requesting permission…',
  active: 'Screen sharing active',
  paused: 'Screen sharing paused',
  stopped: 'Screen sharing stopped',
  denied: 'Permission denied',
  error: 'Screen capture error',
};

export function ScreenShareControls({
  isLive,
  screenStatus,
  screenLabel,
  screenError,
  screenStats,
  screenConfig,
  onStartShare,
  onStopShare,
  onPauseShare,
  onResumeShare,
  onChangeSource,
  onTogglePreview,
  onUpdateScreenConfig,
}: ScreenShareControlsProps) {
  const isActive = screenStatus === 'active';
  const isPaused = screenStatus === 'paused';
  const isSharing = isActive || isPaused;
  const isRequesting = screenStatus === 'requesting';

  return (
    <section aria-label="Screen sharing controls">
      <div className="option">
        <span className="tile share"><Icon name="share"/></span>
        <div className="option-text">Screen sharing
          <small data-testid="screen-status-text">
            {!isLive && screenStatus === 'off' ? 'Available during a call' : SCREEN_STATUS_TEXT[screenStatus]}
          </small>
        </div>
        {!isSharing && (
          <button type="button" aria-label="Start Screen Share" disabled={!isLive || isRequesting}
            onClick={onStartShare} className="share-btn">Share</button>
        )}
      </div>
      {isSharing && (
        <div className="flex flex-wrap items-center gap-2 pb-2">
          {screenLabel && <small className="w-full">{screenLabel}</small>}
          {isActive ? (
            <button
              type="button"
              onClick={onPauseShare}
              className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-raised"
            >
              Pause Share
            </button>
          ) : (
            <button
              type="button"
              onClick={onResumeShare}
              className="inline-flex min-h-9 items-center rounded-full border border-accent bg-raised px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-raised"
            >
              Resume Share
            </button>
          )}

          <button
            type="button"
            onClick={onChangeSource}
            className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-raised"
          >
            Change Screen Source
          </button>

          <button
            type="button"
            onClick={onTogglePreview}
            aria-pressed={screenConfig.showPreview}
            className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-raised"
          >
            {screenConfig.showPreview ? 'Hide Preview' : 'Screen Preview'}
          </button>

          <button
            type="button"
            onClick={onStopShare}
            className="inline-flex min-h-9 items-center rounded-full bg-[#9e2a2b] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#7f2021]"
          >
            Stop Screen Share
          </button>
        </div>
      )}

      {isSharing && (
        <div
          role="status"
          data-testid="screen-privacy-indicator"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-950 px-3 py-2 text-xs text-ink"
        >
          <span>
            {isActive
              ? 'Privacy notice: Live screen frames are sent to Google Gemini (not saved to disk).'
              : 'Sharing paused: Zero frames are currently being sent.'}
          </span>
          <div className="flex items-center gap-3 font-medium text-soft">
            <label className="flex items-center gap-1.5">
              <span>Detail:</span>
              <select
                aria-label="Screen quality preset"
                value={screenConfig.qualityPreset}
                onChange={(e) =>
                  onUpdateScreenConfig({
                    qualityPreset: e.target.value as ScreenQualityPreset,
                  })
                }
                className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs text-ink"
              >
                <option value="standard">Standard (960px)</option>
                <option value="high_detail">High detail (1440px)</option>
              </select>
            </label>
            <span data-testid="screen-frame-counts">
              Sent: {screenStats.framesSent} · Skipped: {screenStats.framesSkippedDuplicate}
            </span>
          </div>
        </div>
      )}

      {screenStatus === 'stopped' && (
        <p className="mt-2 text-xs text-soft" data-testid="screen-stopped-note">
          Screen sharing stopped. Zero new frames are sent, though earlier frames stay in this
          active session context until you end the conversation.
        </p>
      )}

      {screenError && (
        <div
          role="alert"
          data-testid="screen-error-banner"
          className="mt-2.5 rounded-xl border border-[#e29d9e] bg-[#fff5f5] px-3 py-2 text-xs text-[#6e1a1b]"
        >
          <p className="font-semibold">{screenError.title}</p>
          <p className="mt-0.5">{screenError.message}</p>
          <p className="mt-0.5 font-medium">{screenError.action}</p>
        </div>
      )}
    </section>
  );
}
