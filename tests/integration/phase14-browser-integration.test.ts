// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserContextManager } from '../../server/browser/BrowserContextManager.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { UserIntentGate } from '../../server/tools/UserIntentGate.mjs';

describe('Phase 14 Acceptance Tests (Node): Browser Routing, Smart Permissions, Context & Obsidian Research', () => {
  const tempDirs: string[] = [];
  const openStores: MemoryStore[] = [];

  afterEach(() => {
    while (openStores.length > 0) {
      const s = openStores.pop()!;
      try { s.close(); } catch {}
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('routes Hindi/Hinglish/English browser, website, YouTube, search, page & split-screen commands accurately', () => {
    const gate = new UserIntentGate();

    const cases: Array<[string, string, Record<string, unknown>]> = [
      ['Chrome mein WhatsApp kholo', 'open_website', { browser: 'chrome', url: 'https://web.whatsapp.com/' }],
      ['Edge mein YouTube kholo', 'open_website', { browser: 'edge', url: 'https://www.youtube.com/' }],
      ['Python seekhne ke liye W3Schools kholo', 'open_website', { url: 'https://www.w3schools.com/' }],
      ['Previous tab par jao', 'browser_tab_action', { action: 'prev_tab' }],
      ['Galti se band hua tab wapas kholo', 'browser_tab_action', { action: 'reopen_closed_tab' }],
      ['Is page ko refresh karo', 'browser_page_action', { action: 'refresh' }],
      ['Neeche scroll karo', 'browser_page_action', { action: 'scroll_down' }],
      ['Page ke last mein jao', 'browser_page_action', { action: 'scroll_bottom' }],
      ['Chrome aur VS Code side by side rakho', 'browser_window_action', { action: 'side_by_side', browser: 'chrome', other_app: 'vscode' }],
      ['Dono tabs ek saath dikhao', 'browser_tab_action', { action: 'clarify_both' }],
      ['YouTube par C programming Hindi tutorial chalao', 'youtube_control', { action: 'search', query: 'C programming Hindi tutorial' }],
      ['Doosra video play karo', 'youtube_control', { action: 'select_result', index: 2 }],
      ['Video 10 second aage karo', 'youtube_control', { action: 'seek_forward', seconds: 10 }],
      ['Video ko 1.5x speed par chalao', 'youtube_control', { action: 'set_speed', speed: 1.5 }],
      ['Captions on karo', 'youtube_control', { action: 'captions_on' }],
      ['Python ka beginner course Hindi mein search karo', 'web_search', { category: 'educational' }],
      ['Is article ko Hindi mein samjhao', 'understand_webpage', { language: 'hi' }],
      ['Is form mein kya-kya bharna hai?', 'inspect_web_form', {}],
    ];

    for (const [utterance, expectedTool, expectedArgs] of cases) {
      const cls = gate.classifyUtterance(utterance);
      expect(cls.commandTool, `Failed utterance: ${utterance}`).toBe(expectedTool);
      expect(cls.commandArgs, `Failed args for: ${utterance}`).toMatchObject(expectedArgs);
    }
  });

  it('enforces PC Control OFF, Emergency Stop, and duplicate tool execution protection on Phase 14 tools', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      on: () => {},
      off: () => {},
      getInfo: () => ({ status: 'online', message: 'Online', approvedLocations: {} }),
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        return { ok: true, verified: true, status: 'completed' };
      },
    };
    const tm = new ToolManager({ agentBridge: fakeBridge as never });
    const events: any[] = [];

    // 1. PC Control disabled -> blocked cleanly
    tm.recordUserTranscript('Is page ko refresh karo', true);
    const offRes = await tm.handleFunctionCall(
      { id: 'c-off', name: 'browser_page_action', args: { action: 'refresh' } },
      (e: any) => events.push(e)
    );
    expect(offRes.response.output.status).toBe('pc_control_disabled');
    expect(executed.length).toBe(0);

    // 2. Smart mode ON -> direct execution without popup & duplicate prevented
    tm.setPcControlEnabled(true);
    tm.setPermissionMode('smart');
    tm.recordUserTranscript('Is page ko refresh karo', true);
    const onRes = await tm.handleFunctionCall(
      { id: 'c-on-1', name: 'browser_page_action', args: { action: 'refresh' } },
      (e: any) => events.push(e)
    );
    expect(onRes.response.output.ok).toBe(true);
    expect(events.some((e) => e.type === 'tool_approval_request')).toBe(false);
    expect(executed.length).toBe(1);

    // Duplicate call in same turn reused cleanly without re-executing
    const dupRes = await tm.handleFunctionCall(
      { id: 'c-on-2', name: 'browser_page_action', args: { action: 'refresh' } },
      (e: any) => events.push(e)
    );
    expect(dupRes.response.output.duplicate).toBe(true);
    expect(executed.length).toBe(1);

    // 3. Emergency stop disables PC control immediately
    tm.triggerEmergencyStop();
    expect(tm.isPcControlEnabled()).toBe(false);
  });

  it('maintains Conversational Browser Context, invalidates stale tabs/topics, and saves/recalls web research in Obsidian after restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naina-p14-obs-'));
    tempDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, 'mem.db');
    const vaultPath = path.join(tmpDir, 'TestVault');
    fs.mkdirSync(path.join(vaultPath, '.obsidian'), { recursive: true });

    const store1 = new MemoryStore({ dbPath });
    openStores.push(store1);
    expect(store1.init().ok).toBe(true);
    const mem1 = new MemoryService({ store: store1 });
    mem1.updateConsentSettings({ rememberEnabled: true });
    const conn = mem1.connectVault(vaultPath, { confirmedDisclosure: true });
    expect(conn.ok).toBe(true);

    const ctx = new BrowserContextManager();
    ctx.recordToolResult('web_search', { query: 'Python projects' }, {
      ok: true,
      browser: 'chrome',
      query: 'Python projects',
      results: [
        { index: 1, title: 'Project One', url: 'https://example.org/one' },
        { index: 2, title: 'Python Expense Tracker', url: 'https://example.org/two' },
      ],
    });

    // Follow-up #1: "Doosra result kholo"
    const f1 = ctx.resolveFollowUp('Doosra result kholo');
    expect(f1).toMatchObject({
      kind: 'tool',
      tool: 'open_search_result',
      args: { index: 2, browser: 'chrome' },
    });

    ctx.recordToolResult('open_search_result', { index: 2 }, {
      ok: true,
      selected_result: { index: 2, title: 'Python Expense Tracker', url: 'https://example.org/two' },
    });

    // Follow-up #2: "Isko Hindi mein explain karo"
    const f2 = ctx.resolveFollowUp('Isko Hindi mein explain karo');
    expect(f2).toMatchObject({
      kind: 'tool',
      tool: 'understand_webpage',
      args: { url: 'https://example.org/two', language: 'hi' },
    });

    ctx.recordToolResult('understand_webpage', { url: 'https://example.org/two' }, {
      ok: true,
      title: 'Python Expense Tracker',
      url: 'https://example.org/two',
      summary: 'Beginner Python CLI expense tracker using JSON storage.',
      answer_points: ['Uses argparse and JSON'],
      dates_found: [],
    });

    // Follow-up #3: "Ab previous tab par jao"
    const f3 = ctx.resolveFollowUp('Ab previous tab par jao');
    expect(f3).toMatchObject({
      kind: 'tool',
      tool: 'browser_tab_action',
      args: { action: 'prev_tab', browser: 'chrome' },
    });

    // Save web research to Obsidian + SQLite readback
    const saved = await ctx.saveResearchToObsidian({
      memoryService: mem1,
      title: 'Python Expense Tracker Research',
      summary: 'Beginner Python CLI expense tracker.',
      findings: ['Uses argparse and JSON'],
      sourceUrls: ['https://example.org/two'],
      topicFolder: 'Knowledge',
    });
    expect(saved.ok).toBe(true);
    expect(saved.diskConfirmed).toBe(true);
    expect(saved.relPath).toContain('Knowledge/');
    expect(fs.existsSync(path.join(vaultPath, 'Naina Brain', String(saved.relPath)))).toBe(true);

    // Private session blocks saving & clears context
    mem1.setPrivateSession(true);
    const privSave = await ctx.saveResearchToObsidian({ memoryService: mem1, title: 'Secret' });
    expect(privSave.ok).toBe(false);
    expect(privSave.status).toBe('private_session');

    // Topic reset invalidates stale context
    ctx.invalidate('topic_reset');
    expect(ctx.resolveFollowUp('Doosra result kholo')).toBeNull();
    store1.close();

    // Restart: new MemoryStore + MemoryService recalls saved research cleanly
    const store2 = new MemoryStore({ dbPath });
    openStores.push(store2);
    expect(store2.init().ok).toBe(true);
    const mem2 = new MemoryService({ store: store2 });
    const recall = mem2.answerConversationQuery('Python Expense Tracker research mein kya tha?');
    expect(recall.items.length).toBeGreaterThanOrEqual(1);
    expect(recall.items[0].displayValue).toContain('Python Expense Tracker');
    store2.close();
  });
});
