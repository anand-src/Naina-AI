import type { ActionHistoryItem } from '../types';

interface ActionHistoryProps {
  items: ActionHistoryItem[];
  onClear: () => void;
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
      <div className="mb-2 flex items-center justify-between gap-2">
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
        <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto pr-1 text-xs" data-testid="action-history-list">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-line bg-inset px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate font-semibold text-ink">
                    {item.title}
                    {item.target ? ` · ${item.target}` : ''}
                  </p>
                  {item.directAction && (
                    <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-900">
                      Direct action
                    </span>
                  )}
                  {item.directLaunch && (
                    <span className="shrink-0 rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-900">
                      Direct launch
                    </span>
                  )}
                  {item.telemetry?.localRouterRecovered && (
                    <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                      Local router
                    </span>
                  )}
                  {item.telemetry?.reasonCode && (
                    <span
                      data-testid="action-reason-code"
                      className="shrink-0 rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-soft"
                    >
                      {item.telemetry.reasonCode}
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-soft">{item.message}</p>
                {item.hinglishReason && (
                  <p
                    data-testid="action-hinglish-reason"
                    className="truncate text-[11px] font-medium text-ink"
                  >
                    {item.hinglishReason}
                  </p>
                )}
                {item.telemetry && (
                  <p
                    data-testid="action-diagnostics"
                    className="break-words font-mono text-[10px] leading-relaxed text-soft"
                  >
                    {`PC:${item.telemetry.pcControl === false ? 'OFF' : 'ON'} · Ask:${item.telemetry.askMode ? 'ON' : 'OFF'}${item.telemetry.agentStatus ? ` · Agent:${item.telemetry.agentStatus}` : ''}${item.telemetry.utteranceId ? ` · Utt:${item.telemetry.utteranceId}` : ''}${item.telemetry.approvedApp ? ` · App:${item.telemetry.approvedApp}` : ''} · Tx:${item.telemetry.transcriptAvailable === false ? 'Missing' : item.telemetry.transcriptState} · Final:${item.telemetry.finalizationState || item.telemetry.finalizationSource || 'n_a'} · Intent:${item.telemetry.classification} · Tool:${item.telemetry.tool} · GeminiCall:${item.telemetry.geminiToolCallReceived === false ? 'No' : 'Yes'} · Router:${item.telemetry.localRouterStatus || (item.telemetry.localRouterRecovered ? 'recovered' : 'unused')} · Perm:${item.telemetry.decision} · Dispatch:${item.telemetry.dispatchStatus || 'n_a'}${item.telemetry.launchResult ? ` · Launch:${item.telemetry.launchResult}` : ''}${typeof item.telemetry.foregroundVerified === 'boolean' ? ` · FG:${item.telemetry.foregroundVerified ? 'Yes' : 'No'}` : ''} · Reason:${item.telemetry.failureReason || item.telemetry.reasonCode}${typeof item.telemetry.durationMs === 'number' ? ` · ${item.telemetry.durationMs}ms` : ''}`}
                  </p>
                )}
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                  item.state === 'completed' || item.state === 'verified'
                    ? 'bg-emerald-100 text-emerald-900'
                    : item.state === 'failed'
                      ? 'bg-rose-100 text-rose-900'
                      : item.state === 'needs_user_choice' || item.state === 'partial'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-200 text-slate-800'
                }`}
              >
                {item.telemetry?.reasonCode === 'brightness_unsupported'
                  ? 'Unsupported'
                  : item.state === 'waiting_approval'
                    ? 'Waiting for confirmation'
                    : item.state.replace(/_/g, ' ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
