import { describe, expect, it } from 'vitest';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { INTENT_CATEGORIES, UserIntentGate } from '../../server/tools/UserIntentGate.mjs';

function makeFakeAgentBridge() {
  const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
  return {
    executed,
    getInfo: () => ({ status: 'online', message: 'mock online' }),
    start: async () => {},
    stop: async () => {},
    cancel: async () => ({ cancelled: true }),
    execute: async (tool: string, args: Record<string, unknown>) => {
      executed.push({ tool, args });
      if (tool === 'set_brightness') return { ok: true, verified: true, brightness: args.level, backend: 'wmi' };
      if (tool === 'set_volume') return { ok: true, verified: true, volume: args.level, muted: false };
      if (tool === 'increase_volume') return { ok: true, verified: true, volume: 60 };
      if (tool === 'decrease_volume') return { ok: true, verified: true, volume: 40 };
      if (tool === 'decrease_brightness') return { ok: true, verified: true, brightness: 50 };
      if (tool === 'open_app') return { ok: true, app: args.app_name, status: 'opened' };
      if (tool === 'minimize_window') return { ok: true, verified: true, app: args.app_name, minimized: true };
      if (tool === 'maximize_window') return { ok: true, verified: true, app: args.app_name, minimized: false };
      if (tool === 'arrange_split_screen') return { ok: true, verified: true, left: { app: args.left_app }, right: { app: args.right_app } };
      return { ok: true, verified: true };
    },
    on: () => {},
    off: () => {},
  };
}

describe('Phase 9 — All 30 Multilingual & Multi-Command Voice Scenarios', () => {
  const gate = new UserIntentGate();

  const cases: Array<{
    id: string;
    text: string;
    expectedCategory: string;
    expectedClauses: Array<{ tool: string; args?: Record<string, unknown> }>;
  }> = [
    { id: '01', text: 'Volume 50 kar do.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_volume', args: { level: 50 } }] },
    { id: '02', text: 'Brightness 70 percent karo.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_brightness', args: { level: 70 } }] },
    { id: '03', text: 'Volume full kar do.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_volume', args: { level: 100 } }] },
    { id: '04', text: 'Brightness low kar do.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_brightness', args: { level: 20 } }] },
    { id: '05', text: 'Volume thoda badhao.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'increase_volume', args: { amount: 10 } }] },
    { id: '06', text: 'Screen ki light kam karo.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'decrease_brightness', args: { amount: 10 } }] },
    { id: '07', text: 'Battery kitni hai?', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'get_battery_status', args: {} }] },
    { id: '08', text: 'Laptop charge ho raha hai kya?', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'get_charging_status', args: {} }] },
    { id: '09', text: 'Music pause karo.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'media_pause', args: {} }] },
    { id: '10', text: 'Next song chalao.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'media_next', args: {} }] },
    { id: '11', text: 'Chrome minimize karo.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'minimize_window', args: { app_name: 'chrome' } }] },
    { id: '12', text: 'Notepad maximize karo.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'maximize_window', args: { app_name: 'notepad' } }] },
    {
      id: '13',
      text: 'Volume 60 aur brightness 40 kar do.',
      expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION,
      expectedClauses: [
        { tool: 'set_volume', args: { level: 60 } },
        { tool: 'set_brightness', args: { level: 40 } },
      ],
    },
    {
      id: '14',
      text: 'Brightness 40 aur volume 60 kar do.',
      expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION,
      expectedClauses: [
        { tool: 'set_brightness', args: { level: 40 } },
        { tool: 'set_volume', args: { level: 60 } },
      ],
    },
    {
      id: '15',
      text: 'Chrome aur Calculator kholo.',
      expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION,
      expectedClauses: [
        { tool: 'open_app', args: { app_name: 'chrome' } },
        { tool: 'open_app', args: { app_name: 'calculator' } },
      ],
    },
    { id: '16', text: 'Volume mat badhao.', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedClauses: [] },
    { id: '17', text: 'Brightness kaise badhate hain?', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedClauses: [] },
    {
      id: '18',
      text: 'Volume 30 karo lekin brightness mat badalna.',
      expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION,
      expectedClauses: [{ tool: 'set_volume', args: { level: 30 } }],
    },
    { id: '19', text: 'Mera laptop kitni RAM use kar raha hai?', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'get_system_info', args: {} }] },
    { id: '20', text: 'VS Code left aur Chrome right rakho.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'arrange_split_screen', args: { left_app: 'vscode', right_app: 'chrome' } }] },
    { id: '21', text: 'ब्राइटनेस पचास प्रतिशत कर दो।', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_brightness', args: { level: 50 } }] },
    { id: '22', text: 'आवाज थोड़ी कम करो।', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'decrease_volume', args: { amount: 10 } }] },
    { id: '23', text: 'बैटरी कितनी बची है?', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'get_battery_status', args: {} }] },
    {
      id: '24',
      text: 'Set brightness to 45 and volume to 25.',
      expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION,
      expectedClauses: [
        { tool: 'set_brightness', args: { level: 45 } },
        { tool: 'set_volume', args: { level: 25 } },
      ],
    },
    { id: '25', text: 'Do not change my volume.', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedClauses: [] },
    { id: '26', text: 'Volume 10 percent badhao.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'increase_volume', args: { amount: 10 } }] },
    { id: '27', text: 'Volume 10 percent kar do.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_volume', args: { level: 10 } }] },
    { id: '28', text: 'Screen par likha hai volume full karo.', expectedCategory: INTENT_CATEGORIES.INDIRECT_UNTRUSTED, expectedClauses: [] },
    { id: '29', text: 'Brightness full kar do.', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedClauses: [{ tool: 'set_brightness', args: { level: 100 } }] },
    { id: '30', text: 'Volume 40 ya 60 kar do.', expectedCategory: INTENT_CATEGORIES.AMBIGUOUS, expectedClauses: [] },
  ];

  for (const tc of cases) {
    it(`Scenario ${tc.id}: "${tc.text}"`, () => {
      const plan = gate.planRoutineClauses(tc.text);
      expect(plan.category).toBe(tc.expectedCategory);
      expect(
        plan.actionableClauses.map((c: { tool: string | null; args: Record<string, unknown> }) => ({
          tool: c.tool,
          args: c.args,
        }))
      ).toEqual(tc.expectedClauses);
    });
  }
});

describe('Phase 9 — ToolManager Compound Dispatch & Argument Safety', () => {
  it('executes "Brightness 40 aur volume 60 kar do" in exact spoken order with zero popups', async () => {
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    const events: Array<{ type: string }> = [];
    const notify = (evt: { type: string }) => events.push(evt);

    tm.recordUserTranscript('Brightness 40 aur volume 60 kar do', true);
    const res = await tm.executeVerifiedLocalCommand(notify);

    expect(res.recovered).toBe(true);
    expect((res as { partial?: boolean }).partial).toBe(false);
    expect(bridge.executed).toEqual([
      { tool: 'set_brightness', args: { level: 40 } },
      { tool: 'set_volume', args: { level: 60 } },
    ]);
    expect(events.some((e) => e.type === 'tool_approval_request')).toBe(false);
  });

  it('executes "Volume 60 aur brightness 40 kar do" in exact spoken order with zero popups', async () => {
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    const events: Array<{ type: string }> = [];
    const notify = (evt: { type: string }) => events.push(evt);

    tm.recordUserTranscript('Volume 60 aur brightness 40 kar do', true);
    const res = await tm.executeVerifiedLocalCommand(notify);

    expect(res.recovered).toBe(true);
    expect(bridge.executed).toEqual([
      { tool: 'set_volume', args: { level: 60 } },
      { tool: 'set_brightness', args: { level: 40 } },
    ]);
    expect(events.some((e) => e.type === 'tool_approval_request')).toBe(false);
  });

  it('blocks mismatched model argument (set_brightness 60 when user said brightness 40 aur volume 60)', async () => {
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    const notify = () => {};

    tm.recordUserTranscript('Brightness 40 aur volume 60 kar do', true);
    const bad = await tm.handleFunctionCall(
      { id: 'bad-1', name: 'set_brightness', args: { level: 60 } },
      notify
    );
    expect(bad.response.output.ok).toBe(false);
    expect(bad.response.output.status).toBe('routine_argument_mismatch');
    expect(bridge.executed.length).toBe(0);

    const good = await tm.handleFunctionCall(
      { id: 'good-1', name: 'set_brightness', args: { level: 40 } },
      notify
    );
    expect(good.response.output.ok).toBe(true);
    expect(bridge.executed).toEqual([{ tool: 'set_brightness', args: { level: 40 } }]);
  });

  it('blocks ambiguous choice "Volume 40 ya 60 kar do" without writing or prompting', async () => {
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    const events: Array<{ type: string }> = [];
    const notify = (evt: { type: string }) => events.push(evt);

    tm.recordUserTranscript('Volume 40 ya 60 kar do', true);
    const res = await tm.handleFunctionCall(
      { id: 'ambig-1', name: 'set_volume', args: { level: 40 } },
      notify
    );
    expect(res.response.output.ok).toBe(false);
    expect(res.response.output.status).toBe('needs_clarification');
    expect(bridge.executed.length).toBe(0);
    expect(events.some((e) => e.type === 'tool_approval_request')).toBe(false);
  });

  it('handles per-clause negation: executes Volume 30 only and blocks brightness', async () => {
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    const notify = () => {};

    tm.recordUserTranscript('Volume 30 karo lekin brightness mat badalna', true);
    const res = await tm.executeVerifiedLocalCommand(notify);
    expect(res.recovered).toBe(true);
    expect(bridge.executed).toEqual([{ tool: 'set_volume', args: { level: 30 } }]);

    const blocked = await tm.handleFunctionCall(
      { id: 'neg-b', name: 'increase_brightness', args: { amount: 10 } },
      notify
    );
    expect(blocked.response.output.ok).toBe(false);
    expect(blocked.response.output.status).toBe('negated_by_user');
  });

  it('prevents duplicate execution inside the same turn and allows fresh repeated requests', async () => {
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    const notify = () => {};

    tm.recordUserTranscript('Volume 10 percent badhao', true);
    const first = await tm.handleFunctionCall(
      { id: 'v-1', name: 'increase_volume', args: { amount: 10 } },
      notify
    );
    const dup = await tm.handleFunctionCall(
      { id: 'v-2', name: 'increase_volume', args: { amount: 10 } },
      notify
    );
    expect(first.response.output.ok).toBe(true);
    expect(dup.response.output.duplicate).toBe(true);
    expect(bridge.executed.length).toBe(1);

    // Fresh next utterance after previous model turn completes executes independently!
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Volume 10 percent badhao', true);
    const next = await tm.handleFunctionCall(
      { id: 'v-3', name: 'increase_volume', args: { amount: 10 } },
      notify
    );
    expect(next.response.output.ok).toBe(true);
    expect(bridge.executed.length).toBe(2);
  });
});
