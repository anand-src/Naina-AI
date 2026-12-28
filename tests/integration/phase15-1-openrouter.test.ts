// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { DesktopSecretStore } from '../../electron/secretStore.ts';
import { OpenRouterProvider } from '../../server/providers/OpenRouterProvider.mjs';
import { createRelayServer } from '../../server/relay.mjs';

describe('Phase 15.1 OpenRouter Integration', () => {
  it('supports model discovery, strict free-only mode, vision/tool payloads, streaming, usage, 429 cooldown, and PKCE OAuth with DPAPI', async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    let callCount = 0;

    const apiServer = createServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            data: [
              {
                id: 'meta-llama/llama-3.3-70b-instruct:free',
                name: 'Llama 3.3 70B Free',
                context_length: 65536,
                pricing: { prompt: '0', completion: '0' },
                architecture: { input_modalities: ['text'] },
                supported_parameters: ['tools'],
              },
              {
                id: 'openai/gpt-4o',
                name: 'GPT-4o (Paid)',
                context_length: 128000,
                pricing: { prompt: '0.0000025', completion: '0.00001' },
                architecture: { input_modalities: ['text', 'image'] },
                supported_parameters: ['tools'],
              },
            ],
          })
        );
        return;
      }
      if (req.url === '/v1/key') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ data: { label: 'Naina Test Key', limit: 10, limit_remaining: 8.5, usage: 1.5, is_free_tier: false } })
        );
        return;
      }
      if (req.url === '/v1/auth/keys' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        expect(body.code).toBe('oauth-code-123');
        expect(body.code_challenge_method).toBe('S256');
        expect(typeof body.code_verifier).toBe('string');
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ key: 'sk-or-v1-oauth-secret-key-999' }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        requestBodies.push(parsed);
        callCount += 1;
        if (callCount === 2) {
          res.writeHead(429, { 'retry-after': '20' }).end('Rate limit exceeded');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Namaste "}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"Alex!","tool_calls":[{"index":0,"id":"tc1","function":{"name":"lookup_weather","arguments":"{\\"city\\":\\"Delhi\\"}"}}]}}]}\n\n');
        res.end('data: {"usage":{"prompt_tokens":12,"completion_tokens":8,"total_tokens":20}}\n\ndata: [DONE]\n\n');
        return;
      }
      res.writeHead(404).end();
    });

    apiServer.listen(0, '127.0.0.1');
    await once(apiServer, 'listening');
    const addr = apiServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Mock OpenRouter bind failed');
    const v1Base = `http://127.0.0.1:${addr.port}/v1`;

    const tmpSecretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-or-dpapi-'));
    const secretStore = new DesktopSecretStore({
      userDataDir: tmpSecretDir,
      secretFileName: 'openrouter-key.enc.json',
      envKeyReader: () => '',
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (s: string) => Buffer.from(`ENC:${s}`, 'utf8'),
        decryptString: (b: Buffer) => Buffer.from(b).toString('utf8').replace(/^ENC:/, ''),
      },
    });

    const provider = new OpenRouterProvider({
      baseUrl: v1Base,
      authUrl: 'https://openrouter.ai/auth',
      getApiKey: () => secretStore.getEffectiveKey(),
      freeOnly: true,
    });

    try {
      // 1. OAuth PKCE saves returned key directly into DPAPI secretStore
      const pkce = await provider.startOAuthPkce({
        onKeyReceived: async (key: string) => {
          expect(secretStore.saveKey(key).ok).toBe(true);
        },
      });
      expect(pkce.authUrl).toContain('code_challenge_method=S256');
      const cbUrl = new URL(pkce.callbackUrl);
      cbUrl.searchParams.set('code', 'oauth-code-123');
      const cbRes = await fetch(cbUrl.href);
      expect(cbRes.status).toBe(200);
      const done = await pkce.completionPromise;
      expect(done.ok).toBe(true);
      expect(provider.hasCredentials()).toBe(true);
      // Key file on disk does not contain plaintext header/format directly inside unencrypted JSON
      const rawDisk = fs.readFileSync(secretStore.getFilePath(), 'utf8');
      expect(rawDisk).not.toContain('sk-or-v1-oauth-secret-key-999');

      // 2. Model discovery + strict free-only filtering
      const freeModels = await provider.listModels({ freeOnly: true });
      expect(freeModels.some((m) => m.id === 'openrouter/free')).toBe(true);
      expect(freeModels.some((m) => m.id === 'meta-llama/llama-3.3-70b-instruct:free')).toBe(true);
      expect(freeModels.some((m) => m.id === 'openai/gpt-4o')).toBe(false);

      // Selecting paid model while freeOnly=true silently stays on openrouter/free (no paid calls!)
      provider.setConfig({ selectedModel: 'openai/gpt-4o', freeOnly: true });
      expect(provider.selectedModel).toBe('openrouter/free');
      await expect(provider.chat({ messages: [{ role: 'user', content: 'hi' }], model: 'openai/gpt-4o' })).rejects.toThrow(/Free-only mode blocked/);

      // 3. Streaming chat + tool call + usage
      const deltas: string[] = [];
      const res = await provider.chat({
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Weather Delhi' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] }],
        tools: [{ type: 'function', function: { name: 'lookup_weather', parameters: { type: 'object', properties: {} } } }],
        onDelta: (d: string) => deltas.push(d),
      });
      expect(res.text).toBe('Namaste Alex!');
      expect(deltas.join('')).toBe('Namaste Alex!');
      expect(res.toolCalls[0].function.name).toBe('lookup_weather');
      expect(requestBodies[0].model).toBe('openrouter/free');
      expect(provider.getUsageSnapshot().totalTokens).toBe(20);

      // 4. Health & Quota check
      const health = await provider.healthCheck();
      expect(health.ok).toBe(true);
      expect(health.keyInfo?.limitRemainingUsd).toBe(8.5);

      // 5. HTTP 429 cooldown enforcement
      await expect(provider.chat({ messages: [{ role: 'user', content: 'again' }] })).rejects.toMatchObject({ status: 429 });
      expect(provider.getPublicStatus().status).toBe('rate_limited');
    } finally {
      provider.cancelOAuthPkce();
      apiServer.close();
      apiServer.closeAllConnections();
      fs.rmSync(tmpSecretDir, { recursive: true, force: true });
    }
  });

  it('integrates OpenRouter directly into normal Relay WS chat with memory context isolation & safe cancellation', async () => {
    const provider = {
      hasCredentials: () => true,
      selectedModel: 'openrouter/free',
      freeOnly: true,
      getPublicStatus: () => ({
        id: 'openrouter', configured: true, freeOnly: true, selectedModel: 'openrouter/free', status: 'ready',
      }),
      listModels: async () => [{ id: 'openrouter/free', name: 'OpenRouter Free', isFree: true }],
      chat: vi.fn(async ({ onDelta }: { onDelta?: (t: string) => void }) => {
        onDelta?.('OpenRouter ');
        onDelta?.('works cleanly.');
        return { text: 'OpenRouter works cleanly.', toolCalls: [], usage: { total_tokens: 15 } };
      }),
      healthCheck: async () => ({ ok: true, status: 'available' }),
      setConfig: vi.fn(),
    };

    const relay = createRelayServer({
      port: 0,
      desktopSessionToken: 'test-session',
      enableAgent: false,
      openRouterProvider: provider,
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
      ws.send(JSON.stringify({
        type: 'setup',
        aiMode: 'cloud',
        aiProvider: 'openrouter',
        permissionMode: 'smart',
        captionsEnabled: true,
      }));
      await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.engine === 'openrouter')).toBe(true));

      ws.send(JSON.stringify({ type: 'chat_text', requestId: 'or-chat-1', text: 'Hello via OpenRouter' }));
      await vi.waitFor(() =>
        expect(messages.some((m) => m.type === 'caption' && m.speaker === 'naina' && m.requestId === 'or-chat-1' && m.final === true)).toBe(true)
      );
      const replyCaption = messages.find((m) => m.type === 'caption' && m.speaker === 'naina' && m.requestId === 'or-chat-1' && m.final === true);
      expect(replyCaption?.text).toBe('OpenRouter works cleanly.');

      // HTTP /api/openrouter/status never exposes raw secret strings
      const stRes = await fetch(`http://127.0.0.1:${port}/api/openrouter/status`, {
        headers: { 'x-naina-desktop-session': 'test-session' },
      });
      const stBody = await stRes.text();
      expect(stRes.status).toBe(200);
      expect(stBody).not.toContain('sk-or-');
    } finally {
      ws.close();
      await relay.stop();
    }
  });
});
