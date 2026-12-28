import type { FileScopeService, FilesScopeState } from '../files/fileScopeService';

interface FilesScopeCardProps {
  scopeState: FilesScopeState;
  service: FileScopeService;
  onOpenFullTools: () => void;
}

/**
 * Compact right-panel scope card showing authorized folder status, voice file results,
 * Cancel/Revoke actions, and a quick button to open full Files & Tools.
 */
export function FilesScopeCard({ scopeState, service, onOpenFullTools }: FilesScopeCardProps) {
  if (!scopeState.rootHandle && !scopeState.needsFolderPrompt && !scopeState.lastVoiceSummary) {
    return null;
  }

  return (
    <section
      aria-label="Authorized folder status"
      data-testid="files-scope-card"
      className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-2.5 text-xs shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="truncate text-ink">
          {scopeState.rootLabel ? `Folder: ${scopeState.rootLabel}` : 'Files & Tools'}
        </strong>
        <div className="flex shrink-0 gap-1">
          {scopeState.runningRequestId && (
            <button
              type="button"
              onClick={() => void service.cancelRunning()}
              className="rounded border border-amber-400/50 bg-inset px-1.5 py-0.5 text-[10px] text-amber-300"
            >
              Cancel
            </button>
          )}
          {scopeState.rootHandle && (
            <button
              type="button"
              data-testid="files-scope-card-revoke"
              onClick={() => void service.revoke()}
              className="rounded border border-line bg-inset px-1.5 py-0.5 text-[10px] text-rose-300"
            >
              Revoke
            </button>
          )}
          <button
            type="button"
            data-testid="files-scope-card-open"
            onClick={onOpenFullTools}
            className="rounded bg-action/20 px-2 py-0.5 text-[10px] font-semibold text-accent"
          >
            Open
          </button>
        </div>
      </div>

      {scopeState.lastVoiceSummary && (
        <p data-testid="files-voice-summary" className="text-[11px] text-soft">
          {scopeState.lastVoiceSummary}
        </p>
      )}
      {scopeState.files.length > 0 && (
        <p className="text-[11px] text-accent">
          {scopeState.files.length} file result(s) ready in Files &amp; Tools.
        </p>
      )}
      {scopeState.dups.length > 0 && (
        <p className="text-[11px] text-accent">
          {scopeState.dups.length} exact duplicate group(s) found (none deleted).
        </p>
      )}
      {scopeState.plan && (
        <p className="text-[11px] text-amber-300">
          Preview ready ({scopeState.plan.operations.length} move(s)) — review &amp; approve before any change.
        </p>
      )}
    </section>
  );
}
