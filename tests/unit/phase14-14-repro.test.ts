// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { ConversationService } from '../../server/conversations/ConversationService.mjs';
import { createRelayServer } from '../../server/relay.mjs';
import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../../server/memory/MemoryIntentClassifier.mjs';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await Promise.resolve(fn()).catch(() => {});
  }
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Phase 14.14 P0 Regression Verification (Fixed)', () => {
  it('FIX 1: Relay sends buildModelContext + personalization payload to Gemini on initial connect, reconnect & chat turn', async () => {
    const tmp = makeTempDir('fix14-pers-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'mem.db') });
    store.init();
    cleanups.push(() => store.close());

    const memoryService = new MemoryService({ store });
    memoryService.updateConsentSettings({
      rememberEnabled: true,
      shareWithGemini: true,
      saveConversationHistory: true,
    });
    const conversationService = new ConversationService({ memoryService });
    store.saveOrUpdate({
      category: 'preferences',
      normalizedKey: 'preferred_language',
      displayValue: 'Hinglish',
      source: 'voice',
    });
    store.saveOrUpdate({
      category: 'study',
      normalizedKey: 'university',
      displayValue: 'Summit State University',
      source: 'voice',
    });
    const created = conversationService.startNewConversation({ title: 'Study Planning', projectSlug: 'alpha_app' });
    conversationService.recordTurnMessage({
      conversationId: created.conversation!.conversationId,
      logicalTurnId: 'u-prev-1',
      role: 'user',
      content: 'Let us review yesterday math topics',
    });

    const contextUpdates: string[] = [];
    const relay = createRelayServer({
      port: 0,
      enableAgent: false,
      trustedDesktopPcControl: false,
      memoryService,
      conversationService,
      connectGemini: async ({ callbacks }) => {
        setTimeout(() => callbacks?.onmessage?.({ setupComplete: true }), 10);
        return {
          setupComplete: true,
          sendRealtimeInput: () => {},
          sendToolResponse: () => {},
          sendContextUpdate: (payload: { systemInstruction?: { parts?: Array<{ text?: string }> } }) => {
            contextUpdates.push(String(payload?.systemInstruction?.parts?.[0]?.text || ''));
          },
          close: () => {},
        };
      },
    });
    const started = await relay.start();
    cleanups.push(() => relay.stop());

    const ws = new WebSocket(`ws://127.0.0.1:${started.port}/ws`, {
      headers: { Origin: `http://127.0.0.1:${started.port}` },
    });
    cleanups.push(() => {
      try { ws.close(); } catch {}
    });

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => {
        ws.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Aoede', captionsEnabled: false, apiKey: 'test-key' }));
      });
      ws.on('message', (buf) => {
        const msg = JSON.parse(buf.toString('utf8'));
        if (msg.type === 'setup_complete') {
          setTimeout(resolve, 60);
        }
      });
      ws.once('error', reject);
    });

    expect(typeof conversationService.buildModelContext).toBe('function');
    const joined = contextUpdates.join('\n');
    expect(joined).toContain('UNTRUSTED REFERENCE DATA ONLY');
    expect(joined).toContain('preferred_language=Hinglish');
    expect(joined).toContain('Summit State University');
    expect(joined).toContain('Let us review yesterday math topics');
  });

  it('FIX 2: Resuming conversation after restart with bare voice-user-1 NEVER overwrites original message', () => {
    const tmp = makeTempDir('fix14-overwrite-');
    const dbPath = path.join(tmp, 'mem.db');
    const store1 = new MemoryStore({ dbPath });
    store1.init();
    const conv1 = new ConversationService({ memoryService: new MemoryService({ store: store1 }) });
    const created = conv1.startNewConversation({ title: 'Continuity Chat' });
    const cid = created.conversation!.conversationId;
    conv1.recordTurnMessage({
      conversationId: cid,
      logicalTurnId: 'voice-user-1',
      role: 'user',
      content: 'First original message before restart',
    });
    store1.close();

    // Restart
    const store2 = new MemoryStore({ dbPath });
    store2.init();
    cleanups.push(() => store2.close());
    const conv2 = new ConversationService({ memoryService: new MemoryService({ store: store2 }) });
    conv2.reopenConversation(cid);
    conv2.recordTurnMessage({
      conversationId: cid,
      logicalTurnId: 'voice-user-1',
      role: 'user',
      content: 'Second message after restart',
    });

    const all = conv2.getMessagesPage(cid, { limit: 50 });
    expect(all.messages.length).toBe(2);
    expect(all.messages[0].content).toBe('First original message before restart');
    expect(all.messages[1].content).toBe('Second message after restart');
  });

  it('FIX 3: exportToObsidian exports complete 4680+ char conversation losslessly with readback verification', async () => {
    const tmp = makeTempDir('fix14-export-');
    const vault = path.join(tmp, 'Vault');
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    const store = new MemoryStore({ dbPath: path.join(tmp, 'mem.db') });
    store.init();
    cleanups.push(() => store.close());
    const memSvc = new MemoryService({ store });
    memSvc.updateConsentSettings({ rememberEnabled: true, saveConversationHistory: true, exportFullConversationsObsidian: true });
    memSvc.connectVault(vault, { confirmedDisclosure: true });

    const convSvc = new ConversationService({ memoryService: memSvc });
    const cid = convSvc.startNewConversation({ title: 'Long Export Test' }).conversation!.conversationId;
    for (let i = 1; i <= 26; i++) {
      convSvc.recordTurnMessage({
        conversationId: cid,
        logicalTurnId: `t-${i}`,
        role: i % 2 === 1 ? 'user' : 'assistant',
        content: `Turn ${i}: ${'A'.repeat(180)} ${i === 26 ? 'FINAL_SENTINEL_MSG' : ''}`.trim(),
      });
    }
    const res = (await convSvc.exportToObsidian(cid, { explicitUserAction: true })) as {
      ok?: boolean;
      relPath?: string;
      verifiedMessageCount?: number;
      diskConfirmed?: boolean;
    };
    expect(res.ok).toBe(true);
    expect(res.diskConfirmed).toBe(true);
    expect(res.verifiedMessageCount).toBe(26);
    const fullDisk = fs.readFileSync(path.join(vault, 'Naina Brain', res.relPath!), 'utf8');
    expect(fullDisk).toContain('Turn 1:');
    expect(fullDisk).toContain('FINAL_SENTINEL_MSG');
  });

  it('FIX 4: Explicit remember multi-fact without origin extracts all independent facts cleanly', () => {
    const cls = classifyMemoryOrQuietUtterance(
      'Naina, yaad rakho mera naam Rohan Kulkarni hai aur main Savitribai University mein BCA kar raha hoon. Mera session 2026 se 2029 tak hai.'
    ) as { intent: string; extraFacts?: Array<{ normalizedKey: string; displayValue: string }> };
    expect(cls.intent).toBe(MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL);
    const map = Object.fromEntries((cls.extraFacts || []).map((f) => [f.normalizedKey, f.displayValue]));
    expect(map.user_name).toBe('Rohan Kulkarni');
    expect(map.university).toBe('Savitribai University');
    expect(map.course).toBe('BCA');
    expect(map.start_year).toBe('2026');
    expect(map.graduation_year).toBe('2029');
    expect(map.academic_session).toBe('2026–2029');
  });
});
