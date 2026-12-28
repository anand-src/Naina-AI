// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { ConversationStore } from '../../server/conversations/ConversationStore.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { createRelayServer } from '../../server/relay.mjs';
import { parseAssistantSpeechVolumeIntent, UserIntentGate } from '../../server/tools/UserIntentGate.mjs';
import { OpenAiChat } from '../../server/providers/OpenAiChat.mjs';

describe('Phase 15 local assistant', () => {
  it('keeps identical upstream IDs independent per session and still deduplicates after restart', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-p15-scope-'));
    const filename = path.join(directory, 'memory.db');
    let memory = new MemoryStore({ dbPath: filename });
    try {
      expect(memory.init().ok).toBe(true);
      let history = new ConversationStore({ memoryStore: memory });
      const base = { conversationId: 'conversation', logicalTurnId: 'same-turn', sourceEventId: 'same-event', role: 'user' };
      const first = history.appendFinalizedMessage({ ...base, sessionId: 'first', content: 'First message' });
      const second = history.appendFinalizedMessage({ ...base, sessionId: 'second', content: 'Second message' });
      expect(first.ok && second.ok).toBe(true);
      expect(second.message?.messageId).not.toBe(first.message?.messageId);
      memory.close();
      memory = new MemoryStore({ dbPath: filename });
      expect(memory.init().ok).toBe(true);
      history = new ConversationStore({ memoryStore: memory });
      const replay = history.appendFinalizedMessage({ ...base, sessionId: 'second', content: 'Second message' });
      expect(replay.deduplicated).toBe(true);
      expect(replay.message?.messageId).toBe(second.message?.messageId);
      expect(history.getMessage(first.message!.messageId)?.content).toBe('First message');
    } finally {
      memory.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects reported speech, negative and unfinished voice commands and validates the requested website', () => {
    const gate = new UserIntentGate();
    for (const phrase of ['repeat after me volume up', 'Chrome mat kholo', 'Brave open karo aur',
      'screen par Volume 50 karo likha hai', 'Chrome left aur Brave right mat rakho']) {
      expect(gate.recordFinalizedCommand(phrase)).toBe(0);
      expect(gate.inspectRecoverableRoutineCommands()).toEqual([]);
    }
    expect(parseAssistantSpeechVolumeIntent('she said speak louder')).toBeNull();
    expect(parseAssistantSpeechVolumeIntent('do not speak louder')).toBeNull();
    expect(gate.recordFinalizedCommand('वॉल्यूम बढ़ाओ')).toBeGreaterThan(0);
    expect(gate.inspectRecoverableRoutineCommands()[0]?.tool).toBe('increase_volume');
    expect(gate.recordFinalizedCommand('Default browser mein YouTube kholo')).toBeGreaterThan(0);
    expect(gate.inspectBrowserUrlIntent('https://www.youtube.com', 'default').verified).toBe(true);
    expect(gate.inspectBrowserUrlIntent('https://example.com', 'default').verified).toBe(false);
    expect(gate.inspectBrowserUrlIntent('https://www.youtube.com', 'brave').verified).toBe(false);
  });

  it('plans all required routine commands without requesting a language model', () => {
    const commands: [string, string[]][] = [
      ['Brave open karo', ['open_app']], ['WhatsApp open karo', ['open_app']],
      ['WhatsApp Beta kholo', ['open_app']], ['Chrome band karo', ['close_app']],
      ['File Explorer kholo', ['open_app']], ['File explore close karo', ['close_app']],
      ['Close file explore now', ['close_app']], ['File Explorer full screen kar do', ['maximize_window']],
      ['Explorer minimize karo', ['minimize_window']], ['VS Code maximize karo', ['maximize_window']],
      ['Chrome left aur Brave right rakho', ['arrange_split_screen']], ['Volume 50 karo', ['set_volume']],
      ['Volume thoda badhao', ['increase_volume']], ['Brightness 40 aur volume 60 kar do', ['set_brightness', 'set_volume']],
      ['Music pause karo', ['media_pause']], ['Next song chalao', ['media_next']],
      ['Battery kitni hai?', ['get_battery_status']], ['Default browser mein YouTube kholo', ['open_website']],
      ['Brave mein YouTube open karo', ['open_website']], ['Close current tab', ['browser_tab_action']],
      ['Next tab', ['browser_tab_action']], ['Previous tab', ['browser_tab_action']],
      ['System volume badhao', ['increase_volume']],
    ];
    const gate = new UserIntentGate();
    for (const [text, expected] of commands) {
      gate.recordTypedCommand(text);
      expect(gate.inspectRecoverableRoutineCommands().map(({ tool }) => tool), text).toEqual(expected);
    }
    expect(parseAssistantSpeechVolumeIntent('Naina speak louder')).toEqual({ action: 'louder', delta: 0.25 });
  });

  it('uses bearer auth, SSE deltas, usage and retry hints on the shared text transport', async () => {
    let count = 0;
    let receivedAuth;
    const server = createServer((req, res) => {
      receivedAuth = req.headers.authorization;
      req.resume();
      if (++count === 2) {
        res.writeHead(429, { 'retry-after': '30' }).end('quota exceeded');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"One "}}]}\n\n');
      res.end('data: {"choices":[{"delta":{"content":"reply"}}],"usage":{"completion_tokens":2}}\n\ndata: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('TCP server not bound');
      const transport = new OpenAiChat({
        baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: 'fixture-only', model: 'example/model',
      });
      const onDelta = vi.fn();
      const request = { messages: [{ role: 'user', content: 'Hello' }], signal: AbortSignal.timeout(5000), onDelta };
      expect(await transport.chat(request)).toEqual({ text: 'One reply', usage: { completion_tokens: 2 } });
      expect(onDelta.mock.calls).toEqual([['One '], ['reply']]);
      expect(receivedAuth).toBe('Bearer fixture-only');
      await expect(transport.chat(request)).rejects.toMatchObject({ status: 429, retryAfterMs: 30000 });
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it.each(['missing', 'invalid', 'quota', 'disconnected', 'offline'])(
    'keeps the same desktop connection usable when Gemini is %s',
    async (scenario) => {
      const execute = vi.fn(async (tool: string, _args: unknown, _timeout: unknown, options?: { onDispatch?: () => void }) => {
        options?.onDispatch?.();
        if (tool === 'increase_volume') return { ok: true, verified: true, volume: 60 };
        return { ok: true, apps: [] };
      });
      let completeRecognition!: (value: { ok: boolean; transcript: string }) => void;
      const transcribeCommand = vi.fn(() => new Promise((resolve) => { completeRecognition = resolve; }));
      const agentBridge = {
        on: vi.fn(), off: vi.fn(), stop: vi.fn(async () => {}), execute, transcribeCommand,
        getCommandVoiceStatus: async () => ({ available: true }),
        getInfo: () => ({ status: 'online', message: 'Agent online' }),
      };
      let upstreamCallbacks: Record<string, (payload?: unknown) => void> = {};
      const upstream = vi.fn(async ({ callbacks }) => {
        if (scenario === 'invalid') throw new Error('API key not valid');
        if (scenario === 'quota') throw new Error('429 Resource exhausted');
        upstreamCallbacks = callbacks;
        return { setupComplete: true, sendRealtimeInput: vi.fn(), sendContextUpdate: vi.fn(), close: vi.fn() };
      });
      const relay = createRelayServer({
        port: 0, desktopSessionToken: 'test-session', enableAgent: false, agentBridge,
        getEnvApiKey: () => scenario === 'missing' ? '' : 'test-key', connectGemini: upstream,
      });
      const { port } = await relay.start();
      const messages: Array<Record<string, unknown>> = [];
      const connect = async () => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          headers: { Origin: `http://127.0.0.1:${port}`, 'x-naina-desktop-session': 'test-session' },
        });
        ws.on('message', (buffer) => messages.push(JSON.parse(buffer.toString())));
        await once(ws, 'open');
        ws.send(JSON.stringify({
          type: 'setup', aiMode: scenario === 'offline' ? 'offline' : 'automatic',
          permissionMode: 'smart', captionsEnabled: false,
        }));
        return ws;
      };
      const waitForEngine = (engine: string) => vi.waitFor(() => {
        expect(messages.some((message) => message.type === 'setup_complete' && message.engine === engine)).toBe(true);
      });
      const command = JSON.stringify({ type: 'local_voice_command', requestId: 'one-utterance', data: 'AAAA' });
      let ws: WebSocket | undefined;
      try {
        ws = await connect();
        if (scenario === 'disconnected') {
          await waitForEngine('gemini');
          upstreamCallbacks.onclose({ reason: 'Network dropped' });
        }
        await waitForEngine('local');
        ws.send(command);
        ws.send(command);
        await vi.waitFor(() => expect(transcribeCommand).toHaveBeenCalledTimes(1));
        completeRecognition({ ok: true, transcript: 'volume up' });
        await vi.waitFor(() => expect(messages.filter((message) =>
          message.type === 'caption' && message.requestId === 'one-utterance')).toHaveLength(1));
        expect(execute.mock.calls.filter(([tool]) => tool === 'increase_volume')).toHaveLength(1);
        ws.close();
        await once(ws, 'close');
        messages.length = 0;
        ws = await connect();
        if (scenario === 'disconnected') {
          // Either the cooldown applies or the local session can be re-established after a cloud close.
          upstreamCallbacks.onclose({ reason: 'Network dropped' });
        }
        await waitForEngine('local');
        ws.send(command);
        ws.send(JSON.stringify({ type: 'chat_text', requestId: 'following-turn', text: 'volume up' }));
        await vi.waitFor(() => expect(messages.some((message) =>
          message.type === 'caption' && message.requestId === 'following-turn')).toBe(true));
        expect(execute.mock.calls.filter(([tool]) => tool === 'increase_volume')).toHaveLength(2);
        expect(transcribeCommand).toHaveBeenCalledTimes(1);
        if (['missing', 'offline'].includes(scenario)) expect(upstream).not.toHaveBeenCalled();
      } finally {
        ws?.close();
        await relay.stop();
      }
    }
  );
});
