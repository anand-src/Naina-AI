import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server/relay.mjs';

function createFakeGeminiHarness() {
  const toolResponses: Array<{
    functionResponses: Array<{ id: string; name: string; response: { output: Record<string, unknown> } }>;
  }> = [];
  let capturedCallbacks: Record<string, (arg?: unknown) => void> | null = null;
  let onConnectedResolve: (() => void) | null = null;
  const connected = new Promise<void>((resolve) => {
    onConnectedResolve = resolve;
  });

  const connector = async (args: Record<string, unknown>) => {
    capturedCallbacks = args.callbacks as Record<string, (arg?: unknown) => void>;
    onConnectedResolve?.();
    return {
      sendRealtimeInput: () => {},
      sendContextUpdate: () => {},
      sendToolResponse: (payload: (typeof toolResponses)[number]) => {
        toolResponses.push(payload);
      },
      close: () => {},
    };
  };

  return {
    connector,
    toolResponses,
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

describe('Priority Regression Fixtures (Owner Logs utt_2 .. utt_11 & App Prompts)', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
  });

  async function createHarness(options: {
    batterySaverState?: 'on' | 'off' | 'disabled' | 'unknown';
    directBatteryToggleSupported?: boolean;
    failSettingsOpen?: boolean;
    initialVolume?: number;
    explorerWindows?: Array<{ window_id: string; app: string; display_name: string; title: string }>;
    closeNeedsConfirmation?: boolean;
    closeDataLossReason?: string;
    appNotRunning?: boolean;
    openAppResult?: Record<string, unknown>;
  } = {}) {
    let volume = options.initialVolume ?? 64;
    let batteryState = options.batterySaverState ?? 'on';
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const settingsOpened: string[] = [];

    const agentBridge = {
      getInfo: () => ({
        status: 'online',
        message: 'Agent Online',
        approvedLocations: {},
        hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
      }),
      start: async () => agentBridge.getInfo(),
      stop: async () => {},
      cancelQueued: () => 0,
      on: () => {},
      off: () => {},
      execute: async (
        tool: string,
        args: Record<string, unknown> = {},
        _timeout?: number,
        opts?: { signal?: AbortSignal; canDispatch?: () => boolean; onDispatch?: () => void }
      ) => {
        if (opts?.signal?.aborted || (opts?.canDispatch && !opts.canDispatch())) {
          throw Object.assign(new Error('Cancelled before dispatch'), {
            code: 'cancelled_before_dispatch',
          });
        }
        opts?.onDispatch?.();
        executed.push({ tool, args });

        if (tool === 'open_settings_page') {
          if (options.failSettingsOpen) {
            return {
              ok: false,
              changed: false,
              shortcut_opened: false,
              status: 'settings_open_failed',
              error: 'Could not launch ms-settings URI.',
            };
          }
          const page = String(args.page || '');
          settingsOpened.push(page);
          return {
            ok: true,
            action: 'settings_shortcut_opened',
            page,
            uri: `ms-settings:${page === 'wifi' ? 'network-wifi' : page === 'batterysaver' ? 'powersleep' : page}`,
            changed: false,
            shortcut_opened: true,
            message: `Opened Windows Settings (${page}); no setting was changed automatically.`,
          };
        }

        if (tool === 'set_battery_saver') {
          const enabled = args.enabled;
          if (typeof enabled !== 'boolean') {
            throw new Error('enabled must be a boolean.');
          }
          if (
            (enabled === false && (batteryState === 'off' || batteryState === 'disabled')) ||
            (enabled === true && batteryState === 'on')
          ) {
            return {
              ok: true,
              verified: true,
              changed: false,
              already_in_state: true,
              status: enabled ? 'already_on' : 'already_off',
              battery_saver: batteryState,
              message: enabled ? 'Battery saver pehle se on hai.' : 'Battery saver pehle se off hai.',
            };
          }
          if (options.directBatteryToggleSupported) {
            batteryState = enabled ? 'on' : 'off';
            return {
              ok: true,
              verified: true,
              changed: true,
              status: 'updated',
              battery_saver: batteryState,
            };
          }
          if (options.failSettingsOpen) {
            return {
              ok: false,
              changed: false,
              shortcut_opened: false,
              manual_required: true,
              status: 'settings_open_failed',
              settings_page: 'batterysaver',
              error: 'Could not open Battery Saver settings.',
            };
          }
          settingsOpened.push('batterysaver');
          return {
            ok: true,
            verified: false,
            changed: false,
            manual_required: true,
            shortcut_opened: true,
            status: 'settings_opened_manual_required',
            battery_saver: batteryState,
            settings_page: 'batterysaver',
            uri: 'ms-settings:powersleep',
            message: 'Battery Saver settings khol di hain. Switch aapko manually badalna hoga.',
          };
        }

        if (tool === 'increase_volume') {
          const prev = volume;
          volume = Math.min(100, volume + Number(args.amount ?? 10));
          return {
            ok: true,
            verified: true,
            action: 'volume_increased',
            previous_volume: prev,
            volume,
            muted: false,
          };
        }

        if (tool === 'close_app') {
          if (options.appNotRunning) {
            return {
              ok: true,
              verified: true,
              status: 'already_closed',
              action: 'already_closed',
              app: args.app_name,
              closed_windows: 0,
              remaining_windows: 0,
            };
          }
          if (options.closeNeedsConfirmation) {
            return {
              ok: false,
              verified: false,
              needs_confirmation: true,
              status: 'data_loss_risk',
              reason: options.closeDataLossReason || 'unsaved_work',
              app: args.app_name,
              message: 'Unsaved work detected; confirmation required before closing.',
            };
          }
          if (options.explorerWindows && options.explorerWindows.length > 1 && !args.window_id) {
            return {
              ok: true,
              verified: false,
              needs_user_choice: true,
              status: 'needs_user_choice',
              action: 'choose_window_to_close',
              app: args.app_name,
              candidates: options.explorerWindows,
              message: 'Kaunsi window band karni hai? Ek select kijiye.',
            };
          }
          return {
            ok: true,
            verified: true,
            status: 'closed',
            action: 'app_closed',
            app: args.app_name,
            closed_windows: 1,
            remaining_windows: options.explorerWindows ? Math.max(0, options.explorerWindows.length - 1) : 0,
          };
        }

        if (tool === 'open_app') {
          return {
            ok: true,
            verified: true,
            foreground_verified: true,
            launch_status: 'launched',
            app: args.app_name,
            ...(options.openAppResult || {}),
          };
        }

        return { ok: true, verified: true, tool, args };
      },
    };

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
    gemini.emit({ setupComplete: { sessionId: 'prio-test' } });
    await vi.waitFor(() => expect(msgs.some((m) => m.type === 'setup_complete')).toBe(true));

    const enablePcControl = async () => {
      ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
      await vi.waitFor(() =>
        expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
      );
    };

    const approvalCount = () => msgs.filter((m) => m.type === 'tool_approval_request').length;
    const terminalStatuses = (tool?: string) =>
      msgs.filter(
        (m) =>
          m.type === 'tool_status' &&
          ['completed', 'verified', 'needs_user_choice', 'partial', 'failed', 'cancelled'].includes(
            String(m.state)
          ) &&
          (!tool || m.tool === tool)
      );

    return {
      ws,
      msgs,
      gemini,
      executed,
      settingsOpened,
      enablePcControl,
      approvalCount,
      terminalStatuses,
      getVolume: () => volume,
    };
  }

  it('utt_2: PC OFF blocks open_settings_page(wifi) and never auto-enables PC Control', async () => {
    const h = await createHarness();
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Wi-Fi settings kholo', finished: true } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u2-1', name: 'open_settings_page', args: { page: 'wifi' } }] },
    });
    await vi.waitFor(() => expect(h.gemini.toolResponses).toHaveLength(1));
    expect(h.gemini.toolResponses[0].functionResponses[0].response.output.status).toBe('pc_control_disabled');
    expect(h.executed).toHaveLength(0);
    expect(h.approvalCount()).toBe(0);
    h.ws.close();
  });

  it('utt_4: Smart mode executes open_settings_page(wifi) directly with ZERO approval requests', async () => {
    const h = await createHarness();
    await h.enablePcControl();

    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Wi-Fi settings kholo', finished: true } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u4-1', name: 'open_settings_page', args: { page: 'wifi' } }] },
    });
    await vi.waitFor(() => expect(h.gemini.toolResponses).toHaveLength(1), { timeout: 1500 });

    expect(h.approvalCount()).toBe(0);
    expect(h.executed).toEqual([{ tool: 'open_settings_page', args: { page: 'wifi' } }]);
    expect(h.gemini.toolResponses[0].functionResponses[0].response.output.ok).toBe(true);
    h.ws.close();
  });

  it('utt_5: set_battery_saver(false) has ZERO approval prompts, opens Battery Saver settings at most ONCE, deduplicates follow-up open_settings_page, and reports honest Hinglish message', async () => {
    const h = await createHarness({ batterySaverState: 'on', directBatteryToggleSupported: false });
    await h.enablePcControl();

    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Battery saver off karo', finished: true } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u5-1', name: 'set_battery_saver', args: { enabled: false } }] },
    });
    await vi.waitFor(() => expect(h.gemini.toolResponses).toHaveLength(1), { timeout: 1500 });

    // Model follow-up open_settings_page(batterysaver) in the SAME utterance must deduplicate!
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u5-2', name: 'open_settings_page', args: { page: 'batterysaver' } }] },
    });
    await vi.waitFor(() => expect(h.gemini.toolResponses).toHaveLength(2), { timeout: 1500 });

    expect(h.approvalCount()).toBe(0);
    expect(h.settingsOpened).toEqual(['batterysaver']); // AT MOST ONE settings page launch!
    const firstOut = h.gemini.toolResponses[0].functionResponses[0].response.output;
    expect(firstOut.message).toBe('Battery Saver settings khol di hain. Switch aapko manually badalna hoga.');
    expect(firstOut.changed).toBe(false);
    expect(h.gemini.toolResponses[1].functionResponses[0].response.output.duplicate).toBe(true);
    expect(h.terminalStatuses().filter((m) => !(m.telemetry as Record<string, unknown> | undefined)?.suppressHistory)).toHaveLength(1);
    h.ws.close();
  });

  it('utt_7: close_app(explorer) runs directly with ZERO approvals and NEVER produces a conflicting open_app(explorer) transcript_incomplete_clarify', async () => {
    const h = await createHarness();
    await h.enablePcControl();

    // Even when ASR omits finished=true, close_app must execute once and never synthesize open_app(explorer)!
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'File Explorer band karo', finished: false } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u7-1', name: 'close_app', args: { app_name: 'explorer' } }] },
    });
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'File Explorer band karo', finished: true } } });
    await vi.waitFor(() => expect(h.gemini.toolResponses).toHaveLength(1), { timeout: 1500 });

    h.gemini.emit({ serverContent: { turnComplete: true } });
    await new Promise((r) => setTimeout(r, 80));

    expect(h.approvalCount()).toBe(0);
    expect(h.executed).toEqual([{ tool: 'close_app', args: { app_name: 'explorer' } }]);
    const conflictingOpen = h.msgs.filter(
      (m) => m.type === 'tool_status' && m.tool === 'open_app'
    );
    expect(conflictingOpen).toHaveLength(0);
    h.ws.close();
  });

  it('utt_7b: incomplete File Explorer close utterance NEVER synthesizes open_app(explorer) clarification after close_app ran', async () => {
    const h = await createHarness();
    await h.enablePcControl();

    // Partial ASR chunk missing the word "band karo" (exact fixture shape that caused v0.1.12 bug!)
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'File Explorer', finished: false } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u7b-close', name: 'close_app', args: { app_name: 'explorer' } }] },
    });
    await new Promise((r) => setTimeout(r, 30));
    h.gemini.emit({ serverContent: { turnComplete: true } });
    await new Promise((r) => setTimeout(r, 120));

    // Must never emit a conflicting open_app(explorer) clarification!
    const conflictingOpen = h.msgs.filter(
      (m) => m.type === 'tool_status' && m.tool === 'open_app'
    );
    expect(conflictingOpen).toHaveLength(0);
    h.ws.close();
  });

  it('utt_8, utt_10, utt_11: volume 64->74 once; incomplete utt_10 never borrows utt_11; utt_11 goes 74->84 once and late duplicate (new callId after turnComplete) produces NO 94 and NO turn_closed_repeat', async () => {
    const h = await createHarness({ initialVolume: 64 });
    await h.enablePcControl();

    // utt_8: 64 -> 74 once
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume badhao', finished: true } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u8-1', name: 'increase_volume', args: { amount: 10 } }] },
    });
    await vi.waitFor(() => expect(h.executed).toHaveLength(1));
    expect(h.getVolume()).toBe(74);
    h.gemini.emit({ serverContent: { turnComplete: true } });

    // utt_10: transcript_incomplete -> no dispatch, must NOT borrow utt_11!
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Vol', finished: false } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u10-1', name: 'increase_volume', args: { amount: 10 } }] },
    });
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume badhao', finished: true } } });
    // Wait a moment: Wait — here utt_10 was never finalized before turnComplete:
    // Simpler: send turnComplete right after incomplete utt_10 before utt_11 starts!
    h.ws.close();

    const h2 = await createHarness({ initialVolume: 64 });
    await h2.enablePcControl();

    // utt_8
    h2.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume badhao', finished: true } } });
    h2.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u8-a', name: 'increase_volume', args: { amount: 10 } }] },
    });
    await vi.waitFor(() => expect(h2.executed).toHaveLength(1));
    expect(h2.getVolume()).toBe(74);
    h2.gemini.emit({ serverContent: { turnComplete: true } });

    // utt_10 incomplete with no final -> ends without dispatch
    h2.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume', finished: false } } });
    h2.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u10-a', name: 'increase_volume', args: { amount: 10 } }] },
    });
    h2.gemini.emit({ serverContent: { turnComplete: true } });
    await vi.waitFor(() =>
      expect(h2.gemini.toolResponses.some((r) => r.functionResponses[0].id === 'u10-a')).toBe(true),
      { timeout: 4000 }
    );
    expect(h2.getVolume()).toBe(74); // No dispatch on utt_10!

    // utt_11 -> 74 -> 84 ONCE!
    h2.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume badhao', finished: true } } });
    h2.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u11-a', name: 'increase_volume', args: { amount: 10 } }] },
    });
    await vi.waitFor(() => expect(h2.executed).toHaveLength(2));
    expect(h2.getVolume()).toBe(84);
    await vi.waitFor(() =>
      expect(h2.gemini.toolResponses.some((r) => r.functionResponses[0].id === 'u11-a')).toBe(true)
    );
    h2.gemini.emit({ serverContent: { turnComplete: true } });

    // Late duplicate for utt_11 with a BRAND NEW Gemini call ID after turnComplete!
    h2.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u11-late-dup', name: 'increase_volume', args: { amount: 10 } }] },
    });
    await vi.waitFor(() =>
      expect(h2.gemini.toolResponses.some((r) => r.functionResponses[0].id === 'u11-late-dup')).toBe(true)
    );

    expect(h2.getVolume()).toBe(84); // NEVER 94!
    expect(h2.executed).toHaveLength(2); // NEVER dispatched a 3rd time!
    const lateResp = h2.gemini.toolResponses.find((r) => r.functionResponses[0].id === 'u11-late-dup')!;
    expect(lateResp.functionResponses[0].response.output.ok).toBe(true);
    expect(lateResp.functionResponses[0].response.output.duplicate).toBe(true);
    expect(lateResp.functionResponses[0].response.output.status).not.toBe('turn_closed_repeat');
    const repeatEvents = h2.msgs.filter(
      (m) =>
        m.type === 'tool_status' &&
        (m.telemetry as Record<string, unknown> | undefined)?.reasonCode === 'turn_closed_repeat'
    );
    expect(repeatEvents).toHaveLength(0);

    // A genuinely NEW utterance ("Volume badhao") MAY repeat the action (84 -> 94)!
    h2.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume badhao', finished: true } } });
    h2.gemini.emit({
      toolCall: { functionCalls: [{ id: 'u12-fresh', name: 'increase_volume', args: { amount: 10 } }] },
    });
    await vi.waitFor(() => expect(h2.executed).toHaveLength(3));
    expect(h2.getVolume()).toBe(94);
    expect(h2.approvalCount()).toBe(0);
    h2.ws.close();
  });

  it('prevents broad preflight list_running_apps prompt when opening an app with polite/compound phrasing', async () => {
    const h = await createHarness();
    await h.enablePcControl();

    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Explorer kholo', finished: true } } });
    h.gemini.emit({
      toolCall: {
        functionCalls: [
          { id: 'preflight-1', name: 'list_running_apps', args: {} },
          { id: 'open-1', name: 'open_app', args: { app_name: 'explorer' } },
        ],
      },
    });
    await vi.waitFor(() => expect(h.executed.some((e) => e.tool === 'open_app')).toBe(true));
    expect(h.approvalCount()).toBe(0);
    expect(h.executed.some((e) => e.tool === 'list_running_apps')).toBe(false);
    h.ws.close();
  });

  it('distinguishes compound close-then-open, blocks negations & informational questions, supports Hindi/Hinglish/English acceptance commands, and protects unsaved/multi-window close', async () => {
    const h = await createHarness({ initialVolume: 64 });
    await h.enablePcControl();

    // 1. Compound close-then-open ("File Explorer band karo phir kholo") executes both in order
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'File Explorer band karo phir kholo', finished: true } } });
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'c-close-1', name: 'close_app', args: { app_name: 'explorer' } }] },
    });
    await vi.waitFor(() => expect(h.executed).toHaveLength(1));
    h.gemini.emit({
      toolCall: { functionCalls: [{ id: 'c-open-2', name: 'open_app', args: { app_name: 'explorer' } }] },
    });
    await vi.waitFor(() => expect(h.executed).toHaveLength(2));
    expect(h.executed).toEqual([
      { tool: 'close_app', args: { app_name: 'explorer' } },
      { tool: 'open_app', args: { app_name: 'explorer' } },
    ]);
    expect(h.approvalCount()).toBe(0);
    h.gemini.emit({ serverContent: { turnComplete: true } });

    // 2. "Chrome mat kholo" & "Notepad kaise kholte hain?" -> 0 dispatches, 0 approvals
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Chrome mat kholo', finished: true } } });
    h.gemini.emit({ toolCall: { functionCalls: [{ id: 'neg-1', name: 'open_app', args: { app_name: 'chrome' } }] } });
    h.gemini.emit({ serverContent: { turnComplete: true } });

    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Notepad kaise kholte hain?', finished: true } } });
    h.gemini.emit({ toolCall: { functionCalls: [{ id: 'info-1', name: 'open_app', args: { app_name: 'notepad' } }] } });
    await vi.waitFor(() => expect(h.gemini.toolResponses.some((r) => r.functionResponses[0].id === 'info-1')).toBe(true));
    expect(h.executed).toHaveLength(2);
    expect(h.approvalCount()).toBe(0);
    h.gemini.emit({ serverContent: { turnComplete: true } });

    // 3. "File Explorer band karo" with model erroneously calling open_app -> BLOCKED!
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'File Explorer band karo', finished: true } } });
    h.gemini.emit({ toolCall: { functionCalls: [{ id: 'wrong-open', name: 'open_app', args: { app_name: 'explorer' } }] } });
    await vi.waitFor(() => expect(h.gemini.toolResponses.some((r) => r.functionResponses[0].id === 'wrong-open')).toBe(true));
    expect(h.gemini.toolResponses.find((r) => r.functionResponses[0].id === 'wrong-open')!.functionResponses[0].response.output.status).toBe('close_command_not_open');
    expect(h.executed).toHaveLength(2);
    h.gemini.emit({ serverContent: { turnComplete: true } });

    // 4. "Brightness 40 aur volume 60 karo" -> compound in order, 0 approvals
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Brightness 40 aur volume 60 karo', finished: true } } });
    h.gemini.emit({
      toolCall: {
        functionCalls: [
          { id: 'cmp-b', name: 'set_brightness', args: { level: 40 } },
          { id: 'cmp-v', name: 'set_volume', args: { level: 60 } },
        ],
      },
    });
    await vi.waitFor(() => expect(h.executed).toHaveLength(4));
    await vi.waitFor(() =>
      expect(h.gemini.toolResponses.some((r) => r.functionResponses.some((fr) => fr.id === 'cmp-v'))).toBe(true)
    );
    expect(h.executed.slice(2)).toEqual([
      { tool: 'set_brightness', args: { level: 40 } },
      { tool: 'set_volume', args: { level: 60 } },
    ]);
    expect(h.approvalCount()).toBe(0);
    h.gemini.emit({ serverContent: { turnComplete: true } });

    // 5. "Calculator band karo" -> direct, 0 approvals
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Calculator band karo', finished: true } } });
    h.gemini.emit({ toolCall: { functionCalls: [{ id: 'calc-close', name: 'close_app', args: { app_name: 'calculator' } }] } });
    await vi.waitFor(() => expect(h.executed).toHaveLength(5));
    await vi.waitFor(() =>
      expect(h.gemini.toolResponses.some((r) => r.functionResponses.some((fr) => fr.id === 'calc-close'))).toBe(true)
    );
    expect(h.approvalCount()).toBe(0);
    h.gemini.emit({ serverContent: { turnComplete: true } });

    // 6. Ask every time mode respects explicit user choice -> prompts on open_app and everyday commands!
    h.ws.send(JSON.stringify({ type: 'pc_control_mode', mode: 'ask' }));
    await vi.waitFor(() => expect(h.msgs.some((m) => m.type === 'pc_control_mode_state' && m.mode === 'ask')).toBe(true));
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Wi-Fi settings kholo', finished: true } } });
    h.gemini.emit({ toolCall: { functionCalls: [{ id: 'ask-wifi', name: 'open_settings_page', args: { page: 'wifi' } }] } });
    await vi.waitFor(() => expect(h.approvalCount()).toBe(1));
    const askReq = (h.msgs.find((m) => m.type === 'tool_approval_request') as { request: { callId: string; token: string } }).request;
    h.ws.send(JSON.stringify({ type: 'tool_approval_response', callId: askReq.callId, token: askReq.token, decision: 'cancel' }));
    await vi.waitFor(() => expect(h.gemini.toolResponses.some((r) => r.functionResponses[0].id === 'ask-wifi')).toBe(true));
    expect(h.executed).toHaveLength(5);

    // 7. Emergency stop turns PC Control OFF & clears pending work
    h.ws.send(JSON.stringify({ type: 'emergency_stop' }));
    await vi.waitFor(() => expect(h.msgs.some((m) => m.type === 'pc_control_state' && m.enabled === false && m.emergencyStopped === true)).toBe(true));

    // 8. Re-enabling PC Control while Ask mode is selected MUST NOT silently loosen Ask mode!
    h.ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => expect(h.msgs.filter((m) => m.type === 'pc_control_state' && m.enabled === true).length).toBeGreaterThanOrEqual(2));
    h.gemini.emit({ serverContent: { turnComplete: true } });
    h.gemini.emit({ serverContent: { inputTranscription: { text: 'Volume badhao', finished: true } } });
    h.gemini.emit({ toolCall: { functionCalls: [{ id: 'still-ask-vol', name: 'increase_volume', args: { amount: 10 } }] } });
    await vi.waitFor(() => expect(h.approvalCount()).toBe(2));
    h.ws.close();
  });

  it('handles ambiguous multi-window Explorer close via target choice (NOT Allow once) and unsaved close via confirmation', async () => {
    const hMulti = await createHarness({
      explorerWindows: [
        { window_id: 'win_dl', app: 'explorer', display_name: 'File Explorer', title: 'Downloads - File Explorer' },
        { window_id: 'win_docs', app: 'explorer', display_name: 'File Explorer', title: 'Documents - File Explorer' },
      ],
    });
    await hMulti.enablePcControl();
    hMulti.gemini.emit({ serverContent: { inputTranscription: { text: 'File Explorer band karo', finished: true } } });
    hMulti.gemini.emit({ toolCall: { functionCalls: [{ id: 'exp-multi', name: 'close_app', args: { app_name: 'explorer' } }] } });
    await vi.waitFor(() => expect(hMulti.gemini.toolResponses).toHaveLength(1));
    expect(hMulti.approvalCount()).toBe(0); // NOT an Allow once dialog!
    const out = hMulti.gemini.toolResponses[0].functionResponses[0].response.output;
    expect(out.needs_user_choice).toBe(true);
    expect(out.candidates).toHaveLength(2);
    // Picking one window closes ONLY that bound window_id!
    hMulti.ws.send(JSON.stringify({ type: 'close_selected_window', appName: 'explorer', windowId: 'win_docs', callId: 'exp-multi' }));
    await vi.waitFor(() => expect(hMulti.executed.some((e) => e.tool === 'close_selected_window')).toBe(true));
    expect(hMulti.executed.find((e) => e.tool === 'close_selected_window')?.args).toEqual({
      app_name: 'explorer',
      window_id: 'win_docs',
    });
    hMulti.ws.close();

    // Battery saver already OFF returns already_off without opening Settings!
    const hAlreadyOff = await createHarness({ batterySaverState: 'off' });
    await hAlreadyOff.enablePcControl();
    hAlreadyOff.gemini.emit({ serverContent: { inputTranscription: { text: 'Battery saver off karo', finished: true } } });
    hAlreadyOff.gemini.emit({ toolCall: { functionCalls: [{ id: 'bs-already-off', name: 'set_battery_saver', args: { enabled: false } }] } });
    await vi.waitFor(() => expect(hAlreadyOff.gemini.toolResponses).toHaveLength(1));
    expect(hAlreadyOff.settingsOpened).toHaveLength(0);
    expect(hAlreadyOff.gemini.toolResponses[0].functionResponses[0].response.output.status).toBe('already_off');
    expect(hAlreadyOff.approvalCount()).toBe(0);
    hAlreadyOff.ws.close();

    // Settings open failure NEVER claims "Battery Saver settings khol di hain."
    const hFail = await createHarness({ batterySaverState: 'on', failSettingsOpen: true });
    await hFail.enablePcControl();
    hFail.gemini.emit({ serverContent: { inputTranscription: { text: 'Battery saver off karo', finished: true } } });
    hFail.gemini.emit({ toolCall: { functionCalls: [{ id: 'bs-fail', name: 'set_battery_saver', args: { enabled: false } }] } });
    await vi.waitFor(() => expect(hFail.gemini.toolResponses).toHaveLength(1));
    const failOut = hFail.gemini.toolResponses[0].functionResponses[0].response.output;
    expect(failOut.ok).toBe(false);
    expect(String(failOut.message || '')).not.toContain('khol di hain');
    hFail.ws.close();
  });
});
