import { useState } from 'react';
import type {
  RoutineTemplate,
  TaskExecutionResult,
  TaskPlan,
  TaskStepStatus,
} from '../routines/routineTypes';

interface RoutinesPanelProps {
  templates: RoutineTemplate[];
  activePlan: TaskPlan | null;
  activeResult: TaskExecutionResult | null;
  isRunning: boolean;
  pcControlEnabled: boolean;
  hasAuthorizedFolder: boolean;
  onUpdateTemplates: (next: RoutineTemplate[]) => void;
  onResetTemplates: () => void;
  onPreviewRoutine: (template: RoutineTemplate) => void;
  onRunRoutine: (plan: TaskPlan) => void;
  onCancelTask: () => void;
  onDismissPreview: () => void;
}

const STATUS_BADGE: Record<TaskStepStatus, string> = {
  waiting: 'bg-inset text-soft',
  running: 'bg-action/30 text-accent',
  done: 'bg-emerald-900/40 text-emerald-300',
  failed: 'bg-rose-900/40 text-rose-300',
  cancelled: 'bg-amber-900/40 text-amber-300',
  skipped: 'bg-inset text-amber-300',
};

export function RoutinesPanel({
  templates,
  activePlan,
  activeResult,
  isRunning,
  pcControlEnabled,
  hasAuthorizedFolder,
  onUpdateTemplates,
  onResetTemplates,
  onPreviewRoutine,
  onRunRoutine,
  onCancelTask,
  onDismissPreview,
}: RoutinesPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const patchTemplate = (id: string, patch: Partial<RoutineTemplate>) => {
    onUpdateTemplates(templates.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const toggleStep = (routineId: string, stepId: string, enabled: boolean) => {
    onUpdateTemplates(
      templates.map((t) =>
        t.id === routineId
          ? { ...t, steps: t.steps.map((s) => (s.stepId === stepId ? { ...s, enabled } : s)) }
          : t
      )
    );
  };

  return (
    <section
      aria-label="Task routines and multi-step execution"
      data-testid="routines-panel-section"
      className="flex flex-col gap-2.5 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Routines &amp; Multi-Step Task Execution</h3>
          <p className="text-xs text-soft">
            Saved routines are preference templates only — current permissions are verified immediately before every step.
          </p>
        </div>
        <div className="flex gap-1.5">
          {expanded && (
            <button
              type="button"
              data-testid="routines-reset-btn"
              onClick={onResetTemplates}
              className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] text-soft hover:bg-raised"
            >
              Reset defaults
            </button>
          )}
          <button
            type="button"
            data-testid="routines-expand-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-accent hover:bg-raised"
          >
            {expanded ? 'Hide routines' : 'Open routines'}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="flex flex-col gap-2.5 text-xs">
          {/* Active preview or running task */}
          {activePlan && (
            <div
              data-testid="routine-active-plan"
              className="flex flex-col gap-2 rounded-lg border border-accent/60 bg-surface p-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-ink">
                  {isRunning ? `Running: ${activePlan.routineName}` : `Preview: ${activePlan.routineName}`} ({activePlan.steps.length} step(s))
                </strong>
                <div className="flex gap-1.5">
                  {isRunning ? (
                    <button
                      type="button"
                      data-testid="routine-cancel-btn"
                      onClick={onCancelTask}
                      className="rounded bg-[#9e2a2b] px-2.5 py-0.5 text-[11px] font-semibold text-white"
                    >
                      Cancel task
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        data-testid="routine-dismiss-btn"
                        onClick={onDismissPreview}
                        className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] text-soft"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        data-testid="routine-run-btn"
                        onClick={() => onRunRoutine(activePlan)}
                        className="rounded bg-action px-2.5 py-0.5 text-[11px] font-semibold text-white"
                      >
                        Run routine
                      </button>
                    </>
                  )}
                </div>
              </div>

              {activePlan.unresolvedChoices.length > 0 && (
                <ul className="rounded bg-amber-900/20 px-2 py-1 text-[11px] text-amber-300">
                  {activePlan.unresolvedChoices.map((u, idx) => (
                    <li key={idx}>• {u}</li>
                  ))}
                </ul>
              )}

              <ol className="space-y-1 text-[11px]">
                {(activeResult?.steps || activePlan.steps).map((s, idx) => (
                  <li key={s.stepId} className="flex items-center justify-between gap-2 rounded bg-inset px-2 py-1">
                    <span className="min-w-0 flex-1 truncate text-ink">
                      {idx + 1}. {s.label}
                      {s.reason ? <span className="ml-1 text-[10px] text-amber-300">({s.reason})</span> : null}
                      {s.evidence ? <span className="ml-1 text-[10px] text-emerald-300">— {s.evidence}</span> : null}
                    </span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase ${STATUS_BADGE[s.status]}`}>
                      {s.status}
                    </span>
                  </li>
                ))}
              </ol>

              {activeResult && (
                <div data-testid="routine-result-summary" className="rounded bg-inset p-2 text-[11px] text-accent">
                  <strong>{activeResult.summary}</strong>
                  <p className="mt-0.5 text-[10px] text-soft">
                    Planned: {activeResult.totals.planned} · Attempted: {activeResult.totals.attempted} · Completed: {activeResult.totals.completed} · Failed: {activeResult.totals.failed} · Cancelled: {activeResult.totals.cancelled} · Skipped: {activeResult.totals.skipped} · Unverified: {activeResult.totals.unverified}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Routine template cards */}
          <div className="grid gap-2 sm:grid-cols-1">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                data-testid={`routine-card-${tpl.id}`}
                className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-ink">{tpl.name}</strong>
                    <span className="ml-2 text-[10px] text-soft">Voice: “{tpl.voiceHint}”</span>
                    <p className="text-[11px] text-soft">{tpl.description}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-[11px] text-soft">
                      <input
                        type="checkbox"
                        checked={tpl.enabled}
                        onChange={(e) => patchTemplate(tpl.id, { enabled: e.target.checked })}
                        className="accent-accent"
                      />
                      Enabled
                    </label>
                    <button
                      type="button"
                      data-testid={`routine-preview-${tpl.id}`}
                      disabled={!tpl.enabled || isRunning}
                      onClick={() => onPreviewRoutine(tpl)}
                      className="rounded border border-accent/60 bg-action/20 px-2 py-0.5 text-[11px] font-semibold text-accent disabled:opacity-50"
                    >
                      Preview
                    </button>
                  </div>
                </div>

                {/* Preset-specific editable fields */}
                {tpl.id === 'coding_mode' && (
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={tpl.projectLabel || ''}
                      onChange={(e) => patchTemplate(tpl.id, { projectLabel: e.target.value })}
                      placeholder="Project label (optional)"
                      className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    />
                    <input
                      type="url"
                      value={tpl.docsUrl || ''}
                      onChange={(e) => patchTemplate(tpl.id, { docsUrl: e.target.value })}
                      placeholder="https://react.dev/learn"
                      className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    />
                  </div>
                )}

                {tpl.id === 'study_mode' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={tpl.studySubject || ''}
                      onChange={(e) => patchTemplate(tpl.id, { studySubject: e.target.value })}
                      placeholder="Subject filter (e.g. bca, dbms)"
                      className="w-48 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    />
                    <span className="text-[10px] text-soft">
                      Authorized folder: {hasAuthorizedFolder ? 'Ready' : 'Pick folder in Files & Tools'}
                    </span>
                  </div>
                )}

                {tpl.id === 'morning_routine' && (
                  <label className="flex items-center gap-1.5 text-[11px] text-amber-300">
                    <input
                      type="checkbox"
                      data-testid="morning-trigger-optin"
                      checked={tpl.triggerEnabled}
                      onChange={(e) => patchTemplate(tpl.id, { triggerEnabled: e.target.checked })}
                      className="accent-accent"
                    />
                    Allow “Good morning Naina” voice trigger (explicit opt-in; OFF by default)
                  </label>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {tpl.steps.map((s) => (
                    <label
                      key={s.stepId}
                      className="flex items-center gap-1 rounded border border-line bg-inset px-1.5 py-0.5 text-[10px] text-soft"
                    >
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) => toggleStep(tpl.id, s.stepId, e.target.checked)}
                        className="accent-accent"
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
                {!pcControlEnabled && tpl.steps.some((s) => s.requiresPcControl && s.enabled) && (
                  <p className="text-[10px] text-soft">
                    Note: Steps requiring Windows PC Control will be skipped while PC Control is OFF.
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
