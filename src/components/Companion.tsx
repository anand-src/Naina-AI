import { useEffect, useState, type ReactNode } from 'react';
import { CompanionRenderer } from '../companion/CompanionRenderer';
import { DEFAULT_CHARACTER_V2_SETTINGS } from '../companion/characterSettings';
import type {
  CharacterFacialExpression,
  CharacterGesturePose,
  CharacterLifecycleState,
  CharacterStateSnapshot,
  CharacterV2Settings,
} from '../companion/characterTypes';
import type { NainaState } from '../types';
import { VoiceOrb } from './VoiceOrb';
import { Icon } from './Icon';
import { RibbonWaveform } from './RibbonWaveform';
import type { Mouth } from '../motion/speech';

interface CompanionProps {
  readMouth: () => Mouth | undefined;
  state: NainaState;
  subscribeAudioLevels?: (listener: (lv: { micLevel: number; playbackLevel: number }) => void) => () => void;
  stageCaption?: ReactNode;
  needsCloud?: boolean;
  statusText: string;
  displayName: string;
  characterV2Settings?: CharacterV2Settings;
  contextualReaction?: {
    id: number;
    expression: CharacterFacialExpression;
    gesture?: CharacterGesturePose;
    expiresAt: number;
  } | null;
  gestureSignal?: { id: number; name: CharacterGesturePose; replyText?: string } | null;
  previewState?: CharacterLifecycleState | null;
  emergencyStopped?: boolean;
  interrupted?: boolean;
  focused: boolean;
  floatingMode?: boolean;
  paused?: boolean;
  floatingHud?: ReactNode;
  toggleFocus: () => void;
  desktopToolbar?: ReactNode;
  children: ReactNode;
}

/**
 * Next-generation interactive 2D Naina companion stage.
 * - Single active Canvas 2D rendering pipeline with morning/night environments,
 *   natural eye blinking, playback-driven lip sync, facial expressions, and
 *   context-aware hand gestures.
 * - VoiceOrb appears only as an emergency fallback if local character assets fail to load.
 */
export function Companion({
  readMouth,
  state,
  subscribeAudioLevels,
  stageCaption,
  needsCloud = false,
  statusText,
  displayName,
  characterV2Settings = DEFAULT_CHARACTER_V2_SETTINGS,
  contextualReaction = null,
  gestureSignal = null,
  previewState = null,
  emergencyStopped = false,
  interrupted = false,
  focused,
  floatingMode = false,
  paused = false,
  floatingHud,
  toggleFocus,
  desktopToolbar,
  children,
}: CompanionProps) {
  const [animeFailed, setAnimeFailed] = useState(false);
  const [charSnapshot, setCharSnapshot] = useState<CharacterStateSnapshot | null>(null);
  const [liveLevels, setLiveLevels] = useState({
    micLevel: state.micLevel,
    playbackLevel: state.playbackLevel,
  });

  useEffect(() => {
    if (!subscribeAudioLevels) return undefined;
    return subscribeAudioLevels(setLiveLevels);
  }, [subscribeAudioLevels]);

  const { status, muted, outputMuted, screenStatus, quietModeActive } = state;
  const micLevel = subscribeAudioLevels ? liveLevels.micLevel : state.micLevel;
  const playbackLevel = subscribeAudioLevels ? liveLevels.playbackLevel : state.playbackLevel;
  const localPlaybackSpeaking = status === 'disconnected' && playbackLevel > 0.005;
  const speaking = (status === 'speaking' || localPlaybackSpeaking) && !quietModeActive;
  const effectiveSessionStatus = localPlaybackSpeaking ? 'speaking' : status;
  const testing = status === 'mic_testing';
  const listening = (status === 'listening' && !muted) || testing;
  const level = speaking ? playbackLevel : listening ? micLevel : 0;
  const power = Math.min(1, Math.sqrt(Math.max(0, level)) * 1.35);
  const percent = Math.round(power * 100);
  const focusLabel = focused ? 'Show session controls' : 'Focus on Naina';

  const waveMode = speaking ? 'speaking' : listening ? 'listening' : 'idle';
  const showEmergencyOrb = animeFailed;
  const activeStyle = showEmergencyOrb ? 'voiceorb' : 'naina-v2';

  const presenceLabel =
    previewState
      ? previewState.charAt(0) + previewState.slice(1).toLowerCase()
      : status === 'error' || emergencyStopped
        ? 'Attention'
        : quietModeActive
          ? 'Quiet mode'
          : status === 'disconnected'
            ? (needsCloud ? 'Connect Gemini for voice' : 'Ready to talk')
            : status === 'listening' && muted
              ? 'Mic muted'
              : status === 'listening'
                ? 'Listening'
                : status === 'speaking'
                  ? 'Speaking'
                  : status === 'connecting'
                    ? 'Connecting'
                    : status === 'mic_testing'
                      ? 'Mic test'
                      : 'Ready';
  const presenceDetail =
    (status === 'listening' && muted) || (status === 'disconnected' && !quietModeActive)
      ? ''
      : statusText;

  return (
    <section
      aria-label="Voice assistant"
      className="stage"
      data-status={status}
      data-character-state={charSnapshot?.state ?? 'IDLE'}
      data-expression={charSnapshot?.expression ?? 'neutral'}
      data-environment={charSnapshot?.environment ?? 'night'}
      data-avatar-style={activeStyle}
      data-avatar-id={showEmergencyOrb ? 'voiceorb-emergency' : 'naina-v2-interactive'}
      data-mode={waveMode}
    >
      {showEmergencyOrb ? (
        <div className="fallback">
          <VoiceOrb status={status} muted={muted} micLevel={micLevel} playbackLevel={playbackLevel} />
        </div>
      ) : (
        <CompanionRenderer
          settings={characterV2Settings}
          floatingMode={floatingMode}
          hidden={paused}
          hasCriticalError={Boolean(state.error)}
          emergencyStopped={emergencyStopped}
          quietModeActive={quietModeActive}
          sessionStatus={effectiveSessionStatus}
          micMuted={muted}
          outputMuted={outputMuted}
          interrupted={interrupted}
          pendingApprovalCount={state.approvalQueue.length}
          isExecutingTool={Boolean(state.executingCallId)}
          contextualReaction={contextualReaction}
          gestureSignal={gestureSignal}
          previewState={previewState}
          readMouth={readMouth}
          onFailure={() => setAnimeFailed(true)}
          onSnapshotChange={setCharSnapshot}
        />
      )}
      {floatingMode ? (
        floatingHud
      ) : (
        <>
          <div className="stage-top">
            <h1><img width="36" height="36" src="/naina-mark.svg" alt="" />Naina <span>AI</span></h1>
            <div className="stage-actions">
              {desktopToolbar}
              <button
                className="icon-button focus-button"
                type="button"
                aria-label={focusLabel}
                title={focusLabel}
                aria-pressed={focused}
                onClick={toggleFocus}
              >
                <Icon name={focused ? 'collapse' : 'expand'} />
              </button>
            </div>
          </div>
          <div className="tn-presence" data-testid="stage-presence-pill">
            <i aria-hidden="true" />
            <span>
              <strong>{presenceLabel}</strong>
              {presenceDetail && presenceDetail !== presenceLabel ? ` — ${presenceDetail}` : ''}
            </span>
          </div>
          <div className="voice-dock">
            {stageCaption}
            <RibbonWaveform mode={waveMode} power={power} />
            {status === 'disconnected' && (
              <div className="tn-greet-plate" data-testid="greeting-plate">
                <h2 className="tn-greet">Hi {displayName}, what shall we do today?</h2>
                <p className="tn-greet-sub">I&apos;m here to help, talk and get things done.</p>
              </div>
            )}
            <h2
              className={status === 'disconnected' ? 'sr-only' : 'tn-status-heading'}
              role="status"
              aria-live="polite"
              data-testid="session-status"
            >
              {statusText}
            </h2>
            {testing && !showEmergencyOrb && (
              <div
                className="meter"
                role="progressbar"
                aria-label="Microphone input level"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                Mic level <span data-testid="mic-meter-percent">{percent}%</span>
              </div>
            )}
            {children}
            <p className="privacy">
              <Icon name="lock" size={14} />
              {testing
                ? 'Local mic test. Audio stays on this device.'
                : state.activeEngine === 'local'
                  ? 'Local session. Microphone audio stays on this device.'
                  : state.activeEngine && state.activeEngine !== 'gemini'
                  ? 'Cloud session · ' + state.activeEngine
                  : screenStatus === 'active'
                  ? 'Live audio and shared screen frames stream to Google Gemini.'
                  : 'Live voice audio streams to Google Gemini during calls.'}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
