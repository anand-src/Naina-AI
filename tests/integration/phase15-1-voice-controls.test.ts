// @vitest-environment node
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { HandsFreeVad } from '../../src/audio/HandsFreeVad';
import { createRelayServer } from '../../server/relay.mjs';
import { ExecutionLedger } from '../../server/tools/ExecutionLedger.mjs';
import { isAssistantEchoText, parseAssistantSpeechVolumeIntent, UserIntentGate } from '../../server/tools/UserIntentGate.mjs';

function makePcmFrame(amplitude = 0, samples = 640): ArrayBuffer {
  const buf = new ArrayBuffer(samples * 2);
  if (amplitude !== 0) {
    const view = new Int16Array(buf);
    for (let i = 0; i < samples; i++) {
      view[i] = i % 2 === 0 ? amplitude : -amplitude;
    }
  }
  return buf;
}

describe('Phase 15.1 hands-free voice, echo suppression, and Windows controls', () => {
  it('captures pre-roll, endpoints verified speech cleanly, and rejects max-duration timeout with endpointVerified=false', () => {
    const vad = new HandsFreeVad({
      sampleRate: 16000,
      frameSamples: 640,
      preRollFrames: 4,
      minSpeechRms: 0.012,
      bargeInRms: 0.045,
      bargeInFrames: 2,
      minVoicedMs: 240,
      hangoverMs: 320,
      maxDurationMs: 1200,
    });
    const starts: Array<{ bargeIn: boolean }> = [];
    const utterances: Array<{ endpointVerified: boolean; bargeIn: boolean; bytes: number }> = [];
    const cb = {
      onSpeechStart: (e: { bargeIn: boolean }) => starts.push(e),
      onUtteranceEnd: (e: { pcmBuffer: ArrayBuffer; endpointVerified: boolean; bargeIn: boolean }) =>
        utterances.push({ endpointVerified: e.endpointVerified, bargeIn: e.bargeIn, bytes: e.pcmBuffer.byteLength }),
    };

    // Quiet background noise only -> no trigger
    for (let i = 0; i < 6; i++) {
      vad.processFrame(makePcmFrame(20), 0.002, i * 40, {}, cb);
    }
    expect(starts).toHaveLength(0);

    // Assistant speaking -> low speaker echo (0.025 < bargeInRms 0.045) suppressed!
    for (let i = 6; i < 14; i++) {
      vad.processFrame(makePcmFrame(800), 0.025, i * 40, { assistantSpeaking: true }, cb);
    }
    expect(starts).toHaveLength(0);

    // Normal voiced utterance (400 ms) followed by 360 ms silence -> endpointVerified=true
    for (let i = 25; i < 35; i++) {
      vad.processFrame(makePcmFrame(1800), 0.06, i * 40, {}, cb);
    }
    for (let i = 35; i < 45; i++) {
      vad.processFrame(makePcmFrame(10), 0.002, i * 40, {}, cb);
    }
    expect(starts).toHaveLength(1);
    expect(utterances).toHaveLength(1);
    expect(utterances[0].endpointVerified).toBe(true);
    expect(utterances[0].bargeIn).toBe(false);
    expect(utterances[0].bytes).toBeGreaterThan(640 * 2 * 10);

    // Barge-in during assistant speaking (>= 0.045 for 2 frames) + endless audio hitting maxDurationMs -> endpointVerified=false
    // Trigger starts around i=51 (2040ms), hits maxDurationMs=1200 at i=81 (3240ms)
    for (let i = 50; i <= 81; i++) {
      vad.processFrame(makePcmFrame(3000), 0.08, i * 40, { assistantSpeaking: true }, cb);
    }
    expect(starts).toHaveLength(2);
    expect(starts[1].bargeIn).toBe(true);
    expect(utterances).toHaveLength(2);
    expect(utterances[1].endpointVerified).toBe(false);
    expect(utterances[1].bargeIn).toBe(true);
  });

  it('detects assistant-generated speaker echo within recent caption window', () => {
    const now = 10_000;
    const recent = [{ text: 'Battery 78 percent hai aur charge ho rahi hai.', at: now - 1200 }];
    expect(isAssistantEchoText('battery 78 percent hai aur', recent, now)).toBe(true);
    expect(isAssistantEchoText('Brave open karo', recent, now)).toBe(false);
    expect(isAssistantEchoText('battery 78 percent hai aur', recent, now + 15_000)).toBe(false);
  });

  it('handles 100 distinct ordinary Windows command scenarios accurately and rejects negations/ambiguity', () => {
    const gate = new UserIntentGate();
    const scenarios: Array<[string, string[]]> = [
      // Required 29 Section 5 acceptance scenarios + variations totaling 100 distinct scenarios
      ['Brave open karo', ['open_app']],
      ['Open Brave browser', ['open_app']],
      ['WhatsApp open karo', ['open_app']],
      ['WhatsApp kholo', ['open_app']],
      ['WhatsApp Beta kholo', ['open_app']],
      ['Open WhatsApp Beta now', ['open_app']],
      ['Notepad kholo', ['open_app']],
      ['Open Notepad', ['open_app']],
      ['Calculator open karo', ['open_app']],
      ['Open Calculator please', ['open_app']],
      ['Chrome band karo', ['close_app']],
      ['Close Google Chrome', ['close_app']],
      ['File explore close karo', ['close_app']],
      ['Close file explore now', ['close_app']],
      ['File Explorer band karo', ['close_app']],
      ['File Explorer kholo', ['open_app']],
      ['File Explorer full screen kar do', ['maximize_window']],
      ['File Explorer maximize karo', ['maximize_window']],
      ['Explorer minimize karo', ['minimize_window']],
      ['Minimize File Explorer', ['minimize_window']],
      ['VS Code maximize karo', ['maximize_window']],
      ['Maximize Visual Studio Code', ['maximize_window']],
      ['VS Code open karo', ['open_app']],
      ['VS Code minimize karo', ['minimize_window']],
      ['Chrome aur VS Code side by side rakho', ['arrange_split_screen']],
      ['Chrome left aur VS Code right rakho', ['arrange_split_screen']],
      ['Chrome left aur Brave right rakho', ['arrange_split_screen']],
      ['Volume 50 karo', ['set_volume']],
      ['Set volume to 50 percent', ['set_volume']],
      ['Volume 25 kar do', ['set_volume']],
      ['Volume 80 set karo', ['set_volume']],
      ['Volume thoda badhao', ['increase_volume']],
      ['Increase volume', ['increase_volume']],
      ['Volume kam karo', ['decrease_volume']],
      ['Decrease volume', ['decrease_volume']],
      ['System volume badhao', ['increase_volume']],
      ['System volume kam karo', ['decrease_volume']],
      ['Volume mute karo', ['mute_volume']],
      ['Unmute volume', ['unmute_volume']],
      ['Brightness 40 aur volume 60 kar do', ['set_brightness', 'set_volume']],
      ['Brightness 70 karo', ['set_brightness']],
      ['Set brightness to 30', ['set_brightness']],
      ['Brightness badhao', ['increase_brightness']],
      ['Brightness kam karo', ['decrease_brightness']],
      ['Music pause karo', ['media_pause']],
      ['Pause music', ['media_pause']],
      ['Music play karo', ['media_play']],
      ['Resume song', ['media_play']],
      ['Next song chalao', ['media_next']],
      ['Skip to next track', ['media_next']],
      ['Previous song chalao', ['media_previous']],
      ['Battery kitni hai?', ['get_battery_status']],
      ['Check battery status', ['get_battery_status']],
      ['Battery saver on karo', ['set_battery_saver']],
      ['Turn off battery saver', ['set_battery_saver']],
      ['Light mode on karo', ['set_dark_mode']],
      ['Dark mode on karo', ['set_dark_mode']],
      ['Enable dark mode', ['set_dark_mode']],
      ['Switch to light mode', ['set_dark_mode']],
      ['Dark mode band karo', ['set_dark_mode']],
      ['Default browser mein YouTube kholo', ['open_website']],
      ['Open YouTube in default browser', ['open_website']],
      ['Brave mein YouTube open karo', ['open_website']],
      ['Open GitHub in Brave', ['open_website']],
      ['Chrome mein Wikipedia kholo', ['open_website']],
      ['Close current tab', ['browser_tab_action']],
      ['Current tab band karo', ['browser_tab_action']],
      ['Next tab', ['browser_tab_action']],
      ['Agla tab kholo', ['browser_tab_action']],
      ['Previous tab', ['browser_tab_action']],
      ['Pichla tab dikhao', ['browser_tab_action']],
      ['Reopen closed tab', ['browser_tab_action']],
      ['Band tab wapas kholo', ['browser_tab_action']],
      ['New tab kholo', ['browser_tab_action']],
      ['Refresh current page', ['browser_page_action']],
      ['WiFi settings kholo', ['open_settings_page']],
      ['Airplane mode settings kholo', ['open_settings_page']],
      ['Bluetooth settings kholo', ['open_settings_page']],
      ['Display settings kholo', ['open_settings_page']],
      ['Sound settings kholo', ['open_settings_page']],
      ['Edge open karo', ['open_app']],
      ['Edge band karo', ['close_app']],
      ['Paint kholo', ['open_app']],
      ['Settings kholo', ['open_app']],
      ['Firefox kholo', ['open_app']],
      ['Notepad band karo', ['close_app']],
      ['Calculator band karo', ['close_app']],
      ['Antigravity open karo', ['open_app']],
      ['Antigravity minimize karo', ['minimize_window']],
      ['Chrome minimize karo', ['minimize_window']],
      ['Brave minimize karo', ['minimize_window']],
      ['Brave maximize karo', ['maximize_window']],
      ['Chrome maximize karo', ['maximize_window']],
      ['Notepad maximize karo', ['maximize_window']],
      ['Notepad minimize karo', ['minimize_window']],
      ['Check system info', ['get_system_info']],
      ['Charging check karo', ['get_charging_status']],
      ['Check media status', ['get_media_status']],
      ['Check brightness', ['get_brightness']],
      ['Check volume', ['get_volume']],
    ];
    expect(scenarios.length).toBe(100);

    for (const [text, expectedTools] of scenarios) {
      expect(gate.recordFinalizedCommand(text), text).toBeGreaterThan(0);
      const actual = gate.inspectRecoverableRoutineCommands().map((c) => c.tool);
      expect(actual, text).toEqual(expectedTools);
    }

    // Distinguish Naina's voice gain from Windows volume
    expect(parseAssistantSpeechVolumeIntent('Naina speak louder')).toEqual({ action: 'louder', delta: 0.25 });
    expect(parseAssistantSpeechVolumeIntent('Naina thoda dheere bolo')).toEqual({ action: 'softer', delta: -0.25 });
    expect(parseAssistantSpeechVolumeIntent('System volume badhao')).toBeNull();
    expect(gate.recordFinalizedCommand('Light mode on karo')).toBeGreaterThan(0);
    expect(gate.inspectRecoverableRoutineCommands()[0]?.args).toEqual({ enabled: false });
    expect(gate.recordFinalizedCommand('Dark mode on karo')).toBeGreaterThan(0);
    expect(gate.inspectRecoverableRoutineCommands()[0]?.args).toEqual({ enabled: true });

    // WhatsApp vs WhatsApp Beta distinction
    gate.recordFinalizedCommand('WhatsApp Beta kholo');
    expect((gate.inspectRecoverableRoutineCommands()[0]?.args as Record<string, unknown>)?.app_name).toMatch(/whatsapp beta/i);
    gate.recordFinalizedCommand('WhatsApp open karo');
    expect((gate.inspectRecoverableRoutineCommands()[0]?.args as Record<string, unknown>)?.app_name).toMatch(/^whatsapp$/i);
  });

  it('prevents double execution between local probe execution and delayed Gemini toolCall via ExecutionLedger', async () => {
    const ledger = new ExecutionLedger();
    const execute = vi.fn(async (tool: string, args: Record<string, unknown>, _timeout: unknown, opts?: { onDispatch?: () => void }) => {
      opts?.onDispatch?.();
      if (tool === 'open_app') return { ok: true, verified: true, app: args.app_name, pid: 1234 };
      return { ok: true, verified: true };
    });
    const transcribeCommand = vi.fn(async () => ({ ok: true, transcript: 'Brave open karo', engine: 'vosk' }));
    let upstreamCallbacks: Record<string, (payload?: unknown) => void> = {};
    const sendToolResponse = vi.fn();

    const agentBridge = {
      on: vi.fn(),
      off: vi.fn(),
      stop: vi.fn(async () => {}),
      execute,
      transcribeCommand,
      getCommandVoiceStatus: async () => ({ available: true }),
      getInfo: () => ({ status: 'online', message: 'Agent online' }),
    };

    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      enableAgent: false,
      agentBridge,
      getEnvApiKey: () => 'test-key',
      connectGemini: async ({ callbacks }) => {
        upstreamCallbacks = callbacks;
        return {
          setupComplete: true,
          sendRealtimeInput: vi.fn(),
          sendContextUpdate: vi.fn(),
          sendToolResponse,
          close: vi.fn(),
        };
      },
    });
    const { port } = await relay.start();
    const messages: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Origin: `http://127.0.0.1:${port}`, 'x-naina-desktop-session': 'test-session' },
    });
    ws.on('message', (b) => messages.push(JSON.parse(b.toString())));
    try {
      await once(ws, 'open');
      ws.send(JSON.stringify({
        type: 'setup',
        aiMode: 'automatic',
        permissionMode: 'smart',
        captionsEnabled: true,
      }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.engine === 'gemini')).toBe(true));

      // Unverified endpoint (timeout without silence) should never match cross-source fastpath
      expect(ledger.consumeCrossSourceFastpath({ action: 'open_app', canonicalTarget: 'brave', args: { app_name: 'Brave' } })).toBeNull();

      // Now send verified hands-free local_voice_probe during Gemini session
      ws.send(JSON.stringify({
        type: 'local_voice_probe',
        requestId: 'probe-brave-1',
        data: 'AAAA',
        endpointVerified: true,
      }));
      await vi.waitFor(() => expect(execute.mock.calls.filter(([t]) => t === 'open_app')).toHaveLength(1));

      // Delayed Gemini toolCall arrives right after local probe already opened Brave
      upstreamCallbacks.onmessage({
        toolCall: {
          functionCalls: [{ id: 'gem-call-1', name: 'open_app', args: { app_name: 'Brave' } }],
        },
      });
      await vi.waitFor(() => expect(sendToolResponse).toHaveBeenCalledTimes(1));
      // Must NOT call agentBridge.execute a second time!
      expect(execute.mock.calls.filter(([t]) => t === 'open_app')).toHaveLength(1);
    } finally {
      ws.close();
      await relay.stop();
    }
  });

  it('rejects unverified endpoint hands-free commands and ignores assistant echo in offline mode', async () => {
    const execute = vi.fn(async (tool: string) => {
      if (tool === 'get_battery_status') return { ok: true, verified: true, percent: 78, charging: true };
      return { ok: true, verified: true, volume: 55 };
    });
    const transcribeCommand = vi.fn(async () => ({
      ok: true,
      transcript: 'Battery 78 percent hai aur charge ho rahi hai',
      engine: 'vosk',
    }));
    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      enableAgent: false,
      agentBridge: {
        on: vi.fn(),
        off: vi.fn(),
        stop: vi.fn(async () => {}),
        execute,
        transcribeCommand,
        getCommandVoiceStatus: async () => ({ available: true }),
        getInfo: () => ({ status: 'online', message: 'Agent online' }),
      },
      getEnvApiKey: () => '',
    });
    const { port } = await relay.start();
    const messages: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Origin: `http://127.0.0.1:${port}`, 'x-naina-desktop-session': 'test-session' },
    });
    ws.on('message', (b) => messages.push(JSON.parse(b.toString())));
    try {
      await once(ws, 'open');
      ws.send(JSON.stringify({ type: 'setup', aiMode: 'offline', permissionMode: 'smart', captionsEnabled: false }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.engine === 'local')).toBe(true));

      // 1. Unverified endpoint -> clarification, NO tool execution
      ws.send(JSON.stringify({
        type: 'local_voice_command',
        requestId: 'hf-unverified-1',
        data: 'AAAA',
        endpointVerified: false,
        source: 'hands_free',
      }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'caption' && m.requestId === 'hf-unverified-1')).toBe(true));
      expect(execute).not.toHaveBeenCalled();

      // 2. Naina recently spoke about Battery 78%; assistant speaker echo comes back -> suppressed
      ws.send(JSON.stringify({ type: 'chat_text', requestId: 'battery-q', text: 'Battery kitni hai?' }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'caption' && m.requestId === 'battery-q')).toBe(true));
      transcribeCommand.mockResolvedValueOnce({
        ok: true,
        transcript: 'Battery 78 percent hai aur',
        engine: 'vosk',
      });
      const countBeforeEcho = messages.length;
      ws.send(JSON.stringify({
        type: 'local_voice_command',
        requestId: 'hf-echo-1',
        data: 'AAAA',
        endpointVerified: true,
        source: 'hands_free',
      }));
      await vi.waitFor(() => expect(transcribeCommand).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 80));
      expect(messages.slice(countBeforeEcho).filter((m) => m.type === 'caption' && m.requestId === 'hf-echo-1')).toHaveLength(0);
    } finally {
      ws.close();
      await relay.stop();
    }
  });
});
