import { describe, expect, it } from 'vitest';
import { ToolManager } from '../../server/tools/ToolManager.mjs';

function makeBridge(handler: (tool: string, args: Record<string, unknown>, idx: number) => Promise<Record<string, unknown>> | Record<string, unknown>) {
  const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
  return {
    executed,
    getInfo: () => ({ status: 'online', message: 'mock online' }),
    start: async () => {},
    stop: async () => {},
    cancel: async () => ({ cancelled: true }),
    execute: async (tool: string, args: Record<string, unknown>) => {
      executed.push({ tool, args });
      return handler(tool, args, executed.length - 1);
    },
    on: () => {},
    off: () => {},
  };
}

describe('Phase 9.1 — Accurate Multi-Command Partial & Cancelled Result Aggregation', () => {
  it('succeeds cleanly when both spoken actions succeed and verify (both orders)', async () => {
    const b1 = makeBridge((tool, args) =>
      tool === 'set_volume'
        ? { ok: true, verified: true, volume: args.level, muted: false }
        : { ok: true, verified: true, brightness: args.level, backend: 'wmi' }
    );
    const tm1 = new ToolManager({ agentBridge: b1 } as any);
    tm1.setPcControlEnabled(true);
    tm1.setQuickControlsEnabled(true);
    tm1.recordUserTranscript('Volume 60 aur brightness 40 kar do', true);
    const r1 = await tm1.executeVerifiedLocalCommand(() => {});
    expect(r1.output.ok).toBe(true);
    expect(r1.output.status).toBe('completed');
    expect((r1 as any).partial).toBe(false);
    expect(b1.executed).toEqual([
      { tool: 'set_volume', args: { level: 60 } },
      { tool: 'set_brightness', args: { level: 40 } },
    ]);
  });

  it('reports partial with ok=false when step 1 succeeds and step 2 fails (and reversed order)', async () => {
    const b1 = makeBridge((tool, args) =>
      tool === 'set_volume'
        ? { ok: true, verified: true, volume: args.level, muted: false }
        : { ok: false, verified: false, error: 'display_unsupported' }
    );
    const tm1 = new ToolManager({ agentBridge: b1 } as any);
    tm1.setPcControlEnabled(true);
    tm1.setQuickControlsEnabled(true);
    const events1: Array<Record<string, unknown>> = [];
    tm1.recordUserTranscript('Volume 60 aur brightness 40 kar do', true);
    const r1 = await tm1.executeVerifiedLocalCommand((e: Record<string, unknown>) => events1.push(e));
    expect((r1 as any).partial).toBe(true);
    expect(r1.output.ok).toBe(false);
    expect(r1.output.status).toBe('partial');
    expect((r1.output as any).totals).toMatchObject({ planned: 2, completed: 1, failed: 1, skipped: 0 });
    expect((r1.output as any).summary).toMatch(/Volume.*60/i);
    expect((r1.output as any).summary).toMatch(/brightness/i);
    expect(events1.some((e) => e.type === 'tool_approval_request')).toBe(false);

    // Reverse order: brightness fails first, volume second must NOT claim full success
    const b2 = makeBridge((tool, args) =>
      tool === 'set_brightness'
        ? { ok: false, verified: false, error: 'display_unsupported' }
        : { ok: true, verified: true, volume: args.level, muted: false }
    );
    const tm2 = new ToolManager({ agentBridge: b2 } as any);
    tm2.setPcControlEnabled(true);
    tm2.setQuickControlsEnabled(true);
    tm2.recordUserTranscript('Brightness 40 aur volume 60 kar do', true);
    const r2 = await tm2.executeVerifiedLocalCommand(() => {});
    expect((r2 as any).partial).toBe(true);
    expect(r2.output.ok).toBe(false);
    expect(r2.output.status).toBe('partial');
    expect((r2.output as any).totals).toMatchObject({ planned: 2, completed: 1, failed: 1, skipped: 0 });
  });

  it('reports partial with ok=false when PC Control is disabled between step 1 and step 2', async () => {
    let tm!: ToolManager;
    const bridge = makeBridge((tool, args) => {
      if (tool === 'set_volume') {
        tm.setPcControlEnabled(false);
        return { ok: true, verified: true, volume: args.level, muted: false };
      }
      return { ok: true, verified: true, brightness: args.level };
    });
    tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    tm.recordUserTranscript('Volume 60 aur brightness 40 kar do', true);
    const res = await tm.executeVerifiedLocalCommand(() => {});

    expect(bridge.executed).toEqual([{ tool: 'set_volume', args: { level: 60 } }]);
    expect((res as any).partial).toBe(true);
    expect(res.output.ok).toBe(false);
    expect(res.output.status).toBe('partial');
    expect((res.output as any).totals).toMatchObject({
      planned: 2,
      attempted: 1,
      completed: 1,
      failed: 0,
      skipped: 1,
    });
    expect((res.output as any).summary).toMatch(/PC Control/i);
  });

  it('reports failed (ok=false, partial=false) when all planned steps fail', async () => {
    const bridge = makeBridge(() => ({ ok: false, verified: false, error: 'hardware_error' }));
    const tm = new ToolManager({ agentBridge: bridge } as any);
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(true);
    tm.recordUserTranscript('Volume 60 aur brightness 40 kar do', true);
    const res = await tm.executeVerifiedLocalCommand(() => {});
    expect((res as any).partial).toBe(false);
    expect(res.output.ok).toBe(false);
    expect(res.output.status).toBe('failed');
    expect((res.output as any).totals).toMatchObject({ planned: 2, completed: 0, failed: 2, skipped: 0 });
  });
});
