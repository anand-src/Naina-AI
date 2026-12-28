import type { ActionHistoryItem } from '../types';

interface ActionHistoryProps {
  items: ActionHistoryItem[];
  onClear: () => void;
}

function getBadgeLabel(item: ActionHistoryItem): string {
  const code = item.telemetry?.reasonCode;
  if (code === 'brightness_unsupported') return 'Unsupported';
  if (code === 'settings_opened_manual_required') return 'Manual step';
  if (code === 'already_off' || code === 'already_on' || code === 'already_closed') return 'Already done';
  if (item.state === 'waiting_approval') return 'Waiting';
  if (item.state === 'needs_user_choice') return 'Choose';
  return item.state.replace(/_/g, ' ');
}

export function ActionHistory({
  items,
  onClear,
}: ActionHistoryProps) {
  return (
    <section
      aria-label="Recent PC actions"
      data-testid="action-history-panel"
      className="w-full rounded-2xl border border-line bg-surface p-3.5 shadow-xs"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold tracking-wide text-soft uppercase">
          Recent PC actions
        </h2>
        <button
          type="button"
          disabled={items.length === 0}
          onClick={onClear}
          className="rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-raised disabled:text-soft disabled:hover:bg-transparent"
        >
          Clear
        </button>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-soft">
          No Windows actions executed in this session yet.
        </p>
      ) : (
        <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1 text-xs" data-testid="action-history-list">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-line bg-inset px-3 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate font-semibold text-ink">
                      {item.title}
                      {item.target ? ` · ${item.target}` : ''}
                    </p>
                    {item.directAction && (
                      <span className="shrink-0 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                        Direct action
                      </span>
                    )}
                    {item.directLaunch && (
                      <span className="shrink-0 rounded bg-teal-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-teal-200">
                        Direct launch
                      </span>
                    )}
                    {item.diagnostic && (
                      <span className="shrink-0 rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">
                        Diagnostic
                      </span>
                    )}
                  </div>
                  <p
                    data-testid="action-hinglish-reason"
                    className="mt-0.5 text-[12px] leading-snug text-ink/90"
                  >
                    {item.hinglishReason || item.message}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    item.telemetry?.reasonCode === 'settings_opened_manual_required'
                      ? 'bg-amber-500/20 text-amber-200'
                      : item.state === 'completed' || item.state === 'verified'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : item.state === 'failed'
                          ? 'bg-rose-500/20 text-rose-200'
                          : item.state === 'needs_user_choice' || item.state === 'partial'
                            ? 'bg-amber-500/20 text-amber-200'
                            : 'bg-raised text-soft'
                  }`}
                >
                  {getBadgeLabel(item)}
                </span>
              </div>

              {(item.telemetry || item.message) && (
                <details className="mt-1.5 border-t border-line/60 pt-1 text-[10px] text-soft">
                  <summary className="cursor-pointer select-none font-medium text-soft hover:text-accent">
                    Details
                  </summary>
                  <div className="mt-1 space-y-1 font-mono leading-relaxed">
                    <p className="text-soft">{item.message}</p>
                    {item.telemetry?.reasonCode && (
                      <p>
                        Reason code:{' '}
                        <span
                          data-testid="action-reason-code"
                          className="rounded bg-raised px-1.5 py-0.5 text-ink"
                        >
                          {item.telemetry.reasonCode}
                        </span>
                      </p>
                    )}
                    {item.telemetry && (
                      <p data-testid="action-diagnostics" className="break-words">
                        {`PC:${item.telemetry.pcControl === false ? 'OFF' : 'ON'} · Ask:${item.telemetry.askMode ? 'ON' : 'OFF'}${item.telemetry.agentStatus ? ` · Agent:${item.telemetry.agentStatus}` : ''}${item.telemetry.utteranceId ? ` · Utt:${item.telemetry.utteranceId}` : ''}${item.telemetry.approvedApp ? ` · App:${item.telemetry.approvedApp}` : ''} · Tx:${item.telemetry.transcriptAvailable === false ? 'Missing' : item.telemetry.transcriptState} · Final:${item.telemetry.finalizationState || item.telemetry.finalizationSource || 'n_a'} · Intent:${item.telemetry.classification} · Tool:${item.telemetry.tool} · GeminiCall:${item.telemetry.geminiToolCallReceived === false ? 'No' : 'Yes'} · Router:${item.telemetry.localRouterStatus || (item.telemetry.localRouterRecovered ? 'recovered' : 'unused')} · Perm:${item.telemetry.decision} · Dispatch:${item.telemetry.dispatchStatus || 'n_a'}${item.telemetry.launchResult ? ` · Launch:${item.telemetry.launchResult}` : ''}${typeof item.telemetry.foregroundVerified === 'boolean' ? ` · FG:${item.telemetry.foregroundVerified ? 'Yes' : 'No'}` : ''} · Reason:${item.telemetry.failureReason || item.telemetry.reasonCode}${typeof item.telemetry.durationMs === 'number' ? ` · ${item.telemetry.durationMs}ms` : ''}`}
                      </p>
                    )}
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
