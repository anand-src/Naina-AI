// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../../server/memory/MemoryIntentClassifier.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { MANAGED_ROOT_NAME, ObsidianVaultAdapter } from '../../server/memory/ObsidianVaultAdapter.mjs';
import { createRelayServer } from '../../server/relay.mjs';

const tempDirs: string[] = [];
const openStores: MemoryStore[] = [];
const openRelays: any[] = [];

function sha256File(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function makeTempDir(prefix = 'naina-p1281-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * Creates a two-root nested vault fixture matching the post-v0.1.16 observation:
 * Both parent and child contain `.obsidian/app.json`, parent has an unrelated `.txt`,
 * child already has `Naina Brain/Home.md` and an empty `Preferences/` folder.
 */
function makeNestedTwoVaultFixture() {
  const base = makeTempDir('naina-nested-');
  const parentVault = path.join(base, 'Study Workspace');
  const childVault = path.join(parentVault, 'Sub Vault');

  const parentObs = path.join(parentVault, '.obsidian');
  const childObs = path.join(childVault, '.obsidian');
  fs.mkdirSync(parentObs, { recursive: true });
  fs.mkdirSync(childObs, { recursive: true });

  const parentAppJson = path.join(parentObs, 'app.json');
  const childAppJson = path.join(childObs, 'app.json');
  fs.writeFileSync(parentAppJson, JSON.stringify({ theme: 'obsidian', root: 'parent' }), 'utf8');
  fs.writeFileSync(childAppJson, JSON.stringify({ theme: 'obsidian', root: 'child' }), 'utf8');

  const parentTxt = path.join(parentVault, 'Unrelated_Notes.txt');
  fs.writeFileSync(parentTxt, 'Existing synthetic workspace note.\n', 'utf8');

  const childBrain = path.join(childVault, MANAGED_ROOT_NAME);
  fs.mkdirSync(path.join(childBrain, 'Preferences'), { recursive: true });
  const childHome = path.join(childBrain, 'Home.md');
  fs.writeFileSync(childHome, '# Naina Brain\n', 'utf8');

  return {
    base,
    parentVault,
    childVault,
    parentObs,
    childObs,
    parentAppJson,
    childAppJson,
    parentTxt,
    childHome,
    hashes: {
      parentApp: sha256File(parentAppJson),
      childApp: sha256File(childAppJson),
      parentTxt: sha256File(parentTxt),
      childHome: sha256File(childHome),
    },
  };
}

function createFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => {
      const masked = Buffer.from(Buffer.from(String(str), 'utf8').map((b) => b ^ 0x61));
      return Buffer.concat([Buffer.from('DPAPI1281:'), masked]);
    },
    decryptString: (buf: Buffer) => {
      const hdr = Buffer.from('DPAPI1281:');
      if (!buf.subarray(0, hdr.length).equals(hdr)) throw new Error('Bad mock DPAPI header');
      return Buffer.from(buf.subarray(hdr.length).map((b) => b ^ 0x61)).toString('utf8');
    },
  };
}

function createStubAgentBridge() {
  const executedCalls: Array<{ cmd: string; args: unknown }> = [];
  return {
    executedCalls,
    start: async () => {},
    stop: async () => {},
    getInfo: () => ({ status: 'online', message: 'Stub agent ready', approvedLocations: {} }),
    on: () => {},
    off: () => {},
    execute: async (cmd: string, args: unknown) => {
      executedCalls.push({ cmd, args });
      return { ok: true, executed: true };
    },
  };
}

function createMockGemini(trace: {
  contextUpdates: string[];
  toolResponses: unknown[];
  realtimeTexts: string[];
  callbacks?: any;
}) {
  return async ({ systemInstruction, callbacks }: any) => {
    if (typeof systemInstruction === 'string') trace.contextUpdates.push(systemInstruction);
    trace.callbacks = callbacks;
    setTimeout(() => callbacks?.onmessage?.({ setupComplete: true }), 10);
    return {
      sendRealtimeInput: (p: any) => {
        if (typeof p?.text === 'string') trace.realtimeTexts.push(p.text);
      },
      sendToolResponse: (p: unknown) => trace.toolResponses.push(p),
      sendContextUpdate: (p: any) => {
        const txt = p?.systemInstruction?.parts?.[0]?.text || '';
        trace.contextUpdates.push(txt);
      },
      close: () => {},
    };
  };
}

async function openWs(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    headers: { Origin: `http://127.0.0.1:${port}` },
  });
  const messages: any[] = [];
  ws.on('message', (data) => {
    messages.push(JSON.parse(String(data)));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ type: 'setup', apiKey: 'fake-key-1281', captionsEnabled: true }));
  await waitFor(() => messages.some((m) => m.type === 'setup_complete'));
  return { ws, messages };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('waitFor timed out');
}

afterEach(async () => {
  while (openRelays.length > 0) {
    await openRelays.pop().stop();
  }
  while (openStores.length > 0) {
    openStores.pop()!.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignore transient lock
    }
  }
});

describe('Phase 12.8.1 — Voice-to-Vault Routing, Nested Vault Switch & Tool Firewall', () => {
  it('classifies follow-up missing file verification, typo vault export, and rejects standalone confirmations', () => {
    const saveCls = classifyMemoryOrQuietUtterance(
      'Naina, yaad rakho mera naam Aarav Verma hai aur mera BCA session 2026 se 2029 tak hai.'
    );
    expect(saveCls.intent).toBe(MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL);
    expect(saveCls.category).toBe('study');
    expect(saveCls.normalizedKey).toBe('course');

    const missingCls = classifyMemoryOrQuietUtterance('but my file not showing saved memoty');
    expect(missingCls.intent).toBe(MEMORY_INTENTS.MEMORY_VERIFY_LAST_SAVE);

    const typoExportCls = classifyMemoryOrQuietUtterance(
      'mujhe obsidian valut me save karna hai connected file laocation par'
    );
    expect(typoExportCls.intent).toBe(MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT);

    const directExportCls = classifyMemoryOrQuietUtterance('Ise Obsidian mein save karo');
    expect(directExportCls.intent).toBe(MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT);

    expect(classifyMemoryOrQuietUtterance('haa').intent).toBe(MEMORY_INTENTS.NONE);
    expect(classifyMemoryOrQuietUtterance('ab try karo').intent).toBe(MEMORY_INTENTS.NONE);
    expect(classifyMemoryOrQuietUtterance('Ise ऑक्सीजन mein save karo').intent).toBe(MEMORY_INTENTS.NONE);
  });

  it('blocks hallucinated create_file tool before final on a memory turn while saving to Obsidian with PC Control OFF or ON', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const fixture = makeNestedTwoVaultFixture();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    service.updateConsentSettings({ rememberEnabled: true });
    expect(service.connectVault(fixture.parentVault, { confirmedDisclosure: true }).ok).toBe(true);

    const stubAgent = createStubAgentBridge();
    const trace = {
      contextUpdates: [] as string[],
      toolResponses: [] as unknown[],
      realtimeTexts: [] as string[],
      callbacks: null as any,
    };
    const relay = createRelayServer({
      port: 0,
      memoryService: service,
      agentBridge: stubAgent,
      getEnvApiKey: () => 'fake-key-1281',
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();
    const { ws, messages } = await openWs(port);

    // Enable PC Control to prove generic create_file is STILL blocked on a memory turn!
    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await waitFor(() => messages.some((m) => m.type === 'pc_control_state' && m.enabled === true));

    // Partial transcript arrives with omitted/false finished
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'Naina, yaad rakho mera naam Aarav Verma hai',
          finished: false,
        },
      },
    });
    // Gemini immediately hallucinates `create_file` BEFORE final transcript!
    trace.callbacks.onmessage({
      toolCall: {
        functionCalls: [
          {
            id: 'fc-bad-txt-1',
            name: 'create_file',
            args: {
              directory: 'Desktop',
              filename: 'Aarav_Verma_Details.txt',
              content: 'BCA 2026-2029',
            },
          },
        ],
      },
    });
    await waitFor(() => trace.toolResponses.length >= 1);

    // Zero approval popups, zero agentBridge create_file execution!
    expect(messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(stubAgent.executedCalls.some((c) => c.cmd === 'create_file')).toBe(false);

    // Second chunk arrives with explicit finished: true + turnComplete
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: ' aur mera BCA session 2026 se 2029 tak hai.',
          finished: true,
        },
        turnComplete: true,
      },
    });

    await waitFor(() => messages.some((m) => m.type === 'memory_proposal_result'));
    const resMsg = messages.find((m) => m.type === 'memory_proposal_result');
    expect(resMsg.ok).toBe(true);
    expect(resMsg.diskConfirmed).toBe(true);
    expect(resMsg.relPath).toMatch(/^(?:Personal|Studies)\/[a-z0-9-]+-[a-z0-9]+\.md$/);

    // Notes written ONLY inside parentVault/Naina Brain, childVault untouched!
    const parentStudyPath = path.join(fixture.parentVault, MANAGED_ROOT_NAME, resMsg.relPath);
    expect(fs.existsSync(parentStudyPath)).toBe(true);
    expect(fs.existsSync(path.join(fixture.childVault, MANAGED_ROOT_NAME, 'Studies'))).toBe(false);

    // Sentinels & unrelated txt untouched
    expect(sha256File(fixture.parentTxt)).toBe(fixture.hashes.parentTxt);
    expect(sha256File(fixture.parentAppJson)).toBe(fixture.hashes.parentApp);
    expect(sha256File(fixture.childAppJson)).toBe(fixture.hashes.childApp);
    expect(sha256File(fixture.childHome)).toBe(fixture.hashes.childHome);

    // Follow-up: "but my file not showing saved memoty" re-checks real SQLite & disk!
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'but my file not showing saved memoty',
          finished: true,
        },
        turnComplete: true,
      },
    });
    await waitFor(() => messages.some((m) => m.type === 'memory_status'));
    const verifyMsg = messages.find((m) => m.type === 'memory_status');
    expect(verifyMsg.message).toMatch(/Naina Brain\/(?:Personal|Studies)\/[a-z0-9-]+\.md/i);

    // Live Chat typed route (`chat_text`) uses same MemoryService without forwarding to Gemini!
    const beforeGeminiCount = trace.realtimeTexts.length;
    ws.send(JSON.stringify({ type: 'chat_text', text: 'Yaad rakho mera project milestone Friday hai' }));
    await waitFor(() => messages.filter((m) => m.type === 'memory_proposal_result').length >= 2);
    expect(trace.realtimeTexts.length).toBe(beforeGeminiCount);

    ws.close();
  });

  it('switches cleanly from nested child vault to parent vault without copying or replaying stale test notes', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const fixture = makeNestedTwoVaultFixture();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    service.updateConsentSettings({ rememberEnabled: true });

    // Start connected to child vault + save a connection test note + mark it externally missing!
    expect(service.connectVault(fixture.childVault, { confirmedDisclosure: true }).ok).toBe(true);
    const testSave = await service.saveTestNote();
    expect(testSave.ok).toBe(true);
    const testRel = (testSave.item as any).relPath;
    fs.unlinkSync(path.join(fixture.childVault, MANAGED_ROOT_NAME, testRel));
    await service.syncNow();
    expect(service.listMemoriesForUi().items[0].syncState).toBe('missing_external');

    // Enqueue a stale op on child too
    store.enqueueSyncOp({
      nainaId: 'stale-child-op',
      memoryId: null,
      opType: 'upsert',
      payloadObj: { category: 'preferences', normalizedKey: 'stale', displayValue: 'stale' } as any,
      epoch: service.getEpoch(),
    });
    expect(service.getPublicState().pendingSyncCount).toBe(1);

    // Explicit switch to parent vault -> clears stale child links/queues, preserves SQLite memories, zero copy!
    const switched = service.connectVault(fixture.parentVault, { confirmedDisclosure: true });
    expect(switched.ok).toBe(true);
    expect(service.getPublicState().vaultLabel).toBe('Study Workspace');
    expect(service.getPublicState().pendingSyncCount).toBe(0);
    expect(service.getPublicState().mirroredCount).toBe(0);
    expect(fs.existsSync(path.join(fixture.parentVault, MANAGED_ROOT_NAME))).toBe(false);

    // Connection test note must NOT become target for "Ise Obsidian mein save karo"!
    const exp = await service.exportRecentOrSelectedToVault();
    expect(exp.ok).toBe(false);
    expect(exp.code).not.toBe('vault_disconnected');

    // Save genuine student study note under parent vault and verify restart recall of 2029!
    const stu = await service.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'course',
      displayValue: 'mera naam Aarav Verma hai aur mera BCA session 2026 se 2029 tak hai',
    });
    expect(stu.ok).toBe(true);
    expect(stu.diskConfirmed).toBe(true);
    expect((stu.item as any).relPath).toMatch(/^Studies\//);

    // Verify Parent Brain file & Home.md, zero study file in Child Brain, and Child's missing test note NOT resurrected!
    expect(fs.existsSync(path.join(fixture.parentVault, MANAGED_ROOT_NAME, (stu.item as any).relPath))).toBe(true);
    expect(fs.existsSync(path.join(fixture.parentVault, MANAGED_ROOT_NAME, 'Home.md'))).toBe(true);
    expect(fs.existsSync(path.join(fixture.childVault, MANAGED_ROOT_NAME, testRel))).toBe(false);
    expect(fs.existsSync(path.join(fixture.childVault, MANAGED_ROOT_NAME, 'Studies'))).toBe(false);

    // Restart recall
    store.close();
    openStores.pop();
    const store2 = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store2.init();
    openStores.push(store2);
    const service2 = new MemoryService({
      store: store2,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    expect(service2.getPublicState().vaultLabel).toBe('Study Workspace');
    const recall = service2.retrieveRelevant('mera BCA session kab khatam hoga?');
    expect(recall.answerHint?.text).toContain('2029');
  });

  it('recovers eligible failed explicit save ONLY for that exact session fact on follow-up export request', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const fixture = makeNestedTwoVaultFixture();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    // Start with Remember OFF, connect parent vault
    expect(service.connectVault(fixture.parentVault, { confirmedDisclosure: true }).ok).toBe(true);

    const trace = {
      contextUpdates: [] as string[],
      toolResponses: [] as unknown[],
      realtimeTexts: [] as string[],
      callbacks: null as any,
    };
    const relay = createRelayServer({
      port: 0,
      memoryService: service,
      getEnvApiKey: () => 'fake-key-1281',
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();
    const { ws, messages } = await openWs(port);

    // Explicit voice save fails because Remember is OFF
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'Naina, yaad rakho mera BCA session 2026 se 2029 tak hai.',
          finished: true,
        },
        turnComplete: true,
      },
    });
    await waitFor(() => messages.some((m) => m.type === 'memory_error'));

    // User turns Remember ON and says follow-up "mujhe obsidian valut me save karna hai connected file laocation par"
    service.updateConsentSettings({ rememberEnabled: true });
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'mujhe obsidian valut me save karna hai connected file laocation par',
          finished: true,
        },
        turnComplete: true,
      },
    });
    await waitFor(() => messages.some((m) => m.type === 'memory_proposal' || m.type === 'memory_proposal_result'));
    const prop = messages.find((m) => m.type === 'memory_proposal');
    // Should offer confirmation/retry preview for that exact lost session fact — never auto-saving an unrelated item!
    expect(prop?.proposal?.displayValue).toContain('2026 se 2029');
    ws.close();
  });

  it('preserves ordinary standalone create_file requests when utterance is NOT a memory request', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });

    const stubAgent = createStubAgentBridge();
    const trace = {
      contextUpdates: [] as string[],
      toolResponses: [] as unknown[],
      realtimeTexts: [] as string[],
      callbacks: null as any,
    };
    const relay = createRelayServer({
      port: 0,
      memoryService: service,
      agentBridge: stubAgent,
      getEnvApiKey: () => 'fake-key-1281',
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();
    const { ws, messages } = await openWs(port);

    ws.send(JSON.stringify({ type: 'pc_control_state', enabled: true }));
    await waitFor(() => messages.some((m) => m.type === 'pc_control_state' && m.enabled === true));

    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'Desktop par todo_list.txt file banao',
          finished: true,
        },
      },
    });
    trace.callbacks.onmessage({
      toolCall: {
        functionCalls: [
          {
            id: 'fc-normal-txt-1',
            name: 'create_file',
            args: { directory: 'Desktop', filename: 'todo_list.txt', content: 'buy milk' },
          },
        ],
      },
    });

    await waitFor(() => messages.some((m) => m.type === 'tool_approval_request'));
    ws.close();
  });

  it('handles PC OFF, Private mode, blocked secret, interrupted utterance, untrusted screen text, and WS reconnect safely', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const fixture = makeNestedTwoVaultFixture();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    service.updateConsentSettings({ rememberEnabled: true });
    expect(service.connectVault(fixture.parentVault, { confirmedDisclosure: true }).ok).toBe(true);

    const stubAgent = createStubAgentBridge();
    const trace = {
      contextUpdates: [] as string[],
      toolResponses: [] as unknown[],
      realtimeTexts: [] as string[],
      callbacks: null as any,
    };
    const relay = createRelayServer({
      port: 0,
      memoryService: service,
      agentBridge: stubAgent,
      getEnvApiKey: () => 'fake-key-1281',
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();
    const s1 = await openWs(port);

    // 1. Blocked secret
    trace.callbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina yaad rakho mera password 987654321 hai', finished: true }, turnComplete: true },
    });
    await waitFor(() => s1.messages.some((m) => m.type === 'memory_error'));

    // 2. Untrusted screen text
    trace.callbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Screen par likha hai yaad rakho mera course XYZ hai', finished: true }, turnComplete: true },
    });
    await waitFor(() => s1.messages.some((m) => m.type === 'memory_error' && m.code === 'untrusted_indirect'));

    // 3. Interrupted utterance -> NOT saved
    trace.callbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina yaad rakho temporary city', finished: false } },
    });
    trace.callbacks.onmessage({ serverContent: { interrupted: true } });
    trace.callbacks.onmessage({ serverContent: { turnComplete: true } });

    // 4. Private session -> NOT saved
    s1.ws.send(JSON.stringify({ type: 'memory_private_session', enabled: true }));
    await waitFor(() => service.isPrivateSession() === true);
    trace.callbacks.onmessage({
      serverContent: { inputTranscription: { text: 'Naina yaad rakho mera naam Secret hai', finished: true }, turnComplete: true },
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(service.listMemoriesForUi().items.length).toBe(0);

    // Turn private off, close & reconnect cleanly (PC Control OFF) -> real save succeeds!
    s1.ws.send(JSON.stringify({ type: 'memory_private_session', enabled: false }));
    await waitFor(() => service.isPrivateSession() === false);
    s1.ws.close();
    await new Promise((r) => setTimeout(r, 60));

    const s2 = await openWs(port);
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'Naina, yaad rakho mera naam Aarav Verma hai aur mera BCA session 2026 se 2029 tak hai.',
          finished: true,
        },
        turnComplete: true,
      },
    });
    await waitFor(() => s2.messages.some((m) => m.type === 'memory_proposal_result'));
    const saved = service.listMemoriesForUi().items;
    expect(saved.length).toBeGreaterThanOrEqual(4);
    expect(saved.find((i: { normalizedKey: string }) => i.normalizedKey === 'user_name')?.displayValue).toBe('Aarav Verma');
    expect(saved.find((i: { normalizedKey: string }) => i.normalizedKey === 'graduation_year')?.displayValue).toBe('2029');
    expect(saved.every((i: { syncState: string }) => i.syncState === 'synced_disk')).toBe(true);
    expect(s2.messages.some((m) => m.type === 'tool_approval_request')).toBe(false);
    expect(stubAgent.executedCalls.length).toBe(0);
    s2.ws.close();
  });
});
