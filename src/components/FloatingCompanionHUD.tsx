import { useState } from 'react';
import type { FloatingCorner, FloatingSizePreset, FloatingStateSnapshot } from '../../electron/types';
import type { FloatingPresentationStyle } from '../companion/characterTypes';
import type { NainaState } from '../types';
import { Icon } from './Icon';

interface FloatingCompanionHUDProps {
  state: NainaState;
  floatingState: FloatingStateSnapshot;
  floatingStyle?: FloatingPresentationStyle;
  wakeListening: boolean;
  captionsEnabled: boolean;
  privateSession: boolean;
  speechBubbleText: string | null;
  onHoverInteractiveChange: (interactive: boolean) => void;
  onReturnFull: () => void;
  onHideFloating: () => void;
  onToggleMute: () => void;
  onToggleQuiet: () => void;
  onStartCall: () => void;
  onEndCall: () => void;
  onStopSharing: () => void;
  onEmergencyStop: () => void;
  onCancelTask?: () => void;
  onSnapCorner: (corner: FloatingCorner) => void;
  onSetSizePreset: (size: FloatingSizePreset) => void;
  onSetFloatingStyle?: (style: FloatingPresentationStyle) => void;
  onUpdateOptions: (patch: Partial<FloatingStateSnapshot>) => void;
}

const CORNERS: Array<{ id: FloatingCorner; label: string }> = [
  { id: 'top-left', label: 'TL' },
  { id: 'top-right', label: 'TR' },
  { id: 'bottom-left', label: 'BL' },
  { id: 'bottom-right', label: 'BR' },
];

const SIZES: Array<{ id: FloatingSizePreset; label: string }> = [
  { id: 'small', label: 'S' },
  { id: 'medium', label: 'M' },
  { id: 'large', label: 'L' },
];

export function FloatingCompanionHUD({
  state,
  floatingState,
  floatingStyle = 'compact',
  wakeListening,
  captionsEnabled,
  privateSession,
  speechBubbleText,
  onHoverInteractiveChange,
  onReturnFull,
  onHideFloating,
  onToggleMute,
  onToggleQuiet,
  onStartCall,
  onEndCall,
  onStopSharing,
  onEmergencyStop,
  onCancelTask,
  onSnapCorner,
  onSetSizePreset,
  onSetFloatingStyle,
  onUpdateOptions,
}: FloatingCompanionHUDProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const isLive = state.status === 'listening' || state.status === 'speaking';
  const sharing = state.screenStatus === 'active' || state.screenStatus === 'paused';
  const showBubble =
    Boolean(speechBubbleText) &&
    floatingState.showSpeechBubble &&
    captionsEnabled &&
    !privateSession;

  const statusTone =
    state.status === 'speaking'
      ? 'speaking'
      : state.status === 'listening' && !state.muted
        ? 'listening'
        : state.muted
          ? 'muted'
          : wakeListening
            ? 'wake'
            : 'idle';

  const statusTitle =
    state.status === 'speaking'
      ? 'Speaking'
      : state.status === 'listening' && state.muted
        ? 'Muted'
        : state.status === 'listening'
          ? 'Listening'
          : state.status === 'connecting'
            ? 'Connecting…'
            : wakeListening
              ? 'Wake listening locally'
              : 'Ready';

  return (
    <div
      className="floating-hud"
      data-testid="floating-hud"
      data-floating-opaque={floatingState.opaqueFallback ? 'true' : 'false'}
      data-click-through={floatingState.clickThrough ? 'true' : 'false'}
    >
      {/* Top discoverable drag handle + quick actions */}
      <div
        className="floating-top"
        onMouseEnter={() => onHoverInteractiveChange(true)}
        onMouseLeave={() => {
          if (!menuOpen) onHoverInteractiveChange(false);
        }}
      >
        <div
          className="floating-drag-handle"
          data-testid="floating-drag-handle"
          title="Drag to move · Double-click to snap bottom-right"
          onDoubleClick={() => onSnapCorner('bottom-right')}
        >
          <span className={`floating-dot tone-${statusTone}`} title={statusTitle} />
          <Icon name="grip" size={14} />
          <span className="floating-name">Naina</span>
        </div>

        <div className="floating-top-actions">
          <button
            type="button"
            className={`floating-mini-btn ${floatingState.alwaysOnTop ? 'is-on' : ''}`}
            data-testid="floating-pin-btn"
            aria-label={floatingState.alwaysOnTop ? 'Unpin from top' : 'Pin always on top'}
            title={floatingState.alwaysOnTop ? 'Unpin from top' : 'Pin always on top'}
            aria-pressed={floatingState.alwaysOnTop}
            onClick={() => onUpdateOptions({ alwaysOnTop: !floatingState.alwaysOnTop })}
          >
            <Icon name="pin" size={13} />
          </button>
          <button
            type="button"
            className={`floating-mini-btn ${menuOpen ? 'is-on' : ''}`}
            data-testid="floating-options-btn"
            aria-label="Floating options"
            title="Size, corner & display options"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            <Icon name="settings" size={13} />
          </button>
          <button
            type="button"
            className="floating-mini-btn"
            data-testid="floating-hide-btn"
            aria-label="Hide floating Naina"
            title="Hide floating Naina (call keeps running)"
            onClick={onHideFloating}
          >
            <Icon name="minimize" size={13} />
          </button>
          <button
            type="button"
            className="floating-mini-btn floating-return-btn"
            data-testid="floating-return-btn"
            aria-label="Return to full Naina window"
            title="Return to full window"
            onClick={onReturnFull}
          >
            <Icon name="expand" size={13} />
          </button>
        </div>
      </div>

      {menuOpen && (
        <div
          className="floating-popover"
          data-testid="floating-popover"
          role="dialog"
          aria-label="Floating companion options"
          onMouseEnter={() => onHoverInteractiveChange(true)}
          onMouseLeave={() => onHoverInteractiveChange(false)}
        >
          {onSetFloatingStyle && (
            <div className="floating-pop-row">
              <span>Style</span>
              <div className="floating-chips">
                <button
                  type="button"
                  data-testid="floating-style-compact"
                  className={floatingStyle === 'compact' ? 'is-on' : ''}
                  aria-pressed={floatingStyle === 'compact'}
                  onClick={() => onSetFloatingStyle('compact')}
                >
                  Compact
                </button>
                <button
                  type="button"
                  data-testid="floating-style-fullbody"
                  className={floatingStyle === 'fullbody' ? 'is-on' : ''}
                  aria-pressed={floatingStyle === 'fullbody'}
                  onClick={() => onSetFloatingStyle('fullbody')}
                >
                  Full body
                </button>
              </div>
            </div>
          )}

          <div className="floating-pop-row">
            <span>Size</span>
            <div className="floating-chips">
              {SIZES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`floating-size-${s.id}`}
                  className={floatingState.sizePreset === s.id ? 'is-on' : ''}
                  aria-pressed={floatingState.sizePreset === s.id}
                  onClick={() => onSetSizePreset(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="floating-pop-row">
            <span>Corner</span>
            <div className="floating-chips">
              {CORNERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  data-testid={`floating-corner-${c.id}`}
                  className={floatingState.corner === c.id ? 'is-on' : ''}
                  aria-pressed={floatingState.corner === c.id}
                  onClick={() => onSnapCorner(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <label className="floating-pop-check">
            <span>Compact opaque backdrop</span>
            <input
              type="checkbox"
              data-testid="floating-opaque-toggle"
              checked={floatingState.opaqueFallback}
              onChange={(e) => onUpdateOptions({ opaqueFallback: e.target.checked })}
            />
          </label>
          <label className="floating-pop-check">
            <span>Speech bubbles</span>
            <input
              type="checkbox"
              data-testid="floating-bubble-toggle"
              checked={floatingState.showSpeechBubble}
              onChange={(e) => onUpdateOptions({ showSpeechBubble: e.target.checked })}
            />
          </label>
          <label className="floating-pop-check">
            <span>Click-through (Tray escapes)</span>
            <input
              type="checkbox"
              data-testid="floating-clickthrough-toggle"
              checked={floatingState.clickThrough}
              onChange={(e) => onUpdateOptions({ clickThrough: e.target.checked })}
            />
          </label>
          <label className="floating-pop-check">
            <span>Hide on full-screen apps</span>
            <input
              type="checkbox"
              data-testid="floating-hide-fullscreen-toggle"
              checked={floatingState.hideOnFullscreen}
              onChange={(e) => onUpdateOptions({ hideOnFullscreen: e.target.checked })}
            />
          </label>
        </div>
      )}

      {/* Optional short speech bubble (respects captions & Private session) */}
      {showBubble && (
        <div
          className="floating-bubble"
          role="status"
          aria-live="polite"
          data-testid="floating-speech-bubble"
        >
          {speechBubbleText}
        </div>
      )}

      {!showBubble && state.skillResults.length > 0 && (
        <div
          className="floating-bubble"
          data-testid="floating-skill-summary"
          onMouseEnter={() => onHoverInteractiveChange(true)}
          onMouseLeave={() => { if (!menuOpen) onHoverInteractiveChange(false); }}
        >
          <span>{state.skillResults[0].summary.slice(0, 110)}</span>
          <button
            type="button"
            data-testid="floating-skill-expand-btn"
            onClick={onReturnFull}
            className="ml-2 underline"
          >
            Expand
          </button>
        </div>
      )}

      {/* Compact safety + live controls */}
      <div
        className="floating-bottom"
        onMouseEnter={() => onHoverInteractiveChange(true)}
        onMouseLeave={() => {
          if (!menuOpen) onHoverInteractiveChange(false);
        }}
      >
        {(sharing || state.pcControlEnabled || state.taskSteps.some((s) => s.status === 'in_progress')) && (
          <div className="floating-safety-row">
            {state.taskSteps.some((s) => s.status === 'in_progress') && onCancelTask && (
              <button
                type="button"
                className="floating-safety-share"
                data-testid="floating-cancel-task"
                onClick={onCancelTask}
              >
                Cancel task
              </button>
            )}
            {sharing && (
              <button
                type="button"
                className="floating-safety-share"
                data-testid="floating-stop-sharing"
                onClick={onStopSharing}
              >
                Stop sharing
              </button>
            )}
            {state.pcControlEnabled && (
              <button
                type="button"
                className="floating-safety-stop"
                data-testid="floating-emergency-stop"
                onClick={onEmergencyStop}
              >
                Emergency stop
              </button>
            )}
          </div>
        )}

        <div className="floating-controls">
          {!isLive && state.status !== 'connecting' ? (
            <button
              type="button"
              className="floating-ctrl-btn primary"
              data-testid="floating-start-btn"
              aria-label="Start conversation"
              title="Start conversation"
              onClick={onStartCall}
            >
              <Icon name="mic" size={15} />
              <span>Talk</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className={`floating-ctrl-btn ${state.muted ? 'is-muted' : ''}`}
                data-testid="floating-mute-btn"
                aria-label={state.muted ? 'Unmute microphone' : 'Mute microphone'}
                title={state.muted ? 'Unmute' : 'Mute'}
                aria-pressed={state.muted}
                onClick={onToggleMute}
              >
                <Icon name={state.muted ? 'mute' : 'mic'} size={15} />
              </button>
              <button
                type="button"
                className={`floating-ctrl-btn ${state.quietModeActive ? 'is-quiet' : ''}`}
                data-testid="floating-quiet-btn"
                aria-label={state.quietModeActive ? 'Resume speaking' : 'Quiet mode'}
                title={state.quietModeActive ? 'Resume' : 'Quiet'}
                aria-pressed={state.quietModeActive}
                onClick={onToggleQuiet}
              >
                <span>{state.quietModeActive ? 'Resume' : 'Quiet'}</span>
              </button>
              <button
                type="button"
                className="floating-ctrl-btn danger"
                data-testid="floating-end-btn"
                aria-label="End conversation"
                title="End call"
                onClick={onEndCall}
              >
                <Icon name="phone" size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      {floatingState.clickThrough && (
        <div className="floating-clickthrough-hint" data-testid="floating-clickthrough-badge">
          Click-through ON · Tray to exit
        </div>
      )}
    </div>
  );
}
