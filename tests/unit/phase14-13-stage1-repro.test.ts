import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StateManager } from '../../src/StateManager';
import {
  classifyMemoryOrQuietUtterance,
  extractAllDurableMemoryCandidates,
  MEMORY_INTENTS,
} from '../../server/memory/MemoryIntentClassifier.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { ConversationService } from '../../server/conversations/ConversationService.mjs';

const tempDirs: string[] = [];
const openStores: MemoryStore[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const s of openStores.splice(0)) {
    try {
      s.close();
    } catch {
      // ignore
    }
  }
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Phase 14.13 Stage 1 — Verified Regression Fixes (Synthetics Only)', () => {
  it('Fix 1 & 2: Complete finalized messages persist permanently in SQLite even while UI window stays bounded', () => {
    const tmp = makeTempDir('fix-conv-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'mem.db') });
    openStores.push(store);
    store.init();
    const svc = new MemoryService({ store });
    const convSvc = new ConversationService({ memoryService: svc });
    const sm = new StateManager();

    for (let i = 1; i <= 120; i++) {
      convSvc.recordTurnMessage({
        logicalTurnId: `turn-${i}`,
        requestId: `req-${i}`,
        sourceEventId: `ev-${i}`,
        role: i % 2 === 1 ? 'user' : 'assistant',
        content: `Persistent Message #${i}`,
      });
      sm.appendCaption(i % 2 === 1 ? 'user' : 'naina', `Persistent Message #${i}`, true, undefined, {
        requestId: `req-${i}`,
        turnKey: `turn-${i}`,
      });
    }

    const restored = convSvc.resumeLastActive({ recentLimit: 200 });
    expect(restored.ok).toBe(true);
    expect(restored.messages.length).toBe(120);
    expect(restored.messages[0].content).toBe('Persistent Message #1');
    expect(restored.messages[119].content).toBe('Persistent Message #120');
    expect(sm.getState().captions.length).toBeLessThanOrEqual(200);
  });

  it('Fix 3: "Main kahan se hoon?" recalls origin and "Meri university ka naam kya hai?" never misranks to user_name', () => {
    const originCls = classifyMemoryOrQuietUtterance('Main kahan se hoon?');
    expect(originCls.intent).toBe(MEMORY_INTENTS.MEMORY_RECALL_QUERY);

    const tmp = makeTempDir('fix-uni-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'mem.db') });
    openStores.push(store);
    store.init();
    const svc = new MemoryService({ store });
    svc.updateConsentSettings({ rememberEnabled: true });
    store.saveOrUpdate({
      category: 'profile',
      normalizedKey: 'user_name',
      displayValue: 'Rohan Verma',
      source: 'voice',
    });
    store.saveOrUpdate({
      category: 'profile',
      normalizedKey: 'origin',
      displayValue: 'Bhopal, Madhya Pradesh',
      source: 'voice',
    });
    store.saveOrUpdate({
      category: 'study',
      normalizedKey: 'university',
      displayValue: 'Rajasthan Technical University',
      source: 'voice',
    });
    store.saveOrUpdate({
      category: 'study',
      normalizedKey: 'course',
      displayValue: 'BCA',
      source: 'voice',
    });

    const uniRes = svc.answerConversationQuery('Meri university ka naam kya hai?');
    expect(uniRes.answerHint?.naturalText).toContain('Rajasthan Technical University');
    expect(uniRes.answerHint?.naturalText).not.toContain('Rohan Verma');

    const originRes = svc.answerConversationQuery('Main kahan se hoon?');
    expect(originRes.answerHint?.naturalText).toContain('Bhopal');
  });

  it('Fix 4: Multi-fact education sentence extracts independent name, university, course, start_year, graduation_year in Hindi & English', () => {
    const hiExt = extractAllDurableMemoryCandidates(
      'Mera naam Priya Mehta hai aur main Jaipur National University mein BCA kar raha hoon. Mera session 2026 se 2029 tak hai.'
    );
    const hiKeys = hiExt.facts.map((f) => f.normalizedKey);
    expect(hiKeys).toEqual(
      expect.arrayContaining(['user_name', 'university', 'course', 'start_year', 'graduation_year'])
    );
    expect(hiExt.facts.find((f) => f.normalizedKey === 'graduation_year')?.displayValue).toBe('2029');

    const enExt = extractAllDurableMemoryCandidates(
      'My name is Kabir Sen and I am studying BTech at Pune Institute. My session is from 2025 to 2029.'
    );
    const enKeys = enExt.facts.map((f) => f.normalizedKey);
    expect(enKeys).toEqual(
      expect.arrayContaining(['user_name', 'university', 'course', 'start_year', 'graduation_year'])
    );
    expect(enExt.facts.find((f) => f.normalizedKey === 'graduation_year')?.displayValue).toBe('2029');
  });

  it('Fix 5: "Mujhe Hinglish mein jawab pasand hain." updates preferences/preferred_language instead of generic personal_note', () => {
    const cls = classifyMemoryOrQuietUtterance('Mujhe Hinglish mein jawab pasand hain.');
    expect(cls.category).toBe('preferences');
    expect(cls.normalizedKey).toBe('preferred_language');
    expect(cls.displayValue).toBe('Hinglish');
  });

  it('Fix 6: Diagnostic / connection_test entries are excluded from ordinary project & status memory recall', () => {
    const tmp = makeTempDir('fix-diag-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'mem.db') });
    openStores.push(store);
    store.init();
    const svc = new MemoryService({ store });
    svc.updateConsentSettings({ rememberEnabled: true });
    store.saveOrUpdate({
      category: 'preferences',
      normalizedKey: 'connection_test',
      displayValue: 'Naina Brain connection test verified.',
      source: 'test',
    });
    store.saveOrUpdate({
      category: 'projects',
      normalizedKey: 'naina_ai_status',
      displayValue: 'Naina AI — persistent conversation history & MCP integrated',
      source: 'voice',
    });
    const res = svc.retrieveRelevant('Naina AI mein kya updates hue hain?');
    expect(res.items.some((i: { normalizedKey?: string }) => i.normalizedKey === 'connection_test')).toBe(false);
    expect(res.items.some((i: { normalizedKey?: string }) => i.normalizedKey === 'naina_ai_status')).toBe(true);
  });

  it('Fix 7: StateManager deduplicates consecutive identical finalized captions and same-requestId turns', () => {
    const sm = new StateManager();
    sm.appendCaption('user', 'Chrome open karo', true, undefined, { requestId: 'req-dup', turnKey: 'req-dup' });
    sm.appendCaption('user', 'Chrome open karo', true, undefined, { requestId: 'req-dup', turnKey: 'req-dup' });
    sm.appendCaption('naina', 'Chrome khol diya.', true, undefined, { requestId: 'req-dup', turnKey: 'reply-req-dup' });
    sm.appendCaption('naina', 'Chrome khol diya.', true, undefined, { requestId: 'req-dup', turnKey: 'reply-req-dup' });
    expect(sm.getState().captions.length).toBe(2);
  });
});
