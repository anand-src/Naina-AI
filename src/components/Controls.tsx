import { Icon } from './Icon';
import type { SessionStatus } from '../types';

interface ControlsProps {
  shortcuts?: React.ReactNode;
  status: SessionStatus;
  muted: boolean;
  outputMuted?: boolean;
  quietModeActive?: boolean;
  pushToTalkEnabled?: boolean;
  pushToTalkActive?: boolean;
  onStart: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleOutputMute?: () => void;
  onToggleQuietMode?: () => void;
  onStartMicTest: () => void;
  onStopMicTest: () => void;
  onPushToTalkStart?: () => void;
  onPushToTalkEnd?: () => void;
}

export function Controls({
  shortcuts, status,
  muted,
  outputMuted = false,
  quietModeActive = false,
  pushToTalkEnabled = false,
  pushToTalkActive = false,
  onStart,
  onEnd,
  onToggleMute,
  onToggleOutputMute,
  onToggleQuietMode,
  onStartMicTest,
  onStopMicTest,
  onPushToTalkStart,
  onPushToTalkEnd,
}: ControlsProps) {
  const isIdle = status === 'disconnected' || status === 'error';
  const isConnecting = status === 'connecting';
  const isMicTesting = status === 'mic_testing';
  const isLive = status === 'listening' || status === 'speaking';

  return (
    <div className="call-buttons">
      {isIdle && (
        <>
          <button className="primary" type="button" onClick={onStart}>
            <Icon name="mic" size={22} />Start conversation
          </button>
          {pushToTalkEnabled && (
            <button
              type="button"
              data-testid="push-to-talk-btn"
              aria-pressed={pushToTalkActive}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                onPushToTalkStart?.();
              }}
              onPointerUp={() => onPushToTalkEnd?.()}
              onPointerCancel={() => onPushToTalkEnd?.()}
              onLostPointerCapture={() => onPushToTalkEnd?.()}
              onBlur={() => {
                if (pushToTalkActive) onPushToTalkEnd?.();
              }}
            >
              <Icon name="mic" size={18} />
              {pushToTalkActive ? 'Release to stop' : 'Hold to talk'}
            </button>
          )}
          <button type="button" className="tn-mic" title="Test mic" aria-label="Test mic" onClick={onStartMicTest}>
            <Icon name="mic"/><span className="sr-only">Test mic</span>
          </button>
        </>
      )}
      {isIdle && shortcuts}
      {pushToTalkActive && !isIdle && (
        <button
          type="button"
          data-testid="push-to-talk-btn"
          aria-pressed={true}
          onPointerUp={() => onPushToTalkEnd?.()}
          onPointerCancel={() => onPushToTalkEnd?.()}
          onLostPointerCapture={() => onPushToTalkEnd?.()}
          onBlur={() => onPushToTalkEnd?.()}
        >
          <Icon name="stop" size={18} />
          Release to stop
        </button>
      )}
      {isConnecting && !pushToTalkActive && <button type="button" onClick={onEnd}>Cancel</button>}
      {isMicTesting && (
        <button type="button" onClick={onStopMicTest}><Icon name="stop"/>Stop</button>
      )}
      {isLive && !pushToTalkActive && (
        <>
          <button type="button" title={muted ? 'Unmute mic' : 'Mute mic'} aria-pressed={muted} onClick={onToggleMute}>
            <Icon name={muted ? 'mute' : 'mic'}/>{muted ? 'Unmute mic' : 'Mute mic'}
          </button>
          {onToggleOutputMute && (
            <button
              type="button"
              data-testid="controls-output-mute-toggle"
              title={outputMuted ? 'Unmute speaker' : 'Mute speaker'} aria-pressed={outputMuted}
              onClick={onToggleOutputMute}
            >
              <Icon name="speaker"/>{outputMuted ? 'Unmute speaker' : 'Mute speaker'}
            </button>
          )}
          {onToggleQuietMode && (
            <button
              type="button"
              data-testid="controls-quiet-toggle"
              aria-pressed={quietModeActive}
              onClick={onToggleQuietMode}
            >
              {quietModeActive ? 'Resume voice' : 'Quiet mode'}
            </button>
          )}
          <button className="danger" type="button" onClick={onEnd}><Icon name="phone"/>End</button>
        </>
      )}
    </div>
  );
}
