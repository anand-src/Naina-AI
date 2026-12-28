import { useEffect, useRef, useState } from 'react';
import type {
  MemoryItemSummary,
  MemoryLocalRecall,
  MemoryProposal,
  ProactiveSuggestion,
} from '../types';

export function QuietModeBanner({
  muted,
  onResume,
}: {
  muted: boolean;
  onResume: () => void;
}) {
  return (
    <div
      role="status"
      data-testid="quiet-mode-banner"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-inset px-3 py-2 text-xs"
    >
      <div>
        <strong className="text-ink">Quiet mode</strong>
        <span className="ml-2 text-soft">
          {muted
            ? 'Naina is silent (mic muted — click Resume to continue speaking).'
            : 'Naina is silent — say "Naina, ab bolo" or click Resume.'}
        </span>
      </div>
      <button
        type="button"
        data-testid="quiet-mode-resume-btn"
        onClick={onResume}
        className="shrink-0 whitespace-nowrap rounded-lg border border-accent bg-action px-3 py-1 text-xs font-semibold text-white"
      >
        Resume
      </button>
    </div>
  );
}

export function MemoryUsedIndicator({ items }: { items: MemoryItemSummary[] }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-1 rounded-xl border border-line bg-inset px-3 py-2 text-xs" data-testid="memory-used-indicator">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">
          Memory used ({items.length})
        </span>
        <button
          type="button"
          data-testid="memory-used-toggle"
          onClick={() => setExpanded((prev) => !prev)}
          className="text-[11px] font-medium text-accent underline"
        >
          {expanded ? 'Hide' : 'View'}
        </button>
      </div>
      {expanded && (
        <ul className="space-y-1 text-[11px] text-soft">
          {items.map((item) => (
            <li key={item.id}>
              <strong>[{item.category} · {item.normalizedKey}]</strong> {item.displayValue}
              {item.relPath && (
                <span className="ml-1 opacity-80">({item.relPath}{item.dayKey ? ` · ${item.dayKey}` : ''})</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MemoryLocalRecallCard({
  recall,
  onDismiss,
}: {
  recall: MemoryLocalRecall | null;
  onDismiss: () => void;
}) {
  if (!recall || recall.items.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="memory-local-recall-card"
      className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-3 text-xs shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-ink">Local memory match (Gemini sharing OFF)</strong>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded border border-line px-2 py-0.5 text-[11px] text-ink"
        >
          Close
        </button>
      </div>
      {recall.answerHint && (
        <div
          data-testid="memory-local-answer-hint"
          className="rounded-lg border border-accent/50 bg-inset px-2.5 py-1.5 text-ink"
        >
          <strong>{recall.answerHint.text}</strong>
          <span className="ml-2 text-[11px] text-soft">
            ({recall.answerHint.sourceLabel} · {recall.answerHint.date})
          </span>
        </div>
      )}
      <ul className="space-y-1 text-ink">
        {recall.items.map((item) => (
          <li key={item.id}>
            <strong>{item.normalizedKey}:</strong> {item.displayValue}
            {(item.relPath || item.dayKey) && (
              <div className="text-[10px] text-soft">
                Source: {item.relPath ? `Naina Brain/${item.relPath}` : 'Local SQLite'}
                {item.dayKey ? ` · ${item.dayKey}` : ''}
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-soft">
        Shown locally on your device only — zero saved text was sent to Gemini.
      </p>
    </div>
  );
}

export function MemoryProposalCard({
  proposal,
  onConfirm,
  onCancel,
}: {
  proposal: MemoryProposal;
  onConfirm: (proposalId: string, selectedCandidateId?: string) => void;
  onCancel: (proposalId: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(
    proposal.candidates?.[0]?.id || ''
  );
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setSelectedId(proposal.candidates?.[0]?.id || '');
    if (proposal.kind === 'clear_all') {
      requestAnimationFrame(() => cancelBtnRef.current?.focus());
    }
  }, [proposal]);

  const isDeleteLike =
    proposal.kind === 'forget_single' ||
    proposal.kind === 'forget_ambiguous' ||
    proposal.kind === 'clear_all';

  return (
    <section
      aria-label="Memory confirmation"
      data-testid="memory-proposal-card"
      className="flex flex-col gap-2 rounded-xl border border-accent/60 bg-surface p-3 text-xs shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-sm text-ink">
          {proposal.kind === 'clear_all'
            ? 'Clear all saved memories?'
            : proposal.kind === 'forget_single' || proposal.kind === 'forget_ambiguous'
              ? 'Forget saved memory?'
              : proposal.kind === 'conflict_update'
                ? 'Update existing memory?'
                : proposal.kind === 'inferred_suggestion'
                  ? 'Suggested memory — save?'
                  : 'Save to local memory?'}
        </strong>
        <span className="rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold uppercase text-soft">
          {proposal.category || 'memory'}
        </span>
      </div>

      {proposal.kind === 'conflict_update' && proposal.existingValue && (
        <div className="space-y-1 rounded-lg border border-line bg-inset p-2">
          <div className="text-[11px] text-soft">
            <strong>Previous:</strong> {proposal.existingValue}
          </div>
          <div className="text-xs font-medium text-ink">
            <strong>New:</strong> {proposal.displayValue}
          </div>
        </div>
      )}

      {(proposal.kind === 'save' || proposal.kind === 'inferred_suggestion') && (
        <div className="rounded-lg border border-line bg-inset p-2 text-ink">
          <strong>{proposal.normalizedKey}:</strong> {proposal.displayValue}
        </div>
      )}

      {(proposal.kind === 'forget_single' || proposal.kind === 'forget_ambiguous') &&
        proposal.candidates && (
          <div className="space-y-1 rounded-lg border border-line bg-inset p-2">
            {proposal.kind === 'forget_ambiguous' && (
              <p className="text-[11px] text-soft">Multiple matches found — choose one:</p>
            )}
            {proposal.candidates.map((cand) => (
              <label key={cand.id} className="flex items-center gap-2 text-ink">
                <input
                  type="radio"
                  name="forget-candidate"
                  checked={selectedId === cand.id}
                  onChange={() => setSelectedId(cand.id)}
                />
                <span>
                  <strong>[{cand.category} · {cand.normalizedKey}]</strong> {cand.displayValue}
                </span>
              </label>
            ))}
          </div>
        )}

      {proposal.kind === 'clear_all' && (
        <p className="text-ink">
          This will permanently delete all {proposal.count ?? 0} saved local memories from this device.
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          ref={cancelBtnRef}
          type="button"
          data-testid="memory-proposal-cancel"
          onClick={() => onCancel(proposal.proposalId)}
          className="rounded-lg border border-line bg-inset px-3 py-1.5 text-xs font-medium text-ink"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="memory-proposal-confirm"
          onClick={() =>
            onConfirm(
              proposal.proposalId,
              proposal.kind === 'forget_single' || proposal.kind === 'forget_ambiguous'
                ? selectedId
                : undefined
            )
          }
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
            isDeleteLike ? 'bg-red-600' : 'border border-accent bg-action'
          }`}
        >
          {proposal.kind === 'clear_all'
            ? 'Clear all'
            : proposal.kind === 'forget_single' || proposal.kind === 'forget_ambiguous'
              ? 'Delete'
              : proposal.kind === 'conflict_update'
                ? 'Update'
                : 'Save'}
        </button>
      </div>
    </section>
  );
}

export function ProactiveSuggestionCard({
  suggestion,
  onDismiss,
}: {
  suggestion: ProactiveSuggestion;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      data-testid="proactive-suggestion-card"
      className="flex items-center justify-between gap-2 rounded-xl border border-line bg-inset px-3 py-2 text-xs"
    >
      <div>
        <strong className="text-ink">{suggestion.text}</strong>
        <p className="text-[11px] text-soft">{suggestion.detail} (Suggestion only — no automatic action.)</p>
      </div>
      <button
        type="button"
        data-testid="proactive-dismiss-btn"
        onClick={onDismiss}
        className="shrink-0 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised"
      >
        Dismiss
      </button>
    </div>
  );
}
