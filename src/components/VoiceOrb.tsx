import type { SessionStatus } from '../types';

interface VoiceOrbProps {
  status: SessionStatus;
  muted: boolean;
  micLevel: number;
  playbackLevel: number;
}

export function VoiceOrb({ status, muted, micLevel, playbackLevel }: VoiceOrbProps) {
  const activeLevel =
    status === 'speaking'
      ? playbackLevel
      : status === 'listening' || status === 'mic_testing'
        ? muted
          ? 0
          : micLevel
        : 0;

  const boosted = Math.min(1, Math.sqrt(Math.max(0, activeLevel)) * 1.35);
  const coreScale = 1 + boosted * 0.2;
  const ringScale = 1.07 + boosted * 0.36;
  const outerRingScale = 1.15 + boosted * 0.52;

  const isSpeaking = status === 'speaking';
  const isListening = status === 'listening' && !muted;
  const isMicTest = status === 'mic_testing';
  const isConnecting = status === 'connecting';

  const ringColor = isSpeaking
    ? 'border-teal-500/45 bg-teal-300/20'
    : isListening || isMicTest
      ? 'border-emerald-400/50 bg-emerald-200/25'
      : isConnecting
        ? 'border-teal-400/40 bg-teal-100/20'
        : 'border-teal-900/10 bg-teal-100/15';

  const coreOpacity =
    status === 'disconnected' || status === 'error'
      ? 'opacity-75'
      : muted
        ? 'opacity-55 grayscale-[30%]'
        : 'opacity-100';

  const meterPercent = Math.round(Math.min(100, boosted * 100));

  return (
    <div className="flex max-w-full flex-col items-center gap-3 overflow-hidden px-4 py-3" aria-hidden="false">
      <div className="relative flex h-36 w-36 items-center justify-center sm:h-40 sm:w-40">
        <div
          className={`naina-orb-ring absolute inset-0 rounded-full border border-dashed ${ringColor}`}
          style={{
            transform: `scale(${outerRingScale.toFixed(3)})`,
            opacity: activeLevel > 0.02 ? 0.55 : 0.22,
          }}
        />
        <div
          className={`naina-orb-ring absolute inset-2 rounded-full border ${ringColor}`}
          style={{
            transform: `scale(${ringScale.toFixed(3)})`,
            opacity: activeLevel > 0.01 ? 0.85 : 0.45,
          }}
        />
        <div
          className={`naina-orb-core relative flex h-28 w-28 items-center justify-center rounded-full shadow-lg sm:h-30 sm:w-30 ${coreOpacity}`}
          style={{
            transform: `scale(${coreScale.toFixed(3)})`,
            boxShadow: `0 12px ${26 + Math.round(boosted * 28)}px rgba(20, 143, 139, ${(0.24 + boosted * 0.28).toFixed(2)})`,
          }}
          data-testid="voice-orb"
          data-status={status}
        >
          <div className="flex h-16 w-16 items-center justify-center rounded-full border border-white/40 bg-white/25 backdrop-blur-xs">
            <div className="h-7 w-7 rounded-full bg-white/75 shadow-inner" />
          </div>
        </div>
      </div>

      {isMicTest && (
        <div className="w-52 max-w-full" aria-live="polite">
          <div className="mb-1 flex items-center justify-between text-xs font-medium text-[#2c5759]">
            <span>Microphone input level</span>
            <span data-testid="mic-meter-percent">{meterPercent}%</span>
          </div>
          <div
            className="h-2.5 w-full overflow-hidden rounded-full border border-[#cbe0dc] bg-white"
            role="progressbar"
            aria-label="Microphone input level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={meterPercent}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#8be8cb] to-[#0f6266] transition-[width] duration-75"
              style={{ width: `${meterPercent}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
