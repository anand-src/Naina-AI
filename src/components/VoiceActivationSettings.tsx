import type { WakeSensitivity, WakeSettings, WakeSnapshot } from '../wake/WakeWordManager';

interface VoiceActivationSettingsProps {
  snapshot: WakeSnapshot;
  isDesktop: boolean;
  onUpdateSettings: (patch: Partial<WakeSettings>) => void;
  onStopCompletely: () => void;
  onResetTestCount: () => void;
}

const STATE_LABELS: Record<WakeSnapshot['state'], string> = {
  off: 'Off',
  arming: 'Arming…',
  locally_listening: 'Listening locally',
  connecting: 'Connecting…',
  live: 'Live call (wake paused)',
  suspended: 'Paused',
  cooldown: 'Cooldown',
  error: 'Error',
};

export function VoiceActivationSettings({
  snapshot,
  isDesktop,
  onUpdateSettings,
  onStopCompletely,
  onResetTestCount,
}: VoiceActivationSettingsProps) {
  const { settings, state, engineStatus, error, localTestCount, lastDetectedPhrase, lastConfidence } = snapshot;
  const activeListening = state === 'locally_listening' || state === 'arming' || state === 'cooldown';

  return (
    <section
      aria-label="Voice activation settings"
      data-testid="voice-activation-section"
      className="flex flex-col gap-3 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Voice activation (Local Wake Word)</h3>
          <p className="text-xs text-soft">
            Default OFF. 100% offline Vosk detection on Windows PC — zero cloud streaming until wake triggers.
          </p>
        </div>
        <span
          data-testid="wake-state-badge"
          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
            state === 'locally_listening'
              ? 'border-accent bg-action/20 text-accent'
              : state === 'error'
                ? 'border-amber-400/50 bg-surface text-amber-300'
                : 'border-line bg-surface text-soft'
          }`}
        >
          {STATE_LABELS[state]}
        </span>
      </div>

      <div className="rounded-lg border border-line bg-surface p-2.5 text-xs text-soft leading-relaxed">
        <p>
          <strong className="text-ink">Yeh kya sunta hai:</strong> Sirf{' '}
          <span className="text-ink">&ldquo;Hey Naina&rdquo;</span> ya{' '}
          <span className="text-ink">&ldquo;सुनो नैना&rdquo;</span>.
        </p>
        <p>
          <strong className="text-ink">Processing kahan hoti hai:</strong> 100% aapke PC par local
          offline Vosk model se. Koi audio disk par save nahi hota.
        </p>
        <p>
          <strong className="text-ink">Gemini ko audio kab jaata hai:</strong> Sirf wake word detect
          hone ya manually <span className="text-ink">Start conversation</span> dabane ke baad.
        </p>
        <p>
          <strong className="text-ink">Band kaise karein:</strong>{' '}
          <span className="text-ink">Stop listening completely</span> button, System Tray menu, ya{' '}
          <span className="text-ink">Ctrl+Alt+Shift+X</span> se turant band hota hai. Wake event koi
          PC Control permission grant nahi karta.
        </p>
      </div>

      {!isDesktop && (
        <p data-testid="wake-browser-note" className="text-xs text-amber-300">
          Offline &ldquo;Hey Naina&rdquo; / &ldquo;सुनो नैना&rdquo; wake listening requires the Naina
          Desktop app. Push-to-talk still works below.
        </p>
      )}

      {isDesktop && engineStatus && !engineStatus.available && (
        <p data-testid="wake-missing-model" className="text-xs text-amber-300">
          Local wake model unavailable ({engineStatus.missingReason || 'missing vosk models'}).
        </p>
      )}

      {error && (
        <p role="status" data-testid="wake-error-banner" className="text-xs text-amber-300">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
        <div>
          <span className="text-xs font-semibold text-ink">Enable local wake listening</span>
          <p className="text-[11px] text-soft">
            Mic listens locally in memory for selected wake phrase(s).
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(activeListening || state === 'suspended') && (
            <button
              type="button"
              data-testid="wake-stop-completely-btn"
              onClick={onStopCompletely}
              className="rounded-lg border border-line bg-inset px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-raised"
            >
              Stop listening completely
            </button>
          )}
          <button
            type="button"
            role="switch"
            aria-label="Enable local wake listening"
            aria-checked={settings.enabled}
            disabled={!isDesktop}
            data-testid="wake-enable-toggle"
            className="switch"
            onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
          />
        </div>
      </div>

      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>&ldquo;Hey Naina&rdquo; (English-IN)</span>
          <input
            type="checkbox"
            data-testid="wake-phrase-en"
            disabled={!isDesktop || (engineStatus !== null && !engineStatus.enModelPresent)}
            checked={settings.phrases.heyNaina}
            onChange={(e) =>
              onUpdateSettings({
                phrases: { ...settings.phrases, heyNaina: e.target.checked },
              })
            }
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>&ldquo;सुनो नैना&rdquo; (Hindi)</span>
          <input
            type="checkbox"
            data-testid="wake-phrase-hi"
            disabled={!isDesktop || (engineStatus !== null && !engineStatus.hiModelPresent)}
            checked={settings.phrases.sunoNaina}
            onChange={(e) =>
              onUpdateSettings({
                phrases: { ...settings.phrases, sunoNaina: e.target.checked },
              })
            }
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Sensitivity</span>
          <select
            data-testid="wake-sensitivity-select"
            value={settings.sensitivity}
            onChange={(e) => onUpdateSettings({ sensitivity: e.target.value as WakeSensitivity })}
            className="rounded border border-line bg-inset px-2 py-0.5 text-xs text-ink"
          >
            <option value="low">Low (kam false trigger)</option>
            <option value="medium">Medium (balanced)</option>
            <option value="high">High (zyada responsive)</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Activation sound cue</span>
          <input
            type="checkbox"
            data-testid="wake-sound-cue-toggle"
            checked={settings.soundCue}
            onChange={(e) => onUpdateSettings({ soundCue: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Test wake word locally (no Gemini)</span>
          <input
            type="checkbox"
            data-testid="wake-test-mode-toggle"
            disabled={!isDesktop}
            checked={settings.testMode}
            onChange={(e) => onUpdateSettings({ testMode: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Push-to-talk (Hold to talk button)</span>
          <input
            type="checkbox"
            data-testid="wake-ptt-toggle"
            checked={settings.pushToTalkEnabled}
            onChange={(e) => onUpdateSettings({ pushToTalkEnabled: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>
      </div>

      {settings.testMode && (
        <div
          data-testid="wake-test-readout"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs"
        >
          <span>
            Local test detections: <strong data-testid="wake-test-count">{localTestCount}</strong>
            {lastDetectedPhrase && (
              <span className="text-soft">
                {' '}
                · Last: <strong className="text-ink">{lastDetectedPhrase}</strong>
                {typeof lastConfidence === 'number' && ` (${Math.round(lastConfidence * 100)}%)`}
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={onResetTestCount}
            className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] text-ink hover:bg-raised"
          >
            Reset count
          </button>
        </div>
      )}
    </section>
  );
}
