import { Icon } from './Icon';

interface WindowTitleBarProps {
  toolbar?: React.ReactNode;
  connected: boolean;
  liveCall?: boolean;
  engine?: 'local' | 'gemini' | 'openrouter' | 'meta' | 'omniroute' | 'freellmapi' | 'gateway' | null;
  agentOnline?: boolean;
  isMaximized: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onEnterFloating: () => void;
}

export function WindowTitleBar({
  toolbar,
  connected,
  liveCall = false,
  engine,
  agentOnline = false,
  isMaximized,
  onMinimize,
  onToggleMaximize,
  onClose,
  onEnterFloating,
}: WindowTitleBarProps) {
  const badgeText = engine === 'local' && liveCall ? 'Local session'
    : engine === 'openrouter' && liveCall ? 'OpenRouter'
    : engine && !['gemini', 'local'].includes(engine) && liveCall ? engine
    : liveCall
      ? agentOnline
        ? 'Live · Agent ready'
        : 'Live · Voice only'
      : agentOnline
        ? 'Agent ready'
        : connected
          ? 'Connected'
          : 'Offline';
  const badgeTone = engine === 'local' ? 'agent' : liveCall ? 'live' : agentOnline ? 'agent' : connected ? 'live' : 'offline';

  return (
    <header
      className="desktop-titlebar"
      data-testid="desktop-titlebar"
      aria-label="Window controls"
    >
      <div className="desktop-titlebar-drag">
        <img width="34" height="34" src="/naina-twilight.svg" alt="" />
        <span className="desktop-titlebar-title">Naina <em>AI</em></span>
        <span
          className="tn-connected"
          data-testid="titlebar-connection-badge"
          data-online={connected || agentOnline || liveCall}
          data-state={badgeTone}
          title={
            engine === 'local' && liveCall ? 'Local session · Cloud not connected' : liveCall
              ? agentOnline
                ? 'Gemini Live call active · Local PC agent online'
                : 'Gemini Live call active · Local PC agent offline'
              : agentOnline
                ? 'Local PC agent ready · No active Gemini call'
                : 'No active Gemini call · Local PC agent offline'
          }
        >
          {badgeText}
        </span>
      </div>
      <div className="desktop-titlebar-actions">
        <button
          type="button"
          className="win-btn win-btn-float"
          data-testid="titlebar-float-btn"
          aria-label="Companion mode"
          title="Switch to floating companion mode"
          onClick={onEnterFloating}
        >
          <Icon name="sparkle" size={14} />
          <span>Companion</span>
        </button>
        {toolbar}
        <button
          type="button"
          className="win-btn"
          data-testid="titlebar-minimize-btn"
          aria-label="Minimize window"
          title="Minimize"
          onClick={onMinimize}
        >
          <Icon name="minimize" size={13} />
        </button>
        <button
          type="button"
          className="win-btn"
          data-testid="titlebar-maximize-btn"
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
          title={isMaximized ? 'Restore' : 'Maximize'}
          onClick={onToggleMaximize}
        >
          <Icon name={isMaximized ? 'restore' : 'maximize'} size={12} />
        </button>
        <button
          type="button"
          className="win-btn win-btn-close"
          data-testid="titlebar-close-btn"
          aria-label="Close window"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" size={13} />
        </button>
      </div>
    </header>
  );
}
