import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../../server/memory/MemoryIntentClassifier.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { ObsidianVaultAdapter } from '../../server/memory/ObsidianVaultAdapter.mjs';
import { createRelayServer } from '../../server/relay.mjs';
import { SkillRouter } from '../../server/skills/SkillRouter.mjs';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { INTENT_CATEGORIES, UserIntentGate } from '../../server/tools/UserIntentGate.mjs';
import { LocalSpeechService, isLocalTtsSafeToSpeak } from '../../electron/localTts';
import { StateManager } from '../../src/StateManager';
import { LiveSession } from '../../src/LiveSession';

const tempDirs: string[] = [];
const openStores: MemoryStore[] = [];
const openRelays: Array<{ stop: () => Promise<void> }> = [];

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8'),
  };
}

function makeFakeSocket() {
  return {
    readyState: 1,
    sent: [] as string[],
    send(data: string) {
      this.sent.push(data);
    },
    close() {},
    onopen: null as (() => void) | null,
    onmessage: null as ((ev: { data: string }) => void) | null,
    onerror: null as (() => void) | null,
    onclose: null as ((ev: { code: number; reason: string }) => void) | null,
  };
}

function makeMockRelayDeps(trace: {
  contextUpdates: string[];
  realtimeTexts: string[];
  callbacks: any;
}) {
  return {
    getEnvApiKey: () => 'fake-test-key-not-real',
    connectGemini: async ({ callbacks }: any) => {
      trace.callbacks = callbacks;
      return {
        setupComplete: true,
        sendContextUpdate: (payload: any) => {
          const text = payload?.systemInstruction?.parts?.[0]?.text || '';
          trace.contextUpdates.push(text);
        },
        sendRealtimeInput: (input: any) => {
          if (typeof input?.text === 'string') {
            trace.realtimeTexts.push(input.text);
          }
        },
        sendToolResponse: () => {},
        close: () => {},
      };
    },
  };
}

async function openWsClient(port: number) {
  const { WebSocket } = await import('ws');
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    headers: { Origin: `http://127.0.0.1:${port}` },
  });
  const messages: any[] = [];
  ws.on('message', (raw) => {
    try {
      messages.push(JSON.parse(raw.toString()));
    } catch {
      // ignore
    }
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return { ws, messages };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

afterEach(async () => {
  while (openRelays.length > 0) {
    try {
      await openRelays.pop()!.stop();
    } catch {
      // ignore
    }
  }
  while (openStores.length > 0) {
    try {
      openStores.pop()!.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }
});

describe('Phase 12.8.2 — Classifier Boundaries, Grounded Recall, Conversation Reliability & Local TTS', () => {
  it('classifies Hindi/Hinglish recall, vault summary, topic reset, contextual follow-ups, and browser/app non-recall accurately', () => {
    expect(classifyMemoryOrQuietUtterance('Mera BCA kis saal complete hoga?').intent).toBe(
      MEMORY_INTENTS.MEMORY_RECALL_QUERY
    );
    expect(classifyMemoryOrQuietUtterance('एक क्वेश्चन है, मेरा बीसीए कब खत्म हो रहा है?').intent).toBe(
      MEMORY_INTENTS.MEMORY_RECALL_QUERY
    );
    expect(classifyMemoryOrQuietUtterance('Mera बि सी ए kab complete hoga?').intent).toBe(
      MEMORY_INTENTS.MEMORY_RECALL_QUERY
    );
    expect(classifyMemoryOrQuietUtterance('इसमें अभी क्या-क्या सेव है?').intent).toBe(
      MEMORY_INTENTS.MEMORY_VAULT_SUMMARY_QUERY
    );
    expect(classifyMemoryOrQuietUtterance('यह सब छोड़ो, मेरा WhatsApp ओपन करो अब।').intent).toBe(
      MEMORY_INTENTS.NONE
    );
    expect(classifyMemoryOrQuietUtterance('यह सब छोड़ो, मेरा WhatsApp ओपन करो अब।').topicReset).toBe(true);
    expect(classifyMemoryOrQuietUtterance('चलो Chrome में WhatsApp ओपन करो।').intent).toBe(
      MEMORY_INTENTS.NONE
    );
    expect(classifyMemoryOrQuietUtterance('Hello').intent).toBe(MEMORY_INTENTS.NONE);
    expect(classifyMemoryOrQuietUtterance('तुम बता सकते हो न?').intent).toBe(
      MEMORY_INTENTS.MEMORY_FOLLOWUP_CANDIDATE
    );
    expect(classifyMemoryOrQuietUtterance('मेरा नेट स्लो है।').intent).toBe(MEMORY_INTENTS.NONE);
    // SkillRouter preserves Windows / WhatsApp / tab commands untouched
    const sr = new SkillRouter();
    expect(sr.route('यह सब छोड़ो, मेरा WhatsApp ओपन करो अब।').matched).toBe(false);
    expect(sr.route('चलो Chrome में WhatsApp ओपन करो।').matched).toBe(false);
  });

  it('replays owner BCA save, vault status, vault summary, grounded end-year recall (2029 & 2031), follow-ups & reset', async () => {
    let clock = 1_798_200_000_000;
    const tmp = makeTempDir('naina-1282-');
    const vault = path.join(tmp, 'VaultRoot');
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    const dbPath = path.join(tmp, 'mem.db');
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage(), nowFn: () => clock });
    store.init();
    openStores.push(store);

    const ms = new MemoryService({
      store,
      nowFn: () => clock,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false, nowFn: () => clock }),
    });
    expect(ms.connectVault(vault, { confirmedDisclosure: true }).ok).toBe(true);
    ms.updateConsentSettings({ rememberEnabled: true, shareWithGemini: false });

    const saveRes = await ms.handleTypedMemoryCommand(
      'Naina, yaad rakho mera naam Fixture User hai aur mera BCA session 2026 se 2029 tak hai.'
    );
    expect(saveRes.ok).toBe(true);
    expect(saveRes.diskConfirmed).toBe(true);

    const statusRes = await ms.handleTypedMemoryCommand('Naina, meri memory kahan save hui hai?');
    expect(statusRes.ok).toBe(true);
    expect(statusRes.message).toContain('VaultRoot');
    expect(statusRes.message).not.toContain('C:\\');

    const summaryRes = ms.answerConversationQuery('इसमें अभी क्या-क्या सेव है?');
    expect(summaryRes.ok).toBe(true);
    expect(summaryRes.message).toMatch(/notes saved hain/i);
    expect(summaryRes.message).toContain('Studies');
    expect(summaryRes.message).not.toContain('Studies/');

    // Missing topic -> honest missing response (never hallucinates dates)
    const missingRes = ms.answerConversationQuery('Mera upcoming exam kab hai?') as Record<string, any>;
    expect(missingRes.status).toBe('no_results');
    expect(missingRes.message).toContain('nahi mili');

    // Follow-up without recent clear topic cleared after topic reset!
    ms.answerConversationQuery('यह सब छोड़ो');
    const staleFollowup = ms.answerConversationQuery('तुम बता सकते हो न?');
    expect(staleFollowup.kind).toBe('clarification');

    // Ask BCA question in Hindi -> activates bounded follow-up context -> 2029
    const hindiRes = ms.answerConversationQuery('एक क्वेश्चन है, मेरा बीसीए कब खत्म हो रहा है?');
    expect(hindiRes.message).toBe('Aapka BCA session 2029 mein khatam hoga.');
    const activeFollowup = ms.answerConversationQuery('तुम बता सकते हो न?');
    expect(activeFollowup.message).toBe('Aapka BCA session 2029 mein khatam hoga.');

    // Expiry resets follow-up context cleanly
    clock += 120_000;
    expect(ms.answerConversationQuery('तुम बता सकते हो न?').kind).toBe('clarification');

    // Second fixture ending in 2031 proves grounding is NOT hardcoded
    const tmp2 = makeTempDir('naina-1282-2-');
    const store2 = new MemoryStore({ dbPath: path.join(tmp2, 'm2.db'), safeStorage: createFakeSafeStorage() });
    store2.init();
    openStores.push(store2);
    const ms2 = new MemoryService({ store: store2 });
    ms2.updateConsentSettings({ rememberEnabled: true, shareWithGemini: false });
    await ms2.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'course',
      displayValue: 'MCA session 2027-2031',
    });
    expect(ms2.answerConversationQuery('Mera MCA kab complete hoga?').message).toBe(
      'Aapka MCA session 2031 mein khatam hoga.'
    );
  });

  it('enforces single-turn correlation, suppresses Gemini audio after local recall, allows intentional repeats, & handles retry/disconnect', async () => {
    const tmp = makeTempDir('naina-relay-1282-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'mem.db'), safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const ms = new MemoryService({ store });
    ms.updateConsentSettings({ rememberEnabled: true, shareWithGemini: false, localTtsEnabled: true });
    await ms.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'course',
      displayValue: 'BCA session 2026-2029',
    });

    const trace = { contextUpdates: [] as string[], realtimeTexts: [] as string[], callbacks: null as any };
    const relay = createRelayServer({
      port: 0,
      memoryService: ms,
      ...makeMockRelayDeps(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();
    const { ws, messages } = await openWsClient(port);

    const state = new StateManager();
    const spoken: string[] = [];
    const stoppedReasons: string[] = [];
    const fakeWs = makeFakeSocket();
    const fakeAudio = {
      prime: async () => {},
      enqueuePcm16: vi.fn(),
      interrupt: vi.fn(),
      dispose: async () => {},
      setOutputMuted: vi.fn(),
      readMouth: () => undefined,
    };
    const session = new LiveSession({
      stateManager: state,
      createStreamer: () => ({ start: async () => {}, stop: async () => {}, setMuted: () => {} } as any),
      createPlayer: () => fakeAudio as any,
      createScreenManager: () => ({ start: async () => false, stop: async () => {}, pause: async () => {}, resume: async () => {} } as any),
      transportFactory: () => fakeWs,
      chatTimeoutMs: 60,
      speakLocalText: async (text) => {
        spoken.push(text);
        return { ok: true, spoken: true, available: true, voiceName: 'MockLocal' };
      },
      stopLocalSpeech: async (reason = 'stop') => {
        stoppedReasons.push(reason);
        return true;
      },
    });

    const p = session.startConversation({ voice: 'Zephyr', language: 'auto', captionsEnabled: true } as any);
    await new Promise((r) => setTimeout(r, 10));
    fakeWs.onopen?.();
    fakeWs.onmessage?.({ data: JSON.stringify({ type: 'setup_complete', model: 'g-live' }) });
    fakeWs.onmessage?.({ data: JSON.stringify({ type: 'memory_state', state: ms.getPublicState() }) });
    await p;

    // 1. Optimistic + server echo reconciliation + duplicate delivery of reply -> 1 user bubble, 1 Naina bubble, 1 speech playback!
    expect(session.sendChatText('एक क्वेश्चन है, मेरा बीसीए कब खत्म हो रहा है?')).toBe(true);
    const req1 = JSON.parse(fakeWs.sent.at(-1) || '{}').requestId;
    const replyPayload = {
      type: 'caption',
      speaker: 'naina',
      text: 'Aapka BCA session 2029 mein khatam hoga.',
      final: true,
      requestId: req1,
      turnKey: `reply-${req1}`,
      kind: 'memory_recall',
      speakLocal: true,
      speakLang: 'hi',
    };
    fakeWs.onmessage?.({ data: JSON.stringify({ type: 'caption', speaker: 'user', text: 'एक क्वेश्चन है, मेरा बीसीए कब खत्म हो रहा है?', final: true, requestId: req1, turnKey: req1 }) });
    fakeWs.onmessage?.({ data: JSON.stringify(replyPayload) });
    fakeWs.onmessage?.({ data: JSON.stringify(replyPayload) }); // double delivery of same turn!
    fakeWs.onmessage?.({ data: JSON.stringify({ type: 'memory_recall_local', requestId: req1, turnKey: `reply-${req1}`, query: 'BCA', items: [{ id: '1', category: 'study', normalizedKey: 'course', displayValue: 'BCA 2026-2029', revision: 1 }], answerHint: { text: '2029', naturalText: 'Aapka BCA session 2029 mein khatam hoga.', sourceId: '1', sourceLabel: 'Studies/course.md', date: '2026-12-26' }, speakLocal: true }) });
    await waitFor(() => spoken.length === 1);
    expect(state.getState().captions.filter((c) => c.speaker === 'user')).toHaveLength(1);
    expect(state.getState().captions.filter((c) => c.speaker === 'naina')).toHaveLength(1);
    expect(spoken).toHaveLength(1);

    // 2. Input mic mute must NOT mute permitted local TTS output; outputMuted MUST silence it!
    session.setMuted(true);
    expect(session.sendChatText('Mera BCA kis saal complete hoga?')).toBe(true);
    const req2 = JSON.parse(fakeWs.sent.at(-1) || '{}').requestId;
    fakeWs.onmessage?.({
      data: JSON.stringify({
        type: 'caption',
        speaker: 'naina',
        text: 'Aapka BCA session 2029 mein khatam hoga.',
        final: true,
        requestId: req2,
        turnKey: `reply-${req2}`,
        kind: 'memory_recall',
        speakLocal: true,
      }),
    });
    await waitFor(() => spoken.length === 2);
    expect(state.getState().captions.filter((c) => c.speaker === 'user')).toHaveLength(2);
    expect(state.getState().captions.filter((c) => c.speaker === 'naina')).toHaveLength(2);

    session.setOutputMuted(true);
    expect(stoppedReasons).toContain('output_muted');
    expect(fakeAudio.setOutputMuted).toHaveBeenCalledWith(true);

    // 3. Timed-out/unanswered chat_text surfaces actionable retry bubble!
    expect(session.sendChatText('Hello Naina?')).toBe(true);
    await waitFor(() => state.getState().captions.some((c) => c.kind === 'error' && c.retryText === 'Hello Naina?'));

    // 4. Relay-level verification: voice memory recall with sharing OFF suppresses Gemini speculative audio & never leaks excerpts!
    ws.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Zephyr', captionsEnabled: true }));
    await waitFor(() => messages.some((m) => m.type === 'setup_complete'));
    const audioCountBefore = messages.filter((m) => m.type === 'audio').length;
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: { text: 'एक क्वेश्चन है, मेरा बीसीए कब खत्म हो रहा है?', finished: true },
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.from('speculative').toString('base64') } }],
        },
        outputTranscription: { text: 'I cannot tell your BCA year', finished: true },
        turnComplete: true,
      },
    });
    await waitFor(() => messages.some((m) => m.type === 'memory_recall_local'));
    expect(messages.filter((m) => m.type === 'audio').length).toBe(audioCountBefore);
    expect(messages.some((m) => m.type === 'caption' && /2029 mein khatam hoga/i.test(m.text))).toBe(true);
    expect(messages.some((m) => m.type === 'caption' && /cannot tell/i.test(m.text))).toBe(false);
    expect(trace.contextUpdates.join('\n')).not.toContain('2026');

    ws.close();
    await session.end();
  });

  it('handles LocalSpeechService available/unavailable/quiet/private safety rules with zero network fallback', async () => {
    const unavailableTts = new LocalSpeechService({ modeOverride: 'unavailable' });
    const stUnavail = await unavailableTts.getStatus();
    expect(stUnavail.available).toBe(false);
    const spUnavail = await unavailableTts.speak('Aapka BCA session 2029 mein khatam hoga.');
    expect(spUnavail.spoken).toBe(false);
    expect(spUnavail.available).toBe(false);

    const mockTts = new LocalSpeechService({ modeOverride: 'mock' });
    const stAvail = await mockTts.getStatus();
    expect(stAvail.available).toBe(true);
    expect(stAvail.hindiSupported).toBe(true);

    expect(isLocalTtsSafeToSpeak({ localTtsEnabled: false, text: 'Hi' })).toBe(false);
    expect(isLocalTtsSafeToSpeak({ localTtsEnabled: true, privateSession: true, text: 'Hi' })).toBe(false);
    expect(isLocalTtsSafeToSpeak({ localTtsEnabled: true, quietModeActive: true, text: 'Hi' })).toBe(false);
    expect(isLocalTtsSafeToSpeak({ localTtsEnabled: true, outputMuted: true, text: 'Hi' })).toBe(false);
    expect(isLocalTtsSafeToSpeak({ localTtsEnabled: true, text: 'C:\\Users\\secret\\file.md' })).toBe(false);
    expect(isLocalTtsSafeToSpeak({ localTtsEnabled: true, text: 'Aapka BCA session 2029 mein khatam hoga.' })).toBe(true);
  });
});

describe('Phase 12.9 — Node Intent Routing, Browser Launch, Tab Actions & Smart Mode Policies', () => {
  it('routes Hinglish/Hindi WhatsApp, Chrome Web WhatsApp, window minimize, tab commands, & negations without wrong popups', async () => {
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Online' }),
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        if (tool === 'list_installed_apps') {
          return {
            ok: true,
            apps: [
              { id: 'chrome', name: 'Google Chrome', kind: 'builtin', aliases: ['chrome', 'क्रोम'], installed: true, browserId: 'chrome' },
              { id: 'store_wa_beta', name: 'WhatsApp Beta', kind: 'store', aliases: ['whatsapp', 'whatsapp beta', 'व्हाट्सएप'], installed: true, edition: 'beta' },
            ],
          };
        }
        return { ok: true, status: 'ready', verified: true, tool, args };
      },
      on: () => {},
      off: () => {},
    } as any;

    const tm = new ToolManager({ agentBridge: fakeBridge });
    tm.setPcControlEnabled(true);
    tm.setPermissionMode('smart');
    await tm.refreshInstalledAppsCatalog(true);

    // 1. "यह सब छोड़ो, मेरा WhatsApp ओपन करो अब।" -> verified DIRECT open_app('whatsapp') with 0 popups
    const events1: any[] = [];
    tm.recordUserTranscript('यह सब छोड़ो, मेरा WhatsApp ओपन करो अब।', true);
    const res1 = await tm.handleFunctionCall(
      { id: 'c-wa-1', name: 'open_app', args: { app_name: 'whatsapp' } },
      (e: any) => events1.push(e)
    );
    expect(res1.response.output.ok).toBe(true);
    expect(events1.some((e) => e.type === 'tool_approval_request')).toBe(false);

    // 2. "चलो Chrome में WhatsApp ओपन करो।" -> open_website(url: web.whatsapp.com, browser: 'chrome') in Smart mode without extra popup!
    const events2: any[] = [];
    tm.recordUserTranscript('चलो Chrome में WhatsApp ओपन करो।', true);
    const res2 = await tm.handleFunctionCall(
      { id: 'c-ch-wa', name: 'open_website', args: { url: 'https://web.whatsapp.com/', browser: 'chrome' } },
      (e: any) => events2.push(e)
    );
    expect(res2.response.output.ok).toBe(true);
    expect(events2.some((e) => e.type === 'tool_approval_request')).toBe(false);

    // 3. "WhatsApp mat kholo" -> NEGATED, blocked without execution!
    const gate = new UserIntentGate();
    expect(gate.classifyUtterance('WhatsApp mat kholo').category).toBe(INTENT_CATEGORIES.NEGATED);

    // 4. "WhatsApp khula hai kya?" -> STATUS_QUERY!
    expect(gate.classifyUtterance('WhatsApp khula hai kya?').category).toBe(INTENT_CATEGORIES.STATUS_QUERY);

    // 5. "Chrome minimize karo", "दूसरा टैब खोलो", "दोनों को ओपन करो"
    const pMin = gate.planRoutineClauses('Chrome minimize karo');
    expect(pMin.actionableClauses[0]).toMatchObject({ tool: 'minimize_window', args: { app_name: 'chrome' } });
    const pTab = gate.planRoutineClauses('दूसरा टैब खोलो');
    expect(pTab.actionableClauses[0]).toMatchObject({ tool: 'browser_tab_action', args: { action: 'new_tab' } });
    const pBoth = gate.planRoutineClauses('दोनों को ओपन करो');
    expect(pBoth.actionableClauses[0]).toMatchObject({ tool: 'browser_tab_action', args: { action: 'clarify_both' } });

    // 6. PC OFF blocks cleanly; Ask ON still prompts once!
    tm.setPcControlEnabled(false);
    const resOff = await tm.handleFunctionCall(
      { id: 'c-off', name: 'open_app', args: { app_name: 'WhatsApp' } },
      () => {}
    );
    expect(resOff.response.output.status).toBe('pc_control_disabled');

    tm.setPcControlEnabled(true);
    tm.setPermissionMode('ask');
    tm.recordUserTranscript('Chrome kholo', true);
    const eventsAsk: any[] = [];
    const pAsk = tm.handleFunctionCall(
      { id: 'c-ask', name: 'open_app', args: { app_name: 'Chrome' } },
      (e: any) => eventsAsk.push(e)
    );
    await waitFor(() => eventsAsk.some((e) => e.type === 'tool_approval_request'));
    const req = eventsAsk.find((e) => e.type === 'tool_approval_request').request;
    tm.resolveApproval(req.callId, req.token, 'allow_once');
    const rAsk = await pAsk;
    expect(rAsk.response.output.ok).toBe(true);
  });
});
