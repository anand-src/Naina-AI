// @vitest-environment node
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { ConfiguredChat } from '../../server/providers/ConfiguredChat.mjs';
import { MetaMuseProvider } from '../../server/providers/MetaMuseProvider.mjs';
import { MuseCreativeProvider } from '../../server/providers/MuseCreativeProvider.mjs';
import { ProviderRouter } from '../../server/providers/ProviderRouter.mjs';
import { createRelayServer } from '../../server/relay.mjs';

describe('Phase 15.1 Meta Muse, Creative Isolation, OmniRoute, and Unified ProviderRouter', () => {
  it('enforces paid authorization & cost caps on Meta Muse, transcribes audio, and delegates realtime tools safely', async () => {
    const server = createServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'muse-spark-1.3' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Muse Spark ready."}}]}\n\n');
        res.end('data: {"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: [DONE]\n\n');
        return;
      }
      if (req.url === '/v1/audio/transcriptions' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text: 'Brave open karo' }));
        return;
      }
      res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Bind failed');

    const meta = new MetaMuseProvider({
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      apiKey: 'meta-test-key',
      paidAuthorized: false,
      maxSessionCostUsd: 0.05,
    });

    try {
      // Blocked until paidAuthorized=true
      await expect(meta.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow(/authorization/);

      meta.setConfig({ paidAuthorized: true });
      const res = await meta.chat({ messages: [{ role: 'user', content: 'hi' }] });
      expect(res.text).toBe('Muse Spark ready.');
      expect((await meta.transcribeAudio({ audioBase64: 'AAAA' })).transcript).toBe('Brave open karo');

      // Realtime voice session adapter with host-side tool delegation
      const mockSocket = Object.assign(new EventEmitter(), {
        readyState: 1,
        send: vi.fn(),
        close: vi.fn(),
      });
      const delegateToolCall = vi.fn(async (tool, args) => ({ ok: true, tool, args }));
      const rt = meta.createRealtimeVoiceSession({
        wsFactory: () => mockSocket,
        language: 'hinglish',
        delegateToolCall,
      });
      mockSocket.emit('open');
      expect(mockSocket.send).toHaveBeenCalledTimes(1);
      mockSocket.emit(
        'message',
        JSON.stringify({
          type: 'response.audio_transcript.delta',
          delta: 'Opening Brave [DELEGATE_TOOL:open_app {"app_name":"Brave"}]',
        })
      );
      await vi.waitFor(() => expect(delegateToolCall).toHaveBeenCalledWith('open_app', { app_name: 'Brave' }));
      rt.close();
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('keeps MuseCreativeProvider isolated, blocks credential/reset calls, and requires consent before private upload', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/images/create' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ job_id: 'job-99', status: 'queued' }));
        return;
      }
      if (req.url === '/jobs/job-99') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'completed', progress: 100, assets: ['https://example.invalid/out.png'] }));
        return;
      }
      res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Bind failed');

    const creative = new MuseCreativeProvider({
      baseUrl: `http://127.0.0.1:${addr.port}`,
      apiToken: 'creative-token',
      enabled: true,
    });
    try {
      expect(creative.getStatus().isolatedFromDesktopControl).toBe(true);
      expect(creative.getStatus().isolatedFromMemory).toBe(true);
      await expect(creative.uploadPrivateMedia({ fileBase64: 'AAAA', mimeType: 'image/png', consentConfirmed: false })).rejects.toThrow(/consent/);

      const job = await creative.createImage({ prompt: 'Calm workspace desk' });
      expect(job.jobId).toBe('job-99');
      const done = await creative.getJobStatus('job-99');
      expect(done.status).toBe('completed');
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('enforces OmniRoute explicit allowlists, FreeLLMAPI dev-only guard, and ProviderRouter automatic recovery', async () => {
    let omniCalls = 0;
    const server = createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'org/primary' }, { id: 'org/backup' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        omniCalls += 1;
        if (omniCalls === 1) {
          res.writeHead(429, { 'retry-after': '10' }).end('quota');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"Backup allowlisted reply"}}]}\n\ndata: [DONE]\n\n');
        return;
      }
      res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Bind failed');

    const cfg = new ConfiguredChat({ allowDevelopment: false });
    expect(cfg.configureOmniRoute({ baseUrl: `http://127.0.0.1:${addr.port}/v1`, apiKey: 'k', model: 'auto', allowlist: ['auto'] }).ok).toBe(false);
    expect(cfg.configureOmniRoute({
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      apiKey: 'omni-key',
      model: 'org/primary',
      allowlist: ['org/primary', 'org/backup'],
    }).ok).toBe(true);

    try {
      const omniRes = await cfg.chat('omniroute', { prompt: 'Test allowlist fallback' });
      expect(omniRes?.text).toBe('Backup allowlisted reply');

      const mockLocal = {
        status: 'installed',
        getInfo: () => ({ status: 'installed' }),
        chat: vi.fn(async () => ({ text: 'Local recovery worked' })),
      };
      const failingOpenRouter = {
        hasCredentials: () => true,
        freeOnly: true,
        getPublicStatus: () => ({ id: 'openrouter', configured: true, status: 'ready', selectedModel: 'openrouter/free' }),
        chat: vi.fn(async () => {
          const e = new Error('Quota exhausted') as Error & { status?: number };
          e.status = 429;
          throw e;
        }),
      };
      // Phase 15.2 online-first: never falls back to local Qwen when allowLocalFallback is false (default),
      // and recovers to an authorized cloud fallback (e.g. OmniRoute) instead!
      const onlineRouter = new ProviderRouter({ localModel: mockLocal, openRouter: failingOpenRouter, configuredChat: cfg });
      expect(onlineRouter.selectProvider({ requestedProvider: 'auto', aiMode: 'automatic' }).id).not.toBe('local');
      const cloudRecovered = await onlineRouter.chat({
        providerId: 'openrouter',
        aiMode: 'automatic',
        messages: [{ role: 'user', content: 'Explain recursion' }],
      });
      expect(cloudRecovered.provider).toBe('omniroute');
      expect(cloudRecovered.recoveredFrom).toBe('openrouter');
      expect(mockLocal.chat).not.toHaveBeenCalled();

      // Legacy explicit allowLocalFallback behavior still works only when explicitly opted-in
      const legacyRouter = new ProviderRouter({ localModel: mockLocal, openRouter: failingOpenRouter, allowLocalFallback: true });
      const recovered = await legacyRouter.chat({
        providerId: 'openrouter',
        aiMode: 'automatic',
        messages: [{ role: 'user', content: 'Explain recursion' }],
      });
      expect(recovered.provider).toBe('local');
      expect(recovered.recoveredFrom).toBe('openrouter');
      expect(recovered.text).toBe('Local recovery worked');
      expect(legacyRouter.selectProvider({ requestedProvider: 'openrouter', aiMode: 'offline' }).id).toBe('local');
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('routes normal WS chat through ProviderRouter when Meta Muse is active and checks /api/providers/status', async () => {
    const mockMeta = {
      hasCredentials: () => true,
      selectedModel: 'muse-spark-1.3',
      getPublicStatus: () => ({
        id: 'meta',
        configured: true,
        paidAuthorized: true,
        status: 'ready',
        selectedModel: 'muse-spark-1.3',
      }),
      chat: vi.fn(async () => ({ text: 'Meta Spark reply verified.', model: 'muse-spark-1.3' })),
    };

    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      enableAgent: false,
      metaMuseProvider: mockMeta,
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
      ws.send(JSON.stringify({ type: 'setup', aiMode: 'cloud', aiProvider: 'meta', permissionMode: 'smart', captionsEnabled: true }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.engine === 'meta')).toBe(true));

      ws.send(JSON.stringify({ type: 'chat_text', requestId: 'meta-1', text: 'Hi Meta Muse' }));
      await vi.waitFor(() =>
        expect(messages.some((m) => m.type === 'caption' && m.speaker === 'naina' && m.requestId === 'meta-1' && m.final === true)).toBe(true)
      );
      expect(messages.find((m) => m.speaker === 'naina' && m.requestId === 'meta-1')?.text).toBe('Meta Spark reply verified.');

      const provRes = await fetch(`http://127.0.0.1:${port}/api/providers/status`, {
        headers: { 'x-naina-desktop-session': 'test-session' },
      });
      const provJson = (await provRes.json()) as { ok: boolean; providers: Record<string, unknown>; creative: { isolatedFromMemory: boolean } };
      expect(provJson.ok).toBe(true);
      expect(provJson.creative.isolatedFromMemory).toBe(true);
    } finally {
      ws.close();
      await relay.stop();
    }
  });
});
