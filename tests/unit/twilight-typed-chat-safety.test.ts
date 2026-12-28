import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createRelayServer } from '../../server/relay.mjs';

function waitForMsg(ws: WebSocket, predicate: (msg: Record<string, unknown>) => boolean, timeoutMs = 4000) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for relay message'));
    }, timeoutMs);
    const onMsg = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(String(raw)) as Record<string, unknown>;
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', onMsg);
          resolve(parsed);
        }
      } catch {
        // ignore
      }
    };
    ws.on('message', onMsg);
  });
}

describe('Twilight UI typed chat security boundary', () => {
  it('invalidates stale open spoken voice state when typed chat_text arrives so it cannot authorize open_app', async () => {
    const executedTools: Array<{ tool: string; args: unknown }> = [];
    const fakeAgent = {
      getInfo: () => ({
        status: 'online',
        message: 'Agent Online',
        deps: { pycaw: true, pywin32: true, psutil: true, uiautomation: true },
        approvedLocations: {},
        hotkey: { registered: true, combo: 'Ctrl+Alt+Shift+X' },
      }),
      start: async () => fakeAgent.getInfo(),
      stop: async () => {},
      cancelQueued: () => 0,
      on: () => {},
      off: () => {},
      execute: async (tool: string, args: unknown) => {
        executedTools.push({ tool, args });
        return { ok: true, status: 'launched', verified: true };
      },
    };

    const holder: { callbacks: { onmessage?: (evt: unknown) => void } | null } = { callbacks: null };
    const typedSent: string[] = [];
    const relay = createRelayServer({
      port: 0,
      serveDist: false,
      enableAgent: false,
      agentBridge: fakeAgent,
      getEnvApiKey: () => 'test-key-123456',
      connectGemini: async ({ callbacks }: { callbacks: { onmessage?: (evt: unknown) => void } }) => {
        holder.callbacks = callbacks;
        setTimeout(() => callbacks.onmessage?.({ setupComplete: { sessionId: 'typed-sec-1' } }), 15);
        return {
          sendRealtimeInput: (payload: { text?: string }) => {
            if (payload?.text) typedSent.push(payload.text);
          },
          sendToolResponse: vi.fn(),
          sendClientContent: vi.fn(),
          close: vi.fn(),
        };
      },
    });

    const { port } = await relay.start();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      origin: `http://127.0.0.1:${port}`,
    });
    try {
      await new Promise<void>((res, rej) => {
        ws.once('open', () => res());
        ws.once('error', rej);
      });
      ws.send(JSON.stringify({ type: 'setup', voice: 'Aoede', language: 'auto', captionsEnabled: true }));
      await waitForMsg(ws, (m) => m.type === 'setup_complete');

      // Enable PC Control (Ask OFF)
      ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
      await waitForMsg(ws, (m) => m.type === 'pc_control_state' && m.enabled === true);

      // 1. User starts a spoken turn mentioning Notepad (unfinished/stale open turn!)
      holder.callbacks?.onmessage?.({
        serverContent: {
          inputTranscription: { text: 'Open Notepad', finished: false },
        },
      });

      // 2. Now user sends a TYPED chat message -> MUST invalidate stale spoken turn immediately!
      ws.send(JSON.stringify({ type: 'chat_text', text: 'Hey Naina, how are you?' }));
      await new Promise((r) => setTimeout(r, 80));
      expect(typedSent).toEqual(['Hey Naina, how are you?']);

      // 3. Model erroneously emits open_app('notepad') right after typed chat -> MUST NOT execute directly!
      holder.callbacks?.onmessage?.({
        toolCall: {
          functionCalls: [{ id: 'tc-stale-1', name: 'open_app', args: { app_name: 'notepad' } }],
        },
      });
      await new Promise((r) => setTimeout(r, 250));
      expect(executedTools.length).toBe(0);
    } finally {
      ws.close();
      await relay.stop();
    }
  });
});
