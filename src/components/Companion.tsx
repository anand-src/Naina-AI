import { Suspense, lazy, useState, type CSSProperties, type ReactNode } from 'react';
import type { NainaState } from '../types';
import { VoiceOrb } from './VoiceOrb';
import { Icon } from './Icon';
import { Avatar, type Avatar2DUrls } from './Avatar';
import type { Avatar3DDebugInfo } from '../avatar3d/Naina3DRenderer';
import {
  DEFAULT_CHARACTER_SETTINGS,
  type CharacterSettings,
} from '../motion/animationController';
import type { Gesture } from '../motion/character';
import type { ExpressionState } from '../motion/emotion';
import type { Mouth } from '../motion/speech';

const LazyAvatar3D = lazy(() =>
  import('./Avatar3D').then((m) => ({ default: m.Avatar3D }))
);

export interface CompanionImportedAvatar {
  id: string;
  kind: 'voiceorb' | '2d' | '3d';
  name: string;
  glbUrl?: string | null;
  classicUrls?: Avatar2DUrls | null;
}

interface CompanionProps {
  readMouth: () => Mouth | undefined;
  state: NainaState;
  statusText: string;
  expression?: ExpressionState;
  gestureSignal?: { id: number; name: Gesture } | null;
  characterSettings?: CharacterSettings;
  avatar3dAvailable?: boolean;
  portraitAvailable?: boolean;
  importedAvatar?: CompanionImportedAvatar | null;
  avatar3dRetryNonce?: number;
  on3DAvatarFirstRender?: (info: Avatar3DDebugInfo) => void;
  on3DAvatarThumbnail?: (avatarId: string, dataUrl: string) => void;
  on3DAvatarFailure?: (reason: string) => void;
  focused: boolean;
  toggleFocus: () => void;
  desktopToolbar?: ReactNode;
  children: ReactNode;
}

const bars = [3,4,6,4,9,13,7,5,11,19,12,8,17,26,15,11,22,32,19,13,25,37,26,16,21,30,14,9,18,23,11,6,12,16,9,4,7,5,3];

export function Companion({
  state,
  statusText,
  expression = 'neutral',
  gestureSignal = null,
  characterSettings = DEFAULT_CHARACTER_SETTINGS,
  avatar3dAvailable = true,
  portraitAvailable = true,
  importedAvatar = null,
  avatar3dRetryNonce = 0,
  on3DAvatarFirstRender,
  on3DAvatarThumbnail,
  on3DAvatarFailure,
  focused,
  toggleFocus,
  desktopToolbar,
  children,
  readMouth,
}: CompanionProps) {
  const [failed, setFailed] = useState(false);
  const {status, micLevel, playbackLevel, muted, screenStatus, quietModeActive} = state;
  const speaking = status === 'speaking';
  const testing = status === 'mic_testing';
  const listening = (status === 'listening' && !muted) || testing;
  const level = speaking ? playbackLevel : listening ? micLevel : 0;
  const power = Math.min(1, Math.sqrt(Math.max(0, level)) * 1.35);
  const percent = Math.round(power * 100);
  const focusLabel = focused ? 'Show session controls' : 'Focus on Naina';
  const imported3DReady = Boolean(importedAvatar?.kind === '3d' && importedAvatar.glbUrl);
  const imported2DReady = Boolean(importedAvatar?.kind === '2d' && importedAvatar.classicUrls);
  const importedOrb = importedAvatar?.kind === 'voiceorb';

  const use3D = imported3DReady || (!imported2DReady && !importedOrb && avatar3dAvailable && characterSettings.avatarStyle === '3d');
  const activeGlbUrl = imported3DReady ? importedAvatar!.glbUrl! : undefined;
  const activeClassicUrls = imported2DReady ? importedAvatar!.classicUrls! : undefined;
  const showOrbFallback =
    failed ||
    importedOrb ||
    (!use3D && !imported2DReady && !portraitAvailable);
  const dataAvatarStyle = showOrbFallback ? 'voiceorb' : use3D ? '3d' : '2d';
  const mode3D = speaking
    ? 'speaking'
    : muted
      ? 'muted'
      : expression === 'thinking'
        ? 'thinking'
        : listening
          ? 'listening'
          : status === 'connecting'
            ? 'connecting'
            : 'idle';

  return (
    <section aria-label="Voice assistant" className="stage" data-status={status}
      data-expression={expression}
      data-avatar-style={dataAvatarStyle}
      data-avatar-id={importedAvatar?.id ?? (use3D ? 'builtin-3d' : showOrbFallback ? 'voiceorb' : 'builtin-2d')}
      data-mode={speaking ? 'speaking' : listening ? 'listening' : 'idle'}>
      {showOrbFallback ? (
        <div className="fallback">
          <VoiceOrb status={status} muted={muted} micLevel={micLevel} playbackLevel={playbackLevel} />
        </div>
      ) : (
        <>
          {use3D ? (
            <Suspense
              fallback={
                <div className="portrait flex items-center justify-center pb-28 text-xs font-medium text-soft" data-testid="avatar-3d-loading" role="status">
                  <div className="rounded-full border border-line bg-surface/85 px-3.5 py-1.5 backdrop-blur">
                    Loading 3D preview…
                  </div>
                </div>
              }
            >
              <LazyAvatar3D
                key={`naina-3d-${importedAvatar?.id ?? 'builtin'}-${avatar3dRetryNonce}`}
                mode={mode3D}
                expression={expression}
                gestureSignal={gestureSignal}
                quietModeActive={quietModeActive}
                settings={characterSettings}
                glbUrl={activeGlbUrl}
                classicUrls={activeClassicUrls ?? undefined}
                level={power}
                readMouth={readMouth}
                onReady={on3DAvatarFirstRender}
                onThumbnail={
                  importedAvatar?.id && on3DAvatarThumbnail
                    ? (url) => on3DAvatarThumbnail(importedAvatar.id, url)
                    : undefined
                }
                on3DFailure={on3DAvatarFailure}
                onClassicFailure={() => setFailed(true)}
              />
            </Suspense>
          ) : (
            <Avatar mode={speaking?'speaking':listening?'listening':'ready'}
              expression={expression} gestureSignal={gestureSignal} settings={characterSettings}
              urls={activeClassicUrls ?? undefined}
              level={power} readMouth={readMouth} onFailure={() => setFailed(true)} />
          )}
          <div className="aura" style={{ opacity: .15 + power * .85 }} />
          <div className="stardust" aria-hidden="true"><i/><i/><i/><i/><i/><i/></div>
        </>
      )}
      <div className="stage-top">
        <h1><img width="36" height="36" src="/naina-mark.svg" alt="" />Naina <span>AI</span></h1>
        <div className="stage-actions">
          {desktopToolbar}
          <button className="icon-button focus-button" type="button" aria-label={focusLabel}
            title={focusLabel} aria-pressed={focused} onClick={toggleFocus}>
            <Icon name={focused ? 'collapse' : 'expand'} />
          </button>
        </div>
      </div>
      <div className="voice-dock">
        <div className="waveform" aria-hidden="true">
          {bars.map((height, i) => (
            <i key={i} style={{
              '--bar': height + 'px',
              '--gain': .32 + power * (1 + (i * 7 % 11) / 8),
              animationDelay: (-i * .12) + 's'
            } as CSSProperties}/>
          ))}
        </div>
        <h2 role="status" aria-live="polite" data-testid="session-status">{statusText}</h2>
        {testing && !failed && (
          <div className="meter" role="progressbar" aria-label="Microphone input level"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            Mic level <span data-testid="mic-meter-percent">{percent}%</span>
          </div>
        )}
        {children}
        <p className="privacy"><Icon name="lock" size={14}/>
          {testing ? 'Local mic test. Audio stays on this device.'
            : screenStatus === 'active' ? 'Live audio and shared screen frames stream to Google Gemini.'
            : 'Live voice audio streams to Google Gemini during calls.'}
        </p>
      </div>
    </section>
  );
}
