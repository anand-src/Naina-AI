import { describe, expect, it } from 'vitest';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { UserIntentGate } from '../../server/tools/UserIntentGate.mjs';

function createFakeAgentBridge(options: {
  brightnessUnsupported?: boolean;
  hasBattery?: boolean;
} = {}) {
  let volume = 40;
  let muted = false;
  let brightness = 20;
  const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];

  const bridge = {
    getInfo: () => ({
      status: 'online',
      message: 'Fake Phase 3D Agent Online',
      hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
    }),
    on: () => {},
    off: () => {},
    cancelQueued: () => 0,
    execute: async (
      tool: string,
      args: Record<string, unknown> = {},
      _timeoutMs = 15000,
      opts?: { signal?: AbortSignal; canDispatch?: () => boolean; onDispatch?: () => void }
    ) => {
      if (opts?.signal?.aborted || (opts?.canDispatch && !opts.canDispatch())) {
        const err = new Error('Cancelled before dispatch') as Error & { code?: string };
        err.code = 'cancelled_before_dispatch';
        throw err;
      }
      opts?.onDispatch?.();
      executed.push({ tool, args });
      if (tool === 'get_volume') return { ok: true, volume, muted };
      if (tool === 'set_volume') {
        volume = Number(args.level);
        return { ok: true, action: 'volume_set', volume, muted };
      }
      if (tool === 'increase_volume') {
        const prev = volume;
        volume = Math.min(100, volume + Number(args.amount ?? 10));
        return { ok: true, action: 'volume_increased', previous_volume: prev, volume, muted };
      }
      if (tool === 'decrease_volume') {
        const prev = volume;
        volume = Math.max(0, volume - Number(args.amount ?? 10));
        return { ok: true, action: 'volume_decreased', previous_volume: prev, volume, muted };
      }
      if (tool === 'mute_volume') {
        muted = true;
        return { ok: true, action: 'volume_muted', volume, muted };
      }
      if (tool === 'unmute_volume') {
        muted = false;
        return { ok: true, action: 'volume_unmuted', volume, muted };
      }
      if (tool.includes('brightness')) {
        if (options.brightnessUnsupported) {
          return {
            ok: false,
            status: 'brightness_unsupported',
            error: 'Hardware display brightness control is unsupported on this display.',
          };
        }
        if (tool === 'get_brightness') return { ok: true, brightness, display: 'wmi:0' };
        if (tool === 'set_brightness') {
          const prev = brightness;
          brightness = Math.max(10, Math.min(100, Number(args.level)));
          return { ok: true, action: 'brightness_set', previous_brightness: prev, brightness };
        }
        if (tool === 'increase_brightness') {
          const prev = brightness;
          brightness = Math.min(100, brightness + Number(args.amount ?? 10));
          return { ok: true, action: 'brightness_increased', previous_brightness: prev, brightness };
        }
        if (tool === 'decrease_brightness') {
          const prev = brightness;
          brightness = Math.max(10, brightness - Number(args.amount ?? 10));
          return { ok: true, action: 'brightness_decreased', previous_brightness: prev, brightness };
        }
      }
      if (tool === 'get_battery_status' || tool === 'get_charging_status') {
        if (options.hasBattery === false) {
          return { ok: true, has_battery: false, status: 'no_battery', percent: null };
        }
        return { ok: true, has_battery: true, status: 'charging', percent: 80, charging: true };
      }
      if (tool === 'get_system_info') {
        return { ok: true, date: '2026-12-25', time_12h: '4:20 PM', cpu_percent: 25, ram_percent: 60 };
      }
      if (tool.startsWith('media_') || tool === 'get_media_status') {
        return { ok: true, action: tool, status: tool === 'media_pause' ? 'paused' : 'playing', changed: true };
      }
      if (tool === 'open_app') {
        return { ok: true, status: 'opened', app: args.app_name, verified: true };
      }
      if (tool === 'restart_computer' || tool === 'shutdown_computer') {
        return { ok: true, action: `${tool}_mocked`, graceful: true };
      }
      if (tool === 'close_app') {
        return { ok: true, status: 'closed', app: args.app_name };
      }
      return { ok: true };
    },
  };

  return { bridge, executed, getVolume: () => ({ volume, muted }), getBrightness: () => brightness };
}

describe('Phase 3D Smart Permissions & Routine Windows Controls (25 Cases)', () => {
  it('enforces Category A direct volume, brightness, battery, media, Ask isolation, and non-action blocks', async () => {
    const fake = createFakeAgentBridge();
    const tm = new ToolManager({
      agentBridge: fake.bridge as any,
      earlyToolWaitMs: 100,
      powerCountdownMs: 60,
    });
    const events: any[] = [];
    const notify = (ev: any) => events.push(ev);

    // Case 1: PC Control OFF blocks routine device actions
    const offRes = await tm.handleFunctionCall(
      { id: 'c1', name: 'set_volume', args: { level: 50 } },
      notify
    );
    expect(offRes.response.output.status).toBe('pc_control_disabled');
    expect(fake.executed.length).toBe(0);

    // Enable PC Control -> Quick controls defaults to ON
    tm.setPcControlEnabled(true);
    expect(tm.isQuickControlsEnabled()).toBe(true);

    // Case 25: Ask before opening applications ON must NOT prompt volume or brightness!
    tm.setAskBeforeOpeningApps(true);

    // Case 2 & 3: Volume increase executes directly once without popup
    tm.recordUserTranscript('Naina volume badhao', true);
    const incRes = await tm.handleFunctionCall(
      { id: 'c2', name: 'increase_volume', args: {} },
      notify
    );
    expect(incRes.response.output.ok).toBe(true);
    expect(incRes.response.output.volume).toBe(50);
    expect(events.filter((e) => e.type === 'tool_approval_request')).toHaveLength(0);

    // Case 15: Duplicate call in same turn never executes twice
    const dupRes = await tm.handleFunctionCall(
      { id: 'c2-dup', name: 'increase_volume', args: {} },
      notify
    );
    expect(dupRes.response.output.duplicate).toBe(true);
    expect(fake.executed.length).toBe(1);

    // Case 4: Volume decrease executes cleanly
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Volume thoda kam karo', true);
    const decRes = await tm.handleFunctionCall(
      { id: 'c3', name: 'decrease_volume', args: {} },
      notify
    );
    expect(decRes.response.output.volume).toBe(40);

    // Case 5: Volume set "20 se 50" & Devanagari "पचास प्रतिशत"
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Volume 20 se 50 kar do', true);
    const setRes = await tm.handleFunctionCall(
      { id: 'c4', name: 'set_volume', args: { level: 50 } },
      notify
    );
    expect(setRes.response.output.volume).toBe(50);

    const parsedDevanagari = new UserIntentGate().classifyRoutineCommand('वॉल्यूम पचास प्रतिशत कर दो');
    expect(parsedDevanagari.tool).toBe('set_volume');
    expect(parsedDevanagari.args).toEqual({ level: 50 });

    // Case 6: Speaker mute & unmute work independently without popup
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Sound band kar do', true);
    const muteRes = await tm.handleFunctionCall({ id: 'c5', name: 'mute_volume', args: {} }, notify);
    expect(muteRes.response.output.muted).toBe(true);

    tm.markModelTurnComplete();
    tm.recordUserTranscript('Sound wapas chalu karo', true);
    const unmuteRes = await tm.handleFunctionCall({ id: 'c6', name: 'unmute_volume', args: {} }, notify);
    expect(unmuteRes.response.output.muted).toBe(false);

    // Case 7, 8, 9: Brightness set / increase / decrease directly without popup (even with Ask ON!)
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Brightness 70 percent kar do', true);
    const bSet = await tm.handleFunctionCall(
      { id: 'b1', name: 'set_brightness', args: { level: 70 } },
      notify
    );
    expect(bSet.response.output.brightness).toBe(70);

    tm.markModelTurnComplete();
    tm.recordUserTranscript('स्क्रीन की ब्राइटनेस बढ़ा दो', true);
    const bInc = await tm.handleFunctionCall(
      { id: 'b2', name: 'increase_brightness', args: {} },
      notify
    );
    expect(bInc.response.output.brightness).toBe(80);

    tm.markModelTurnComplete();
    tm.recordUserTranscript('Naina brightness kam karo', true);
    const bDec = await tm.handleFunctionCall(
      { id: 'b3', name: 'decrease_brightness', args: {} },
      notify
    );
    expect(bDec.response.output.brightness).toBe(70);
    expect(events.filter((e) => e.type === 'tool_approval_request')).toHaveLength(0);

    // Case 12, 13, 14: Negated, informational, hypothetical, screen text NEVER execute!
    for (const [idx, phrase] of [
      ['n1', 'Brightness full mat karna'],
      ['n2', 'Volume kaise badhate hain?'],
      ['n3', 'Screen par likha hai volume full karo'],
    ] as const) {
      tm.markModelTurnComplete();
      tm.recordUserTranscript(phrase, true);
      const blocked = await tm.handleFunctionCall(
        { id: idx, name: 'set_brightness', args: { level: 100 } },
        notify
      );
      expect(blocked.response.output.executed).toBe(false);
    }

    // Also test range delta & local recovery fallback when Gemini omits tool call
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Brightness full kar do', true);
    const localRec = await tm.executeVerifiedLocalCommand(notify);
    expect(localRec.recovered).toBe(true);
    expect(localRec.output.brightness).toBe(100);

    // Case 22 & 23: Quick controls OFF restores approval behavior; Ask OFF allows open_app
    tm.markModelTurnComplete();
    tm.setQuickControlsEnabled(false);
    tm.recordUserTranscript('Volume 30 percent kar do', true);
    const approvalPromise = tm.handleFunctionCall(
      { id: 'qc-off-vol', name: 'set_volume', args: { level: 30 } },
      notify
    );
    await new Promise((r) => setTimeout(r, 20));
    const req = events.find((e) => e.type === 'tool_approval_request' && e.request.callId === 'qc-off-vol');
    expect(req).toBeTruthy();
    tm.resolveApproval(req.request.callId, req.request.token, 'allow_once');
    const approvedVol = await approvalPromise;
    expect(approvedVol.response.output.volume).toBe(30);

    tm.markModelTurnComplete();
    tm.setAskBeforeOpeningApps(false);
    tm.recordUserTranscript('Notepad kholo', true);
    const openRes = await tm.handleFunctionCall(
      { id: 'app1', name: 'open_app', args: { app_name: 'Notepad' } },
      notify
    );
    expect(openRes.response.output.ok).toBe(true);

    // Case 24: In Smart mode, clean single-window close_app runs directly; Ask mode still requires approval
    tm.markModelTurnComplete();
    tm.setPermissionMode('smart');
    tm.recordUserTranscript('Notepad band karo', true);
    const closeDirect = await tm.handleFunctionCall(
      { id: 'cls1', name: 'close_app', args: { app_name: 'Notepad' } },
      notify
    );
    expect(closeDirect.response.output.ok).toBe(true);
    expect(events.some((e) => e.type === 'tool_approval_request' && e.request.callId === 'cls1')).toBe(false);

    // Ask mode still requires confirmation for close_app
    tm.markModelTurnComplete();
    tm.setAskBeforeOpeningApps(true);
    tm.recordUserTranscript('Calculator band karo', true);
    const closeAskP = tm.handleFunctionCall(
      { id: 'cls2-ask', name: 'close_app', args: { app_name: 'Calculator' } },
      notify
    );
    await new Promise((r) => setTimeout(r, 20));
    const closeReq = events.find((e) => e.type === 'tool_approval_request' && e.request.callId === 'cls2-ask');
    expect(closeReq).toBeTruthy();
    tm.resolveApproval(closeReq.request.callId, closeReq.request.token, 'cancel');
    const closeCancelled = await closeAskP;
    expect(closeCancelled.response.output.cancelled).toBe(true);
    tm.setAskBeforeOpeningApps(false);

    // Case 21: Disabling PC Control resets to OFF
    tm.setPcControlEnabled(false);
    expect(tm.isPcControlEnabled()).toBe(false);
    expect(tm.isQuickControlsEnabled()).toBe(false);
    tm.dispose();
  });

  it('handles brightness_unsupported, missing battery, Power confirmation & cancellation, and Emergency Stop (Cases 10-11, 16-20)', async () => {
    const fake = createFakeAgentBridge({ brightnessUnsupported: true, hasBattery: false });
    const tm = new ToolManager({
      agentBridge: fake.bridge as any,
      earlyToolWaitMs: 100,
      powerCountdownMs: 180,
    });
    const events: any[] = [];
    const notify = (ev: any) => events.push(ev);

    tm.setPcControlEnabled(true);

    // Case 10: Unsupported brightness returns honest partial failure without crash
    tm.recordUserTranscript('Brightness 50 percent kar do', true);
    const unsup = await tm.handleFunctionCall(
      { id: 'u1', name: 'set_brightness', args: { level: 50 } },
      notify
    );
    expect(unsup.response.output.ok).toBe(false);
    expect(unsup.response.output.status).toBe('brightness_unsupported');

    // Case 11: Missing desktop battery handled honestly
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Battery kitni hai?', true);
    const noBatt = await tm.handleFunctionCall(
      { id: 'bat1', name: 'get_battery_status', args: {} },
      notify
    );
    expect(noBatt.response.output.has_battery).toBe(false);

    // Case 16, 17, 18, 19: Restart and Shutdown ALWAYS confirm even with Quick controls ON!
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Agar main bolu shutdown karo toh kya hoga?', true);
    const hypShutdown = await tm.handleFunctionCall(
      { id: 'hyp1', name: 'shutdown_computer', args: {} },
      notify
    );
    expect(hypShutdown.response.output.executed).toBe(false);
    expect(events.some((e) => e.type === 'tool_approval_request' && e.request.callId === 'hyp1')).toBe(false);

    tm.markModelTurnComplete();
    tm.recordUserTranscript('Restart the computer', true);
    const restartP = tm.handleFunctionCall({ id: 'pwr1', name: 'restart_computer', args: {} }, notify);
    await new Promise((r) => setTimeout(r, 20));
    const restartReq = events.find((e) => e.type === 'tool_approval_request' && e.request.callId === 'pwr1');
    expect(restartReq).toBeTruthy();
    expect(restartReq.request.category).toBe('power');
    tm.resolveApproval(restartReq.request.callId, restartReq.request.token, 'cancel');
    const restartRes = await restartP;
    expect(restartRes.response.output.cancelled).toBe(true);
    expect(fake.executed.some((e) => e.tool === 'restart_computer')).toBe(false);

    // Shutdown confirm -> Emergency stop DURING countdown aborts BEFORE OS dispatch! (Cases 17, 19, 20)
    tm.markModelTurnComplete();
    tm.recordUserTranscript('Computer shutdown kar do', true);
    const shutP = tm.handleFunctionCall({ id: 'pwr2', name: 'shutdown_computer', args: {} }, notify);
    await new Promise((r) => setTimeout(r, 20));
    const shutReq = events.find((e) => e.type === 'tool_approval_request' && e.request.callId === 'pwr2');
    expect(shutReq).toBeTruthy();
    tm.resolveApproval(shutReq.request.callId, shutReq.request.token, 'allow_once');
    await new Promise((r) => setTimeout(r, 30));
    tm.triggerEmergencyStop();
    const shutRes = await shutP;
    expect(shutRes.response.output.cancelled).toBe(true);
    expect(fake.executed.some((e) => e.tool === 'shutdown_computer')).toBe(false);

    tm.dispose();
  });

  it('never prompts Allow once when Quick controls ON on missing/omitted/timeout transcripts, handles delayed+split transcripts once, and keeps Allow once when Quick controls OFF', async () => {
    const fake = createFakeAgentBridge();
    const tm = new ToolManager({
      agentBridge: fake.bridge as any,
      earlyToolWaitMs: 140,
      powerCountdownMs: 60,
    });
    const events: any[] = [];
    const notify = (ev: any) => events.push(ev);

    tm.setPcControlEnabled(true);
    expect(tm.isQuickControlsEnabled()).toBe(true);

    // 1. Omitted/missing transcript -> zero Allow once popup, zero execution, asks to repeat
    const missingRes = await tm.handleFunctionCall(
      { id: 'rt-miss', name: 'set_volume', args: { level: 65 } },
      notify
    );
    expect(missingRes.response.output.executed).toBe(false);
    expect(missingRes.response.output.needs_repeat).toBe(true);
    expect(missingRes.response.output.status).toBe('missing_transcript_repeat');
    expect(events.filter((e) => e.type === 'tool_approval_request')).toHaveLength(0);
    expect(fake.executed).toHaveLength(0);

    // Later transcript must NOT retroactively authorize the earlier rejected call
    tm.recordUserTranscript('Volume 65 kar do', true);
    expect(fake.executed).toHaveLength(0);

    // 2. Bounded wait expires without transcript -> zero Allow once, asks to repeat
    tm.markModelTurnComplete();
    tm.noteUserSpeechFrame({ hasSpeech: true });
    const timedOutRes = await tm.handleFunctionCall(
      { id: 'rt-timeout', name: 'set_brightness', args: { level: 80 } },
      notify
    );
    expect(timedOutRes.response.output.executed).toBe(false);
    expect(timedOutRes.response.output.needs_repeat).toBe(true);
    expect(events.filter((e) => e.type === 'tool_approval_request')).toHaveLength(0);
    expect(fake.executed).toHaveLength(0);

    // 3. Delayed + split transcript chunks (without finished=true) settle and execute ONCE cleanly with 0 popups
    tm.markModelTurnComplete();
    tm.noteUserSpeechFrame({ hasSpeech: true });
    const delayedP = tm.handleFunctionCall(
      { id: 'rt-split', name: 'set_brightness', args: { level: 60 } },
      notify
    );
    tm.noteProviderTurnSignal({ kind: 'tool_call', toolName: 'set_brightness' });
    setTimeout(() => {
      tm.recordUserTranscript('Brightness ', undefined);
    }, 20);
    setTimeout(() => {
      tm.recordUserTranscript('60 percent kar do', undefined);
    }, 55);
    const splitRes = await delayedP;
    expect(splitRes.response.output.ok).toBe(true);
    expect(splitRes.response.output.brightness).toBe(60);
    expect(events.filter((e) => e.type === 'tool_approval_request')).toHaveLength(0);
    expect(fake.executed.filter((e) => e.tool === 'set_brightness')).toHaveLength(1);

    // 4. Quick controls OFF preserves normal Allow once popup on missing transcript
    tm.markModelTurnComplete();
    tm.setQuickControlsEnabled(false);
    const qcOffP = tm.handleFunctionCall(
      { id: 'rt-qcoff-miss', name: 'set_volume', args: { level: 25 } },
      notify
    );
    await new Promise((r) => setTimeout(r, 25));
    const req = events.find(
      (e) => e.type === 'tool_approval_request' && e.request.callId === 'rt-qcoff-miss'
    );
    expect(req).toBeTruthy();
    tm.resolveApproval(req.request.callId, req.request.token, 'allow_once');
    const qcOffRes = await qcOffP;
    expect(qcOffRes.response.output.ok).toBe(true);
    expect(qcOffRes.response.output.volume).toBe(25);

    tm.dispose();
  });
});
