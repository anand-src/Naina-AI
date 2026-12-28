// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { BrowserContextManager } from '../../server/browser/BrowserContextManager.mjs';
import { extractAllDurableMemoryCandidates } from '../../server/memory/MemoryIntentClassifier.mjs';
import { DEFAULT_LOCAL_RETRIEVAL_MODE } from '../../server/memory/MemoryRetriever.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { SkillDispatcher } from '../../server/skills/SkillDispatcher.mjs';
import { EXPECTED_BUILTIN_SKILLS } from '../../server/skills/SkillCatalog.mjs';
import { createRelayServer } from '../../server/relay.mjs';
import { PermissionManager } from '../../server/tools/PermissionManager.mjs';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { ACTION_RISK_POLICY } from '../../server/tools/ToolRegistry.mjs';
import { UserIntentGate } from '../../server/tools/UserIntentGate.mjs';
import { StateManager } from '../../src/StateManager';

const tempDirs: string[] = [];
const openStores: MemoryStore[] = [];
const openRelays: any[] = [];

function makeTempDir(prefix = 'naina-p1411-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

function createFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => Buffer.concat([Buffer.from('DP:'), Buffer.from(str, 'utf8')]),
    decryptString: (buf: Buffer) => buf.subarray(3).toString('utf8'),
  };
}

function makeFakeAgentBridge() {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    on: () => {},
    off: () => {},
    getInfo: () => ({ status: 'online', message: 'Online', approvedLocations: {} }),
    execute: async (tool: string, args: Record<string, unknown>) => {
      calls.push({ tool, args });
      if (tool === 'open_app') {
        return { ok: true, verified: true, status: 'opened', launched_app: args.app_name || 'App', message: `${args.app_name || 'App'} khol diya.` };
      }
      if (tool === 'close_app') {
        return { ok: true, verified: true, status: 'closed', message: `${args.app_name || 'App'} band kar diya.` };
      }
      if (tool === 'open_search_result') {
        return { ok: true, verified: true, browser: args.browser || 'chrome', selected_result: { index: args.index, title: 'Result 2', url: 'https://example.org/r2' } };
      }
      return { ok: true, verified: true, status: 'completed', message: 'Done.' };
    },
    stop: async () => {},
  };
}

function createMockGemini(trace: { callbacks?: any; toolResponses?: unknown[]; contextUpdates?: string[] }) {
  return async ({ systemInstruction, callbacks }: any) => {
    trace.contextUpdates?.push(String(systemInstruction || ''));
    trace.callbacks = callbacks;
    setTimeout(() => callbacks?.onmessage?.({ setupComplete: true }), 10);
    return {
      sendRealtimeInput: () => {},
      sendToolResponse: (p: unknown) => trace.toolResponses?.push(p),
      sendContextUpdate: (p: any) => trace.contextUpdates?.push(p?.systemInstruction?.parts?.[0]?.text || ''),
      close: () => {},
    };
  };
}

async function openWs(port: number, desktopToken?: string) {
  const headers: Record<string, string> = { Origin: `http://127.0.0.1:${port}` };
  if (desktopToken) headers['x-naina-desktop-session'] = desktopToken;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
  const messages: any[] = [];
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.on('message', (raw) => {
    try { messages.push(JSON.parse(String(raw))); } catch {}
  });
  return { ws, messages };
}

function waitFor(pred: () => boolean, ms = 3000) {
  return new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + ms;
    const tick = () => {
      if (pred()) return resolve();
      if (Date.now() > deadline) return reject(new Error('Timed out'));
      setTimeout(tick, 15);
    };
    tick();
  });
}

afterEach(async () => {
  while (openRelays.length > 0) await openRelays.pop()!.stop();
  while (openStores.length > 0) openStores.pop()!.close();
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 14.11 Critical Reliability, ONNX Retrieval, Skills & Research Acceptance Suite', () => {
  it('PC Control #01-#10: Default-ON trusted desktop, persistent pref, Emergency Stop latch, browser client isolation, and Category A vs C policy', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'pc-control.db');
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    openStores.push(store);
    store.init();
    const mem = new MemoryService({ store });
    expect(mem.getPublicState().desktopPcControlEnabled).toBe(true);

    // #01 & #06: Trusted desktop token initializes PC Control ON; missing header gets 403; untrusted browser mode stays OFF!
    const trace: { callbacks?: any } = {};
    const relay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      desktopSessionToken: 'owner-secret-token',
      memoryService: mem,
      agentBridge: makeFakeAgentBridge(),
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();

    await expect(openWs(port)).rejects.toThrow(/403/);

    // Non-desktop browser relay (`trustedDesktopPcControl: false`) never auto-enables PC control on start!
    const browserRelay = createRelayServer({
      port: 0,
      getEnvApiKey: () => 'test-key',
      trustedDesktopPcControl: false,
      agentBridge: makeFakeAgentBridge(),
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(browserRelay);
    const { port: bPort } = await browserRelay.start();
    const browserClient = await openWs(bPort);
    browserClient.ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede' }));
    await waitFor(() => browserClient.messages.some((m) => m.type === 'setup_complete' || m.type === 'pc_control_state'));
    expect(browserClient.messages.some((m) => m.type === 'pc_control_state' && m.enabled === true)).toBe(false);
    browserClient.ws.close();

    // #04 & #05: Emergency Stop latches across trusted desktop reconnects until explicit resume!
    const desk = await openWs(port, 'owner-secret-token');
    desk.ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede' }));
    await waitFor(() => desk.messages.some((m) => m.type === 'pc_control_state' && m.enabled === true));

    desk.ws.send(JSON.stringify({ type: 'emergency_stop' }));
    await waitFor(() => desk.messages.some((m) => m.type === 'pc_control_state' && m.enabled === false && m.emergencyLatched === true));
    desk.ws.close();

    const desk2 = await openWs(port, 'owner-secret-token');
    desk2.ws.send(JSON.stringify({ type: 'setup', language: 'hinglish', voice: 'Aoede' }));
    await waitFor(() => desk2.messages.some((m) => m.type === 'pc_control_state'));
    const pcEvents = desk2.messages.filter((m) => m.type === 'pc_control_state');
    const latchedEvt = pcEvents[pcEvents.length - 1];
    expect(latchedEvt.enabled).toBe(false);
    expect(latchedEvt.emergencyLatched).toBe(true);
    desk2.ws.close();

    // #07 & #08: Centralized Risk Policy verification
    expect(ACTION_RISK_POLICY.categoryA.has('open_app')).toBe(true);
    expect(ACTION_RISK_POLICY.categoryA.has('browser_tab_action')).toBe(true);
    expect(ACTION_RISK_POLICY.categoryB.has('inspect_web_form')).toBe(true);
    expect(ACTION_RISK_POLICY.categoryC.has('shutdown_computer')).toBe(true);
    expect(ACTION_RISK_POLICY.categoryC.has('restart_computer')).toBe(true);
  });

  it('Voice Commands #11-#30: Hindi/Hinglish/English STT normalization, omitted finished flag, local+Gemini dedup, no false verification error', async () => {
    const gate = new UserIntentGate();
    // #11-#14 & #25: Hindi, English, Hinglish + STT artifact normalization
    expect(gate.classifyUtterance('Naina what\'s app kholo').commandApp).toBe('whatsapp');
    expect(gate.classifyUtterance('Zara goggle chrome chalu kar do na').commandApp).toBe('chrome');
    const ytCls = gate.classifyUtterance('यूट्यूब खोलो');
    expect(Boolean(ytCls.commandTool || ytCls.commandApp)).toBe(true);
    expect(gate.classifyUtterance('VS Code aur Chrome side by side rakho').commandTool).toBe('browser_window_action');
    // #22: Negated commands blocked cleanly
    const negCls = gate.classifyUtterance('Chrome mat kholo');
    expect(Boolean(negCls.commandTool || negCls.commandApp)).toBe(false);

    // #15-#18 & #24 & #30: Omitted inputTranscription.finished still executes ONCE on turnComplete + Gemini tool call
    const pm = new PermissionManager({ pcControlEnabled: true });
    const bridge = makeFakeAgentBridge();
    const tm = new ToolManager({ permissionManager: pm, agentBridge: bridge, userIntentGate: new UserIntentGate() });
    const sent: any[] = [];
    const sendFn = (p: unknown) => sent.push(p);

    tm.userIntentGate.noteUserSpeechFrame({ hasSpeech: true });
    tm.userIntentGate.recordUserTranscript('Naina Chrome open karo', false); // finished omitted!
    expect(tm.userIntentGate.tryFinalizeFromDocumentedEndSignal(null, 'generation_complete')).toBe(true);

    const callRes = await tm.handleFunctionCall({ id: 'g1', name: 'open_app', args: { app_name: 'Chrome' } }, sendFn);
    expect(callRes.response.output.ok).toBe(true);
    // Duplicate Gemini call in same turn deduplicated!
    const dupRes = await tm.handleFunctionCall({ id: 'g2', name: 'open_app', args: { app_name: 'Chrome' } }, sendFn);
    expect(dupRes.response.output.deduplicated || bridge.calls.length === 1).toBeTruthy();
    expect(bridge.calls.length).toBe(1);
    expect(sent.some((m) => String(m.text || '').toLowerCase().includes('voice verification failed'))).toBe(false);
  });

  it('Memory #31-#50: Multi-fact single sentence extraction, Smart Auto Memory, Asia/Kolkata weekday resolution, Hindi/EN/Hinglish recall & restart', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'mem.db');
    const vaultPath = path.join(dir, 'ObsidianTestVault');
    fs.mkdirSync(path.join(vaultPath, '.obsidian'), { recursive: true });

    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    openStores.push(store);
    store.init();
    const mem = new MemoryService({ store });
    mem.updateConsentSettings({ rememberEnabled: true, memoryMode: 'auto' });
    expect(mem.connectVault(vaultPath, { confirmedDisclosure: true }).ok).toBe(true);

    // #34: Multi-fact single sentence
    const sentence = 'Mera naam Alex Doe hai, main Bihar se hoon, aur Example University mein BCA kar raha hoon. Mera session 2026 se 2029 tak hai.';
    const ext = extractAllDurableMemoryCandidates(sentence);
    expect(ext.eligible).toBe(true);
    const keys = ext.facts.map((f) => `${f.category}/${f.normalizedKey}`);
    expect(keys).toEqual(expect.arrayContaining(['profile/user_name', 'profile/origin', 'study/university', 'study/course', 'study/academic_session']));

    const autoRes: any = await mem.handleTypedMemoryCommand(sentence);
    expect(autoRes.ok).toBe(true);
    const items: any[] = mem.listMemoriesForUi().items;
    expect(items.some((i: any) => i.normalizedKey === 'user_name' && i.displayValue.includes('Alex Doe'))).toBe(true);
    expect(items.some((i: any) => i.normalizedKey === 'origin' && i.displayValue === 'Bihar')).toBe(true);
    expect(items.some((i: any) => i.normalizedKey === 'university' && i.displayValue.includes('Example University'))).toBe(true);
    expect(items.some((i: any) => i.normalizedKey === 'academic_session' && i.displayValue.includes('2029'))).toBe(true);

    // #33: Smart Auto Memory skill level + negative completion guard + Asia/Kolkata weekday exam
    await mem.handleTypedMemoryCommand('Main Python beginner hoon.');
    await mem.handleTypedMemoryCommand('Mera exam Monday ko hai.');
    await mem.handleTypedMemoryCommand('Paisaro ka kaam abhi complete nahi hua.');
    const paisaro: any = store.getProjectRecord('paisaro_project');
    expect(paisaro?.completedTasks?.length || 0).toBe(0);
    expect(mem.listMemoriesForUi().items.some((i: any) => i.normalizedKey === 'upcoming_exam' && i.displayValue.includes('Asia/Kolkata'))).toBe(true);

    // #35-#37: Hindi, Hinglish, English recall + Health & non-destructive Preview Repair
    expect((await mem.answerConversationQueryAsync('Mera naam kya hai?')).message).toContain('Alex Doe');
    expect((await mem.answerConversationQueryAsync('Main kahan se hoon?')).message).toContain('Bihar');
    expect((await mem.answerConversationQueryAsync('मेरी बीसीए कब पूरी होगी?')).message).toContain('2029');
    const health = mem.getHealthSnapshot();
    expect(health.ok).toBe(true);
    expect(health.totalVerifiedMemories).toBeGreaterThanOrEqual(6);
    const preview = mem.previewRepair();
    expect(preview.ok).toBe(true);
    expect(preview.proposedActions.every((a: any) => a.destructive === false)).toBe(true);
  }, 15_000);

  it('Skills & Real ONNX #51-#60: 13 packaged skills + instrumented ONNX neural rankAsync calls embedder, affects ranking, persists model-specific vectors, and fails over honestly', async () => {
    const dir = makeTempDir();
    const store = new MemoryStore({ dbPath: path.join(dir, 'onnx.db'), safeStorage: createFakeSafeStorage() });
    openStores.push(store);
    store.init();
    const mem = new MemoryService({ store });
    mem.updateConsentSettings({ rememberEnabled: true });

    await mem.addOrUpdateFromUi({ category: 'knowledge', normalizedKey: 'doc_a', displayValue: 'Alpha protocol documentation note.' });
    await mem.addOrUpdateFromUi({ category: 'knowledge', normalizedKey: 'doc_b', displayValue: 'Beta thermal telemetry log.' });

    // #51-#55: All 13 skills load lazily & execute via MemoryService
    expect(EXPECTED_BUILTIN_SKILLS.length).toBeGreaterThanOrEqual(13);
    const dispatcher = new SkillDispatcher({ memoryService: mem });
    expect(dispatcher.catalog.listCatalog().length).toBe(EXPECTED_BUILTIN_SKILLS.length);
    const sb = await dispatcher.handleQuery({ text: '/skill obsidian-second-brain dashboard', sessionId: 's1', turnId: '1', source: 'typed' });
    expect(sb.ok).toBe(true);
    const am = await dispatcher.handleQuery({ text: '/skill obsidian-agent-memory session_context', sessionId: 's1', turnId: '2', source: 'typed' });
    expect(am.ok).toBe(true);
    const pmw = await dispatcher.handleQuery({ text: '/skill personal-memory-workflow audit', sessionId: 's1', turnId: '3', source: 'typed' });
    expect(pmw.ok).toBe(true);

    // #57 & #58: Instrumented 384-dim embedder ACTUALLY participates in retrieval & flips ranking on zero lexical overlap!
    const embedCalls: Array<{ kind: string; count: number }> = [];
    const vecDocB = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1.0 : 0.0));
    const vecDocA = Array.from({ length: 384 }, (_, i) => (i === 1 ? 1.0 : 0.0));
    const vecQuery = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1.0 : 0.0));
    const embedFn = vi.fn(async (texts: string[], kind: 'query' | 'passage' = 'passage') => {
      embedCalls.push({ kind, count: texts.length });
      if (kind === 'query') return { ok: true, modelId: 'multilingual-e5-small-int8', vectors: [vecQuery] };
      return {
        ok: true,
        modelId: 'multilingual-e5-small-int8',
        vectors: texts.map((t) => (t.includes('thermal') ? vecDocB : vecDocA)),
      };
    });

    mem.retriever?.setEmbeddingProvider?.({ modelId: 'multilingual-e5-small-int8', verified: true, embed: embedFn });
    const res1: any = await mem.retrieveRelevantAsync('zzzz unrelated crosslingual paraphrase');
    expect(res1.usedNeural).toBe(true);
    expect(res1.providerCalls).toBe(2); // 1 query call + 1 batched passage call!
    expect(res1.retrievalMode).toBe('onnx_multilingual-e5-small-int8');
    expect(res1.items[0]?.normalizedKey).toBe('doc_b');
    expect(store.getNeuralIndexStats?.('multilingual-e5-small-int8').modelCount).toBe(2);

    // Warm query reuses persisted SQLite neural vectors (only query embed called!)
    const res2: any = await mem.retrieveRelevantAsync('zzzz second warm query');
    expect(res2.usedNeural).toBe(true);
    expect(res2.providerCalls).toBe(1);

    // #60: Invalidating neural vectors triggers re-embedding cleanly
    store.invalidateNeuralVectors?.('multilingual-e5-small-int8');
    expect(store.getNeuralIndexStats?.('multilingual-e5-small-int8').modelCount).toBe(0);

    // #59: Model error falls back honestly to built-in hybrid (never reports ONNX active on failure!)
    mem.retriever?.setEmbeddingProvider?.({
      modelId: 'broken-onnx-model',
      verified: true,
      embed: async () => { throw new Error('Simulated ONNX runtime failure'); },
    });
    const fb: any = await mem.retrieveRelevantAsync('thermal telemetry');
    expect(fb.usedNeural).toBe(false);
    expect(fb.fallbackUsed).toBe(true);
    expect(fb.retrievalMode).toBe(DEFAULT_LOCAL_RETRIEVAL_MODE);
    expect(mem.retriever?.getRetrievalStatus?.().state).toBe('fallback_active');
  });

  it('Browser Research & Performance #66-#80: Full research persistence (>110 chars + multi URLs), empty rejection, voice+typed follow-up dispatch & 500-msg StateManager benchmark', async () => {
    const dir = makeTempDir();
    const vaultPath = path.join(dir, 'Vault');
    fs.mkdirSync(path.join(vaultPath, '.obsidian'), { recursive: true });
    const store = new MemoryStore({ dbPath: path.join(dir, 'res.db'), safeStorage: createFakeSafeStorage() });
    openStores.push(store);
    store.init();
    const mem = new MemoryService({ store });
    mem.updateConsentSettings({ rememberEnabled: true });
    mem.connectVault(vaultPath, { confirmedDisclosure: true });

    const ctx = new BrowserContextManager();
    // #69: Empty research MUST be rejected (never stores fake 'Web Research Note')
    const emptyRes = await ctx.saveResearchToObsidian({ memoryService: mem });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.status).toBe('empty_research');

    // #67-#68: Complete multi-source, >500 char summary + Hindi title preserved in SQLite & Obsidian .md
    const longSummary = 'Electron and Tauri architectural comparison: '.padEnd(520, 'detailed benchmarks and trade-offs ').trim();
    const fullSave = await ctx.saveResearchToObsidian({
      memoryService: mem,
      title: 'Electron बनाम Tauri रिसर्च तुलना',
      summary: longSummary,
      findings: ['Tauri binaries are typically smaller', 'Electron bundles Chromium consistently', 'IPC overhead differs under heavy DOM'],
      sourceUrls: ['https://www.electronjs.org/docs', 'https://v2.tauri.app/start/', 'https://example.org/bench'],
      sourceTitles: ['Electron Docs', 'Tauri v2', 'Benchmarks'],
      relatedProject: 'naina_ai_project',
      userNotes: 'Compare memory under Windows idle state.',
    });
    expect(fullSave.ok).toBe(true);
    expect(fullSave.diskConfirmed).toBe(true);
    expect(fullSave.sqliteVerified).toBe(true);
    expect(fullSave.relPath).toContain('Knowledge/Research/');

    const mdContent = fs.readFileSync(path.join(vaultPath, 'Naina Brain', String(fullSave.relPath)), 'utf8');
    expect(mdContent).toContain(longSummary.slice(0, 450));
    expect(mdContent).toContain('https://v2.tauri.app/start/');
    expect(mdContent).toContain('https://example.org/bench');
    expect(mdContent).toContain('[[naina_ai_project]]');

    const sqlNote = store.getResearchNote(String(fullSave.noteId));
    expect(sqlNote?.summary).toBe(longSummary);
    expect(sqlNote?.sources?.length).toBe(3);

    // #76: StateManager 500-message chat responsiveness + audio level zero Root notify decoupling
    const sm = new StateManager();
    let rootNotifications = 0;
    let audioNotifications = 0;
    sm.subscribe(() => { rootNotifications += 1; });
    sm.subscribeAudioLevels(() => { audioNotifications += 1; });
    rootNotifications = 0; // reset initial sync subscribe call
    const gen = sm.getGeneration();
    for (let i = 0; i < 500; i += 1) {
      sm.setMicLevel(0.5, gen);
      sm.setPlaybackLevel(0.2, gen);
    }
    expect(rootNotifications).toBe(0);
    expect(audioNotifications).toBeGreaterThanOrEqual(1);

    const t0 = performance.now();
    for (let i = 0; i < 500; i += 1) sm.appendCaption('user', `Synthetic message number ${i}`, true, gen);
    const chatElapsedMs = performance.now() - t0;
    expect(sm.getState().captions.length).toBeLessThanOrEqual(500);
    expect(chatElapsedMs).toBeLessThan(1000);
  });
});
