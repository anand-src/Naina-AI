import type { CloseWindowChoicePrompt } from '../types';

interface WindowCloseChoiceProps {
  prompt: CloseWindowChoicePrompt | null;
  onChoose: (appName: string, windowId: string, callId: string) => void;
  onCancel: () => void;
}

export function WindowCloseChoice({
  prompt,
  onChoose,
  onCancel,
}: WindowCloseChoiceProps) {
  if (!prompt || prompt.candidates.length === 0) return null;

  return (
    <section
      aria-label={`Choose ${prompt.displayName} window to close`}
      data-testid="window-close-choice"
      className="w-full rounded-2xl border border-accent/60 bg-surface p-3.5 shadow-md"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold tracking-wide text-accent uppercase">
            Select one window
          </p>
          <p className="text-sm font-semibold text-ink">{prompt.message}</p>
        </div>
        <button
          type="button"
          data-testid="window-close-choice-cancel"
          onClick={onCancel}
          className="shrink-0 rounded-lg border border-line bg-inset px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised"
        >
          Cancel
        </button>
      </div>
      <div className="flex flex-col gap-1.5">
        {prompt.candidates.map((cand) => (
          <button
            key={cand.window_id}
            type="button"
            data-testid={`window-close-choice-${cand.window_id}`}
            onClick={() => onChoose(cand.app, cand.window_id, prompt.callId)}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-inset px-3 py-2 text-left text-xs text-ink hover:border-accent hover:bg-raised"
          >
            <span className="min-w-0 truncate font-medium">{cand.title}</span>
            <span className="shrink-0 rounded-md bg-action/25 px-2 py-0.5 text-[11px] font-semibold text-accent">
              Band karo
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
