import { useState } from 'react';
import type { SkillResult } from '../types';

function formatAge(ms?: number): string {
  if (!ms || ms < 1000) return 'just now';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  return `${Math.round(sec / 60)}m ago`;
}

function isSafeExternalUrl(url?: string | null): url is string {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

export function SkillResultCard({
  result,
  onQuizAction,
  onPreviewSave,
  onConfirmSave,
  onRestartQuiz,
  onDismiss,
}: {
  result: SkillResult;
  onQuizAction?: (answer?: string, action?: 'answer' | 'stop') => void;
  onPreviewSave?: (resultId: string) => Promise<{ ok: boolean; preview?: { category: string; normalizedKey: string; displayValue: string }; error?: string }>;
  onConfirmSave?: (resultId: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onRestartQuiz?: () => void;
  onDismiss?: () => void;
}) {
  const [savePreview, setSavePreview] = useState<{ category: string; normalizedKey: string; displayValue: string } | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const badgeText =
    result.mode === 'local'
      ? 'Local · Offline'
      : result.cached
        ? `Cached (${formatAge(result.cacheAgeMs)})`
        : result.ok
          ? 'Online'
          : result.status || 'Unavailable';

  const handleSaveClick = async () => {
    if (!result.resultId || !onPreviewSave) return;
    setSaveFeedback(null);
    const prev = await onPreviewSave(result.resultId);
    if (prev.ok && prev.preview) {
      setSavePreview(prev.preview);
    } else {
      setSaveFeedback(prev.error || 'Could not preview memory note.');
    }
  };

  const handleConfirmSave = async () => {
    if (!result.resultId || !onConfirmSave) return;
    setSavePreview(null);
    const saved = await onConfirmSave(result.resultId);
    setSaveFeedback(saved.ok ? (saved.message || 'Saved to memory.') : (saved.error || 'Save failed.'));
  };

  return (
    <article
      data-testid={`skill-result-card-${result.skillId || 'unknown'}`}
      className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-2.5 text-xs text-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <strong className="text-ink">{result.providerLabel || result.skillId || 'Skill'}</strong>
          <span className="rounded-full border border-line bg-inset px-2 py-0 text-[10px] text-soft">
            {badgeText}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {result.canSaveToMemory && result.resultId && onPreviewSave && (
            <button
              type="button"
              data-testid={`skill-save-memory-btn-${result.skillId}`}
              onClick={() => void handleSaveClick()}
              className="rounded border border-accent bg-inset px-2 py-0.5 text-[10px] font-medium text-ink hover:bg-raised"
            >
              Save to memory
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              aria-label="Dismiss result"
              onClick={onDismiss}
              className="text-[10px] text-soft underline"
            >
              Close
            </button>
          )}
        </div>
      </div>

      <p className="leading-snug text-ink" data-testid={`skill-summary-${result.skillId}`}>
        {result.summary}
      </p>

      {/* Interactive quiz controls (Open Trivia DB) */}
      {result.quiz && (
        <div className="space-y-2 rounded-lg border border-line bg-inset p-2" data-testid="skill-quiz-box">
          {result.quiz.lastFeedback && (
            <div className="text-[11px] font-medium text-ink" data-testid="skill-quiz-feedback">
              {result.quiz.lastFeedback}
            </div>
          )}
          {result.quiz.active && result.quiz.choices ? (
            <>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {result.quiz.choices.map((choice, idx) => {
                  const letter = ['A', 'B', 'C', 'D'][idx] || 'A';
                  return (
                    <button
                      key={`${letter}-${choice}`}
                      type="button"
                      data-testid={`quiz-option-${letter}`}
                      onClick={() => onQuizAction?.(letter, 'answer')}
                      className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left text-[11px] text-ink hover:border-accent"
                    >
                      <strong>{letter})</strong> {choice}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[10px] text-soft">
                <span>
                  Score: {result.quiz.score ?? 0}/{result.quiz.index ?? 0} · General practice (not BCA/AMCAT)
                </span>
                <button
                  type="button"
                  data-testid="quiz-stop-btn"
                  onClick={() => onQuizAction?.(undefined, 'stop')}
                  className="rounded border border-line px-2 py-0.5 text-ink"
                >
                  Stop quiz
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-ink">
              <span>
                Final Score: <strong>{result.quiz.score ?? 0}/{result.quiz.total ?? 0}</strong>
              </span>
              {onRestartQuiz && (
                <button
                  type="button"
                  data-testid="quiz-restart-btn"
                  onClick={onRestartQuiz}
                  className="rounded border border-accent bg-surface px-2 py-0.5 text-[10px]"
                >
                  Restart quiz
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Non-quiz items */}
      {!result.quiz && Array.isArray(result.items) && result.items.length > 0 && (
        <ul className="space-y-1.5">
          {result.items.map((item, idx) => (
            <li key={`${item.title}-${idx}`} className="rounded-lg border border-line bg-inset px-2.5 py-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <strong className="text-[11px] text-ink">{item.title}</strong>
                {isSafeExternalUrl(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-accent underline"
                  >
                    Open source
                  </a>
                )}
              </div>
              {item.subtitle && <div className="text-[10px] text-soft">{item.subtitle}</div>}
              {item.detail && <div className="text-[11px] text-ink/90">{item.detail}</div>}
            </li>
          ))}
        </ul>
      )}

      {/* Save-to-memory explicit preview */}
      {savePreview && (
        <div
          role="alertdialog"
          aria-label="Preview save to memory"
          data-testid="skill-save-preview"
          className="space-y-1.5 rounded-lg border border-accent/60 bg-inset p-2 text-[11px]"
        >
          <div className="font-semibold text-ink">
            Save to [{savePreview.category}] {savePreview.normalizedKey}?
          </div>
          <p className="text-soft">{savePreview.displayValue}</p>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setSavePreview(null)}
              className="rounded border border-line px-2 py-0.5 text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="skill-save-confirm-btn"
              onClick={() => void handleConfirmSave()}
              className="rounded border border-accent bg-action px-2 py-0.5 text-white"
            >
              Save
            </button>
          </div>
        </div>
      )}

      {saveFeedback && (
        <div role="status" data-testid="skill-save-feedback" className="text-[11px] text-accent">
          {saveFeedback}
        </div>
      )}

      {/* Collapsible attribution & freshness details */}
      <details className="text-[10px] text-soft">
        <summary className="cursor-pointer">Details &amp; attribution</summary>
        <div className="mt-1 space-y-0.5">
          {result.attribution && <div>{result.attribution}</div>}
          {result.dataDate && <div>Data date: {result.dataDate}</div>}
          {result.units && <div>Units: {result.units}</div>}
          {result.freshness && <div>Freshness: {result.freshness}</div>}
          {isSafeExternalUrl(result.sourceUrl) && (
            <div>
              Source:{' '}
              <a
                href={result.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline"
              >
                {result.sourceUrl}
              </a>
            </div>
          )}
        </div>
      </details>
    </article>
  );
}
