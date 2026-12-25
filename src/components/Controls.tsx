import { Icon } from './Icon';
import type { SessionStatus } from '../types';

interface ControlsProps {
  status: SessionStatus;
  muted: boolean;
  quietModeActive?: boolean;
  onStart: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleQuietMode?: () => void;
  onStartMicTest: () => void;
  onStopMicTest: () => void;
}

export function Controls({
  status,
  muted,
  quietModeActive = false,
  onStart,
  onEnd,
  onToggleMute,
  onToggleQuietMode,
  onStartMicTest,
  onStopMicTest,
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
          <button type="button" onClick={onStartMicTest}>
            <Icon name="wave"/>Test mic
          </button>
        </>
      )}
      {isConnecting && <button type="button" onClick={onEnd}>Cancel</button>}
      {isMicTesting && (
        <button type="button" onClick={onStopMicTest}><Icon name="stop"/>Stop</button>
      )}
      {isLive && (
        <>
          <button type="button" aria-pressed={muted} onClick={onToggleMute}>
            <Icon name={muted ? 'mute' : 'mic'}/>{muted ? 'Unmute' : 'Mute'}
          </button>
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
