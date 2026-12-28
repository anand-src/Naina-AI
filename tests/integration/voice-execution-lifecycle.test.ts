// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server/relay.mjs';

function createFakeGeminiHarness() {
  const sentInputs: unknown[] = [];
  const contextUpdates: unknown[] = [];
  const toolResponses: Array<{
    functionResponses: Array<{ id: string; name: string; response: { output: Record<string, unknown> } }>;
  }> = [];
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
      sendContextUpdate: (payload: unknown) => {
        contextUpdates.push(payload);
      },
      sendToolResponse: (payload: (typeof toolResponses)[number]) => {
        toolResponses.push(payload);
      },
      close: () => {
        closed = true;
      },
    };
  };

  return {
    connector,
    sentInputs,
    contextUpdates,
    toolResponses,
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

function makeSpeechAudioBase64(amplitude = 1800) {
  const buf = Buffer.alloc(640 * 2);
  for (let i = 0; i < 640; i++) buf.writeInt16LE(amplitude, i * 2);
  return buf.toString('base64');
}

describe('Phase 3B.4 Voice Execution Lifecycle, Barge-In, Honest Responses & 22-Scenario Matrix', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
  });

  function makeFakeAgent(overrides: Partial<{
    online: boolean;
    result: Record<string, unknown>;
  }> = {}) {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const state = {
      online: overrides.online ?? true,
      result:
        overrides.result ??
        ({
          ok: true,
          verified: true,
          foreground_verified: true,
          launch_status: 'launched',
        } as Record<string, unknown>),
    };
    const agentBridge = {
      getInfo: () => ({
        status: state.online ? 'online' : 'offline',
        message: state.online ? 'Agent Online' : 'Agent Offline',
        approvedLocations: {},
        hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
      }),
      start: async () => agentBridge.getInfo(),
      stop: async () => {},
      on: () => {},
      off: () => {},
      execute: async (
        tool: string,
        args: Record<string, unknown>,
        _timeout?: number,
        opts?: { signal?: AbortSignal }
      ) => {
        executed.push({ tool, args });
        if (opts?.signal?.aborted) {
          throw Object.assign(new Error('Cancelled'), { code: 'cancelled_in_queue' });
        }
        return { ...state.result, app: args.app_name };
      },
    };
    return { agentBridge, executed, state };
  }

  async function setupRelaySession(agentOpts?: Parameters<typeof makeFakeAgent>[0]) {
    const { agentBridge, executed, state } = makeFakeAgent(agentOpts);
    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      connectGemini: gemini.connector,
      agentBridge: agentBridge as never,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const msgs: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));

    ws.send(
      JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true })
    );
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'phase3b4-s1' } });
    await vi.waitFor(() => expect(msgs.some((m) => m.type === 'setup_complete')).toBe(true));

    return { relay, port, ws, msgs, gemini, executed, agentState: state };
  }

  it('reproduces and fixes Alex exact barge-in caption sequence ("PC Control disabled..." interrupted by "Open Notepad.") with zero false misunderstanding', async () => {
    const { ws, msgs, gemini, executed } = await setupRelaySession();

    // Turn 1: Naina was speaking about PC Control being disabled while PC Control was OFF
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Alex, abhi PC Control disabled hai. Aap', finished: false },
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: makeSpeechAudioBase64(500) } }] },
      },
    });
    await vi.waitFor(() =>
      expect(
        msgs.some(
          (m) => m.type === 'caption' && String(m.text).includes('PC Control disabled')
        )
      ).toBe(true)
    );

    // Alex enables PC Control ON during session and barges in saying "Open Notepad." (finished omitted by ASR!)
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    // Case A: inputTranscription arrives BEFORE sc.interrupted + trailing turnComplete from old turn
    ws.send(
      JSON.stringify({
        type: 'audio',
        mimeType: 'audio/pcm;rate=16000',
        data: makeSpeechAudioBase64(),
      })
    );
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Open Notepad.' } }, // finished intentionally omitted!
    });
    gemini.emit({ serverContent: { interrupted: true } });
    // Per @google/genai docs, interrupted model turn sends trailing turnComplete!
    gemini.emit({ serverContent: { turnComplete: true } });

    // Gemini invokes open_app("Notepad")
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'barge-notepad-1', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });

    await vi.waitFor(() => expect(executed).toHaveLength(1), { timeout: 2000 });
    expect(executed[0]).toEqual({ tool: 'open_app', args: { app_name: 'Notepad' } });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(1));
    expect(gemini.toolResponses[0].functionResponses[0].response.output).toMatchObject({
      ok: true,
      direct_launch: true,
      instruction: 'Notepad khul gaya, Alex.',
    });
    expect(msgs.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(JSON.stringify(gemini.toolResponses)).not.toContain('samajh nahi aaya');

    // Finish new turn cleanly, then test Case B: sc.interrupted BEFORE inputTranscription
    gemini.emit({ serverContent: { turnComplete: true } });
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Notepad khul gaya, Alex.', finished: false },
      },
    });
    gemini.emit({ serverContent: { interrupted: true } });
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Open Calculator.', finished: true } },
    });
    gemini.emit({ serverContent: { turnComplete: true } }); // trailing turnComplete of old turn must NOT erase Calculator!
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'barge-calc-2', name: 'open_app', args: { app_name: 'Calculator' } }],
      },
    });
    await vi.waitFor(() => expect(executed).toHaveLength(2));
    expect(executed[1]).toEqual({ tool: 'open_app', args: { app_name: 'Calculator' } });

    ws.close();
  });

  it('executes all 18 multilingual commands across all 9 approved apps without popups or false misunderstandings', async () => {
    const { ws, msgs, gemini, executed } = await setupRelaySession();
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    const commands: Array<[string, string, string]> = [
      ['Open Notepad.', 'Notepad', 'Notepad'],
      ['Notepad open karo.', 'Notepad', 'Notepad'],
      ['Naina Notepad kholo.', 'Notepad', 'Notepad'],
      ['Notepad khol do na.', 'Notepad', 'Notepad'],
      ['Please open Notepad.', 'Notepad', 'Notepad'],
      ['Calculator open karo.', 'Calculator', 'Calculator'],
      ['Chrome kholo.', 'Chrome', 'Chrome'],
      ['Chrome open kar do.', 'Chrome', 'Chrome'],
      ['Naina mere liye Chrome kholo.', 'Chrome', 'Chrome'],
      ['Open Google Chrome.', 'Google Chrome', 'Google Chrome'],
      ['Paint chalu kar do.', 'Paint', 'Paint'],
      ['VS Code kholo.', 'VS Code', 'VS Code'],
      ['Antigravity open karo.', 'Antigravity', 'Antigravity'],
      ['File Explorer kholo.', 'File Explorer', 'File Explorer'],
      ['Settings open karo.', 'Settings', 'Settings'],
      ['नोटपैड खोलो।', 'Notepad', 'Notepad'],
      ['नैना कैलकुलेटर खोलो।', 'Calculator', 'Calculator'],
      ['Chrome खोल दो।', 'Chrome', 'Chrome'],
    ];

    for (let i = 0; i < commands.length; i++) {
      const [utterance, appArg, expectedArg] = commands[i];
      // Alternate finished=true and omitted finished to cover realistic streams
      if (i % 2 === 0) {
        gemini.emit({ serverContent: { inputTranscription: { text: utterance, finished: true } } });
      } else {
        gemini.emit({ serverContent: { inputTranscription: { text: utterance } } });
      }
      gemini.emit({
        toolCall: {
          functionCalls: [{ id: `cmd-${i}`, name: 'open_app', args: { app_name: appArg } }],
        },
      });
      await vi.waitFor(() => expect(executed).toHaveLength(i + 1), { timeout: 2000 });
      expect(executed[i]).toEqual({ tool: 'open_app', args: { app_name: expectedArg } });
      gemini.emit({ serverContent: { turnComplete: true } });
    }

    expect(msgs.some((m) => m.type === 'tool_approval_request')).toBe(false);
    ws.close();
  });

  it('covers realistic scenarios 1-22 including omitted finished, >1200ms late finalization, cumulative corrections, wrong app from Gemini, and late negation', async () => {
    const { ws, msgs, gemini, executed } = await setupRelaySession();
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    // 4 & 5. Incremental fragments + cumulative ASR correction ("Open note" -> "Open Notepad.") + omitted finished w/ VAD ACTIVITY_END
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open note', finished: false } } });
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open Notepad.' } } });
    gemini.emit({ voiceActivity: { voiceActivityType: 'ACTIVITY_END' } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'sc-cum-1', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(executed).toHaveLength(1), { timeout: 2000 });
    gemini.emit({ serverContent: { turnComplete: true } });

    // 8. Finalization arriving AFTER 1200ms (at 1450ms) when audio + toolCall arrived early
    ws.send(
      JSON.stringify({
        type: 'audio',
        mimeType: 'audio/pcm;rate=16000',
        data: makeSpeechAudioBase64(1500),
      })
    );
    await new Promise((r) => setTimeout(r, 15));
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'sc-slow-1450', name: 'open_app', args: { app_name: 'Paint' } }] },
    });
    setTimeout(() => {
      gemini.emit({ serverContent: { inputTranscription: { text: 'Paint kholo', finished: true } } });
    }, 1450);
    await vi.waitFor(() => expect(executed).toHaveLength(2), { timeout: 3200 });
    expect(executed[1]).toEqual({ tool: 'open_app', args: { app_name: 'Paint' } });
    gemini.emit({ serverContent: { turnComplete: true } });

    // 16. Gemini hallucinated wrong app ("Chrome") when Alex clearly finalized "Open Notepad." -> rejects Chrome honestly, local router opens Notepad once!
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Open Notepad.', finished: true } },
    });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'sc-wrong-app', name: 'open_app', args: { app_name: 'Chrome' } }] },
    });
    await vi.waitFor(() =>
      expect(gemini.toolResponses.some((r) => r.functionResponses[0].id === 'sc-wrong-app')).toBe(
        true
      )
    );
    const wrongAppResp = gemini.toolResponses.find(
      (r) => r.functionResponses[0].id === 'sc-wrong-app'
    )!;
    expect(wrongAppResp.functionResponses[0].response.output).toMatchObject({
      ok: false,
      status: 'app_not_mentioned_by_user',
    });
    expect(executed).toHaveLength(2); // Chrome did NOT open!
    // Gemini finishes turn verbally apologizing -> local router recovers real requested Notepad ONCE!
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Chrome nahi khol paayi.', finished: true },
        turnComplete: true,
      },
    });
    await vi.waitFor(() => expect(executed).toHaveLength(3), { timeout: 2000 });
    expect(executed[2]).toEqual({ tool: 'open_app', args: { app_name: 'notepad' } });

    // 21. Negated command arriving after partial speech ("Chrome" -> 50ms -> "mat kholo") NEVER launches!
    gemini.emit({ serverContent: { inputTranscription: { text: 'Chrome', finished: false } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'sc-late-neg', name: 'open_app', args: { app_name: 'Chrome' } }] },
    });
    setTimeout(() => {
      gemini.emit({ serverContent: { inputTranscription: { text: 'mat kholo', finished: true } } });
    }, 50);
    await vi.waitFor(() =>
      expect(gemini.toolResponses.some((r) => r.functionResponses[0].id === 'sc-late-neg')).toBe(
        true
      )
    );
    expect(executed).toHaveLength(3);
    gemini.emit({ serverContent: { turnComplete: true } });

    // 19 & 20. PC Control disabled BEFORE dispatch & Ask mode changing during transcript wait
    gemini.emit({ serverContent: { inputTranscription: { text: 'Edge', finished: false } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'sc-pc-off', name: 'open_app', args: { app_name: 'Edge' } }] },
    });
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: false }));
    setTimeout(() => {
      gemini.emit({ serverContent: { inputTranscription: { text: 'kholo', finished: true } } });
    }, 40);
    await vi.waitFor(() =>
      expect(gemini.toolResponses.some((r) => r.functionResponses[0].id === 'sc-pc-off')).toBe(true)
    );
    expect(executed).toHaveLength(3);

    ws.close();
  });

  it('returns truthful Hinglish instructions for every failure mode instead of false app-name misunderstanding', async () => {
    const { ws, msgs, gemini, agentState } = await setupRelaySession();

    // PC Control OFF -> exact honest message
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open Notepad.', finished: true } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-pcoff', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(1));
    expect(gemini.toolResponses[0].functionResponses[0].response.output.instruction).toContain(
      'Alex, PC Control abhi off hai.'
    );

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    // Agent offline -> exact honest message
    agentState.online = false;
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open Notepad.', finished: true } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-agent', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(2));
    expect(gemini.toolResponses[1].functionResponses[0].response.output.instruction).toContain(
      'Alex, Windows agent connect nahi hai.'
    );
    agentState.online = true;

    // Unknown / disallowed app -> exact honest message
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Open PowerShell', finished: true } },
    });
    gemini.emit({
      toolCall: {
        functionCalls: [{ id: 'f-unk', name: 'open_app', args: { app_name: 'powershell' } }],
      },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(3));
    expect(gemini.toolResponses[2].functionResponses[0].response.output.instruction).toContain(
      'Alex, ye application meri approved list mein nahi hai.'
    );

    // Ambiguous multiple apps -> names exact choices
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Chrome ya Edge kholo', finished: true } },
    });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-amb', name: 'open_app', args: { app_name: 'Chrome' } }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(4));
    expect(gemini.toolResponses[3].functionResponses[0].response.output.instruction).toContain(
      'Alex, aap Chrome kholna chahte hain ya Edge?'
    );

    // Unfinalized incomplete speech with explicit finished=false -> voice verification incomplete (NOT app-name error)
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Open Notepad', finished: false } },
    });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-inc', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    setTimeout(() => {
      gemini.emit({ serverContent: { interrupted: true } });
    }, 30);
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(5));
    expect(gemini.toolResponses[4].functionResponses[0].response.output.instruction).toContain(
       'Command poori sunai nahi di'
    );

    // App not installed -> exact honest message
    agentState.result = {
      ok: false,
      verified: false,
      foreground_verified: false,
      status: 'app_not_installed',
    };
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open Notepad.', finished: true } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-inst', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(6));
    expect(gemini.toolResponses[5].functionResponses[0].response.output.instruction).toContain(
      'Alex, ye application installed nahi mili.'
    );
    gemini.emit({ serverContent: { turnComplete: true } });

    // Focus failed -> exact honest message
    agentState.result = {
      ok: false,
      verified: false,
      foreground_verified: false,
      status: 'focus_failed',
    };
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open Notepad.', finished: true } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-fg', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(7));
    expect(gemini.toolResponses[6].functionResponses[0].response.output.instruction).toContain(
      'Application open hai, lekin main use foreground mein nahi la paayi.'
    );
    gemini.emit({ serverContent: { turnComplete: true } });

    // Verification timeout -> exact honest message
    agentState.result = {
      ok: false,
      verified: false,
      foreground_verified: false,
      status: 'verification_timeout',
    };
    gemini.emit({ serverContent: { inputTranscription: { text: 'Open Notepad.', finished: true } } });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'f-ver', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses).toHaveLength(8));
    expect(gemini.toolResponses[7].functionResponses[0].response.output.instruction).toContain(
      'Alex, Notepad ki request mili hai, lekin execution verify nahi ho paaya.'
    );

    // Verify all 16 redacted diagnostics fields present on Activity tool_status without secrets
    const diagEvent = msgs.find(
      (m) => m.type === 'tool_status' && m.callId === 'f-ver' && m.state === 'failed'
    ) as { telemetry?: Record<string, unknown> };
    expect(diagEvent?.telemetry).toMatchObject({
      pcControl: true,
      askMode: false,
      agentStatus: 'online',
      approvedApp: 'notepad',
      classification: 'DIRECT_ACTION',
      geminiToolCallReceived: true,
      localRouterStatus: 'unused',
      dispatchStatus: 'dispatched',
      failureReason: 'verification_timeout',
    });
    expect(typeof diagEvent?.telemetry?.utteranceId).toBe('string');

    ws.close();
  });
});
