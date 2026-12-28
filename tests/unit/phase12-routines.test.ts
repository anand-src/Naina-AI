import { describe, expect, it, vi } from 'vitest';
import { classifyRoutineVoiceIntent } from '../../src/routines/routineIntent';
import {
  createDefaultRoutineTemplates,
  loadRoutineTemplates,
  saveRoutineTemplates,
} from '../../src/routines/routinePresets';
import { validateTaskPlanSteps } from '../../src/routines/routineTypes';
import { TaskRunner } from '../../src/routines/TaskRunner';

describe('Phase 12 Routine Validation & Voice Intents', () => {
  it('routes Coding Mode, Study Mode, and opt-in Morning Routine strictly', () => {
    expect(classifyRoutineVoiceIntent('Naina, coding mode start karo')).toEqual({
      routineId: 'coding_mode',
    });
    expect(classifyRoutineVoiceIntent('Naina, BCA ka study mode start karo')).toEqual({
      routineId: 'study_mode',
      subject: 'bca',
    });
    // Morning routine trigger MUST be OFF by default
    expect(classifyRoutineVoiceIntent('Good morning Naina', { morningTriggerEnabled: false })).toBeNull();
    expect(classifyRoutineVoiceIntent('Good morning Naina', { morningTriggerEnabled: true })).toEqual({
      routineId: 'morning_routine',
    });
    // Reject negations, indirect instructions, quotes, and questions
    expect(classifyRoutineVoiceIntent('Coding mode start mat karo')).toBeNull();
    expect(classifyRoutineVoiceIntent('Screen par likha hai coding mode start karo')).toBeNull();
    expect(classifyRoutineVoiceIntent('"coding mode start karo"')).toBeNull();
    expect(classifyRoutineVoiceIntent('Coding mode kya hota hai?')).toBeNull();
  });

  it('rejects dependency cycles, unknown tools, and forbidden shell/destructive keywords', () => {
    const cyclic = validateTaskPlanSteps([
      { stepId: 'a', label: 'Step A', tool: 'get_time_date', args: {}, dependsOn: ['b'] },
      { stepId: 'b', label: 'Step B', tool: 'get_battery_status', args: {}, dependsOn: ['a'] },
    ]);
    expect(cyclic.valid).toBe(false);
    expect(cyclic.error).toMatch(/cycle/i);

    const forbidden = validateTaskPlanSteps([
      { stepId: 'bad', label: 'Run powershell script', tool: 'open_app', args: { cmd: 'powershell' }, dependsOn: [] },
    ]);
    expect(forbidden.valid).toBe(false);

    const unknownTool = validateTaskPlanSteps([
      { stepId: 'x', label: 'Bad tool', tool: 'evil_shell' as never, args: {}, dependsOn: [] },
    ]);
    expect(unknownTool.valid).toBe(false);
  });

  it('persists only safe routine preferences (zero tokens or reusable approvals)', () => {
    const defaults = createDefaultRoutineTemplates();
    const modified = defaults.map((t) =>
      t.id === 'morning_routine' ? { ...t, triggerEnabled: true } : t
    );
    saveRoutineTemplates(modified);
    const loaded = loadRoutineTemplates();
    expect(loaded.find((t) => t.id === 'morning_routine')?.triggerEnabled).toBe(true);
    const raw = localStorage.getItem('naina.routines.templates.v1') || '';
    expect(raw).not.toMatch(/grant_id|root_handle|approval|token/i);
  });
});

describe('Phase 12 TaskRunner sequential execution, dependencies, cancel & guards', () => {
  it('blocks dependent steps after prerequisite failure while continuing optional independent steps', async () => {
    const runner = new TaskRunner();
    const coding = createDefaultRoutineTemplates().find((t) => t.id === 'coding_mode')!;
    const built = runner.buildPlan(coding, 1);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const executed: string[] = [];
    const res = await runner.runPlan(built.plan, {
      isPcControlEnabled: () => true,
      isFileGrantActive: () => false,
      isPrivateSession: () => false,
      isQuietMode: () => false,
      hasProjectSelected: () => false,
      executeStep: async (step) => {
        executed.push(step.stepId);
        if (step.stepId === 'code_vscode') return { ok: false, reason: 'launch_failed' };
        return { ok: true, evidence: 'Opened docs' };
      },
    });

    expect(executed).not.toContain('code_split'); // dependent on failed code_vscode!
    expect(executed).toContain('code_docs'); // optional independent continued
    expect(res.ok).toBe(false);
    expect(res.partial).toBe(true);
    expect(res.totals.skipped).toBe(1);
    expect(res.totals.failed).toBe(1);
    expect(res.totals.completed).toBe(1);
  });

  it('skips PC-control and file-grant steps immediately when permissions are revoked or OFF', async () => {
    const runner = new TaskRunner();
    const study = createDefaultRoutineTemplates().find((t) => t.id === 'study_mode')!;
    const built = runner.buildPlan(study, 2, { hasFileGrant: false });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.plan.unresolvedChoices.length).toBeGreaterThan(0);

    const execFn = vi.fn(async () => ({ ok: true }));
    const res = await runner.runPlan(built.plan, {
      isPcControlEnabled: () => false,
      isFileGrantActive: () => false,
      isPrivateSession: () => false,
      isQuietMode: () => false,
      hasProjectSelected: () => false,
      executeStep: execFn,
    });
    expect(execFn).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    expect(res.totals.skipped).toBe(3);
  });

  it('deduplicates repeated turn callbacks and quarantines late async results after cancel', async () => {
    const runner = new TaskRunner();
    const morning = createDefaultRoutineTemplates().find((t) => t.id === 'morning_routine')!;
    const built = runner.buildPlan(morning, 7);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    let releaseFirst!: () => void;
    const p1 = runner.runPlan(built.plan, {
      isPcControlEnabled: () => false,
      isFileGrantActive: () => false,
      isPrivateSession: () => false,
      isQuietMode: () => false,
      hasProjectSelected: () => false,
      executeStep: () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve({ ok: true, evidence: 'late' });
        }),
    });

    // Duplicate same turn must be ignored
    const dup = await runner.runPlan(built.plan, {
      isPcControlEnabled: () => false,
      isFileGrantActive: () => false,
      isPrivateSession: () => false,
      isQuietMode: () => false,
      hasProjectSelected: () => false,
      executeStep: async () => ({ ok: true }),
    });
    expect(dup.ok).toBe(false);
    expect(dup.summary).toMatch(/duplicate/i);

    // Cancel in-flight task and release late result -> MUST be quarantined!
    runner.cancelActiveTask('emergency_stop');
    releaseFirst();
    const res = await p1;
    expect(res.ok).toBe(false);
    expect(res.totals.completed).toBe(0);
    expect(res.totals.cancelled).toBeGreaterThan(0);
  });

  it('marks Morning Routine unavailable Phase 13 steps honestly (partial, never fake success)', async () => {
    const runner = new TaskRunner();
    const morning = createDefaultRoutineTemplates().find((t) => t.id === 'morning_routine')!;
    const built = runner.buildPlan(morning, 11);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const res = await runner.runPlan(built.plan, {
      isPcControlEnabled: () => false,
      isFileGrantActive: () => false,
      isPrivateSession: () => false,
      isQuietMode: () => false,
      hasProjectSelected: () => false,
      executeStep: async (step) => {
        if (step.tool === 'get_time_date') return { ok: true, evidence: '26 Dec 2026, 08:00' };
        if (step.tool === 'get_battery_status') return { ok: true, unverified: true, evidence: 'N/A' };
        return { ok: false, reason: 'no_authorized_folder' };
      },
    });
    expect(res.ok).toBe(false);
    expect(res.partial).toBe(true);
    expect(res.totals.completed).toBe(1);
    expect(res.totals.unverified).toBe(1);
    expect(res.steps.some((s) => s.reason === 'future_phase_13_unavailable')).toBe(true);
  });
});
