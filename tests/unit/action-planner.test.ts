import { describe, expect, it } from 'vitest';
import type { TaskStepItem } from '../../src/types';
import { ActionPlanner } from '../../src/vision/ActionPlanner';

describe('ActionPlanner sequential multi-step dependency gating', () => {
  it('runs dependent steps in order when earlier steps succeed', async () => {
    const snapshots: TaskStepItem[][] = [];
    const planner = new ActionPlanner((steps) => snapshots.push(steps));

    const res = await planner.runSequential([
      { id: 'open', label: 'Open Notepad directly', run: async () => ({ ok: true }) },
      { id: 'verify', label: 'Verify blank editor', run: async () => ({ ok: true }) },
      { id: 'type', label: 'Insert approved text', run: async () => ({ ok: true }) },
    ]);

    expect(res).toEqual({ completed: true, status: 'completed' });
    expect(snapshots[snapshots.length - 1].map((s) => s.status)).toEqual([
      'completed',
      'completed',
      'completed',
    ]);
  });

  it('halts dependent steps immediately when an earlier step fails, cancels, or needs user input', async () => {
    const ran: string[] = [];
    const planner = new ActionPlanner();

    const res = await planner.runSequential([
      {
        id: 'open',
        label: 'Open Chrome',
        run: async () => {
          ran.push('open');
          return { ok: true, needsUserChoice: true };
        },
      },
      {
        id: 'nav',
        label: 'Navigate to page',
        run: async () => {
          ran.push('nav');
          return { ok: true };
        },
      },
    ]);

    expect(res).toEqual({
      completed: false,
      stoppedAtStepId: 'open',
      status: 'needs_user_choice',
    });
    expect(ran).toEqual(['open']);

    const ran2: string[] = [];
    const res2 = await planner.runSequential([
      {
        id: 's1',
        label: 'Verify blank document',
        run: async () => {
          ran2.push('s1');
          return { ok: false, error: 'Existing text found' };
        },
      },
      {
        id: 's2',
        label: 'Insert text',
        run: async () => {
          ran2.push('s2');
          return { ok: true };
        },
      },
    ]);
    expect(res2).toEqual({ completed: false, stoppedAtStepId: 's1', status: 'failed' });
    expect(ran2).toEqual(['s1']);
  });
});
