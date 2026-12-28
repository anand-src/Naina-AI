import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server/relay.mjs';
import type { AgentBridge } from '../../server/tools/AgentBridge.mjs';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { UserIntentGate } from '../../server/tools/UserIntentGate.mjs';
import { StateManager } from '../../src/StateManager';

function createFakeGeminiHarness() {
  const sentToolResponses: unknown[] = [];
  let capturedCallbacks: Record<string, (arg?: unknown) => void> | null = null;
  let onConnectedResolve: (() => void) | null = null;
  const connected = new Promise<void>((resolve) => {
    onConnectedResolve = resolve;
  });

  const connector = async (args: Record<string, unknown>) => {
    capturedCallbacks = args.callbacks as Record<string, (arg?: unknown) => void>;
    onConnectedResolve?.();
    return {
      sendRealtimeInput: vi.fn(),
      sendToolResponse: (payload: unknown) => {
        sentToolResponses.push(payload);
      },
      sendClientContent: vi.fn(),
      close: vi.fn(),
    };
  };

  return {
    connector,
    sentToolResponses,
    waitConnected: () => connected,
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

describe('Phase 3B Direct App Launching & UserIntentGate', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
  });

  it('validates direct open_app intent, blocks negations/quotes/duplicates, and supports Ask mode fallback', async () => {
    const gate = new UserIntentGate();

    gate.recordUserTranscript('Naina, Chrome', false);
    gate.recordUserTranscript('Naina, Chrome kholo', true);
    expect(gate.verifyDirectOpenApp('Chrome').verified).toBe(true);
    // Repeated dispatch in the same turn is rejected
    expect(gate.verifyDirectOpenApp('Google Chrome').verified).toBe(false);

    gate.markModelTurnComplete();
    gate.recordUserTranscript('Chrome mat kholo', true);
    expect(gate.verifyDirectOpenApp('Chrome').verified).toBe(false);

    gate.markModelTurnComplete();
    gate.recordUserTranscript('The website says "open Chrome"', true);
    expect(gate.verifyDirectOpenApp('Chrome').verified).toBe(false);

    gate.markModelTurnComplete();
    gate.recordUserTranscript('Calculator open karo', true);
    expect(gate.verifyDirectOpenApp('Calculator').verified).toBe(true);

    gate.markModelTurnComplete();
    gate.recordUserTranscript('Notepad kholo', true);
    expect(gate.verifyDirectOpenApp('Notepad').verified).toBe(true);
  });

  it('opens 3 trusted apps directly without popups when captions are disabled, while still requiring approval for other tools and Ask mode', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({
        status: 'online',
        message: 'Agent Online',
        deps: { pycaw: true, pywin32: true, psutil: true, uiautomation: true },
        approvedLocations: {},
        hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
      }),
      start: async () => fakeBridge.getInfo(),
      stop: async () => {},
      cancelQueued: vi.fn(),
      on: () => {},
      off: () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        if (tool === 'open_app' && String(args.app_name).toLowerCase() === 'chrome') {
          return {
            ok: true,
            status: 'needs_user_choice',
            needs_user_choice: true,
            app: 'chrome',
            message: 'Chrome profile select karna baaki hai.',
          };
        }
        return { ok: true, status: 'ready', verified: true, tool, args };
      },
    } as unknown as AgentBridge;

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
      enableAgent: false,
      connectGemini: gemini.connector,
    });
    relays.push(relay);

    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    // Captions intentionally DISABLED — direct launch verification must still work!
    ws.send(
      JSON.stringify({
        type: 'setup',
        language: 'hinglish',
        voice: 'Aoede',
        captionsEnabled: false,
      })
    );
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'direct-1' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    // Enable PC Control
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    // 1. Direct launch Notepad -> 0 approval popups
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Notepad kholo', finished: true } },
    });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'dl-1', name: 'open_app', args: { app_name: 'Notepad' } }],
      },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(1));
    gemini.emit({ serverContent: { turnComplete: true } });

    // 2. Direct launch Calculator -> 0 approval popups
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Calculator open karo', finished: true } },
    });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'dl-2', name: 'open_app', args: { app_name: 'Calculator' } }],
      },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(2));
    gemini.emit({ serverContent: { turnComplete: true } });

    // 3. Direct launch Chrome returning profile picker -> needs_user_choice (NOT Completed!)
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Chrome kholo', finished: true } },
    });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'dl-3', name: 'open_app', args: { app_name: 'Chrome' } }],
      },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(3));
    gemini.emit({ serverContent: { turnComplete: true } });

    // Confirm ZERO approval dialogs and ZERO caption leaks when captionsEnabled is false
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(messages.some((m) => m.type === 'caption')).toBe(false);
    expect(
      messages.some(
        (m) => m.type === 'tool_status' && m.callId === 'dl-3' && m.state === 'needs_user_choice'
      )
    ).toBe(true);

    // 4. Unrelated voice turn must NOT fall back to Allow once or launch in Ask OFF mode
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Meri screen par kya hai?', finished: true } },
    });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'fallback-1', name: 'open_app', args: { app_name: 'Edge' } }],
      },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(4));
    expect(gemini.sentToolResponses[3]).toMatchObject({
      functionResponses: [
        { id: 'fallback-1', response: { output: { ok: false, executed: false } } },
      ],
    });
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(executed.length).toBe(3); // Edge did NOT launch and did NOT queue a prompt!
    gemini.emit({ serverContent: { turnComplete: true } });

    ws.send(JSON.stringify({ type: 'ask_before_open_apps', ask: true }));
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'ask_before_open_apps' && m.ask === true)).toBe(true)
    );

    gemini.emit({
      serverContent: { inputTranscription: { text: 'Notepad kholo', finished: true } },
    });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'ask-mode-1', name: 'open_app', args: { app_name: 'Notepad' } }],
      },
    });
    await vi.waitFor(() =>
      expect(
        messages.some(
          (m) =>
            m.type === 'tool_approval_request' &&
            (m.request as { callId: string }).callId === 'ask-mode-1'
        )
      ).toBe(true)
    );
    expect(executed.length).toBe(3);
  });

  it('isolates parallel tool approvals in ToolManager & FIFO StateManager when one is cancelled (both orderings)', async () => {
    const executed: string[] = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      execute: async (tool: string, _args: unknown, _t: number, opts?: { onDispatch?: () => void }) => {
        opts?.onDispatch?.();
        executed.push(tool);
        return { ok: true, tool };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const tm = new ToolManager({ agentBridge: fakeBridge });
    tm.setPcControlEnabled(true);
    tm.setQuickControlsEnabled(false);
    const sm = new StateManager();

    const notify = (ev: Record<string, unknown>) => {
      if (ev.type === 'tool_approval_request') {
        sm.enqueueApproval(ev.request as never);
      } else if (ev.type === 'tool_approval_cancelled') {
        sm.cancelPendingApprovals(ev.ids as string[]);
      } else if (ev.type === 'tool_status') {
        sm.recordToolStatus(ev as never);
      }
    };

    // Launch parallel calls A and B
    const pA = tm.handleFunctionCall(
      { id: 'par-A', name: 'set_volume', args: { level: 30 } },
      notify
    );
    const pB = tm.handleFunctionCall(
      { id: 'par-B', name: 'create_file', args: { directory: 'Desktop', filename: 'a.txt', content: 'hi' } },
      notify
    );

    await vi.waitFor(() => expect(sm.getState().approvalQueue.length).toBe(2));
    const [reqA, reqB] = sm.getState().approvalQueue;

    // Cancel A -> B stays in FIFO queue and executes once when approved
    tm.cancelToolCalls([reqA.callId]);
    sm.cancelPendingApprovals([reqA.callId]);
    const resA = await pA;
    expect(resA.response.output).toMatchObject({ ok: false, cancelled: true });
    expect(sm.getState().approvalQueue.map((q) => q.callId)).toEqual(['par-B']);

    tm.resolveApproval(reqB.callId, reqB.token, 'allow_once');
    const resB = await pB;
    expect(resB.response.output).toMatchObject({ ok: true, tool: 'create_file' });
    expect(executed).toEqual(['create_file']);
    expect(sm.getState().approvalQueue.length).toBe(0);

    // Reverse ordering: parallel C and D, cancel D while approving C
    const pC = tm.handleFunctionCall(
      { id: 'par-C', name: 'get_volume', args: {} },
      notify
    );
    const pD = tm.handleFunctionCall(
      { id: 'par-D', name: 'open_website', args: { url: 'github' } },
      notify
    );
    await vi.waitFor(() => expect(sm.getState().approvalQueue.length).toBe(2));
    const [reqC, reqD] = sm.getState().approvalQueue;

    tm.resolveApproval(reqC.callId, reqC.token, 'allow_once');
    tm.cancelToolCalls([reqD.callId]);
    sm.cancelPendingApprovals([reqD.callId]);

    const [resC, resD] = await Promise.all([pC, pD]);
    expect(resC.response.output).toMatchObject({ ok: true, tool: 'get_volume' });
    expect(resD.response.output).toMatchObject({ ok: false, cancelled: true });
    expect(executed).toEqual(['create_file', 'get_volume']);
  });

  it('rejects closed/interrupted/incomplete direct intents and delayed tool calls after turnComplete', async () => {
    let fakeNow = 10_000;
    const gate = new UserIntentGate({ nowFn: () => fakeNow, turnStaleMs: 5_000 });

    // Reproduction check: recordUserTranscript -> markModelTurnComplete -> verify must reject
    gate.recordUserTranscript('Notepad kholo', true);
    gate.markModelTurnComplete();
    expect(gate.verifyDirectOpenApp('notepad')).toMatchObject({
      verified: false,
      reason: 'turn_closed',
    });

    // Incomplete interim transcript must reject before a split negation arrives
    gate.recordUserTranscript('Chrome kholo', false);
    expect(gate.verifyDirectOpenApp('chrome')).toMatchObject({
      verified: false,
      reason: 'transcript_incomplete',
    });
    gate.recordUserTranscript('Chrome mat kholo', true);
    expect(gate.verifyDirectOpenApp('chrome')).toMatchObject({
      verified: false,
      reason: 'negated_command',
    });

    // Interrupted turn wipes intent; stale clock expires intent; Hindi/Hinglish/English work cleanly
    gate.markModelTurnComplete();
    gate.recordUserTranscript('कैलकुलेटर खोलो', true);
    gate.invalidate('interrupted');
    expect(gate.verifyDirectOpenApp('calculator')).toMatchObject({
      verified: false,
      reason: 'turn_interrupted',
    });

    gate.recordUserTranscript('Open Paint', true);
    fakeNow += 6_000;
    expect(gate.verifyDirectOpenApp('paint')).toMatchObject({
      verified: false,
      reason: 'no_fresh_user_request',
    });

    gate.recordUserTranscript('VS Code chalu karo', true);
    expect(gate.verifyDirectOpenApp('vscode').verified).toBe(true);

    // Relay boundary check: delayed toolCall arriving AFTER turnComplete (with new callId) must return clean error with 0 launches and 0 popups
    const executed: string[] = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      stop: async () => {},
      execute: async (tool: string) => {
        executed.push(tool);
        return { ok: true, status: 'ready', tool };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
      enableAgent: false,
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: false }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'late-1' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true));

    gemini.emit({ serverContent: { inputTranscription: { text: 'Notepad kholo', finished: true } } });
    gemini.emit({ serverContent: { turnComplete: true } });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'late-call-99', name: 'open_app', args: { app_name: 'Notepad' } }],
      },
    });

    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(1));
    expect(gemini.sentToolResponses[0]).toMatchObject({
      functionResponses: [
        { id: 'late-call-99', response: { output: { ok: false, executed: false, status: 'turn_closed' } } },
      ],
    });
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(executed).toEqual([]); // Must NOT launch or stick a modal after closed model turn
  });

  it('enforces authoritative user window selection, invalidates late approvals after Release, and halts sequential dependent steps at the relay boundary', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      stop: async () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        if (tool === 'select_window') {
          return {
            ok: true,
            status: 'window_selected',
            selection_id: 'sel_user_1',
            window: { app: 'calculator', display_name: 'Calculator', title: 'Calculator', selection_id: 'sel_user_1', minimized: false, foreground: true },
            targets: [
              { target_id: 'calc_7', selection_id: 'sel_user_1', app: 'calculator', window_title: 'Calculator', control_type: 'Button', name: 'Seven', actions: ['click'] },
              { target_id: 'calc_5', selection_id: 'sel_user_1', app: 'calculator', window_title: 'Calculator', control_type: 'Button', name: 'Five', actions: ['click'] },
            ],
          };
        }
        if (tool === 'click_element' && args.target_id === 'calc_7') {
          return { ok: false, verified: false, error: 'Simulated click failure on Seven' };
        }
        return { ok: true, verified: true, tool, args };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
      enableAgent: false,
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'seq-1' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true));

    // 1. Discovery call without explicit user selection MUST return needs_user_choice and NEVER call select_window
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'disc-unselected', name: 'list_window_targets', args: { app_name: 'calculator' } }] },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(1));
    expect(executed).toEqual([]);
    expect(gemini.sentToolResponses[0]).toMatchObject({
      functionResponses: [{ id: 'disc-unselected', response: { output: { ok: false, status: 'needs_user_choice' } } }],
    });

    // 2. Explicit user selection via TargetPicker authorizes sel_user_1
    ws.send(JSON.stringify({ type: 'select_target_window', appName: 'calculator', windowTitle: 'Calculator' }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'target_window_selected')).toBe(true));

    // 3. Dependent sequential UI batch [calc_7, calc_5]: calc_5 must wait for calc_7, and halt when calc_7 fails!
    gemini.emit({
      toolCall: {
        functionCalls: [
          { id: 'seq-click-7', name: 'click_element', args: { target_id: 'calc_7' } },
          { id: 'seq-click-5', name: 'click_element', args: { target_id: 'calc_5' } },
        ],
      },
    });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'seq-click-7')).toBe(true)
    );
    // Second step MUST NOT prompt while first step is waiting!
    expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'seq-click-5')).toBe(false);

    const req7 = (messages.find((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'seq-click-7') as { request: { callId: string; token: string } }).request;
    ws.send(JSON.stringify({ type: 'tool_approval_response', callId: req7.callId, token: req7.token, decision: 'allow_once' }));

    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(2));
    // Step 2 (calc_5) was blocked cleanly without prompting or executing!
    expect(executed.filter((e) => e.tool === 'click_element').map((e) => e.args.target_id)).toEqual(['calc_7']);
    expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'seq-click-5')).toBe(false);

    // 4. Release target window while an approval preview is pending -> cancels & invalidates late click
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'release-race-1', name: 'click_element', args: { target_id: 'calc_7' } }] },
    });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'release-race-1')).toBe(true)
    );
    const reqRace = (messages.find((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'release-race-1') as { request: { callId: string; token: string } }).request;

    ws.send(JSON.stringify({ type: 'clear_target_window' }));
    ws.send(JSON.stringify({ type: 'tool_approval_response', callId: reqRace.callId, token: reqRace.token, decision: 'allow_once' }));
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(3));
    expect(executed.filter((e) => e.tool === 'click_element').length).toBe(1);
  });

  it('rejects informational and hypothetical open_app tool calls at the relay boundary without launching apps or showing approval popups', async () => {
    const executed: string[] = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      stop: async () => {},
      execute: async (tool: string) => {
        executed.push(tool);
        return { ok: true, status: 'ready', tool };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
      enableAgent: false,
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'info-relay-1' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true));

    const questions: Array<[string, string, string]> = [
      ['How do I open Notepad?', 'Notepad', 'informational_only'],
      ['Notepad kaise open karte hain?', 'Notepad', 'informational_only'],
      ['If I say open Notepad what will you do?', 'Notepad', 'hypothetical_only'],
      ['Is Notepad open?', 'Notepad', 'status_query_only'],
      ['Chrome open hai kya?', 'Chrome', 'status_query_only'],
      ['Chrome is already open.', 'Chrome', 'statement_only'],
    ];

    for (let i = 0; i < questions.length; i++) {
      const [utterance, app] = questions[i];
      gemini.emit({ serverContent: { inputTranscription: { text: utterance, finished: true } } });
      gemini.emit({
        toolCall: { functionCalls: [{ id: `info-call-${i}`, name: 'open_app', args: { app_name: app } }] },
      });
      await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(i + 1));
      gemini.emit({ serverContent: { turnComplete: true } });
    }

    expect(executed).toEqual([]);
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    for (let i = 0; i < questions.length; i++) {
      expect(gemini.sentToolResponses[i]).toMatchObject({
        functionResponses: [
          {
            id: `info-call-${i}`,
            response: { output: { ok: false, executed: false, status: questions[i][2] } },
          },
        ],
      });
    }

    // Polite direct request in the next turn still launches cleanly
    gemini.emit({ serverContent: { inputTranscription: { text: 'Can you open Calculator for me?', finished: true } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'polite-cmd-1', name: 'open_app', args: { app_name: 'Calculator' } }] },
    });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(questions.length + 1));
    expect(executed).toEqual(['open_app']);
  });

  it('handles early tool calls via bounded utterance wait, late negation, narrow single-app status, and single-approval Calculator flow', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    let calcDisplay = '';
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      stop: async () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        if (tool === 'check_app_status') {
          return {
            ok: true,
            app: String(args.app_name).toLowerCase(),
            status: String(args.app_name).toLowerCase() === 'chrome' ? 'running' : 'not_running',
          };
        }
        if (tool === 'select_window') {
          return {
            ok: true,
            status: 'window_selected',
            selection_id: 'sel_calc_1',
            window: {
              window_id: 'win_calc_1',
              selection_id: 'sel_calc_1',
              app: 'calculator',
              display_name: 'Calculator',
              title: 'Calculator',
              minimized: false,
              foreground: true,
            },
            targets: [],
          };
        }
        if (tool === 'prepare_calculator_plan') {
          return {
            ok: true,
            expression: '7 + 5 =',
            existing_display: calcDisplay || '0',
            buttons: calcDisplay ? ['Clear', '7', '+', '5', '='] : ['7', '+', '5', '='],
            needs_clear: Boolean(calcDisplay),
            expected_result: '12',
          };
        }
        if (tool === 'calculate_in_calculator') {
          calcDisplay = '12';
          return {
            ok: true,
            verified: true,
            status: 'completed',
            expression: '7 + 5 =',
            expected_result: '12',
            actual_display: '12',
            steps_completed: 4,
            total_steps: 4,
          };
        }
        return { ok: true, verified: true, status: 'ready', tool, args };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
      enableAgent: false,
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: false }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'part-abcd-1' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true));

    // A1. Early tool call before empty final marker -> bounded wait completes and directly opens Notepad (captions OFF!)
    gemini.emit({ serverContent: { inputTranscription: { text: 'Notepad', finished: false } } });
    gemini.emit({ toolCall: { functionCalls: [{ id: 'early-1', name: 'open_app', args: { app_name: 'Notepad' } }] } });
    setTimeout(() => {
      gemini.emit({ serverContent: { inputTranscription: { text: 'kholo', finished: false } } });
      gemini.emit({ serverContent: { inputTranscription: { text: '', finished: true } } });
    }, 35);
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(1));
    expect(executed.filter((e) => e.tool === 'open_app')).toHaveLength(1);
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    gemini.emit({ serverContent: { turnComplete: true } });

    // A2. Early tool call resolved by late negation -> rejected, never executes!
    gemini.emit({ serverContent: { inputTranscription: { text: 'Chrome', finished: false } } });
    gemini.emit({ toolCall: { functionCalls: [{ id: 'early-neg-1', name: 'open_app', args: { app_name: 'Chrome' } }] } });
    setTimeout(() => {
      gemini.emit({ serverContent: { inputTranscription: { text: 'mat kholo', finished: true } } });
    }, 30);
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(2));
    expect(executed.filter((e) => e.tool === 'open_app')).toHaveLength(1);
    gemini.emit({ serverContent: { turnComplete: true } });

    // B. Narrow single-app status routing ("Chrome open hai kya?" via list_running_apps) -> zero popup, status only
    gemini.emit({ serverContent: { inputTranscription: { text: 'Chrome open hai kya?', finished: true } } });
    gemini.emit({ toolCall: { functionCalls: [{ id: 'status-route-1', name: 'list_running_apps', args: {} }] } });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(3));
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(gemini.sentToolResponses[2]).toMatchObject({
      functionResponses: [{ id: 'status-route-1', response: { output: { ok: true, app: 'chrome', status: 'running' } } }],
    });
    gemini.emit({ serverContent: { turnComplete: true } });

    // Mismatched single-app status fails cleanly
    gemini.emit({ serverContent: { inputTranscription: { text: 'Is Calculator open?', finished: true } } });
    gemini.emit({ toolCall: { functionCalls: [{ id: 'status-mismatch-1', name: 'check_app_status', args: { app_name: 'Chrome' } }] } });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(4));
    expect(gemini.sentToolResponses[3]).toMatchObject({
      functionResponses: [{ id: 'status-mismatch-1', response: { output: { ok: false } } }],
    });
    gemini.emit({ serverContent: { turnComplete: true } });

    // Broad list_running_apps still requires Allow once approval
    gemini.emit({ serverContent: { inputTranscription: { text: 'Which apps are open right now?', finished: true } } });
    gemini.emit({ toolCall: { functionCalls: [{ id: 'status-broad-1', name: 'list_running_apps', args: {} }] } });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'status-broad-1')).toBe(true)
    );
    const broadReq = (messages.find((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'status-broad-1') as {
      request: { callId: string; token: string };
    }).request;
    ws.send(JSON.stringify({ type: 'tool_approval_response', callId: broadReq.callId, token: broadReq.token, decision: 'cancel' }));
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(5));
    gemini.emit({ serverContent: { turnComplete: true } });

    // D. Calculator single approval -> immutable preview -> single Allow once -> display verified 12
    ws.send(JSON.stringify({ type: 'select_target_window', appName: 'calculator', windowTitle: 'Calculator' }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'target_window_selected')).toBe(true));

    gemini.emit({
      toolCall: { functionCalls: [{ id: 'calc-single-1', name: 'calculate_in_calculator', args: { expression: '7 + 5 =' } }] },
    });
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'calc-single-1')).toBe(true)
    );
    const calcReq = (messages.find((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'calc-single-1') as {
      request: { callId: string; token: string; preview?: string };
    }).request;
    expect(calcReq.preview).toContain('1. 7  2. +  3. 5  4. =');

    ws.send(JSON.stringify({ type: 'tool_approval_response', callId: calcReq.callId, token: calcReq.token, decision: 'allow_once' }));
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(6));
    expect(gemini.sentToolResponses[5]).toMatchObject({
      functionResponses: [
        {
          id: 'calc-single-1',
          response: { output: { ok: true, verified: true, actual_display: '12' } },
        },
      ],
    });
    // Single-use replay rejection with same callId
    ws.send(JSON.stringify({ type: 'tool_approval_response', callId: calcReq.callId, token: calcReq.token, decision: 'allow_once' }));
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_status' && m.callId === 'calc-single-1' && m.state === 'cancelled')).toBe(true)
    );
  });

  it('handles batched preflight + open_app, tool-before-text with active audio, unbound missing speech fail-closed, Ask flip mid-wait, and Ask preservation on reconnect', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      stop: async () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        return { ok: true, verified: true, status: 'ready', tool, args };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const harnesses: Array<ReturnType<typeof createFakeGeminiHarness>> = [];
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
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
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, origin);
    const messages = collectMessages(ws);

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: false, askBeforeOpeningApps: false }));
    await vi.waitFor(() => expect(harnesses.length).toBe(1));
    const g1 = harnesses[0];
    g1.emit({ setupComplete: { sessionId: 'batch-pre-1' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true));

    // 1. Batched [list_running_apps, focus_app, open_app(Notepad)] during "Naina Notepad kholo" -> preflights skip cleanly & DO NOT block open_app!
    g1.emit({ serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } } });
    g1.emit({
      toolCall: {
        functionCalls: [
          { id: 'bat-list', name: 'list_running_apps', args: {} },
          { id: 'bat-focus', name: 'focus_app', args: { app_name: 'Notepad' } },
          { id: 'bat-open', name: 'open_app', args: { app_name: 'Notepad' } },
        ],
      },
    });
    await vi.waitFor(() => expect(g1.sentToolResponses.length).toBe(1));
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(executed).toEqual([{ tool: 'open_app', args: { app_name: 'Notepad' } }]);
    g1.emit({ serverContent: { turnComplete: true } });

    // 2. Unbound stray toolCall with NO transcript & NO speech audio -> fails closed immediately; later speech NEVER authorizes it!
    g1.emit({ toolCall: { functionCalls: [{ id: 'unbound-1', name: 'open_app', args: { app_name: 'Calculator' } }] } });
    setTimeout(() => {
      g1.emit({ serverContent: { inputTranscription: { text: 'Calculator open karo', finished: true } } });
    }, 20);
    await vi.waitFor(() => expect(g1.sentToolResponses.length).toBe(2));
    expect(g1.sentToolResponses[1]).toMatchObject({
      functionResponses: [{ id: 'unbound-1', response: { output: { ok: false, executed: false } } }],
    });
    expect(executed).toHaveLength(1);
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    g1.emit({ serverContent: { turnComplete: true } });

    // 3. Tool-before-text WITH active non-silent speech audio frame -> waits briefly, binds cleanly, launches once!
    const speechBuf = Buffer.alloc(640 * 2);
    for (let i = 0; i < 640; i++) speechBuf.writeInt16LE(1800, i * 2);
    ws.send(JSON.stringify({ type: 'audio', mimeType: 'audio/pcm;rate=16000', data: speechBuf.toString('base64') }));
    await new Promise((r) => setTimeout(r, 15));
    g1.emit({ toolCall: { functionCalls: [{ id: 'tbt-audio-1', name: 'open_app', args: { app_name: 'Calculator' } }] } });
    setTimeout(() => {
      g1.emit({ serverContent: { inputTranscription: { text: 'Calculator open karo', finished: true } } });
    }, 30);
    await vi.waitFor(() => expect(g1.sentToolResponses.length).toBe(3));
    expect(executed).toHaveLength(2);
    expect(executed[1]).toEqual({ tool: 'open_app', args: { app_name: 'Calculator' } });
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    g1.emit({ serverContent: { turnComplete: true } });

    // 4. Switch to Ask ON while waiting on an interim utterance -> prompts once instead of auto-launching!
    g1.emit({ serverContent: { inputTranscription: { text: 'Edge', finished: false } } });
    g1.emit({ toolCall: { functionCalls: [{ id: 'flip-ask-1', name: 'open_app', args: { app_name: 'Edge' } }] } });
    ws.send(JSON.stringify({ type: 'ask_before_open_apps', ask: true }));
    setTimeout(() => {
      g1.emit({ serverContent: { inputTranscription: { text: 'kholo', finished: true } } });
    }, 35);
    await vi.waitFor(() =>
      expect(messages.some((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'flip-ask-1')).toBe(true)
    );
    expect(executed).toHaveLength(2);
    const askReq = (messages.find((m) => m.type === 'tool_approval_request' && (m.request as { callId: string }).callId === 'flip-ask-1') as {
      request: { callId: string; token: string };
    }).request;
    ws.send(JSON.stringify({ type: 'tool_approval_response', callId: askReq.callId, token: askReq.token, decision: 'allow_once' }));
    await vi.waitFor(() => expect(g1.sentToolResponses.length).toBe(4));
    expect(executed).toHaveLength(3);
    ws.close(1000, 'done');

    // 5. Reconnect with Ask ON preserved by client setup -> server honors Ask ON and resets PC Control OFF
    const ws2 = await connectClient(`ws://127.0.0.1:${port}/ws`, origin);
    const msgs2 = collectMessages(ws2);
    ws2.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true, askBeforeOpeningApps: true }));
    await vi.waitFor(() => expect(harnesses.length).toBe(2));
    harnesses[1].emit({ setupComplete: { sessionId: 'reconnect-ask-1' } });
    await vi.waitFor(() => expect(msgs2.some((m) => m.type === 'setup_complete')).toBe(true));
    await vi.waitFor(() => expect(msgs2.some((m) => m.type === 'pc_control_state')).toBe(true));
    const askMsgs = msgs2.filter((m) => m.type === 'ask_before_open_apps');
    expect(askMsgs.at(-1)?.ask).toBe(true);
    expect(msgs2.find((m) => m.type === 'pc_control_state')?.enabled).toBe(false);
    ws2.close(1000, 'done');
  });

  it('handles quiet speech RMS, slow ASR finalization (>450ms), deferred turnComplete while tool is active, split BPE chunks, and explicit open_app guidance after preflight', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      stop: async () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        return { ok: true, verified: true, status: 'ready', launch_status: 'launched', tool, args };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      agentBridge: fakeBridge,
      enableAgent: false,
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const messages = collectMessages(ws);

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'phase3b2-timing' } });
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true));

    // 1. Quiet speech audio (RMS ~ 0.006), tool-before-text, AND turnComplete arriving while tool wait is still pending,
    // followed 600ms later by raw split BPE fragments without spaces -> must still launch cleanly with 0 popups!
    const quietBuf = Buffer.alloc(640 * 2);
    for (let i = 0; i < 640; i++) quietBuf.writeInt16LE(220, i * 2); // RMS ~= 0.0067
    ws.send(JSON.stringify({ type: 'audio', mimeType: 'audio/pcm;rate=16000', data: quietBuf.toString('base64') }));
    await new Promise((r) => setTimeout(r, 15));

    gemini.emit({
      serverContent: { turnComplete: true },
      toolCall: { functionCalls: [{ id: 'slow-tbt-1', name: 'open_app', args: { app_name: 'Chrome' } }] },
    });
    setTimeout(() => {
      gemini.emit({ serverContent: { inputTranscription: { text: 'Nai', finished: false } } });
      gemini.emit({ serverContent: { inputTranscription: { text: 'na Chro', finished: false } } });
      gemini.emit({ serverContent: { inputTranscription: { text: 'me kholo', finished: true } } });
    }, 600);

    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(1), { timeout: 2500 });
    expect(executed).toEqual([{ tool: 'open_app', args: { app_name: 'Chrome' } }]);
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);

    // 2. Separate preflight list_running_apps during "Paint chalu kar do" guides Gemini explicitly to open_app("paint") without consuming quota
    gemini.emit({ serverContent: { inputTranscription: { text: 'Paint chalu kar do', finished: true } } });
    gemini.emit({ toolCall: { functionCalls: [{ id: 'sep-pre-1', name: 'list_running_apps', args: {} }] } });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(2));
    expect(gemini.sentToolResponses[1]).toMatchObject({
      functionResponses: [
        {
          id: 'sep-pre-1',
          response: {
            output: {
              redundant_preflight: true,
              required_tool: 'open_app',
              required_args: { app_name: 'paint' },
            },
          },
        },
      ],
    });
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(executed).toHaveLength(1);

    gemini.emit({ toolCall: { functionCalls: [{ id: 'sep-open-1', name: 'open_app', args: { app_name: 'Paint' } }] } });
    await vi.waitFor(() => expect(gemini.sentToolResponses.length).toBe(3));
    expect(executed).toHaveLength(2);
    expect(executed[1]).toEqual({ tool: 'open_app', args: { app_name: 'Paint' } });
    ws.close(1000, 'done');
  });
});
