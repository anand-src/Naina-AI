// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { CloudLedger, createCloudBackend } from '../../cloud-backend/server.mjs';
import { ConversationService } from '../../server/conversations/ConversationService.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { CloudGatewayProvider } from '../../server/providers/CloudGatewayProvider.mjs';
import { ConfiguredChat } from '../../server/providers/ConfiguredChat.mjs';
import { OpenRouterProvider } from '../../server/providers/OpenRouterProvider.mjs';
import { ProviderRouter } from '../../server/providers/ProviderRouter.mjs';
import { createRelayServer } from '../../server/relay.mjs';

describe('Phase 15.2 Acceptance: Auth, Streaming Rollback, Privacy, Gateway & Online-First Profile', () => {
  it('Group A/C: rejects OpenRouter when GET /key returns 401/403 even if GET /models returns 200', async () => {
    let keyMode: 'valid' | 'invalid' | 'expired' | 'revoked' | 'exhausted' = 'invalid';
    let currentKey = 'sk-or-invalid-key';

    const server = createServer((req, res) => {
      if (req.url === '/v1/models') {
        // Upstream public catalog always returns 200 even with invalid credentials
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            data: [
              { id: 'openrouter/free', name: 'OpenRouter Free', pricing: { prompt: '0', completion: '0' } },
              { id: 'openai/gpt-4o', name: 'GPT-4o', pricing: { prompt: '0.000005', completion: '0.00001' } },
            ],
          })
        );
        return;
      }
      if (req.url === '/v1/key') {
        if (keyMode === 'invalid' || keyMode === 'expired') {
          res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'Invalid API key' } }));
          return;
        }
        if (keyMode === 'revoked') {
          res.writeHead(403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'Key revoked' } }));
          return;
        }
        if (keyMode === 'exhausted') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { limit: 5, limit_remaining: 0, usage: 5 } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { limit: 10, limit_remaining: 7.5, usage: 2.5 } }));
        return;
      }
      res.writeHead(404).end();
    });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Bind failed');

    try {
      const or = new OpenRouterProvider({
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        getApiKey: () => currentKey,
        freeOnly: false,
      });

      // Public /models works, but healthCheck MUST fail authentication and NEVER say Connected/available
      const publicModels = await or.listModels({ forceRefresh: true });
      expect(publicModels.length).toBeGreaterThanOrEqual(2);
      expect(or.getPublicStatus().authenticated).toBe(false);

      // Invalid key (401)
      const hInvalid = await or.healthCheck();
      expect(hInvalid.ok).toBe(false);
      expect(hInvalid.authenticated).toBe(false);
      expect(hInvalid.status).toBe('unauthorized');
      expect(or.getPublicStatus().status).toBe('unauthorized');

      // Expired key (401)
      keyMode = 'expired';
      expect((await or.healthCheck()).status).toBe('unauthorized');

      // Revoked key (403)
      keyMode = 'revoked';
      expect((await or.healthCheck()).status).toBe('unauthorized');

      // Exhausted quota with paid mode selected
      keyMode = 'exhausted';
      const hExhausted = await or.healthCheck();
      expect(hExhausted.ok).toBe(false);
      expect(hExhausted.status).toBe('quota_exhausted');
      expect(hExhausted.authenticated).toBe(true);

      // Valid key + rotated key
      keyMode = 'valid';
      currentKey = 'sk-or-valid-key-rotated';
      expect(or.getPublicStatus().status).toBe('unverified');
      const hValid = await or.healthCheck();
      expect(hValid.ok).toBe(true);
      expect(hValid.authenticated).toBe(true);
      expect(hValid.status).toBe('available');
      expect(or.getPublicStatus().status).toBe('connected');

      // Missing key
      currentKey = '';
      const hMissing = await or.healthCheck();
      expect(hMissing.ok).toBe(false);
      expect(hMissing.status).toBe('not_configured');
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('Group D/E/F: resets partial stream buffer cleanly via attempt IDs on fallback and never falls back to local Qwen', async () => {
    const mockLocal = { status: 'installed', chat: vi.fn(async () => ({ text: 'Should NEVER run local Qwen' })) };
    const partialFailOpenRouter = {
      hasCredentials: () => true,
      freeOnly: true,
      selectedModel: 'openrouter/free',
      getPublicStatus: () => ({ id: 'openrouter', configured: true, authenticated: true, freeOnly: true, status: 'connected' }),
      chat: vi.fn(async ({ onDelta }: { onDelta?: (t: string) => void }) => {
        onDelta?.('Partial failed chunk ');
        const err = new Error('Upstream stream aborted mid-response') as Error & { status?: number };
        err.status = 503;
        throw err;
      }),
    };

    const backupGateway = {
      isReady: () => true,
      getPublicStatus: () => ({ id: 'gateway', configured: true, status: 'ready' }),
      chat: vi.fn(async ({ onDelta }: { onDelta?: (t: string) => void }) => {
        onDelta?.('Clean complete answer.');
        return { text: 'Clean complete answer.', model: 'naina-cloud-gateway' };
      }),
    };

    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      onlineFirst: true,
      enableAgent: false,
      openRouterProvider: partialFailOpenRouter,
      cloudGatewayProvider: backupGateway,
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
      ws.send(JSON.stringify({ type: 'setup', aiMode: 'automatic', aiProvider: 'openrouter', permissionMode: 'smart', captionsEnabled: true }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.onlineFirst === true)).toBe(true));

      ws.send(JSON.stringify({ type: 'chat_text', requestId: 'stream-fb-1', text: 'Test clean fallback' }));
      await vi.waitFor(() =>
        expect(messages.some((m) => m.type === 'caption' && m.speaker === 'naina' && m.requestId === 'stream-fb-1' && m.final === true)).toBe(true)
      );

      // Must have emitted audio_interrupt after failed partial output and finalized ONLY clean answer (zero concatenation!)
      expect(messages.some((m) => m.type === 'audio_interrupt' && m.requestId === 'stream-fb-1')).toBe(true);
      const finals = messages.filter((m) => m.type === 'caption' && m.speaker === 'naina' && m.requestId === 'stream-fb-1' && m.final === true);
      expect(finals.length).toBe(1);
      expect(finals[0].text).toBe('Clean complete answer.');
      expect(finals[0].text).not.toContain('Partial failed chunk');
      expect(mockLocal.chat).not.toHaveBeenCalled();

      // Also verify direct ProviderRouter never falls back to local
      const strictOnlineRouter = new ProviderRouter({ localModel: mockLocal, openRouter: partialFailOpenRouter });
      await expect(
        strictOnlineRouter.chat({ providerId: 'openrouter', aiMode: 'automatic', messages: [{ role: 'user', content: 'hi' }] })
      ).rejects.toThrow();
      expect(mockLocal.chat).not.toHaveBeenCalled();
    } finally {
      ws?.close();
      await relay.stop();
    }
  });

  it('Group K/L: isolates permissions across Gemini, OpenRouter, Meta, OmniRoute, FreeLLMAPI & Gateway with zero cross-leak', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-p152-priv-'));
    const store = new MemoryStore({ dbPath: path.join(tmpDir, 'mem.db') });
    expect(store.init().ok).toBe(true);
    const memSvc = new MemoryService({ store });
    const convSvc = new ConversationService({ memoryService: memSvc });
    convSvc.startNewConversation({ title: 'Isolation' });

    try {
      store.saveOrUpdate({ category: 'profile', normalizedKey: 'name', displayValue: 'Aarav Sen', source: 'user' });
      // Enabling Gemini sharing MUST NOT enable OpenRouter, Meta, OmniRoute, FreeLLMAPI, or Gateway
      memSvc.updateConsentSettings({ rememberEnabled: true, shareWithGemini: true });

      expect(memSvc.canShareWithProvider('gemini', 'memoryExcerpts')).toBe(true);
      expect(memSvc.canShareWithProvider('gemini', 'recentHistory')).toBe(true);
      for (const other of ['openrouter', 'meta', 'omniroute', 'freellmapi', 'gateway', 'future_provider_x']) {
        expect(memSvc.canShareWithProvider(other, 'currentQuestion')).toBe(false);
        expect(memSvc.canShareWithProvider(other, 'recentHistory')).toBe(false);
        expect(memSvc.canShareWithProvider(other, 'memoryExcerpts')).toBe(false);
        expect(memSvc.canShareWithProvider(other, 'screenImages')).toBe(false);
        expect(memSvc.canShareWithProvider(other, 'documents')).toBe(false);
        expect(memSvc.canShareWithProvider(other, 'creativeUploads')).toBe(false);
      }

      // Granting Meta creativeUploads ONLY does not grant memoryExcerpts to Meta or anything to OpenRouter
      memSvc.updateConsentSettings({
        providerPermissions: { meta: { creativeUploads: true, currentQuestion: true } },
      });
      expect(memSvc.canShareWithProvider('meta', 'creativeUploads')).toBe(true);
      expect(memSvc.canShareWithProvider('meta', 'memoryExcerpts')).toBe(false);
      expect(memSvc.canShareWithProvider('openrouter', 'currentQuestion')).toBe(false);

      // Private session overrides all providers cleanly to false
      memSvc.setPrivateSession(true);
      expect(memSvc.canShareWithProvider('gemini', 'memoryExcerpts')).toBe(false);
      expect(memSvc.canShareWithProvider('meta', 'creativeUploads')).toBe(false);
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Group H/I/O/R: operates Naina Cloud Gateway + Creative tools + Online-first relay cleanly without local Qwen', async () => {
    const ledger = new CloudLedger(':memory:');
    const token = ledger.enroll('online-win-laptop-1');
    const gatewayServer = createCloudBackend({
      ledger,
      apiKey: 'srv-secret-only',
      limits: { userDaily: 500, totalDaily: 1000 },
      textReservation: 50,
      fetchFn: async () => new Response('data: {"choices":[{"delta":{"content":"Gateway streamed reply."}}]}\n\ndata: [DONE]\n\n'),
    });
    gatewayServer.listen(0, '127.0.0.1');
    await once(gatewayServer, 'listening');
    const gwAddr = gatewayServer.address();
    if (!gwAddr || typeof gwAddr === 'string') throw new Error('GW bind failed');

    const gwClient = new CloudGatewayProvider({ baseUrl: `http://127.0.0.1:${gwAddr.port}`, token });
    const creativeMock = {
      getStatus: () => ({ id: 'muse_creative', enabled: true, configured: true, isolatedFromDesktopControl: true, isolatedFromMemory: true }),
      setEnabled: vi.fn(),
      createImage: vi.fn(async () => ({ ok: true, kind: 'image_generate', jobId: 'wall-77', status: 'queued', progress: 0, assets: [] })),
    };

    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      onlineFirst: true,
      enableAgent: false,
      cloudGatewayProvider: gwClient,
      museCreativeProvider: creativeMock,
      configuredChat: new ConfiguredChat({ allowDevelopment: false }),
      getEnvApiKey: () => '',
    });
    const { port } = await relay.start();
    const messages: Array<Record<string, unknown>> = [];
    let ws: WebSocket | null = null;

    try {
      const gwHealth = await gwClient.healthCheck();
      expect(gwHealth.ok).toBe(true);
      const usage = await gwClient.getUsage();
      expect(usage.ok).toBe(true);

      // Revoke device -> client is rejected cleanly with 401
      expect(ledger.revoke('online-win-laptop-1')).toBe(true);
      const gwAfterRevoke = await gwClient.healthCheck();
      expect(gwAfterRevoke.ok).toBe(false);

      // Re-enroll for live chat through relay without any local LLM
      const freshToken = ledger.enroll('online-win-laptop-1');
      gwClient.setToken(freshToken);

      ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
        headers: { Origin: `http://127.0.0.1:${port}`, 'x-naina-desktop-session': 'test-session' },
      });
      ws.on('message', (b) => messages.push(JSON.parse(b.toString())));
      await once(ws, 'open');
      ws.send(JSON.stringify({ type: 'setup', aiMode: 'automatic', aiProvider: 'gateway', permissionMode: 'smart', captionsEnabled: true }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.engine === 'gateway')).toBe(true));

      // Verify /api/health advertises onlineFirst and no local model requirement
      const hRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
        headers: { 'x-naina-desktop-session': 'test-session' },
      });
      expect(hRes.status).toBe(200);
      const hJson = (await hRes.json()) as { onlineFirst: boolean; localModelSupported: boolean };
      expect(hJson.onlineFirst).toBe(true);
      expect(hJson.localModelSupported).toBe(false);

      ws.send(JSON.stringify({ type: 'chat_text', requestId: 'gw-1', text: 'Hello via Cloud Gateway' }));
      await vi.waitFor(() => expect(messages.some((m) => m.requestId === 'gw-1' && m.speaker === 'naina' && m.final)).toBe(true));
      expect(messages.find((m) => m.requestId === 'gw-1' && m.speaker === 'naina' && m.final)?.text).toBe('Gateway streamed reply.');

      // Creative voice/text command emits creative_result cleanly
      ws.send(JSON.stringify({ type: 'chat_text', requestId: 'cre-1', text: 'Naina, ek wallpaper generate karo' }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'creative_result' && m.requestId === 'cre-1')).toBe(true));
      expect(creativeMock.createImage).toHaveBeenCalledTimes(1);

      // Blocked account-reset request on /api/creative/execute
      const badCreative = await fetch(`http://127.0.0.1:${port}/api/creative/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-naina-desktop-session': 'test-session' },
        body: JSON.stringify({ action: 'password_reset' }),
      });
      expect(badCreative.status).toBe(403);
    } finally {
      ws?.close();
      await relay.stop();
      gatewayServer.close();
      gatewayServer.closeAllConnections();
      ledger.db.close();
    }
  });
});
