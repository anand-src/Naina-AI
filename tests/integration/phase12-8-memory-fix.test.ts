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

function makeTempDir(prefix = 'naina-p128-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeDisposableVault(opts: { parentName?: string; vaultName?: string; extraVaults?: string[] } = {}) {
  const parent = path.join(makeTempDir('naina-od-'), opts.parentName ?? 'OneDrive Test नैना');
  fs.mkdirSync(parent, { recursive: true });
  const vaultName = opts.vaultName ?? 'Naina ai';
  const vault = path.join(parent, vaultName);
  const obsidianDir = path.join(vault, '.obsidian');
  fs.mkdirSync(obsidianDir, { recursive: true });
  const appJsonPath = path.join(obsidianDir, 'app.json');
  fs.writeFileSync(appJsonPath, JSON.stringify({ showFrontmatter: true }), 'utf8');
  const welcomePath = path.join(vault, 'Welcome.md');
  fs.writeFileSync(welcomePath, '# Welcome\nSynthetic sentinel note.\n', 'utf8');

  for (const extra of opts.extraVaults ?? []) {
    const extraObs = path.join(parent, extra, '.obsidian');
    fs.mkdirSync(extraObs, { recursive: true });
  }

  return {
    parent,
    vault,
    obsidianDir,
    appJsonPath,
    welcomePath,
    initialAppHash: sha256File(appJsonPath),
    initialWelcomeHash: sha256File(welcomePath),
  };
}

function createFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => {
      const masked = Buffer.from(Buffer.from(String(str), 'utf8').map((b) => b ^ 0x53));
      return Buffer.concat([Buffer.from('DPAPI128:'), masked]);
    },
    decryptString: (buf: Buffer) => {
      const hdr = Buffer.from('DPAPI128:');
      if (!buf.subarray(0, hdr.length).equals(hdr)) throw new Error('Bad mock DPAPI header');
      return Buffer.from(buf.subarray(hdr.length).map((b) => b ^ 0x53)).toString('utf8');
    },
  };
}

function createMockGemini(trace: {
  contextUpdates: string[];
  toolResponses: unknown[];
  callbacks?: any;
}) {
  return async ({ systemInstruction, callbacks }: any) => {
    if (typeof systemInstruction === 'string') trace.contextUpdates.push(systemInstruction);
    trace.callbacks = callbacks;
    setTimeout(() => callbacks?.onmessage?.({ setupComplete: true }), 10);
    return {
      sendRealtimeInput: () => {},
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
  ws.send(JSON.stringify({ type: 'setup', apiKey: 'fake-key-128' }));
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
      // ignore transient Windows lock
    }
  }
});

describe('Phase 12.8 — End-to-End Memory Persistence, Obsidian Connect & Truthful Voice', () => {
  it('reproduces & fixes omitted-finished partial chunks + premature speculative audio on owner BCA utterance', async () => {
    const userDir = makeTempDir('naina-db-');
    const dbPath = path.join(userDir, 'naina-memory.db');
    const fixture = makeDisposableVault();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    service.updateConsentSettings({ rememberEnabled: true });
    expect(service.connectVault(fixture.vault, { confirmedDisclosure: true }).ok).toBe(true);

    const trace = { contextUpdates: [] as string[], toolResponses: [] as unknown[], callbacks: null as any };
    const relay = createRelayServer({
      port: 0,
      memoryService: service,
      getEnvApiKey: () => 'fake-key-128',
      connectGemini: createMockGemini(trace),
    });
    openRelays.push(relay);
    const { port } = await relay.start();
    const { ws, messages } = await openWs(port);

    // Owner's real utterance shape: partial chunks with finished=undefined, then speculative model audio, then turnComplete!
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: { text: 'Naina, yaad rakho mera naam Alex Doe hai' }, // finished omitted!
      },
    });
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: { text: ' aur main Example University mein BCA kar raha hoon.' },
      },
    });
    // Speculative premature Gemini confirmation BEFORE turn ends / persistence verifies!
    trace.callbacks.onmessage({
      serverContent: {
        outputTranscription: { text: 'Haan Alex, maine yaad rakh liya!' },
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(640, 1).toString('base64') } }],
        },
      },
    });
    // Second sentence chunk arrives after speculative audio started
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: { text: ' Mera session 2026 se 2029 tak hai.' },
      },
    });
    trace.callbacks.onmessage({
      serverContent: {
        turnComplete: true,
      },
    });

    await waitFor(() => messages.some((m) => m.type === 'memory_proposal_result'));

    // 1. Speculative audio/caption must NOT leak unverified before host confirms!
    const audioCount = messages.filter((m) => m.type === 'audio').length;
    expect(audioCount).toBe(0);

    // 2. Structured independent SQLite rows verified with Alex Doe, Example University, BCA, 2026 & 2029 preserved
    const saved = service.listMemoriesForUi().items;
    expect(saved.length).toBeGreaterThanOrEqual(5);
    expect(saved.find((i: { normalizedKey: string }) => i.normalizedKey === 'user_name')?.displayValue).toBe('Alex Doe');
    expect(saved.find((i: { normalizedKey: string }) => i.normalizedKey === 'university')?.displayValue).toBe('Example University');
    expect(saved.find((i: { normalizedKey: string }) => i.normalizedKey === 'graduation_year')?.displayValue).toBe('2029');
    expect(saved.every((i: { isMirrored: boolean; syncState: string }) => i.isMirrored && i.syncState === 'synced_disk')).toBe(true);

    // 3. Markdown files exist under Naina Brain/ with readback verified & sentinels untouched
    const sessionItem = saved.find((i: { normalizedKey: string }) => i.normalizedKey === 'academic_session') || saved[0];
    const noteFull = path.join(fixture.vault, MANAGED_ROOT_NAME, sessionItem.relPath);
    expect(fs.existsSync(noteFull)).toBe(true);
    const md = fs.readFileSync(noteFull, 'utf8');
    expect(md).toContain('2026');
    expect(md).toContain('2029');
    expect(sha256File(fixture.appJsonPath)).toBe(fixture.initialAppHash);
    expect(sha256File(fixture.welcomePath)).toBe(fixture.initialWelcomeHash);

    // 4. Duplicate final replay produces NO second save
    const countAfterFirst = saved.length;
    trace.callbacks.onmessage({
      serverContent: {
        inputTranscription: {
          text: 'Naina, yaad rakho mera naam Alex Doe hai aur main Example University mein BCA kar raha hoon. Mera session 2026 se 2029 tak hai.',
          finished: true,
        },
        turnComplete: true,
      },
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(service.listMemoriesForUi().items.length).toBe(countAfterFirst);

    // 5. Gemini capability context reflects desktop Obsidian support & verified save!
    const joinedCtx = trace.contextUpdates.join('\n');
    expect(joinedCtx).toMatch(/vault_connected=true/i);
    expect(joinedCtx).toMatch(/verified/i);

    ws.close();

    // 6. Restart persistence & 2029 recall
    await relay.stop();
    openRelays.pop();
    store.close();
    openStores.pop();

    const store2 = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store2.init();
    openStores.push(store2);
    const service2 = new MemoryService({
      store: store2,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    const recall = service2.retrieveRelevant('mera BCA kis saal complete hoga?');
    expect(recall.items.length).toBeGreaterThanOrEqual(1);
    expect(recall.answerHint?.text).toContain('2029');
  });

  it('classifies memory status, export requests, and rejects oxygen homophone writes', () => {
    const statusQ = classifyMemoryOrQuietUtterance('Memory kahan save hoti hai?');
    expect(statusQ.intent).toBe(MEMORY_INTENTS.MEMORY_STATUS_QUERY);

    const obsQ = classifyMemoryOrQuietUtterance('Obsidian connected hai kya?');
    expect(obsQ.intent).toBe(MEMORY_INTENTS.MEMORY_STATUS_QUERY);

    const expQ = classifyMemoryOrQuietUtterance('Ise Obsidian mein save karo');
    expect(expQ.intent).toBe(MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT);

    const homophone = classifyMemoryOrQuietUtterance('Ise ऑक्सीजन mein save karo');
    expect(homophone.intent).not.toBe(MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT);
    expect(homophone.intent).not.toBe(MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL);
  });

  it('distinguishes local-only dedup from vault-synced note after later connecting Obsidian', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const fixture = makeDisposableVault();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });
    service.updateConsentSettings({ rememberEnabled: true });

    // First save while disconnected -> local only
    const r1 = await service.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'course',
      displayValue: 'mera BCA session 2026 se 2029 hai',
    });
    expect(r1.ok).toBe(true);
    expect(r1.diskConfirmed).toBe(false);
    expect(r1.message).toMatch(/Obsidian connected nahi|local/i);

    // Connect vault later -> repeat same fact must NOT falsely claim vault note exists!
    expect(service.connectVault(fixture.vault, { confirmedDisclosure: true }).ok).toBe(true);
    const r2 = await service.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'course',
      displayValue: 'mera BCA session 2026 se 2029 hai',
    });
    expect(r2.ok).toBe(true);
    expect(r2.deduplicated).toBe(true);
    expect((r2 as any).alreadyInVault).toBe(false);
    expect((r2 as any).canExportToVault).toBe(true);
    expect(r2.message).toMatch(/export|vault mein nahi|Obsidian mein/i);
  });

  it('validates parent folder children cleanly and rejects .obsidian itself', () => {
    const single = makeDisposableVault({ parentName: 'Naina Ai Memory', vaultName: 'Naina ai' });
    const adapter = new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false });

    const parentCheck = adapter.validateVaultRoot(single.parent);
    expect(parentCheck.ok).toBe(false);
    expect(parentCheck.code).toBe('missing_obsidian_dir');
    expect((parentCheck as any).suggestedChildren).toHaveLength(1);
    expect((parentCheck as any).suggestedChildren[0].label).toBe('Naina ai');

    const dotObsCheck = adapter.validateVaultRoot(single.obsidianDir);
    expect(dotObsCheck.ok).toBe(false);

    const multi = makeDisposableVault({ parentName: 'Multi', vaultName: 'Vault A', extraVaults: ['Vault B'] });
    const multiCheck = adapter.validateVaultRoot(multi.parent);
    expect(multiCheck.ok).toBe(false);
    expect((multiCheck as any).suggestedChildren).toHaveLength(2);
  });

  it('supports Hindi script save, local-only status query, PC OFF, Private/Disabled blocks, and missing-vault retry queue', async () => {
    const dbPath = path.join(makeTempDir(), 'naina-memory.db');
    const fixture = makeDisposableVault();
    const store = new MemoryStore({ dbPath, safeStorage: createFakeSafeStorage() });
    store.init();
    openStores.push(store);
    const service = new MemoryService({
      store,
      vaultAdapter: new ObsidianVaultAdapter({ isCloudPlaceholderFn: () => false }),
    });

    // Disabled
    const d1 = await service.executeExplicitRememberDirect({
      category: 'preferences',
      normalizedKey: 'answer_style',
      displayValue: 'मुझे छोटे जवाब पसंद हैं',
    });
    expect(d1.ok).toBe(false);
    expect(d1.code).toBe('memory_disabled');

    // Enable -> local-only save works (no PC Control needed)
    service.updateConsentSettings({ rememberEnabled: true });
    const s1 = await service.executeExplicitRememberDirect({
      category: 'preferences',
      normalizedKey: 'answer_style',
      displayValue: 'मुझे छोटे जवाब पसंद हैं',
    });
    expect(s1.ok).toBe(true);
    expect(s1.localDbVerified).toBe(true);

    // Connect then simulate missing vault -> keeps local save & queues idempotent retry!
    expect(service.connectVault(fixture.vault, { confirmedDisclosure: true }).ok).toBe(true);
    fs.renameSync(fixture.vault, `${fixture.vault}-offline`);
    const s2 = await service.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'exam_goal',
      displayValue: 'DBMS revision karna hai',
    });
    expect(s2.ok).toBe(true);
    expect(s2.pendingSync).toBe(true);
    expect(s2.diskConfirmed).toBe(false);
    expect(service.getPublicState().pendingSyncCount).toBe(1);

    // Restore vault -> syncNow flushes queue and verifies disk readback!
    fs.renameSync(`${fixture.vault}-offline`, fixture.vault);
    const synced = await service.syncNow();
    expect(synced.ok).toBe(true);
    expect(service.getPublicState().pendingSyncCount).toBe(0);

    // Private session blocks save
    service.setPrivateSession(true);
    const p1 = await service.executeExplicitRememberDirect({
      category: 'study',
      normalizedKey: 'private_note',
      displayValue: 'secret test',
    });
    expect(p1.ok).toBe(false);
    expect(p1.code).toBe('private_session');
  });
});
