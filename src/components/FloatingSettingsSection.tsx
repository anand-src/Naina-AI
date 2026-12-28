import type {
  FloatingCorner,
  FloatingSizePreset,
  FloatingStateSnapshot,
} from '../../electron/types';

interface FloatingSettingsSectionProps {
  isDesktop: boolean;
  isFloating: boolean;
  floatingState: FloatingStateSnapshot;
  onToggleFloating: (floating: boolean) => void;
  onSetSizePreset: (size: FloatingSizePreset) => void;
  onSnapCorner: (corner: FloatingCorner) => void;
  onUpdateOptions: (patch: Partial<FloatingStateSnapshot>) => void;
}

export function FloatingSettingsSection({
  isDesktop,
  isFloating,
  floatingState,
  onToggleFloating,
  onSetSizePreset,
  onSnapCorner,
  onUpdateOptions,
}: FloatingSettingsSectionProps) {
  return (
    <section
      aria-label="Floating desktop settings"
      data-testid="floating-settings-section"
      className="flex flex-col gap-3 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Floating desktop Naina</h3>
          <p className="text-xs text-soft">
            Naina floats transparently above your apps without interrupting your call.
          </p>
        </div>
        <button
          type="button"
          data-testid="settings-floating-toggle"
          disabled={!isDesktop}
          onClick={() => onToggleFloating(!isFloating)}
          className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            isFloating
              ? 'border-accent bg-action/30 text-ink'
              : 'border-line bg-surface text-accent hover:bg-raised'
          }`}
        >
          {isFloating ? 'Return to full window' : 'Float on top'}
        </button>
      </div>

      {!isDesktop && (
        <p className="text-xs text-amber-300">
          Transparent floating companion requires the Naina Desktop app.
        </p>
      )}

      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Floating size</span>
          <select
            data-testid="settings-floating-size"
            disabled={!isDesktop}
            value={floatingState.sizePreset}
            onChange={(e) => onSetSizePreset(e.target.value as FloatingSizePreset)}
            className="rounded border border-line bg-inset px-2 py-0.5 text-xs text-ink"
          >
            <option value="small">Small (224×310)</option>
            <option value="medium">Medium (288×396)</option>
            <option value="large">Large (368×500)</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Default corner</span>
          <select
            data-testid="settings-floating-corner"
            disabled={!isDesktop}
            value={floatingState.corner}
            onChange={(e) => onSnapCorner(e.target.value as FloatingCorner)}
            className="rounded border border-line bg-inset px-2 py-0.5 text-xs text-ink"
          >
            <option value="bottom-right">Bottom right</option>
            <option value="bottom-left">Bottom left</option>
            <option value="top-right">Top right</option>
            <option value="top-left">Top left</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Always on top (floating)</span>
          <input
            type="checkbox"
            disabled={!isDesktop}
            checked={floatingState.alwaysOnTop}
            onChange={(e) => onUpdateOptions({ alwaysOnTop: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Opaque compact backdrop</span>
          <input
            type="checkbox"
            disabled={!isDesktop}
            checked={floatingState.opaqueFallback}
            onChange={(e) => onUpdateOptions({ opaqueFallback: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Speech bubbles (respects captions)</span>
          <input
            type="checkbox"
            disabled={!isDesktop}
            checked={floatingState.showSpeechBubble}
            onChange={(e) => onUpdateOptions({ showSpeechBubble: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
          <span>Click-through mode (opt-in)</span>
          <input
            type="checkbox"
            disabled={!isDesktop}
            checked={floatingState.clickThrough}
            onChange={(e) => onUpdateOptions({ clickThrough: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 sm:col-span-2">
          <span>Hide floating Naina on full-screen apps (keeps call alive)</span>
          <input
            type="checkbox"
            disabled={!isDesktop}
            checked={floatingState.hideOnFullscreen}
            onChange={(e) => onUpdateOptions({ hideOnFullscreen: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
        </label>
      </div>

      <p className="text-[11px] text-soft">
        Voice commands: &ldquo;Naina, side mein aa jao&rdquo; (float), &ldquo;Naina, wapas aa jao&rdquo; (full),
        &ldquo;Naina, chhup jao&rdquo; (hide), &ldquo;Naina, bahar aao&rdquo; (show).
      </p>
    </section>
  );
}
