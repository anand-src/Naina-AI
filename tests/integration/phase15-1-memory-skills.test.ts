// @vitest-environment node
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { ConversationService } from '../../server/conversations/ConversationService.mjs';
import { ConversationStore } from '../../server/conversations/ConversationStore.mjs';
import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../../server/memory/MemoryIntentClassifier.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { createRelayServer } from '../../server/relay.mjs';
import { SkillDispatcher } from '../../server/skills/index.mjs';

describe('Phase 15.1 Memory Continuity (Synthetic Profiles), Cancellation, and Public API Skills', () => {
  it('supports synthetic profile lifecycle across restart, provider switching, corrections, deletion, and private isolation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-p151-mem-'));
    const dbPath = path.join(tmpDir, 'memory.db');
    let store = new MemoryStore({ dbPath });
    expect(store.init().ok).toBe(true);
    let memSvc = new MemoryService({ store });
    memSvc.updateConsentSettings({ rememberEnabled: true, shareWithGemini: true });

    try {
      // Synthetic profile: Rohan Verma (never real owner details!)
      expect(classifyMemoryOrQuietUtterance('What is 12 plus 7? Reply with just the result.').intent).toBe(MEMORY_INTENTS.NONE);
      expect(classifyMemoryOrQuietUtterance('What is DNS? Explain briefly.').intent).toBe(MEMORY_INTENTS.NONE);
      const p1 = store.saveOrUpdate({ category: 'profile', normalizedKey: 'name', displayValue: 'Rohan Verma', source: 'voice' });
      const p2 = store.saveOrUpdate({ category: 'study', normalizedKey: 'course', displayValue: 'B.Sc Computer Science', source: 'voice' });
      const p3 = store.saveOrUpdate({ category: 'preferences', normalizedKey: 'preferred_language', displayValue: 'English', source: 'voice' });
      const p4 = store.saveOrUpdate({ category: 'projects', normalizedKey: 'active_project', displayValue: 'Naina Bench', source: 'voice' });
      expect(p1.ok && p2.ok && p3.ok && p4.ok).toBe(true);

      // Restart SQLite store cleanly and open new conversation
      store.close();
      store = new MemoryStore({ dbPath });
      expect(store.init().ok).toBe(true);
      memSvc = new MemoryService({ store });
      const convSvc = new ConversationService({ memoryService: memSvc });
      const convStore = new ConversationStore({ memoryStore: store });
      convSvc.startNewConversation({ title: 'Cross-Provider Continuity' });

      // Switch providers while reading from SAME authoritative MemoryService
      const seenPrompts: string[] = [];
      const openRouterMock = {
        hasCredentials: () => true,
        selectedModel: 'openrouter/free',
        freeOnly: true,
        getPublicStatus: () => ({ id: 'openrouter', configured: true, freeOnly: true, selectedModel: 'openrouter/free', status: 'ready' }),
        chat: vi.fn(async ({ messages }: { messages: Array<{ role: string; content: string }>; signal?: AbortSignal }) => {
          const sys = messages[0]?.content || '';
          seenPrompts.push(sys);
          return { text: 'Hello Rohan Verma!', toolCalls: [], usage: { total_tokens: 12 } };
        }),
      };

      const relay = createRelayServer({
        port: 0,
        desktopSessionToken: 'test-session',
        enableAgent: false,
        memoryService: memSvc,
        conversationService: convSvc,
        openRouterProvider: openRouterMock,
        getEnvApiKey: () => '',
      });
      const { port } = await relay.start();
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
        headers: { Origin: `http://127.0.0.1:${port}`, 'x-naina-desktop-session': 'test-session' },
      });
      const messages: Array<Record<string, unknown>> = [];
      ws.on('message', (b) => messages.push(JSON.parse(b.toString())));

      try {
        await once(ws, 'open');
        ws.send(JSON.stringify({ type: 'setup', aiMode: 'cloud', aiProvider: 'openrouter', permissionMode: 'smart', captionsEnabled: true }));
        await vi.waitFor(() => expect(messages.some((m) => m.type === 'setup_complete' && m.engine === 'openrouter')).toBe(true));

        // Authorize only this question. Gemini consent cannot grant OpenRouter memory access.
        memSvc.updateConsentSettings({providerPermissions:{openrouter:{currentQuestion:true}}});
        ws.send(JSON.stringify({ type: 'chat_text', requestId: 'mem-or-isolated', text: 'Give me a quick tip without OpenRouter memory consent.' }));
        await vi.waitFor(() => expect(messages.some((m) => m.requestId === 'mem-or-isolated' && m.speaker === 'naina' && m.final)).toBe(true));
        expect(seenPrompts[0]).not.toContain('Rohan Verma');
        expect(seenPrompts[0]).not.toContain('Naina Bench');

        // 2. Grant independent OpenRouter permission -> now OpenRouter receives bounded personalization
        memSvc.updateConsentSettings({
          providerPermissions: {
            openrouter: { currentQuestion: true, recentHistory: true, memoryExcerpts: true },
          },
        });
        ws.send(JSON.stringify({ type: 'chat_text', requestId: 'mem-or-1', text: 'Give me a quick tip for my active project.' }));
        await vi.waitFor(() => expect(messages.some((m) => m.requestId === 'mem-or-1' && m.speaker === 'naina' && m.final)).toBe(true));
        expect(seenPrompts[1]).toContain('Rohan Verma');
        expect(seenPrompts[1]).toContain('Naina Bench');

        // Correct memory -> reject outdated value -> delete memory -> verify deletion
        store.saveOrUpdate({ category: 'study', normalizedKey: 'course', displayValue: 'M.Sc Data Science', source: 'user' });
        const recallUpdated = (await memSvc.answerConversationQueryAsync('What is my course?')) as { items?: Array<{ displayValue: string }> };
        expect(recallUpdated.items?.[0]?.displayValue).toBe('M.Sc Data Science');
        expect(recallUpdated.items?.some((i) => i.displayValue === 'B.Sc Computer Science')).toBe(false);

        const delRes = store.deleteById(p4.item!.id);
        expect(delRes.ok).toBe(true);
        const recallDeleted = await memSvc.retrieveRelevantAsync('Naina Bench');
        expect(recallDeleted.items?.some((i: { id: string }) => i.id === p4.item!.id)).toBe(false);

        // Conversation switch / Private mode cancels pending output cleanly without stale leak!
        openRouterMock.chat.mockImplementationOnce(
          ({ signal }: { messages: Array<{ role: string; content: string }>; signal?: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
            })
        );
        const msgBeforeCancel = messages.length;
        ws.send(JSON.stringify({ type: 'chat_text', requestId: 'mem-cancel-1', text: 'Slow prompt' }));
        await vi.waitFor(() => expect(openRouterMock.chat).toHaveBeenCalledTimes(3));
        ws.send(JSON.stringify({ type: 'memory_private_session', enabled: true }));
        relay.notifyMemoryChanged('conversation_switched');
        await new Promise((r) => setTimeout(r, 80));
        expect(
          messages.slice(msgBeforeCancel).some((m) => m.type === 'caption' && m.speaker === 'naina' && m.requestId === 'mem-cancel-1' && m.text !== 'Reply stopped.')
        ).toBe(false);
        expect(convStore.listConversations().length).toBeGreaterThanOrEqual(1);
      } finally {
        ws.close();
        await relay.stop();
      }
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes reviewed Section 16 skills (Dictionary, Translation, Timezone offline, Holidays, News) safely', async () => {
    const mockFetch = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.dictionaryapi.dev/')) {
        return new Response(JSON.stringify([
          { word: 'ephemeral', sourceUrls: ['https://dictionaryapi.dev/'], meanings: [{ partOfSpeech: 'adjective', definitions: [{ definition: 'Lasting for a very short time.' }] }] },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.startsWith('https://api.mymemory.translated.net/')) {
        return new Response(JSON.stringify({ responseData: { translatedText: 'सुप्रभात <script>bad()</script>' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://date.nager.at/')) {
        return new Response(JSON.stringify([{ date: '2026-07-04', localName: 'Independence Day', name: 'Independence Day' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://en.wikipedia.org/api/rest_v1/feed/featured/')) {
        return new Response(JSON.stringify({ news: [{ story: '<b>Summit</b> opens in Geneva', links: [{ titles: { normalized: 'Summit' } }] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-p151-skills-'));
    try {
      const dispatcher = new SkillDispatcher({
        prefsPath: path.join(tmpDir, 'skills-prefs.json'),
        fetchFn: mockFetch as unknown as typeof fetch,
      } as ConstructorParameters<typeof SkillDispatcher>[0]);
      dispatcher.setPublicLookupsEnabled(true);

      // 1. Offline timezone works with zero network fetch
      const tz = (await dispatcher.handleQuery({ text: 'Tokyo mein abhi kya time hai' })) as Record<string, any>;
      expect(tz.ok && tz.skillId === 'timezone-convert').toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();

      // 2. Quoted/screen phrases must NOT fire lookups
      const quoted = await dispatcher.handleQuery({ text: 'Screen par "Meaning of ephemeral" likha hai' });
      expect(quoted.handled).toBe(false);

      // 3. Dictionary
      const dict = (await dispatcher.handleQuery({ text: 'Meaning of ephemeral' })) as Record<string, any>;
      expect(dict.ok && String(dict.summary).includes('short time')).toBe(true);

      // 4. Translation sanitizes untrusted script tags
      const tr = (await dispatcher.handleQuery({ text: 'Translate good morning to Hindi' })) as Record<string, any>;
      expect(tr.ok && !String(tr.summary).includes('<script>')).toBe(true);

      // 5. Public holidays
      const hol = (await dispatcher.handleQuery({ text: 'Upcoming holidays in US 2026' })) as Record<string, any>;
      expect(hol.ok && String(hol.summary).includes('Independence Day')).toBe(true);

      // 6. News headlines strips HTML safely
      const news = (await dispatcher.handleQuery({ text: 'Aaj ki news headlines batao' })) as Record<string, any>;
      expect(news.ok && String(news.summary).includes('Summit opens in Geneva') && !String(news.summary).includes('<b>')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
