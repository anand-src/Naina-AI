import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server/relay.mjs';
import type { AudioPlayer } from '../../src/AudioPlayer';
import type { AudioStreamer, AudioStreamerCallbacks } from '../../src/AudioStreamer';
import { encodeFloat32ToPcm16LE } from '../../src/audio/pcm';
import { LiveSession, type LiveTransport } from '../../src/LiveSession';

function createFakeGeminiHarness() {
  const sentInputs: unknown[] = [];
  const contextUpdates: Array<{ systemInstruction?: { parts?: Array<{ text?: string }> } }> = [];
  const toolResponses: unknown[] = [];
  const sendClientContentMock = vi.fn();
  let closed = false;
  let capturedCallbacks: Record<string, (arg?: unknown) => void> | null = null;
  let capturedArgs: Record<string, unknown> | null = null;
  let onConnectedResolve: (() => void) | null = null;
  const connected = new Promise<void>((resolve) => {
    onConnectedResolve = resolve;
  });

  const connector = async (args: Record<string, unknown>) => {
    capturedArgs = args;
    capturedCallbacks = args.callbacks as Record<string, (arg?: unknown) => void>;
    onConnectedResolve?.();
    return {
      sendRealtimeInput: (payload: unknown) => {
        sentInputs.push(payload);
      },
      sendContextUpdate: (payload: { systemInstruction?: { parts?: Array<{ text?: string }> } }) => {
        contextUpdates.push(payload);
      },
      sendToolResponse: (payload: unknown) => {
        toolResponses.push(payload);
      },
      sendClientContent: sendClientContentMock,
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
    sendClientContentMock,
    waitConnected: () => connected,
    isClosed: () => closed,
    getArgs: () => capturedArgs,
    emit: (msg: unknown) => capturedCallbacks?.onmessage?.(msg),
    emitError: (err: unknown) => capturedCallbacks?.onerror?.(err),
    emitClose: (event: unknown) => capturedCallbacks?.onclose?.(event),
  };
}

function connectClient(url: string, origin?: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const headers = origin ? { Origin: origin } : undefined;
    const ws = new WebSocket(url, headers ? { headers } : undefined);
    ws.once('open', () => resolve(ws));
    ws.once('error', (err) => reject(err));
  });
}

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    ws.once('message', (data) => {
      resolve(JSON.parse(data.toString('utf8')));
    });
    ws.once('error', reject);
  });
}

function nextMessageOfType(ws: WebSocket, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const onMessage = (data: unknown) => {
      const parsed = JSON.parse(String(data)) as Record<string, unknown>;
      if (parsed.type === type) {
        ws.off('message', onMessage);
        ws.off('error', onError);
        resolve(parsed);
      }
    };
    const onError = (err: unknown) => {
      ws.off('message', onMessage);
      reject(err);
    };
    ws.on('message', onMessage);
    ws.once('error', onError);
  });
}

describe('Relay server security and protocol integration', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
  });

  it('denies cross-origin and missing-origin WebSocket upgrades with 403', async () => {
    const relay = createRelayServer({ port: 0, getEnvApiKey: () => 'test-secret-key' });
    relays.push(relay);
    const { port } = await relay.start();
    const url = `ws://127.0.0.1:${port}/ws`;

    await expect(connectClient(url, 'http://evil.example')).rejects.toThrow();
    await expect(connectClient(url)).rejects.toThrow();
  });

  it('requires setup_complete before audio, rejects invalid audio payloads, and forwards valid audio & interruptions', async () => {
    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const origin = `http://127.0.0.1:${port}`;

    // Health endpoint never exposes key
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    const healthJson = await healthRes.json();
    expect(healthJson).toMatchObject({
      ok: true,
      hasEnvKey: true,
      model: 'gemini-live-1',
      sessionScopedPcControl: true,
    });
    expect(healthJson).not.toHaveProperty('pcControlEnabled');
    expect(JSON.stringify(healthJson)).not.toContain('test-secret-key');

    // 1. Sending audio before setup must be rejected
    const wsEarly = await connectClient(`ws://127.0.0.1:${port}/ws`, origin);
    const earlyErrPromise = nextMessage(wsEarly);
    wsEarly.send(
      JSON.stringify({
        type: 'audio',
        mimeType: 'audio/pcm;rate=16000',
        data: Buffer.from([1, 2, 3, 4]).toString('base64'),
      })
    );
    const earlyErr = await earlyErrPromise;
    expect(earlyErr.type).toBe('error');

    // 2. Sending invalid audio mimeType after setup_complete must be rejected
    const wsBadAudio = await connectClient(`ws://127.0.0.1:${port}/ws`, origin);
    const setupAck1 = nextMessage(wsBadAudio);
    wsBadAudio.send(
      JSON.stringify({
        type: 'setup',
        language: 'auto',
        voice: 'Aoede',
        captionsEnabled: true,
      })
    );
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 's1' } });
    expect((await setupAck1).type).toBe('setup_complete');

    const badAudioErrP = nextMessage(wsBadAudio);
    wsBadAudio.send(
      JSON.stringify({
        type: 'audio',
        mimeType: 'audio/webm',
        data: 'AAAA',
      })
    );
    expect((await badAudioErrP).type).toBe('error');

    // 3. Valid full session lifecycle
    const gemini2 = createFakeGeminiHarness();
    const relay2 = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'AIzaFakeSecretKeyForTestingOnly1234567890',
      connectGemini: gemini2.connector,
    });
    relays.push(relay2);
    const { port: port2 } = await relay2.start();
    const ws = await connectClient(`ws://127.0.0.1:${port2}/ws`, `http://127.0.0.1:${port2}`);

    const ackP = nextMessage(ws);
    ws.send(
      JSON.stringify({
        type: 'setup',
        language: 'hinglish',
        voice: 'Puck',
        captionsEnabled: true,
      })
    );
    await gemini2.waitConnected();
    gemini2.emit({ setupComplete: { sessionId: 's2' } });
    const ack = await ackP;
    expect(ack).toEqual({ type: 'setup_complete', model: 'gemini-live-1' });

    const pcmBase64 = Buffer.from(encodeFloat32ToPcm16LE(new Float32Array(640))).toString('base64');
    ws.send(
      JSON.stringify({
        type: 'audio',
        mimeType: 'audio/pcm;rate=16000',
        data: pcmBase64,
      })
    );
    ws.send(JSON.stringify({ type: 'audio_stream_end' }));

    await vi.waitFor(() => {
      expect(gemini2.sentInputs.length).toBe(2);
    });
    expect(gemini2.sentInputs[0]).toEqual({
      audio: { mimeType: 'audio/pcm;rate=16000', data: pcmBase64 },
    });
    expect(gemini2.sentInputs[1]).toEqual({ audioStreamEnd: true });

    // Server -> client audio + interruption + caption
    const audioMsgP = nextMessage(ws);
    gemini2.emit({
      serverContent: {
        modelTurn: {
          parts: [{ inlineData: { data: 'AQIDBA==', mimeType: 'audio/pcm;rate=24000' } }],
        },
      },
    });
    expect(await audioMsgP).toEqual({
      type: 'audio',
      data: 'AQIDBA==',
      mimeType: 'audio/pcm;rate=24000',
    });

    const interruptMsgP = nextMessage(ws);
    gemini2.emit({ serverContent: { interrupted: true } });
    expect(await interruptMsgP).toEqual({ type: 'interrupted' });

    ws.send(JSON.stringify({ type: 'end' }));
    await vi.waitFor(() => {
      expect(gemini2.isClosed()).toBe(true);
    });
  });

  it('validates screen_state & image frames, forwards video blobs alongside audio, and drops frames when sharing is stopped', async () => {
    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-vision-key',
      connectGemini: gemini.connector,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);

    const ackP = nextMessage(ws);
    ws.send(
      JSON.stringify({
        type: 'setup',
        language: 'hinglish',
        voice: 'Aoede',
        captionsEnabled: true,
      })
    );
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'vision-1' } });
    expect((await ackP).type).toBe('setup_complete');

    // Image while screen sharing is OFF must NOT reach Gemini
    ws.send(
      JSON.stringify({
        type: 'image',
        mimeType: 'image/jpeg',
        data: Buffer.from('fake-jpeg-off').toString('base64'),
        width: 960,
        height: 540,
        capturedAt: Date.now(),
      })
    );

    // Enable screen sharing -> send audio + valid JPEG simultaneously
    ws.send(JSON.stringify({ type: 'screen_state', active: true }));
    const pcmB64 = Buffer.from(encodeFloat32ToPcm16LE(new Float32Array(640))).toString('base64');
    const imgB64 = Buffer.from('fake-jpeg-on').toString('base64');
    ws.send(JSON.stringify({ type: 'audio', mimeType: 'audio/pcm;rate=16000', data: pcmB64 }));
    ws.send(
      JSON.stringify({
        type: 'image',
        mimeType: 'image/jpeg',
        data: imgB64,
        width: 960,
        height: 540,
        capturedAt: Date.now(),
      })
    );

    // Immediate burst frame within < 950ms must be dropped by 1 FPS server guard
    ws.send(
      JSON.stringify({
        type: 'image',
        mimeType: 'image/jpeg',
        data: Buffer.from('burst-frame').toString('base64'),
        width: 960,
        height: 540,
        capturedAt: Date.now(),
      })
    );

    await vi.waitFor(() => {
      expect(gemini.sentInputs.length).toBe(2);
    });
    expect(gemini.sentInputs[0]).toEqual({
      audio: { mimeType: 'audio/pcm;rate=16000', data: pcmB64 },
    });
    expect(gemini.sentInputs[1]).toEqual({
      video: { mimeType: 'image/jpeg', data: imgB64 },
    });

    // Stop screen sharing -> subsequent image frames must NOT be forwarded
    ws.send(JSON.stringify({ type: 'screen_state', active: false }));
    ws.send(
      JSON.stringify({
        type: 'image',
        mimeType: 'image/jpeg',
        data: Buffer.from('after-stop').toString('base64'),
        width: 960,
        height: 540,
        capturedAt: Date.now(),
      })
    );

    // Invalid image MIME type while sharing is ON must fail with error
    ws.send(JSON.stringify({ type: 'screen_state', active: true }));
    const errP = nextMessageOfType(ws, 'error');
    ws.send(
      JSON.stringify({
        type: 'image',
        mimeType: 'image/png',
        data: 'AAAA',
        width: 100,
        height: 100,
        capturedAt: Date.now(),
      })
    );
    expect((await errP).type).toBe('error');
    expect(gemini.sentInputs.length).toBe(2);
  });

  it('surfaces missing_key and invalid_key errors without leaking secrets', async () => {
    const relayNoKey = createRelayServer({ port: 0, getEnvApiKey: () => '' });
    relays.push(relayNoKey);
    const { port } = await relayNoKey.start();

    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const errP = nextMessage(ws);
    ws.send(
      JSON.stringify({
        type: 'setup',
        language: 'auto',
        voice: 'Aoede',
        captionsEnabled: true,
      })
    );
    const errMsg = await errP;
    expect(errMsg).toMatchObject({ type: 'error', code: 'missing_key' });

    const secret = 'AIzaSyFakeKeyThatMustNotAppearInLogs99999';
    const relayBadKey = createRelayServer({
      port: 0,
      getEnvApiKey: () => secret,
      connectGemini: async () => {
        throw new Error(`401 API_KEY_INVALID for key ${secret}`);
      },
    });
    relays.push(relayBadKey);
    const { port: port2 } = await relayBadKey.start();
    const ws2 = await connectClient(`ws://127.0.0.1:${port2}/ws`, `http://127.0.0.1:${port2}`);
    const errP2 = nextMessage(ws2);
    ws2.send(
      JSON.stringify({
        type: 'setup',
        language: 'auto',
        voice: 'Aoede',
        captionsEnabled: true,
      })
    );
    const errMsg2 = await errP2;
    expect(errMsg2.code).toBe('invalid_key');
    expect(String(errMsg2.message)).not.toContain(secret);
  });
});

describe('LiveSession lifecycle, mute, and reconnect cycles', () => {
  it('handles ending while connecting, mute/unmute, and 3 clean reconnect cycles', async () => {
    let stopCount = 0;
    let disposeCount = 0;
    let interruptCount = 0;
    const sockets: Array<{
      sent: string[];
      closed: boolean;
      triggerOpen: () => void;
      triggerMsg: (msg: unknown) => void;
    }> = [];

    const callbackHolder: { cb: AudioStreamerCallbacks | null } = { cb: null };
    let holdPermissionResolve: (() => void) | null = null;
    let holdPermission = false;

    const createStreamer = () =>
      ({
        start: async (cb: AudioStreamerCallbacks) => {
          callbackHolder.cb = cb;
          if (holdPermission) {
            await new Promise<void>((resolve) => {
              holdPermissionResolve = resolve;
            });
          }
        },
        setMuted: () => {},
        stop: async () => {
          stopCount += 1;
        },
      }) as unknown as AudioStreamer;

    const createPlayer = () =>
      ({
        prime: async () => {},
        enqueuePcm16: () => {},
        interrupt: () => {
          interruptCount += 1;
        },
        dispose: async () => {
          disposeCount += 1;
        },
      }) as unknown as AudioPlayer;

    const transportFactory = () => {
      const state = {
        readyState: 0,
        sent: [] as string[],
        closed: false,
        onopen: null as (() => void) | null,
        onmessage: null as ((event: { data: string }) => void) | null,
        onerror: null as (() => void) | null,
        onclose: null as ((event: { code: number; reason: string }) => void) | null,
        send(data: string) {
          this.sent.push(data);
        },
        close() {
          this.readyState = 3;
          this.closed = true;
        },
        triggerOpen() {
          this.readyState = 1;
          this.onopen?.();
        },
        triggerMsg(msg: unknown) {
          this.onmessage?.({ data: JSON.stringify(msg) });
        },
      };
      sockets.push(state);
      return state as unknown as LiveTransport;
    };

    const session = new LiveSession({
      createStreamer,
      createPlayer,
      transportFactory,
      setupTimeoutMs: 5000,
    });

    // End while microphone permission is still pending
    holdPermission = true;
    const pendingStart = session.startConversation({
      language: 'auto',
      voice: 'Aoede',
      captionsEnabled: true,
    });
    await vi.waitFor(() => expect(session.state.getState().status).toBe('connecting'));
    // Connecting is reserved synchronously, before mic permission is requested.
    await vi.waitFor(()=>expect(holdPermissionResolve).toBeTypeOf('function'));
    await session.end();
    holdPermissionResolve!();
    await pendingStart;
    expect(session.state.getState().status).toBe('disconnected');
    expect(sockets.length).toBe(0);

    // 3 full connect -> setup -> audio -> mute -> unmute -> interrupt -> end cycles
    holdPermission = false;
    for (let cycle = 0; cycle < 3; cycle++) {
      await session.startConversation({
        language: 'auto',
        voice: 'Aoede',
        captionsEnabled: true,
      });
      const sock = sockets[sockets.length - 1];
      sock.triggerOpen();
      expect(JSON.parse(sock.sent[0]).type).toBe('setup');

      // Frame before setup_complete must NOT be sent
      callbackHolder.cb?.onFrame?.(new ArrayBuffer(1280), 0.2);
      expect(sock.sent.length).toBe(1);

      sock.triggerMsg({ type: 'setup_complete', model: 'gemini-live-1' });
      expect(session.state.getState().status).toBe('listening');

      // Frame after setup_complete IS sent
      callbackHolder.cb?.onFrame?.(new ArrayBuffer(1280), 0.25);
      expect(JSON.parse(sock.sent[1]).type).toBe('audio');

      // Mute sends audio_stream_end
      session.setMuted(true);
      expect(session.state.getState().muted).toBe(true);
      expect(JSON.parse(sock.sent[2]).type).toBe('audio_stream_end');

      session.setMuted(false);
      expect(session.state.getState().muted).toBe(false);

      // Interruption calls player.interrupt()
      sock.triggerMsg({ type: 'interrupted' });
      expect(interruptCount).toBe(cycle + 1);

      await session.end();
      expect(session.state.getState().status).toBe('disconnected');
    }

    expect(stopCount).toBeGreaterThanOrEqual(4);
    expect(disposeCount).toBeGreaterThanOrEqual(4);
  });

  it('tears down active screen sharing on session end, interruption, and connection drop with zero subsequent frames', async () => {
    let screenStoppedCount = 0;
    let fakeScreenActive = false;
    let capturedScreenCallbacks: {
      onStatusChange: (s: 'active' | 'stopped') => void;
      onFrameReady: (frame: {
        base64: string;
        mimeType: 'image/jpeg';
        byteLength: number;
        width: number;
        height: number;
        quality: number;
        lumaSample: Uint8Array;
        capturedAt: number;
      }) => boolean;
      canSendFrame: () => boolean;
    } | null = null;

    const fakeSock = {
      readyState: 1,
      bufferedAmount: 0,
      sent: [] as string[],
      onopen: null as (() => void) | null,
      onmessage: null as ((event: { data: string }) => void) | null,
      onerror: null as (() => void) | null,
      onclose: null as ((event: { code: number; reason: string }) => void) | null,
      send(data: string) {
        this.sent.push(data);
      },
      close() {
        this.readyState = 3;
      },
    };

    let interruptCount = 0;
    const session = new LiveSession({
      createStreamer: () =>
        ({
          start: async () => {},
          setMuted: () => {},
          stop: async () => {},
        }) as unknown as AudioStreamer,
      createPlayer: () =>
        ({
          prime: async () => {},
          enqueuePcm16: () => {},
          interrupt: () => {
            interruptCount += 1;
          },
          dispose: async () => {},
        }) as unknown as AudioPlayer,
      createScreenManager: () =>
        ({
          start: async (_cfg: unknown, cb: typeof capturedScreenCallbacks) => {
            capturedScreenCallbacks = cb;
            fakeScreenActive = true;
            cb?.onStatusChange('active');
            return true;
          },
          stop: () => {
            if (fakeScreenActive) {
              fakeScreenActive = false;
              screenStoppedCount += 1;
              capturedScreenCallbacks?.onStatusChange('stopped');
            }
          },
          getStream: () => null,
        }) as never,
      transportFactory: () => fakeSock as unknown as LiveTransport,
    });

    await session.startConversation({
      language: 'auto',
      voice: 'Aoede',
      captionsEnabled: true,
    });
    fakeSock.onopen?.();
    fakeSock.onmessage?.({ data: JSON.stringify({ type: 'setup_complete', model: 'gemini-live-1' }) });

    const ok = await session.startScreenShare({
      qualityPreset: 'standard',
      intervalMs: 1500,
      showPreview: true,
    });
    expect(ok).toBe(true);
    expect(session.state.getState().screenStatus).toBe('active');

    // Voice interruption while sharing keeps sharing active and interrupts playback
    fakeSock.onmessage?.({ data: JSON.stringify({ type: 'interrupted' }) });
    expect(interruptCount).toBe(1);
    expect(session.state.getState().screenStatus).toBe('active');

    // Unexpected disconnect stops screen share cleanly and blocks late frame callbacks
    fakeSock.onclose?.({ code: 1006, reason: 'network_lost' });
    await vi.waitFor(() => expect(session.state.getState().status).toBe('error'));
    expect(screenStoppedCount).toBe(1);
    expect(session.state.getState().screenStatus).toBe('stopped');

    const sentAfterDrop = capturedScreenCallbacks!.onFrameReady({
      base64: 'AAAA',
      mimeType: 'image/jpeg',
      byteLength: 3,
      width: 960,
      height: 540,
      quality: 0.65,
      lumaSample: new Uint8Array(8),
      capturedAt: Date.now(),
    });
    expect(sentAfterDrop).toBe(false);
  });
});

describe('Phase 3B.3 PC control permission sync and recovery', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
  });

  it('synchronizes authoritative PC Control state without duplicate notifies, supports get_pc_control_status, and recovers missing open_app calls safely', async () => {
    const executedTools: Array<{ tool: string; args: Record<string, unknown> }> = [];
    let agentOnline = true;
    const fakeAgentBridge = {
      getInfo: () => ({
        status: agentOnline ? 'online' : 'offline',
        message: agentOnline ? 'Agent Online' : 'Agent Offline',
        approvedLocations: {},
        hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
      }),
      start: async () => fakeAgentBridge.getInfo(),
      stop: async () => {},
      on: () => {},
      off: () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executedTools.push({ tool, args });
        if (tool === 'check_app_status') {
          return { ok: true, app: args.app_name || 'notepad', status: 'not_running' };
        }
        return {
          ok: true,
          verified: true,
          foreground_verified: true,
          launch_status: 'launched',
          app: args.app_name || 'chrome',
        };
      },
    };

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      connectGemini: gemini.connector,
      agentBridge: fakeAgentBridge as never,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const origin = `http://127.0.0.1:${port}`;

    // Verify /api/health never exposes global active pcControlEnabled
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.sessionScopedPcControl).toBe(true);
    expect(healthJson).not.toHaveProperty('pcControlEnabled');

    const wsA = await connectClient(`ws://127.0.0.1:${port}/ws`, origin);
    const messagesA: Array<Record<string, unknown>> = [];
    wsA.on('message', (d) => messagesA.push(JSON.parse(String(d))));

    wsA.send(
      JSON.stringify({
        type: 'setup',
        language: 'hinglish',
        voice: 'Aoede',
        captionsEnabled: true,
      })
    );
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'sync-s1' } });
    await vi.waitFor(() =>
      expect(messagesA.some((m) => m.type === 'pc_control_state' && m.enabled === false)).toBe(true)
    );

    // 1. Read-only get_pc_control_status when PC Control is OFF (zero popup, zero Windows action)
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'cap-off', name: 'get_pc_control_status', args: {} }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses.length).toBe(1));
    const capOffResp = gemini.toolResponses[0] as {
      functionResponses: Array<{ response: { output: Record<string, unknown> } }>;
    };
    expect(capOffResp.functionResponses[0].response.output).toMatchObject({
      ok: true,
      pc_control_enabled: false,
      agent_online: true,
      ask_before_opening_apps: false,
      direct_app_launch_available: false,
      screen_sharing_active: false,
      target_window_selected: false,
    });
    expect(executedTools.length).toBe(0);
    expect(messagesA.some((m) => m.type === 'tool_approval_request')).toBe(false);

    // Diagnostic check while PC Control OFF returns backend permission not confirmed
    wsA.send(JSON.stringify({ type: 'pc_control_diagnostic', action: 'check' }));
    await vi.waitFor(() =>
      expect(messagesA.some((m) => m.type === 'pc_control_diagnostic_result')).toBe(true)
    );
    const diagOff = messagesA.find((m) => m.type === 'pc_control_diagnostic_result');
    expect(diagOff?.ok).toBe(false);
    expect(String(diagOff?.summary)).toContain('Backend permission not confirmed');

    // 2. Toggle PC Control ON: must emit EXACTLY ONE new pc_control_state message (no duplicates!)
    //    and sendContextUpdate (NOT fake role:'user' sendClientContent)
    const pcMsgsBeforeToggle = messagesA.filter((m) => m.type === 'pc_control_state').length;
    const ctxCountBeforeToggle = gemini.contextUpdates.length;
    wsA.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(messagesA.filter((m) => m.type === 'pc_control_state').length).toBe(
        pcMsgsBeforeToggle + 1
      )
    );
    expect(
      messagesA.filter((m) => m.type === 'pc_control_state' && m.enabled === true).length
    ).toBe(1);
    expect(gemini.contextUpdates.length).toBeGreaterThan(ctxCountBeforeToggle);
    const latestCtxText =
      gemini.contextUpdates[gemini.contextUpdates.length - 1]?.systemInstruction?.parts?.[0]?.text ||
      '';
    expect(latestCtxText).toContain('pc_control_enabled=true');
    expect(latestCtxText).toContain('direct_app_launch_available=true');
    expect(gemini.sendClientContentMock).not.toHaveBeenCalled();

    // Ask toggle also emits strictly once
    const askBeforeCount = messagesA.filter((m) => m.type === 'ask_before_open_apps').length;
    wsA.send(JSON.stringify({ type: 'ask_before_open_apps', ask: true }));
    await vi.waitFor(() =>
      expect(messagesA.filter((m) => m.type === 'ask_before_open_apps').length).toBe(
        askBeforeCount + 1
      )
    );
    wsA.send(JSON.stringify({ type: 'ask_before_open_apps', ask: false }));
    await vi.waitFor(() =>
      expect(messagesA.filter((m) => m.type === 'ask_before_open_apps').length).toBe(
        askBeforeCount + 2
      )
    );

    // 3. get_pc_control_status reflects enabled=true & screenSharing=false & targetWindow=false
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'cap-on', name: 'get_pc_control_status', args: {} }] },
    });
    await vi.waitFor(() => expect(gemini.toolResponses.length).toBe(2));
    const capOnResp = gemini.toolResponses[1] as {
      functionResponses: Array<{ response: { output: Record<string, unknown> } }>;
    };
    expect(capOnResp.functionResponses[0].response.output).toMatchObject({
      ok: true,
      pc_control_enabled: true,
      agent_online: true,
      ask_before_opening_apps: false,
      direct_app_launch_available: true,
      screen_sharing_active: false,
      target_window_selected: false,
    });

    // 4. Screen share OFF + Target Window unselected does NOT block direct Gemini open_app
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
    });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'direct-np', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() => expect(executedTools.length).toBe(1));
    expect(executedTools[0]).toEqual({ tool: 'open_app', args: { app_name: 'Notepad' } });
    gemini.emit({ serverContent: { turnComplete: true } });
    await vi.waitFor(() => expect(messagesA.some((m) => m.type === 'turn_complete')).toBe(true));

    // 5. Missing Gemini toolCall on clear spoken command -> deterministic local router recovers!
    const ctxBeforeRecovery = gemini.contextUpdates.length;
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Chrome kholo', finished: true } },
    });
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Mere paas PC Control permission nahi hai.', finished: true },
        turnComplete: true,
      },
    });
    await vi.waitFor(() =>
      expect(executedTools.some((e) => e.tool === 'open_app' && e.args.app_name === 'chrome')).toBe(
        true
      )
    );
    expect(messagesA.some((m) => m.type === 'tool_approval_request')).toBe(false);
    const recoveredStatus = messagesA.find(
      (m) =>
        m.type === 'tool_status' &&
        m.state === 'completed' &&
        (m.telemetry as Record<string, unknown> | undefined)?.localRouterRecovered === true
    );
    expect(recoveredStatus).toBeDefined();
    expect((recoveredStatus?.telemetry as Record<string, unknown>).toolCallMissing).toBe(true);
    expect((recoveredStatus?.telemetry as Record<string, unknown>).geminiToolCallReceived).toBe(
      false
    );
    expect(gemini.contextUpdates.length).toBeGreaterThan(ctxBeforeRecovery);

    // 6. Informational/status utterances with turnComplete and missing toolCall NEVER trigger local router
    const executedAfterRecovery = executedTools.length;
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Chrome open hai kya?', finished: true } },
    });
    gemini.emit({ serverContent: { turnComplete: true } });
    await new Promise((r) => setTimeout(r, 30));
    expect(executedTools.length).toBe(executedAfterRecovery);

    // 7. Ask ON + missing Gemini toolCall prompts ONCE via Allow once (respects Ask mode!)
    wsA.send(JSON.stringify({ type: 'ask_before_open_apps', ask: true }));
    await vi.waitFor(() =>
      expect(
        messagesA.filter((m) => m.type === 'ask_before_open_apps' && m.ask === true).length
      ).toBe(2)
    );
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Calculator open karo', finished: true } },
    });
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Calculator open karne ke liye permission check kar rahi hoon.', finished: true },
        turnComplete: true,
      },
    });
    await vi.waitFor(() =>
      expect(messagesA.some((m) => m.type === 'tool_approval_request')).toBe(true)
    );
    const calcReq = messagesA.find((m) => m.type === 'tool_approval_request')?.request as {
      callId: string;
      token: string;
    };
    wsA.send(
      JSON.stringify({
        type: 'tool_approval_response',
        callId: calcReq.callId,
        token: calcReq.token,
        decision: 'allow_once',
      })
    );
    await vi.waitFor(() =>
      expect(
        executedTools.some((e) => e.tool === 'open_app' && e.args.app_name === 'calculator')
      ).toBe(true)
    );

    // 8. Manual diagnostics (check + test_notepad respecting Ask OFF/ON)
    wsA.send(JSON.stringify({ type: 'ask_before_open_apps', ask: false }));
    await vi.waitFor(() =>
      expect(
        messagesA.filter((m) => m.type === 'ask_before_open_apps' && m.ask === false).length
      ).toBeGreaterThanOrEqual(2)
    );
    wsA.send(JSON.stringify({ type: 'pc_control_diagnostic', action: 'check' }));
    await vi.waitFor(() =>
      expect(
        messagesA.some((m) => m.type === 'pc_control_diagnostic_result' && m.action === 'check' && m.ok === true)
      ).toBe(true)
    );
    wsA.send(JSON.stringify({ type: 'pc_control_diagnostic', action: 'test_notepad' }));
    await vi.waitFor(() =>
      expect(
        messagesA.some(
          (m) => m.type === 'pc_control_diagnostic_result' && m.action === 'test_notepad' && m.ok === true
        )
      ).toBe(true)
    );

    // 9. Emergency stop disables PC control & notifies Gemini context update
    wsA.send(JSON.stringify({ type: 'emergency_stop' }));
    await vi.waitFor(() => {
      const lastPc = [...messagesA].reverse().find((m) => m.type === 'pc_control_state');
      return expect(lastPc?.enabled).toBe(false);
    });
    const lastCtxAfterStop =
      gemini.contextUpdates[gemini.contextUpdates.length - 1]?.systemInstruction?.parts?.[0]?.text ||
      '';
    expect(lastCtxAfterStop).toContain('pc_control_enabled=false');

    // Verify agent offline diagnostic handling
    agentOnline = false;
    wsA.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() => {
      const lastPc = [...messagesA].reverse().find((m) => m.type === 'pc_control_state');
      return expect(lastPc?.enabled).toBe(true);
    });
    wsA.send(JSON.stringify({ type: 'pc_control_diagnostic', action: 'check' }));
    await vi.waitFor(() =>
      expect(
        messagesA.some(
          (m) =>
            m.type === 'pc_control_diagnostic_result' &&
            m.summary === 'Windows agent unavailable'
        )
      ).toBe(true)
    );

    wsA.close();
  });

  it('tracks enabling -> enabled backend ACK in LiveSession and resets to connection_lost on drop', async () => {
    const fakeSock = {
      readyState: 1,
      bufferedAmount: 0,
      sent: [] as string[],
      onopen: null as (() => void) | null,
      onmessage: null as ((event: { data: string }) => void) | null,
      onerror: null as (() => void) | null,
      onclose: null as ((event: { code: number; reason: string }) => void) | null,
      send(data: string) {
        this.sent.push(data);
      },
      close() {
        this.readyState = 3;
      },
    };

    const session = new LiveSession({
      createStreamer: () =>
        ({
          start: async () => {},
          setMuted: () => {},
          stop: async () => {},
        }) as unknown as AudioStreamer,
      createPlayer: () =>
        ({
          prime: async () => {},
          enqueuePcm16: () => {},
          interrupt: () => {},
          dispose: async () => {},
        }) as unknown as AudioPlayer,
      transportFactory: () => fakeSock as unknown as LiveTransport,
    });

    await session.startConversation({
      language: 'hinglish',
      voice: 'Aoede',
      captionsEnabled: true,
    });
    fakeSock.onopen?.();
    fakeSock.onmessage?.({ data: JSON.stringify({ type: 'setup_complete', model: 'gemini-live-1' }) });
    fakeSock.onmessage?.({
      data: JSON.stringify({
        type: 'agent_status',
        status: 'online',
        message: 'Agent Online',
      }),
    });

    // Clicking PC Control ON must NOT permanently confirm pcControlEnabled before backend ACK
    session.setPcControlEnabled(true);
    expect(session.state.getState().pcControlSyncStatus).toBe('enabling');
    expect(session.state.getState().pcControlEnabled).toBe(false);

    // Backend ACK confirms enabled
    fakeSock.onmessage?.({ data: JSON.stringify({ type: 'pc_control_state', enabled: true }) });
    expect(session.state.getState().pcControlEnabled).toBe(true);
    expect(session.state.getState().pcControlSyncStatus).toBe('enabled');

    // Diagnostic button before backend response updates busy -> result
    session.runPcControlDiagnostic('check');
    expect(session.state.getState().pcControlDiagnosticBusy).toBe(true);
    fakeSock.onmessage?.({
      data: JSON.stringify({
        type: 'pc_control_diagnostic_result',
        ok: true,
        action: 'check',
        summary: 'PC Control connected successfully',
        checks: { websocket: 'connected', pcControl: 'confirmed', agent: 'online' },
        timestamp: Date.now(),
      }),
    });
    expect(session.state.getState().pcControlDiagnosticBusy).toBe(false);
    expect(session.state.getState().pcControlDiagnostic?.summary).toBe(
      'PC Control connected successfully'
    );

    // Unexpected close resets pcControlEnabled and shows connection_lost
    fakeSock.onclose?.({ code: 1006, reason: 'network_lost' });
    await vi.waitFor(() => expect(session.state.getState().status).toBe('error'));
    expect(session.state.getState().pcControlEnabled).toBe(false);
    expect(session.state.getState().pcControlSyncStatus).toBe('connection_lost');
  });
});

describe('Phase 3B.3 Stage 1 turn gating, silent-turn diagnostics, and sync failure tracking', () => {
  const relays: Array<ReturnType<typeof createRelayServer>> = [];

  afterEach(async () => {
    while (relays.length > 0) {
      await relays.pop()!.stop();
    }
  });

  function makeSynthPcm24kBase64(samples = 480) {
    const buf = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) {
      buf.writeInt16LE(Math.round(Math.sin(i / 8) * 3000), i * 2);
    }
    return buf.toString('base64');
  }

  it('buffers and discards contradictory denial captions and PCM audio when open_app is recovered locally (captions ON and OFF), while keeping normal conversation immediate', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    let forceOpenFail = false;
    const fakeAgent = {
      getInfo: () => ({ status: 'online', message: 'Agent Online', approvedLocations: {} }),
      start: async () => fakeAgent.getInfo(),
      stop: async () => {},
      on: () => {},
      off: () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        if (forceOpenFail) {
          return { ok: false, verified: false, foreground_verified: false, status: 'focus_failed', error: 'Focus could not be verified' };
        }
        return { ok: true, verified: true, foreground_verified: true, launch_status: 'launched', app: args.app_name };
      },
    };

    for (const captionsEnabled of [true, false]) {
      const gemini = createFakeGeminiHarness();
      const relay = createRelayServer({
        port: 0,
        getEnvApiKey: () => 'test-secret-key',
        connectGemini: gemini.connector,
        agentBridge: fakeAgent as never,
      });
      relays.push(relay);
      const { port } = await relay.start();
      const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
      const msgs: Array<Record<string, unknown>> = [];
      ws.on('message', (d) => msgs.push(JSON.parse(String(d))));

      ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled }));
      await gemini.waitConnected();
      gemini.emit({ setupComplete: { sessionId: `gate-${captionsEnabled}` } });
      await vi.waitFor(() => expect(msgs.some((m) => m.type === 'setup_complete')).toBe(true));

      ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
      await vi.waitFor(() =>
        expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
      );

      // 1. Ordinary conversation must stream IMMEDIATELY without waiting for turnComplete
      const synthAudio = makeSynthPcm24kBase64();
      gemini.emit({
        serverContent: { inputTranscription: { text: 'Naina kaise ho?', finished: true } },
      });
      gemini.emit({
        serverContent: {
          outputTranscription: { text: 'Main bilkul theek hoon!', finished: true },
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: synthAudio } }] },
        },
      });
      await vi.waitFor(() => expect(msgs.some((m) => m.type === 'audio')).toBe(true));
      if (captionsEnabled) {
        expect(msgs.some((m) => m.type === 'caption' && m.speaker === 'naina' && m.text === 'Main bilkul theek hoon!')).toBe(true);
      }
      gemini.emit({ serverContent: { turnComplete: true } });
      await vi.waitFor(() => expect(msgs.some((m) => m.type === 'turn_complete')).toBe(true));

      // 2. Finalized "Naina Notepad kholo", NO tool call, contradictory denial caption + PCM audio -> buffer & discard denial!
      const audioCountBefore = msgs.filter((m) => m.type === 'audio').length;
      const captionCountBefore = msgs.filter((m) => m.type === 'caption' && m.speaker === 'naina').length;
      const execCountBefore = executed.length;

      gemini.emit({
        serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
      });
      gemini.emit({
        serverContent: {
          outputTranscription: { text: 'Mujhe PC control permission nahi hai.', finished: false },
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: synthAudio } }] },
        },
      });
      await new Promise((r) => setTimeout(r, 25));
      // Contradictory denial audio/caption MUST NOT be forwarded prematurely before turn outcome!
      expect(msgs.filter((m) => m.type === 'audio').length).toBe(audioCountBefore);
      expect(msgs.filter((m) => m.type === 'caption' && m.speaker === 'naina').length).toBe(captionCountBefore);

      gemini.emit({
        serverContent: {
          outputTranscription: { text: 'Mujhe PC control permission nahi hai.', finished: true },
          turnComplete: true,
        },
      });

      await vi.waitFor(() => expect(executed.length).toBe(execCountBefore + 1));
      expect(executed[execCountBefore]).toEqual({ tool: 'open_app', args: { app_name: 'notepad' } });
      await vi.waitFor(() =>
        expect(msgs.filter((m) => m.type === 'turn_complete').length).toBeGreaterThanOrEqual(2)
      );

      // Incorrect denial caption and un-tooled denial audio must NEVER reach the client!
      const nainaCaptionsAfter = msgs.filter((m) => m.type === 'caption' && m.speaker === 'naina');
      expect(nainaCaptionsAfter.some((c) => String(c.text).includes('permission nahi hai'))).toBe(false);
      expect(msgs.filter((m) => m.type === 'audio').length).toBe(audioCountBefore);

      // 3. Premature success before open_app failure must also be discarded
      forceOpenFail = true;
      gemini.emit({
        serverContent: { inputTranscription: { text: 'Naina Chrome kholo', finished: true } },
      });
      gemini.emit({
        serverContent: {
          outputTranscription: { text: 'Chrome open ho gaya hai.', finished: true },
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: synthAudio } }] },
        },
      });
      gemini.emit({
        toolCall: { functionCalls: [{ id: `fail-np-${captionsEnabled}`, name: 'open_app', args: { app_name: 'Chrome' } }] },
      });
      await vi.waitFor(() => expect(executed.length).toBe(execCountBefore + 2));
      gemini.emit({ serverContent: { turnComplete: true } });
      await vi.waitFor(() =>
        expect(msgs.some((m) => m.type === 'tool_status' && m.state === 'failed')).toBe(true)
      );
      expect(
        msgs.some((m) => m.type === 'caption' && m.speaker === 'naina' && String(m.text).includes('Chrome open ho gaya'))
      ).toBe(false);
      forceOpenFail = false;

      // 4. Barge-in clears any buffered output immediately without replaying it
      gemini.emit({
        serverContent: { inputTranscription: { text: 'Naina Paint kholo', finished: true } },
      });
      gemini.emit({
        serverContent: {
          outputTranscription: { text: 'Permission problem lag rahi hai', finished: false },
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: synthAudio } }] },
        },
      });
      gemini.emit({ serverContent: { interrupted: true } });
      gemini.emit({ serverContent: { turnComplete: true } });
      await new Promise((r) => setTimeout(r, 25));
      expect(
        msgs.some((m) => m.type === 'caption' && m.speaker === 'naina' && String(m.text).includes('Permission problem'))
      ).toBe(false);

      // 5. PC Control OFF lets legitimate permission explanation stream immediately (never blocked)
      ws.send(JSON.stringify({ type: 'pc_control_state', enabled: false }));
      await vi.waitFor(() =>
        expect(msgs.filter((m) => m.type === 'pc_control_state' && m.enabled === false).length).toBeGreaterThanOrEqual(2)
      );
      const audioBeforeOff = msgs.filter((m) => m.type === 'audio').length;
      gemini.emit({
        serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
      });
      gemini.emit({
        serverContent: {
          outputTranscription: { text: 'Abhi PC Control OFF hai.', finished: true },
          modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: synthAudio } }] },
        },
      });
      await vi.waitFor(() =>
        expect(msgs.filter((m) => m.type === 'audio').length).toBe(audioBeforeOff + 1)
      );

      ws.close();
    }
  });

  it('diagnoses silent turns with clear reason codes and safe retry without blind auto-launch, and prevents retry after Ask ON denial', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeAgent = {
      getInfo: () => ({ status: 'online', message: 'Agent Online', approvedLocations: {} }),
      start: async () => fakeAgent.getInfo(),
      stop: async () => {},
      on: () => {},
      off: () => {},
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        return { ok: true, verified: true, foreground_verified: true, launch_status: 'launched', app: args.app_name };
      },
    };

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      connectGemini: gemini.connector,
      agentBridge: fakeAgent as never,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const msgs: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'silent-diag-1' } });
    await vi.waitFor(() => expect(msgs.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    // 1. Finalized "Naina Notepad kholo" + silent turnComplete (no output, no toolCall) -> NO blind launch, YES diagnostic tool_status + retryable target!
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
    });
    gemini.emit({ serverContent: { turnComplete: true } });

    await vi.waitFor(() =>
      expect(
        msgs.some(
          (m) =>
            m.type === 'tool_status' &&
            (m.telemetry as Record<string, unknown> | undefined)?.reasonCode === 'silent_model_turn_no_tool'
        )
      ).toBe(true)
    );
    expect(executed).toHaveLength(0);
    const silentDiag = msgs.find(
      (m) =>
        m.type === 'tool_status' &&
        (m.telemetry as Record<string, unknown> | undefined)?.reasonCode === 'silent_model_turn_no_tool'
    );
    expect(silentDiag?.state).toBe('needs_user_choice');
    expect((silentDiag?.result as Record<string, unknown> | undefined)?.retryApp).toBe('notepad');

    // Explicit safe retry button clicks through ToolManager/PermissionManager once
    ws.send(
      JSON.stringify({
        type: 'pc_control_diagnostic',
        action: 'retry_open_app',
        appName: 'notepad',
        turnId: (silentDiag?.result as Record<string, unknown>).turnId,
      })
    );
    await vi.waitFor(() => expect(executed).toHaveLength(1));
    expect(executed[0]).toEqual({ tool: 'open_app', args: { app_name: 'notepad' } });

    // Duplicate retry for same turn must NOT execute twice!
    ws.send(
      JSON.stringify({
        type: 'pc_control_diagnostic',
        action: 'retry_open_app',
        appName: 'notepad',
        turnId: (silentDiag?.result as Record<string, unknown>).turnId,
      })
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(executed).toHaveLength(1);

    // 2. Incomplete transcript silent turnComplete -> transcript_incomplete_clarify (never launches!)
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Calculator', finished: false } },
    });
    gemini.emit({ serverContent: { turnComplete: true } });
    await vi.waitFor(() =>
      expect(
        msgs.some(
          (m) =>
            m.type === 'tool_status' &&
            (m.telemetry as Record<string, unknown> | undefined)?.reasonCode === 'transcript_incomplete_clarify'
        )
      ).toBe(true)
    );
    expect(executed).toHaveLength(1);

    // 3. Second fresh command launches cleanly, and Ask ON Cancel prevents safe retry from reopening denied request
    ws.send(JSON.stringify({ type: 'ask_before_open_apps', ask: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'ask_before_open_apps' && m.ask === true)).toBe(true)
    );
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Paint kholo', finished: true } },
    });
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'ask-deny-paint', name: 'open_app', args: { app_name: 'Paint' } }] },
    });
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'tool_approval_request')).toBe(true)
    );
    const paintReq = msgs.find((m) => m.type === 'tool_approval_request')?.request as {
      callId: string;
      token: string;
    };
    ws.send(
      JSON.stringify({
        type: 'tool_approval_response',
        callId: paintReq.callId,
        token: paintReq.token,
        decision: 'cancel',
      })
    );
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'tool_status' && m.callId === 'ask-deny-paint' && m.state === 'cancelled')).toBe(true)
    );
    gemini.emit({ serverContent: { turnComplete: true } });

    // Attempt safe retry on that denied turn -> MUST be blocked without launching or prompting again!
    ws.send(
      JSON.stringify({
        type: 'pc_control_diagnostic',
        action: 'retry_open_app',
        appName: 'paint',
      })
    );
    await vi.waitFor(() =>
      expect(
        msgs.some((m) => m.type === 'pc_control_diagnostic_result' && m.action === 'retry_open_app' && m.ok === false)
      ).toBe(true)
    );
    expect(executed).toHaveLength(1);
    expect(msgs.filter((m) => m.type === 'tool_approval_request')).toHaveLength(1);

    ws.close();
  });

  it('tracks context update unsupported/failed/sent_unconfirmed states without faking provider ACK and isolates screen_state from speech intent', async () => {
    const fakeAgent = {
      getInfo: () => ({ status: 'online', message: 'Agent Online', approvedLocations: {} }),
      start: async () => fakeAgent.getInfo(),
      stop: async () => {},
      on: () => {},
      off: () => {},
      execute: async () => ({ ok: true, verified: true }),
    };

    // Case A: connector WITHOUT sendContextUpdate -> emits unsupported cleanly without crashing
    let unsupportedCb: Record<string, (arg?: unknown) => void> | null = null;
    const relayUnsupported = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      agentBridge: fakeAgent as never,
      connectGemini: async ({ callbacks }: { callbacks: Record<string, (arg?: unknown) => void> }) => {
        unsupportedCb = callbacks;
        return {
          sendRealtimeInput: () => {},
          sendToolResponse: () => {},
          close: () => {},
        };
      },
    });
    relays.push(relayUnsupported);
    const { port: uPort } = await relayUnsupported.start();
    const wsU = await connectClient(`ws://127.0.0.1:${uPort}/ws`, `http://127.0.0.1:${uPort}`);
    const uMsgs: Array<Record<string, unknown>> = [];
    wsU.on('message', (d) => uMsgs.push(JSON.parse(String(d))));
    wsU.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await vi.waitFor(() => expect(unsupportedCb).not.toBeNull());
    unsupportedCb!.onmessage({ setupComplete: { sessionId: 'ctx-unsupported' } });
    await vi.waitFor(() =>
      expect(uMsgs.some((m) => m.type === 'context_sync_status' && m.status === 'unsupported')).toBe(true)
    );
    wsU.close();

    // Case B: sendContextUpdate returns rejected Promise -> tracks failure cleanly with redacted reason, never crashes
    let shouldReject = true;
    let capturedCb: Record<string, (arg?: unknown) => void> | null = null;
    const relay2 = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      agentBridge: fakeAgent as never,
      connectGemini: async ({ callbacks }: { callbacks: Record<string, (arg?: unknown) => void> }) => {
        capturedCb = callbacks;
        return {
          sendRealtimeInput: () => {},
          sendContextUpdate: () =>
            shouldReject
              ? Promise.reject(new Error('Unsupported contextUpdate field AIzaFakeKey1234567890123456'))
              : undefined,
          sendToolResponse: () => {},
          close: () => {},
        };
      },
    });
    relays.push(relay2);

    const { port } = await relay2.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const msgs: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await vi.waitFor(() => expect(capturedCb).not.toBeNull());
    capturedCb!.onmessage({ setupComplete: { sessionId: 'ctx-err' } });

    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'context_sync_status' && m.status === 'failed')).toBe(true)
    );
    const failSync = msgs.find((m) => m.type === 'context_sync_status' && m.status === 'failed');
    expect(JSON.stringify(failSync)).not.toContain('AIzaFakeKey');

    // Recovery to sent_unconfirmed when sendContextUpdate stops failing
    shouldReject = false;
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'context_sync_status' && m.status === 'sent_unconfirmed')).toBe(true)
    );

    // screen_state changes MUST NEVER create spoken launch intent for open_app
    ws.send(JSON.stringify({ type: 'screen_state', active: true }));
    ws.send(JSON.stringify({ type: 'screen_state', active: false }));
    capturedCb!.onmessage({
      toolCall: { functionCalls: [{ id: 'screen-no-intent', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'tool_status' && m.callId === 'screen-no-intent')).toBe(true)
    );
    const screenOpenStatus = msgs.find(
      (m) => m.type === 'tool_status' && m.callId === 'screen-no-intent'
    );
    expect(screenOpenStatus?.state).toBe('cancelled');

    ws.close();
  });

  it('handles delayed tool arrival during local recovery without duplicate execution, allows a second fresh command, and cancels cleanly on Emergency Stop mid-recovery', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    let releaseFirstExec: () => void = () => {};
    const firstExecStarted = new Promise<void>((resolve) => {
      releaseFirstExec = resolve;
    });
    let resolveSlowBridge: (v: unknown) => void = () => {};
    let slowMode = true;

    const fakeAgent = {
      getInfo: () => ({ status: 'online', message: 'Agent Online', approvedLocations: {} }),
      start: async () => fakeAgent.getInfo(),
      stop: async () => {},
      on: () => {},
      off: () => {},
      execute: async (
        tool: string,
        args: Record<string, unknown>,
        _timeoutMs?: number,
        opts?: { signal?: AbortSignal }
      ) => {
        executed.push({ tool, args });
        if (slowMode) {
          releaseFirstExec?.();
          return new Promise((resolve, reject) => {
            resolveSlowBridge = resolve;
            opts?.signal?.addEventListener(
              'abort',
              () => reject(Object.assign(new Error('Aborted'), { code: 'cancelled_in_queue' })),
              { once: true }
            );
          });
        }
        return { ok: true, verified: true, foreground_verified: true, launch_status: 'launched', app: args.app_name };
      },
    };

    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      connectGemini: gemini.connector,
      agentBridge: fakeAgent as never,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`);
    const msgs: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));

    ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede', captionsEnabled: true }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'recovery-race-1' } });
    await vi.waitFor(() => expect(msgs.some((m) => m.type === 'setup_complete')).toBe(true));

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(true)
    );

    // 1. Trigger local recovery while agent bridge hangs briefly; delayed Gemini open_app arrives mid-recovery
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
    });
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Permission check kar rahi hoon.', finished: true },
        turnComplete: true,
      },
    });
    await firstExecStarted;

    // Delayed open_app from Gemini arrives while local recovery is still in-progress!
    gemini.emit({
      toolCall: { functionCalls: [{ id: 'delayed-during-rec', name: 'open_app', args: { app_name: 'Notepad' } }] },
    });
    await vi.waitFor(() =>
      expect(
        gemini.toolResponses.some((r) =>
          (r as { functionResponses?: Array<{ id: string }> }).functionResponses?.some(
            (fr) => fr.id === 'delayed-during-rec'
          )
        )
      ).toBe(true)
    );
    expect(executed).toHaveLength(1);
    const delayedResp = (gemini.toolResponses[0] as {
      functionResponses: Array<{ response: { output: Record<string, unknown> } }>;
    }).functionResponses[0].response.output;
    expect(delayedResp.executed).toBe(false);
    expect(delayedResp.status).toBe('already_in_progress');

    // Resolve slow local execution -> completes ONCE
    resolveSlowBridge({
      ok: true,
      verified: true,
      foreground_verified: true,
      launch_status: 'launched',
      app: 'notepad',
    });
    await vi.waitFor(() => expect(msgs.some((m) => m.type === 'turn_complete')).toBe(true));

    // 2. Second fresh turn for the same app runs cleanly (no permanent cooldown)
    slowMode = false;
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Notepad kholo', finished: true } },
    });
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Permission dekh rahi hoon.', finished: true },
        turnComplete: true,
      },
    });
    await vi.waitFor(() => expect(executed).toHaveLength(2));

    // 3. Cancellation via Emergency Stop during recovery aborts cleanly and disables PC Control
    slowMode = true;
    resolveSlowBridge = () => {};
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Naina Calculator kholo', finished: true } },
    });
    gemini.emit({
      serverContent: {
        outputTranscription: { text: 'Calculator dekh rahi hoon.', finished: true },
        turnComplete: true,
      },
    });
    await vi.waitFor(() => expect(executed).toHaveLength(3));
    ws.send(JSON.stringify({ type: 'emergency_stop' }));
    await vi.waitFor(() => {
      const lastPc = [...msgs].reverse().find((m) => m.type === 'pc_control_state');
      return expect(lastPc?.enabled).toBe(false);
    });
    resolveSlowBridge({ ok: true, verified: true });
    await vi.waitFor(() =>
      expect(
        msgs.some(
          (m) => m.type === 'tool_status' && m.tool === 'open_app' && m.target === 'calculator' && m.state === 'cancelled'
        )
      ).toBe(true)
    );

    ws.close();
  });

  it('suppresses phantom typed echo without speech audio while allowing intentional spoken repetition with speech audio (#43)', async () => {
    const gemini = createFakeGeminiHarness();
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-secret-key',
      connectGemini: gemini.connector,
      enableAgent: false,
    });
    relays.push(relay);
    const { port } = await relay.start();
    const origin = `http://127.0.0.1:${port}`;
    const ws = await connectClient(`ws://127.0.0.1:${port}/ws`, origin);
    const msgs: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));

    ws.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Aoede', captionsEnabled: true }));
    await gemini.waitConnected();
    gemini.emit({ setupComplete: { sessionId: 'echo-s1' } });
    await vi.waitFor(() => expect(msgs.some((m) => m.type === 'setup_complete')).toBe(true));

    // 1. User sends a typed question -> emits 1 user caption
    ws.send(JSON.stringify({ type: 'chat_text', text: 'Aaj ka din kaisa hai?', requestId: 'req-typed-1' }));
    await vi.waitFor(() =>
      expect(msgs.filter((m) => m.type === 'caption' && m.speaker === 'user')).toHaveLength(1)
    );

    // 2. Phantom inputTranscription echo WITHOUT speech audio -> suppressed cleanly (still 1 user caption)
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Aaj ka din kaisa hai?', finished: true } },
    });
    gemini.emit({
      serverContent: { outputTranscription: { text: 'Bahut achha hai.', finished: true }, turnComplete: true },
    });
    await vi.waitFor(() =>
      expect(msgs.some((m) => m.type === 'caption' && m.speaker === 'naina')).toBe(true)
    );
    expect(msgs.filter((m) => m.type === 'caption' && m.speaker === 'user')).toHaveLength(1);

    // 3. Intentional spoken repetition WITH real PCM speech audio within 4s -> NOT suppressed (now 2 user captions!)
    const speechSamples = new Int16Array(320).fill(3200);
    const speechB64 = Buffer.from(speechSamples.buffer).toString('base64');
    ws.send(JSON.stringify({ type: 'audio', mimeType: 'audio/pcm;rate=16000', data: speechB64 }));
    await new Promise((r) => setTimeout(r, 25));
    gemini.emit({
      serverContent: { inputTranscription: { text: 'Aaj ka din kaisa hai?', finished: true } },
    });
    await vi.waitFor(() =>
      expect(msgs.filter((m) => m.type === 'caption' && m.speaker === 'user')).toHaveLength(2)
    );

    ws.close();
  });
});
