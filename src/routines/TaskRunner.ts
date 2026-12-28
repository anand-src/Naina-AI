import {
  validateTaskPlanSteps,
  type RoutineTemplate,
  type TaskExecutionResult,
  type TaskPlan,
  type TaskStep,
  type TaskTotals,
} from './routineTypes';

export interface RoutineRuntimeContext {
  isPcControlEnabled: () => boolean;
  isFileGrantActive: () => boolean;
  isPrivateSession: () => boolean;
  isQuietMode: () => boolean;
  hasProjectSelected: () => boolean;
  executeStep: (
    step: TaskStep,
    signal: AbortSignal
  ) => Promise<{
    ok: boolean;
    evidence?: string;
    reason?: string;
    unverified?: boolean;
    reversible?: boolean;
  }>;
  onProgress?: (plan: TaskPlan, activeResult: TaskExecutionResult) => void;
}

const DEFAULT_TASK_TTL_MS = 5 * 60 * 1000;

function computeTotals(steps: TaskStep[]): TaskTotals {
  const completed = steps.filter((s) => s.status === 'done' && !s.unverified).length;
  const unverified = steps.filter((s) => s.status === 'done' && s.unverified).length;
  const failed = steps.filter((s) => s.status === 'failed').length;
  const cancelled = steps.filter((s) => s.status === 'cancelled').length;
  const skipped = steps.filter((s) => s.status === 'skipped').length;
  const attempted = completed + unverified + failed;
  return {
    planned: steps.length,
    attempted,
    completed,
    failed,
    cancelled,
    skipped,
    unverified,
  };
}

function buildSummary(routineName: string, totals: TaskTotals, status: TaskExecutionResult['status']): string {
  if (status === 'completed') {
    return `${routineName} poora ho gaya (${totals.completed}/${totals.planned} steps verified).`;
  }
  if (status === 'cancelled') {
    return `${routineName} cancel ho gaya (${totals.completed}/${totals.planned} done, ${totals.cancelled} cancelled, ${totals.skipped} skipped).`;
  }
  if (status === 'partial') {
    return `${routineName} adhoora raha (${totals.completed}/${totals.planned} verified, ${totals.failed} failed, ${totals.skipped} skipped, ${totals.unverified} unverified).`;
  }
  return `${routineName} fail ho gaya (${totals.failed} failed, ${totals.skipped} skipped).`;
}

export class TaskRunner {
  private generation = 0;
  private activeAbort: AbortController | null = null;
  private activeTaskId: string | null = null;
  private executedStepKeys = new Set<string>();
  private seenTurnIds = new Set<string>();

  getActiveTaskId(): string | null {
    return this.activeTaskId;
  }

  buildPlan(
    template: RoutineTemplate,
    turnId: number,
    options: { subjectOverride?: string; hasFileGrant?: boolean } = {}
  ): { ok: true; plan: TaskPlan } | { ok: false; error: string } {
    if (!template.enabled) {
      return { ok: false, error: `Routine '${template.name}' is disabled.` };
    }

    const enabledSteps = template.steps
      .filter((s) => s.enabled)
      .map((s) => {
        const nextArgs = { ...s.args };
        if (template.id === 'coding_mode' && s.tool === 'open_website' && template.docsUrl) {
          nextArgs.url = template.docsUrl;
        }
        if (template.id === 'study_mode' && s.tool === 'search_files') {
          nextArgs.query = options.subjectOverride || template.studySubject || 'bca';
        }
        return {
          ...s,
          args: nextArgs,
          status: 'waiting' as const,
        };
      });

    const validation = validateTaskPlanSteps(enabledSteps);
    if (!validation.valid || !validation.orderedIds) {
      return { ok: false, error: validation.error || 'Invalid routine plan.' };
    }

    const stepMap = new Map(enabledSteps.map((s) => [s.stepId, s]));
    const orderedSteps = validation.orderedIds.map((id) => stepMap.get(id)!);

    const unresolvedChoices: string[] = [];
    if (template.id === 'coding_mode' && !template.projectLabel?.trim()) {
      unresolvedChoices.push('No project folder selected — VS Code will open without claiming a project opened.');
    }
    if (template.id === 'study_mode' && !options.hasFileGrant) {
      unresolvedChoices.push('No authorized folder selected — pick a folder before running Study Mode file search.');
    }

    const now = Date.now();
    this.generation += 1;
    return {
      ok: true,
      plan: {
        taskId: `task_${now}_${Math.random().toString(36).slice(2, 7)}`,
        routineId: template.id,
        routineName: template.name,
        turnId,
        generation: this.generation,
        createdAt: now,
        expiresAt: now + DEFAULT_TASK_TTL_MS,
        steps: orderedSteps,
        unresolvedChoices,
      },
    };
  }

  cancelActiveTask(reason = 'cancelled_by_user'): void {
    this.generation += 1;
    if (this.activeAbort) {
      try {
        this.activeAbort.abort(reason);
      } catch {
        // ignore
      }
      this.activeAbort = null;
    }
    this.activeTaskId = null;
  }

  async runPlan(plan: TaskPlan, ctx: RoutineRuntimeContext): Promise<TaskExecutionResult> {
    const turnDedupKey = `${plan.turnId}:${plan.routineId}`;
    if (plan.turnId > 0 && this.seenTurnIds.has(turnDedupKey)) {
      const skippedSteps = plan.steps.map((s) => ({
        ...s,
        status: 'skipped' as const,
        reason: 'duplicate_turn_ignored',
      }));
      const totals = computeTotals(skippedSteps);
      return {
        taskId: plan.taskId,
        ok: false,
        partial: false,
        status: 'failed',
        totals,
        steps: skippedSteps,
        summary: `Duplicate '${plan.routineName}' callback ignored for this turn.`,
        reversibleSteps: [],
      };
    }
    if (plan.turnId > 0) this.seenTurnIds.add(turnDedupKey);

    this.cancelActiveTask('replaced_by_new_task');
    const runGen = this.generation + 1;
    this.generation = runGen;
    const abortCtrl = new AbortController();
    this.activeAbort = abortCtrl;
    this.activeTaskId = plan.taskId;

    const workingPlan: TaskPlan = {
      ...plan,
      generation: runGen,
      steps: plan.steps.map((s) => ({ ...s, status: 'waiting' })),
    };

    const emit = () => {
      const totals = computeTotals(workingPlan.steps);
      const status: TaskExecutionResult['status'] =
        totals.completed === totals.planned && totals.planned > 0
          ? 'completed'
          : totals.completed > 0
            ? 'partial'
            : totals.cancelled > 0
              ? 'cancelled'
              : 'failed';
      ctx.onProgress?.(workingPlan, {
        taskId: workingPlan.taskId,
        ok: status === 'completed',
        partial: status === 'partial',
        status,
        totals,
        steps: workingPlan.steps.map((s) => ({ ...s })),
        summary: buildSummary(workingPlan.routineName, totals, status),
        reversibleSteps: workingPlan.steps.filter((s) => s.status === 'done' && s.reversible).map((s) => s.stepId),
      });
    };

    emit();

    const completedSet = new Set<string>();
    const failedSet = new Set<string>();

    for (const step of workingPlan.steps) {
      // Stop immediately on cancel, replacement, or expiry
      if (abortCtrl.signal.aborted || this.generation !== runGen) {
        step.status = 'cancelled';
        step.reason = String(abortCtrl.signal.reason || 'cancelled');
        continue;
      }
      if (Date.now() > workingPlan.expiresAt) {
        step.status = 'cancelled';
        step.reason = 'plan_expired';
        continue;
      }

      // Check deduplication key per task+step identity
      const stepKey = `${workingPlan.taskId}:${step.stepId}`;
      if (this.executedStepKeys.has(stepKey)) {
        step.status = 'skipped';
        step.reason = 'duplicate_step_ignored';
        continue;
      }

      // Prerequisite check: dependent steps CANNOT run if any prerequisite failed/cancelled/skipped!
      const failedDep = step.dependsOn.find((d) => failedSet.has(d) || !completedSet.has(d));
      if (failedDep) {
        step.status = 'skipped';
        step.reason = `prerequisite_failed:${failedDep}`;
        failedSet.add(step.stepId);
        continue;
      }

      // Revalidate authoritative grants immediately before each effect
      if (step.requiresPcControl && !ctx.isPcControlEnabled()) {
        step.status = 'skipped';
        step.reason = 'pc_control_disabled';
        failedSet.add(step.stepId);
        continue;
      }
      if (step.requiresFileGrant && !ctx.isFileGrantActive()) {
        step.status = 'skipped';
        step.reason = 'file_scope_revoked';
        failedSet.add(step.stepId);
        continue;
      }

      if (step.tool === 'unavailable_integration') {
        step.status = 'skipped';
        step.reason = 'future_phase_13_unavailable';
        // Optional unavailable steps do NOT fail independent steps, but are counted honestly
        if (!step.optional) failedSet.add(step.stepId);
        emit();
        continue;
      }

      step.status = 'running';
      emit();

      try {
        this.executedStepKeys.add(stepKey);
        const res = await ctx.executeStep(step, abortCtrl.signal);
        // Quarantine late results after cancel / generation change!
        if (abortCtrl.signal.aborted || this.generation !== runGen) {
          step.status = 'cancelled';
          step.reason = 'late_result_quarantined';
          continue;
        }
        if (res.ok) {
          step.status = 'done';
          step.unverified = Boolean(res.unverified);
          step.evidence = res.evidence || 'Verified';
          if (res.reversible !== undefined) step.reversible = res.reversible;
          completedSet.add(step.stepId);
        } else {
          step.status = 'failed';
          step.reason = res.reason || 'step_failed';
          failedSet.add(step.stepId);
        }
      } catch (err) {
        if (abortCtrl.signal.aborted || this.generation !== runGen) {
          step.status = 'cancelled';
          step.reason = 'cancelled_in_flight';
        } else {
          step.status = 'failed';
          step.reason = err instanceof Error ? err.message : 'step_error';
          failedSet.add(step.stepId);
        }
      }
      emit();
    }

    if (this.generation === runGen) {
      this.activeAbort = null;
      this.activeTaskId = null;
    }

    const totals = computeTotals(workingPlan.steps);
    const allVerified = totals.completed === totals.planned && totals.planned > 0;
    const status: TaskExecutionResult['status'] = allVerified
      ? 'completed'
      : totals.completed > 0
        ? 'partial'
        : totals.cancelled > 0
          ? 'cancelled'
          : 'failed';

    return {
      taskId: workingPlan.taskId,
      ok: allVerified,
      partial: status === 'partial',
      status,
      totals,
      steps: workingPlan.steps.map((s) => ({ ...s })),
      summary: buildSummary(workingPlan.routineName, totals, status),
      reversibleSteps: workingPlan.steps.filter((s) => s.status === 'done' && s.reversible).map((s) => s.stepId),
    };
  }
}
