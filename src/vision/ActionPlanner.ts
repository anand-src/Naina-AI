import type { TaskStepItem } from '../types';

export interface PlannedStep {
  id: string;
  label: string;
  run: () => Promise<{ ok: boolean; needsUserChoice?: boolean; cancelled?: boolean; error?: string }>;
}

export class ActionPlanner {
  private steps: TaskStepItem[] = [];
  private cancelled = false;
  private onUpdate?: (steps: TaskStepItem[]) => void;

  constructor(onUpdate?: (steps: TaskStepItem[]) => void) {
    this.onUpdate = onUpdate;
  }

  getSteps(): TaskStepItem[] {
    return [...this.steps];
  }

  cancel(): void {
    this.cancelled = true;
    this.steps = this.steps.map((step) =>
      step.status === 'pending' || step.status === 'in_progress'
        ? { ...step, status: 'cancelled' }
        : step
    );
    this.emit();
  }

  async runSequential(plan: PlannedStep[]): Promise<{
    completed: boolean;
    stoppedAtStepId?: string;
    status: 'completed' | 'needs_user_choice' | 'failed' | 'cancelled';
  }> {
    this.cancelled = false;
    this.steps = plan.map((p) => ({
      id: p.id,
      label: p.label,
      status: 'pending',
    }));
    this.emit();

    for (let i = 0; i < plan.length; i++) {
      if (this.cancelled) {
        this.cancel();
        return { completed: false, stoppedAtStepId: plan[i].id, status: 'cancelled' };
      }

      this.steps[i] = { ...this.steps[i], status: 'in_progress' };
      this.emit();

      try {
        const res = await plan[i].run();
        if (this.cancelled || res.cancelled) {
          this.steps[i] = { ...this.steps[i], status: 'cancelled' };
          this.cancelRemaining(i + 1);
          return { completed: false, stoppedAtStepId: plan[i].id, status: 'cancelled' };
        }
        if (res.needsUserChoice) {
          this.steps[i] = { ...this.steps[i], status: 'needs_user_choice' };
          // Never continue dependent steps when user input is needed
          this.emit();
          return { completed: false, stoppedAtStepId: plan[i].id, status: 'needs_user_choice' };
        }
        if (!res.ok) {
          this.steps[i] = { ...this.steps[i], status: 'failed' };
          this.cancelRemaining(i + 1);
          return { completed: false, stoppedAtStepId: plan[i].id, status: 'failed' };
        }

        this.steps[i] = { ...this.steps[i], status: 'completed' };
        this.emit();
      } catch {
        this.steps[i] = { ...this.steps[i], status: 'failed' };
        this.cancelRemaining(i + 1);
        return { completed: false, stoppedAtStepId: plan[i].id, status: 'failed' };
      }
    }

    return { completed: true, status: 'completed' };
  }

  private cancelRemaining(startIndex: number): void {
    for (let j = startIndex; j < this.steps.length; j++) {
      this.steps[j] = { ...this.steps[j], status: 'cancelled' };
    }
    this.emit();
  }

  private emit(): void {
    this.onUpdate?.([...this.steps]);
  }
}
