import type { EligibleWindow, UITargetSummary } from '../types';

interface TargetPickerProps {
  pcControlEnabled: boolean;
  isLive: boolean;
  uiControlEnabled: boolean;
  uiSelectionNotice?: string | null;
  eligibleWindows: EligibleWindow[];
  selectedWindow: EligibleWindow | null;
  targets: UITargetSummary[];
  onRefreshWindows: () => void;
  onSelectWindow: (win: EligibleWindow) => void;
  onClearWindow: () => void;
}

export function TargetPicker({
  pcControlEnabled,
  isLive,
  uiControlEnabled,
  uiSelectionNotice,
  eligibleWindows,
  selectedWindow,
  targets,
  onRefreshWindows,
  onSelectWindow,
  onClearWindow,
}: TargetPickerProps) {
  if (!pcControlEnabled) {
    return null;
  }

  return (
    <section
      aria-label="Target window for UI interaction"
      data-testid="target-picker-panel"
      className="w-full rounded-2xl border border-line bg-surface p-3.5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold text-ink">
            Target Window (UI Automation)
          </h2>
          <p className="text-xs text-soft" data-testid="target-picker-status">
            {uiControlEnabled && selectedWindow
              ? `Authorized: ${selectedWindow.display_name} — "${selectedWindow.title}" (${targets.length} controls)`
              : uiSelectionNotice ||
                'Select an approved window here to authorize clicks, typing, shortcuts, or scrolling.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isLive}
            onClick={onRefreshWindows}
            data-testid="refresh-windows-button"
            className="inline-flex min-h-8 items-center rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink hover:bg-raised disabled:opacity-50"
          >
            Refresh windows
          </button>
          {selectedWindow && (
            <button
              type="button"
              onClick={onClearWindow}
              className="inline-flex min-h-8 items-center rounded-full border border-line bg-inset px-3 py-1 text-xs font-medium text-ink hover:bg-raised"
            >
              Release
            </button>
          )}
        </div>
      </div>

      {eligibleWindows.length > 0 && (
        <ul className="mt-2.5 flex max-h-32 flex-col gap-1 overflow-y-auto pr-1" data-testid="eligible-windows-list">
          {eligibleWindows.map((win, idx) => {
            const isSelected = win.window_id && selectedWindow?.window_id
              ? selectedWindow.window_id === win.window_id
              : selectedWindow?.title === win.title && selectedWindow?.app === win.app;
            return (
              <li key={win.window_id || `${win.app}-${win.title}-${idx}`}>
                <button
                  type="button"
                  onClick={() => onSelectWindow(win)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                    isSelected
                      ? 'border-accent bg-raised font-semibold text-ink'
                      : 'border-line bg-inset text-ink hover:bg-raised'
                  }`}
                >
                  <span className="truncate">
                    {win.display_name} · {win.title}
                  </span>
                  <span className="shrink-0 text-[10px] font-medium text-accent">
                    {isSelected ? 'Selected' : 'Select'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
