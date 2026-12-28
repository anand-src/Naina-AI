// @vitest-environment node
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server/relay.mjs';
import { AgentBridge } from '../../server/tools/AgentBridge.mjs';
import { PermissionManager } from '../../server/tools/PermissionManager.mjs';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import {
  getGeminiFunctionDeclarations,
  validateToolCall,
} from '../../server/tools/ToolRegistry.mjs';
import { encodeFloat32ToPcm16LE } from '../../src/audio/pcm';

function createFakeGeminiHarness() {
  const sentInputs: unknown[] = [];
  const sentToolResponses: unknown[] = [];
  let closed = false;
  let capturedCallbacks: Record<string, (arg?: unknown) => void> | null = null;
  let onConnectedResolve: (() => void) | null = null;
  const connected = new Promise<void>((resolve) => {
    onConnectedResolve = resolve;
  });

  const connector = async (args: Record<string, unknown>) => {
    capturedCallbacks = args.callbacks as Record<string, (arg?: unknown) => void>;
    onConnectedResolve?.();
    return {
      sendRealtimeInput: (payload: unknown) => {
        sentInputs.push(payload);
      },
      sendToolResponse: (payload: unknown) => {
        sentToolResponses.push(payload);
      },
      sendClientContent: vi.fn(),
      close: () => {
        closed = true;
      },
    };
  };

  return {
    connector,
    sentInputs,
    sentToolResponses,
    waitConnected: () => connected,
    isClosed: () => closed,
    emit: (msg: unknown) => capturedCallbacks?.onmessage?.(msg),
  };
}

function connectClient(url: string, origin: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { Origin: origin } });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function collectMessages(ws: WebSocket): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];
  ws.on('message', (data) => {
    list.push(JSON.parse(data.toString('utf8')));
  });
  return list;
}

describe('ToolRegistry & PermissionManager', () => {
  it('registers all 17 Phase 3A tools and validates arguments strictly', () => {
    const decls = getGeminiFunctionDeclarations();
    const names = decls.map((d) => d.name);
    expect(names).toContain('open_app');
    expect(names).toContain('close_app');
    expect(names).toContain('set_volume');
    expect(names).toContain('create_file');
    expect(names).toContain('search_youtube');
    expect(names).not.toContain('delete_file');
    expect(names).not.toContain('run_shell');

    expect(validateToolCall('set_volume', { level: 50 })).toEqual({ level: 50 });
    expect(() => validateToolCall('set_volume', { level: -5 })).toThrow();
    expect(() => validateToolCall('set_volume', { level: 120 })).toThrow();
    expect(() => validateToolCall('open_app', { app_name: '' })).toThrow();
    expect(() => validateToolCall('unknown_tool', {})).toThrow();
  });

  it('enforces PC Control default OFF, single-use tokens, duplicate call protection, and emergency stop', async () => {
    const pm = new PermissionManager({ approvalTtlMs: 5000 });
    expect(pm.isPcControlEnabled()).toBe(false);

    const denied = pm.requestApproval({
      callId: 'c1',
      tool: 'open_app',
      args: { app_name: 'Notepad' },
      description: { category: 'app', title: 'Open application', target: 'Notepad' },
    });
    expect(denied.ok).toBe(false);

    pm.setPcControlEnabled(true);
    const req1 = pm.requestApproval({
      callId: 'c1',
      tool: 'open_app',
      args: { app_name: 'Notepad' },
      description: { category: 'app', title: 'Open application', target: 'Notepad' },
    });
    expect(req1.ok).toBe(true);

    // Duplicate callId rejected
    const dup = pm.requestApproval({
      callId: 'c1',
      tool: 'open_app',
      args: { app_name: 'Notepad' },
      description: { category: 'app', title: 'Open application', target: 'Notepad' },
    });
    expect(dup.ok).toBe(false);

    // Wrong token rejected
    const badTok = pm.resolveApproval('c1', 'wrong-token', 'allow_once');
    expect(badTok.ok).toBe(false);

    // Valid approval resolves once; replay rejected
    const ok = pm.resolveApproval('c1', req1.request!.token, 'allow_once');
    expect(ok).toEqual({ ok: true, approved: true });
    expect((await req1.promise!).approved).toBe(true);
    expect(pm.resolveApproval('c1', req1.request!.token, 'allow_once').ok).toBe(false);

    // Emergency stop disables PC control and aborts pending request
    const req2 = pm.requestApproval({
      callId: 'c2',
      tool: 'close_app',
      args: { app_name: 'Notepad' },
      description: { category: 'close', title: 'Close application', target: 'Notepad' },
    });
    expect(req2.ok).toBe(true);
    const aborted = pm.triggerEmergencyStop();
    expect(aborted).toEqual(['c2']);
    expect(pm.isPcControlEnabled()).toBe(false);
    expect(await req2.promise!).toMatchObject({ approved: false, reason: 'emergency_stopped' });
  });
});

describe('AgentBridge & Relay ToolManager integration', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];
  const bridges: AgentBridge[] = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
    while (bridges.length > 0) {
      await bridges.pop()!.stop();
    }
  });

  it('starts real Python .venv agent, completes readiness handshake, executes safe readback, and stops cleanly', async () => {
    const bridge = new AgentBridge({ rootDir: process.cwd(), healthIntervalMs: 0 });
    bridges.push(bridge);

    const info = await bridge.start();
    expect(info.status).toBe('online');
    expect(info.deps).toMatchObject({ pycaw: true, pywin32: true, psutil: true });

    const vol = await bridge.execute('get_volume', {});
    expect(vol).toMatchObject({ ok: true });
    expect(typeof vol.volume).toBe('number');

    await expect(bridge.execute('open_app', { app_name: 'powershell' })).rejects.toThrow();

    await bridge.stop();
    expect(bridge.getInfo().status).toBe('offline');
  }, 15_000);

  it('recovers from unexpected agent crash within bounded retry limits without duplicate workers', async () => {
    let spawnCount = 0;
    const spawnedProcs: Array<EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; pid: number; kill: () => void }> = [];

    const bridge = new AgentBridge({
      rootDir: process.cwd(),
      healthIntervalMs: 0,
      maxRestartsInWindow: 2,
      spawnImpl: (() => {
        spawnCount += 1;
        const proc = new EventEmitter() as EventEmitter & {
          stdin: PassThrough;
          stdout: PassThrough;
          stderr: PassThrough;
          pid: number;
          kill: () => void;
        };
        proc.stdin = new PassThrough();
        proc.stdout = new PassThrough();
        proc.stderr = new PassThrough();
        proc.pid = 9000 + spawnCount;
        proc.kill = () => {
          proc.emit('exit', 0, null);
        };
        spawnedProcs.push(proc);
        queueMicrotask(() => {
          proc.stdout.write(
            JSON.stringify({
              type: 'ready',
              ok: true,
              deps: { pycaw: true, pywin32: true, psutil: true },
              approved_locations: {},
            }) + '\n'
          );
        });
        return proc;
      }) as never,
    });
    bridges.push(bridge);

    // Concurrent start() calls must spawn only 1 worker
    const [i1, i2] = await Promise.all([bridge.start(), bridge.start()]);
    expect(i1.status).toBe('online');
    expect(i2.status).toBe('online');
    expect(spawnCount).toBe(1);

    // Simulate unexpected crash -> automatic recovery spawns #2
    spawnedProcs[0].emit('exit', 1, null);
    await vi.waitFor(() => expect(spawnCount).toBe(2), { timeout: 3000 });
    await vi.waitFor(() => expect(bridge.getInfo().status).toBe('online'));

    await bridge.stop();
    expect(bridge.getInfo().status).toBe('offline');
  }, 15_000);

  it('handles Gemini toolCall, gates realtime inputs while awaiting approval, supports Allow once, Cancel, and toolCallCancellation', async () => {
    const executedCalls: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({
        status: 'online',
        message: 'Agent Online',
        deps: { pycaw: true, pywin32: true, psutil: true },
        approvedLocations: { desktop: 'C:\\Users\\Alex\\OneDrive\\Desktop' },
      }),
      start: async () => fakeBridge.getInfo(),
      stop: async () => {},
      on: () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executedCalls.push({ tool, args });
        return { ok: true, action: 'mock_done', tool, args };
      },
    } as unknown as AgentBridge;

    const tm = new ToolManager({ agentBridge: fakeBridge });
    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      connectGemini: gemini.connector,
      toolManager: tm,
      enableAgent: false,
    });
    relays.push(relay);

    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    ws.send(
      JSON.stringify({
        type: 'setup',
        language: 'hinglish',
        voice: 'Aoede',
        captionsEnabled: true,
      })
    );
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'tool-sess-1' } });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'setup_complete')).toBe(true)
    );

    // 1. Tool call while PC Control is OFF must NOT execute and must return pc_control_disabled
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'call-off-1', name: 'open_app', args: { app_name: 'Notepad' } }],
      },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(1));
    expect(executedCalls.length).toBe(0);
    expect(gemini.sentToolResponses[0]).toMatchObject({
      functionResponses: [
        {
          id: 'call-off-1',
          name: 'open_app',
          response: { output: { ok: false, status: 'pc_control_disabled' } },
        },
      ],
    });

    // 2. Enable PC Control (with Quick controls OFF to exercise explicit Allow once gating)
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );
    const qcCountBefore = messages.filter((m) => m.type === 'quick_controls_state').length;
    ws.send(JSON.stringify({ type: 'quick_controls_state', enabled: false }));
    await vi.waitFor(() => {
      const qcMsgs = messages.filter((m) => m.type === 'quick_controls_state');
      expect(qcMsgs.length).toBeGreaterThan(qcCountBefore);
      expect(qcMsgs[qcMsgs.length - 1].enabled).toBe(false);
    });

    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'call-on-1', name: 'set_volume', args: { level: 50 } }],
      },
    });

    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(true)
    );
    const reqMsg = messages.find(
      (m) => m.type === 'tool_approval_request'
    ) as { request: { callId: string; token: string } };

    // Audio frame during pending toolCall must be gated (not sent to Gemini) to prevent 1008
    const pcmB64 = Buffer.from(encodeFloat32ToPcm16LE(new Float32Array(640))).toString('base64');
    ws.send(JSON.stringify({ type: 'audio', mimeType: 'audio/pcm;rate=16000', data: pcmB64 }));
    await new Promise((r) => setTimeout(r, 40));
    expect(gemini.sentInputs.length).toBe(0);

    // Approve once -> executes via bridge & delivers toolResponse to Gemini
    ws.send(
      JSON.stringify({
        type: 'tool_approval_response',
        callId: reqMsg.request.callId,
        token: reqMsg.request.token,
        decision: 'allow_once',
      })
    );
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(2));
    expect(executedCalls).toEqual([{ tool: 'set_volume', args: { level: 50 } }]);

    // Audio flows normally again after toolResponse
    ws.send(JSON.stringify({ type: 'audio', mimeType: 'audio/pcm;rate=16000', data: pcmB64 }));
    await vi.waitFor(() => expect(gemini.sentInputs.length).toBe(1));

    // 3. Gemini toolCallCancellation clears pending UI approval cleanly (use always-approval-gated create_file)
    gemini.emit({
      toolCall: {
        functionCalls: [
          {
            id: 'call-cancel-1',
            name: 'create_file',
            args: { directory: 'Desktop', filename: 'cancel-me.txt', content: 'test' },
          },
        ],
      },
    });
    await vi.waitFor(() =>
      expect(
        messages.some(
          (m) =>
            m.type === 'tool_approval_request' &&
            (m.request as { callId: string }).callId === 'call-cancel-1'
        )
      ).toBe(true)
    );
    gemini.emit({ toolCallCancellation: { ids: ['call-cancel-1'] } });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_cancelled')).toBe(true)
    );

    expect(path.isAbsolute(process.cwd())).toBe(true);
  });

  it('prevents Emergency Stop race condition right after Allow once, cancels queued operations, and honestly reports already-started actions', async () => {
    const executedCalls: string[] = [];
    let releaseFirstExec: (() => void) | null = null;

    const fakeBridge = {
      getInfo: () => ({
        status: 'online',
        message: 'Agent Online',
        deps: { pycaw: true, pywin32: true, psutil: true },
        approvedLocations: {},
      }),
      execute: async (
        tool: string,
        _args: Record<string, unknown>,
        _timeoutMs: number,
        opts?: { signal?: AbortSignal; canDispatch?: () => boolean; onDispatch?: () => void }
      ) => {
        if (opts?.signal?.aborted || (opts?.canDispatch && !opts.canDispatch())) {
          const err = new Error('Cancelled before dispatch') as Error & { code?: string };
          err.code = 'cancelled_before_dispatch';
          throw err;
        }
        opts?.onDispatch?.();
        executedCalls.push(tool);
        if (tool === 'open_app') {
          await new Promise<void>((resolve) => {
            releaseFirstExec = resolve;
          });
        }
        return { ok: true, tool };
      },
      cancelQueued: vi.fn(),
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const tm = new ToolManager({ agentBridge: fakeBridge });
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(false);

    // 1. Exact Emergency Stop race: resolveApproval('allow_once') and triggerEmergencyStop() in same synchronous turn
    const events1: Array<{ type: string; request?: { callId: string; token: string }; state?: string }> = [];
    const call1Promise = tm.handleFunctionCall(
      { id: 'race-1', name: 'set_volume', args: { level: 50 } },
      (ev: never) => events1.push(ev)
    );
    const req1 = events1.find((e) => e.type === 'tool_approval_request')!.request!;
    tm.resolveApproval(req1.callId, req1.token, 'allow_once');
    tm.triggerEmergencyStop(); // Fired synchronously before microtask resumes handleFunctionCall

    const res1 = await call1Promise;
    expect(executedCalls).toEqual([]);
    expect(res1.response.output).toMatchObject({
      ok: false,
      cancelled: true,
      status: 'emergency_stopped',
    });

    // 2. Honest reporting if OS action had already started & completed before Emergency Stop (Ask ON + fresh spoken command)
    tm.setPcControlEnabled(true);
    tm.setAskBeforeOpeningApps(true);
    tm.recordUserTranscript('Notepad kholo', true);
    const events2: Array<{ type: string; request?: { callId: string; token: string }; state?: string; message?: string }> = [];
    const call2Promise = tm.handleFunctionCall(
      { id: 'inflight-1', name: 'open_app', args: { app_name: 'Notepad' } },
      (ev: never) => events2.push(ev)
    );
    await vi.waitFor(() =>
      expect(events2.some((e) => e.type === 'tool_approval_request')).toBe(true)
    );
    const req2 = events2.find((e) => e.type === 'tool_approval_request')!.request!;
    tm.resolveApproval(req2.callId, req2.token, 'allow_once');

    await vi.waitFor(() => expect(executedCalls).toEqual(['open_app']));
    // Trigger Emergency Stop while open_app already started on OS, then let OS complete
    tm.triggerEmergencyStop();
    releaseFirstExec!();

    const res2 = await call2Promise;
    expect(res2.response.output).toMatchObject({
      ok: true,
      completed_before_cancellation: true,
    });
    expect(events2.some((e) => e.state === 'completed' && e.message?.includes('not undone'))).toBe(
      true
    );
  });

  it('scopes PC Control per WebSocket session, isolates tokens across tabs, invalidates on disconnect, and disables globally on Emergency Stop', async () => {
    const executedCalls: string[] = [];
    const sharedBridge = {
      getInfo: () => ({
        status: 'online',
        message: 'Agent Online',
        deps: { pycaw: true, pywin32: true, psutil: true },
        approvedLocations: {},
      }),
      start: async () => sharedBridge.getInfo(),
      stop: async () => {},
      cancelQueued: vi.fn(),
      on: () => {},
      off: () => {},
      execute: async (tool: string) => {
        executedCalls.push(tool);
        return { ok: true, tool };
      },
    } as unknown as AgentBridge;

    const harnesses: Array<ReturnType<typeof createFakeGeminiHarness>> = [];
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: sharedBridge,
      enableAgent: false,
      connectGemini: async (args: Record<string, unknown>) => {
        const h = createFakeGeminiHarness();
        harnesses.push(h);
        return h.connector(args);
      },
    });
    relays.push(relay);

    const { port } = await relay.start();
    const origin = `http://127.0.0.1:${port}`;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    // Connect Tab A and Tab B simultaneously
    const wsA = await connectClient(wsUrl, origin);
    const msgsA = collectMessages(wsA);
    wsA.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Aoede', captionsEnabled: true }));
    await vi.waitFor(() => expect(harnesses.length).toBe(1));
    harnesses[0].emit({ setupComplete: { sessionId: 'tab-A' } });
    await vi.waitFor(() => expect(msgsA.some((m) => m.type === 'setup_complete')).toBe(true));

    const wsB = await connectClient(wsUrl, origin);
    const msgsB = collectMessages(wsB);
    wsB.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Aoede', captionsEnabled: true }));
    await vi.waitFor(() => expect(harnesses.length).toBe(2));
    harnesses[1].emit({ setupComplete: { sessionId: 'tab-B' } });
    await vi.waitFor(() => expect(msgsB.some((m) => m.type === 'setup_complete')).toBe(true));

    // Tab A enables PC Control (with Quick controls OFF to exercise token isolation) -> Tab B must remain DISABLED
    wsA.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgsA.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );
    wsA.send(JSON.stringify({ type: 'quick_controls_state', enabled: false }));
    await vi.waitFor(() =>
      expect(msgsA.some((m) => m.type === 'quick_controls_state' && m.enabled === false)).toBe(true)
    );

    harnesses[1].emit({
      toolCall: { functionCalls: [{ id: 'tabB-denied', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(harnesses[1].sentToolResponses.length).toBe(1));
    expect(harnesses[1].sentToolResponses[0]).toMatchObject({
      functionResponses: [
        { id: 'tabB-denied', response: { output: { ok: false, status: 'pc_control_disabled' } } },
      ],
    });

    // Tab A requests approval -> Tab B trying to approve Tab A's callId/token MUST fail
    harnesses[0].emit({
      toolCall: { functionCalls: [{ id: 'tabA-call-1', name: 'set_volume', args: { level: 45 } }] },
    });
    await vi.waitFor(() =>
      expect(msgsA.some((m) => m.type === 'tool_approval_request')).toBe(true)
    );
    const reqA = (msgsA.find((m) => m.type === 'tool_approval_request') as {
      request: { callId: string; token: string };
    }).request;

    wsB.send(
      JSON.stringify({
        type: 'tool_approval_response',
        callId: reqA.callId,
        token: reqA.token,
        decision: 'allow_once',
      })
    );
    await vi.waitFor(() =>
      expect(msgsB.some((m) => m.type === 'tool_status' && m.state === 'cancelled')).toBe(true)
    );
    expect(executedCalls.length).toBe(0);

    // Tab B enables PC Control, then Tab A triggers Emergency Stop -> disables BOTH tabs globally
    wsB.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgsB.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    wsA.send(JSON.stringify({ type: 'emergency_stop' }));
    await vi.waitFor(() => {
      const lastA = [...msgsA].reverse().find((m) => m.type === 'pc_control_state');
      const lastB = [...msgsB].reverse().find((m) => m.type === 'pc_control_state');
      return lastA?.enabled === false && lastB?.enabled === false;
    });
    await vi.waitFor(() => expect(harnesses[0].sentToolResponses.length).toBe(1));
    expect(executedCalls.length).toBe(0);

    // Disconnect Tab A and reconnect -> fresh session defaults to PC Control OFF
    wsA.close(1000, 'reconnect');
    const wsA2 = await connectClient(wsUrl, origin);
    const msgsA2 = collectMessages(wsA2);
    wsA2.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Aoede', captionsEnabled: true }));
    await vi.waitFor(() => expect(harnesses.length).toBe(3));
    harnesses[2].emit({ setupComplete: { sessionId: 'tab-A2' } });
    await vi.waitFor(() =>
      expect(msgsA2.some((m) => m.type === 'pc_control_state')).toBe(true)
    );
    const initPcState = msgsA2.find((m) => m.type === 'pc_control_state');
    expect(initPcState?.enabled).toBe(false);
  });

  it('expires pending approvals on permission timeout and rejects stale responses', async () => {
    const pm = new PermissionManager({ pcControlEnabled: true, approvalTtlMs: 40 });
    const req = pm.requestApproval({
      callId: 'timeout-1',
      tool: 'open_app',
      args: { app_name: 'Notepad' },
      description: { category: 'app', title: 'Open application', target: 'Notepad' },
    });
    expect(req.ok).toBe(true);

    const decision = await req.promise!;
    expect(decision).toMatchObject({ approved: false, reason: 'approval_timed_out' });
    expect(pm.resolveApproval('timeout-1', req.request!.token, 'allow_once').ok).toBe(false);
  });
});
