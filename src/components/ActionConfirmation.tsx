import { useEffect, useRef } from 'react';
import type { ToolApprovalRequest } from '../types';

interface ActionConfirmationProps {
  queue: ToolApprovalRequest[];
  onAllowOnce: (callId: string, token: string) => void;
  onCancel: (callId: string, token: string) => void;
  onEmergencyStop: () => void;
}

export function ActionConfirmation({
  queue,
  onAllowOnce,
  onCancel,
  onEmergencyStop,
}: ActionConfirmationProps) {
  const request = queue[0] ?? null;
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  const isPowerAction =
    request !== null &&
    (request.category === 'power' ||
      request.tool === 'restart_computer' ||
      request.tool === 'shutdown_computer');

  useEffect(() => {
    if (!isPowerAction || !request) return;
    const id = requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [isPowerAction, request?.callId]);

  if (!request) return null;

  const remainingCount = queue.length - 1;
  const confirmLabel =
    request.tool === 'restart_computer'
      ? 'Confirm restart'
      : request.tool === 'shutdown_computer'
        ? 'Confirm shutdown'
        : 'Allow once';

  return (
    <div
      aria-labelledby="action-confirm-title"
      data-testid="action-confirmation-dialog"
      className={`w-full rounded-2xl border-2 bg-surface p-4 shadow-md ${isPowerAction ? 'border-rose-400' : 'border-accent'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <p className={`text-xs font-semibold tracking-wide uppercase ${isPowerAction ? 'text-rose-300' : 'text-accent'}`}>
              {isPowerAction ? 'Power Confirmation Required' : 'Permission Required'}
            </p>
            {remainingCount > 0 && (
              <span
                data-testid="approval-queue-count"
                className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
              >
                +{remainingCount} more waiting
              </span>
            )}
          </div>
          <h2 id="action-confirm-title" className="text-base font-bold text-ink">
            {request.title}
          </h2>
        </div>
        <span className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-xs font-medium text-ink">
          {request.tool}
        </span>
      </div>

      <div className="mt-3 rounded-xl border border-line bg-inset p-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <span className="font-semibold text-soft">Target:</span>
          <span className="font-medium text-ink" data-testid="approval-target">
            {request.target}
          </span>
        </div>

        {request.preview !== undefined && (
          <div className="mt-2">
            <p className="mb-1 font-semibold text-soft">
              {isPowerAction
                ? 'Unsaved work warning & countdown:'
                : request.tool === 'type_text'
                  ? 'Exact text to insert:'
                  : request.tool === 'calculate_in_calculator'
                    ? 'Ordered Calculator buttons:'
                    : 'File content preview:'}
            </p>
            <pre
              data-testid="approval-preview"
              className="max-h-32 overflow-y-auto rounded-lg border border-line bg-surface p-2 font-mono text-xs whitespace-pre-wrap text-ink"
            >
              {request.preview || '(empty)'}
            </pre>
          </div>
        )}
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onEmergencyStop}
          className="inline-flex min-h-10 items-center rounded-full border border-rose-300 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100"
        >
          Emergency stop
        </button>

        <div className="flex items-center gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            autoFocus={isPowerAction}
            data-testid="approval-cancel-button"
            onClick={() => onCancel(request.callId, request.token)}
            className="inline-flex min-h-10 items-center rounded-full border border-line bg-surface px-4 py-1.5 text-xs font-semibold text-ink hover:bg-raised"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="approval-confirm-button"
            onClick={() => onAllowOnce(request.callId, request.token)}
            className={`inline-flex min-h-10 items-center rounded-full px-5 py-1.5 text-xs font-semibold text-white shadow-xs ${isPowerAction ? 'bg-rose-600 hover:bg-rose-500' : 'bg-action hover:bg-action'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
