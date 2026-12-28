import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DesktopSecretStore } from '../../electron/secretStore.ts';
import { mapGeminiError } from '../../server/relay.mjs';
import { AgentBridge, resolveAgentCommand } from '../../server/tools/AgentBridge.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'naina-phase6-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMockSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => {
      const raw = Buffer.from(String(plainText), 'utf8');
      const obfuscated = Buffer.from(raw.map((b) => b ^ 0x3c));
      return Buffer.concat([Buffer.from('DPAPI_TEST_V1:'), obfuscated]);
    },
    decryptString: (cipherBuf: Buffer) => {
      const prefix = 'DPAPI_TEST_V1:';
      const str = cipherBuf.toString('utf8');
      if (!str.startsWith(prefix)) {
        throw new Error('Bad DPAPI test envelope');
      }
      const payload = cipherBuf.subarray(prefix.length);
      return Buffer.from(payload.map((b) => b ^ 0x3c)).toString('utf8');
    },
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 6 — DesktopSecretStore (DPAPI)', () => {
  it('saves, replaces, and removes a Gemini API key without storing plaintext', () => {
    const userDataDir = makeTempDir();
    const store = new DesktopSecretStore({
      userDataDir,
      safeStorage: createMockSafeStorage(true),
      envKeyReader: () => 'AIzaEnvFallbackKey12345',
    });

    expect(store.getStatus().source).toBe('env');
    expect(store.getStatus().hasSavedKey).toBe(false);

    const firstKey = 'AIzaSyTestFirstSecretKey987654321';
    const saveRes = store.saveKey(firstKey);
    expect(saveRes.ok).toBe(true);
    expect(saveRes.status.hasSavedKey).toBe(true);
    expect(saveRes.status.source).toBe('dpapi_safestorage');

    const diskContent = fs.readFileSync(store.getFilePath(), 'utf8');
    expect(diskContent).not.toContain(firstKey);
    expect(JSON.stringify(saveRes)).not.toContain(firstKey);
    expect(store.getEffectiveKey()).toBe(firstKey);

    const secondKey = 'AIzaSyReplacedSecretKey1122334455';
    const replaceRes = store.saveKey(secondKey);
    expect(replaceRes.ok).toBe(true);
    expect(store.getEffectiveKey()).toBe(secondKey);
    expect(fs.readFileSync(store.getFilePath(), 'utf8')).not.toContain(secondKey);

    const removeRes = store.removeKey();
    expect(removeRes.ok).toBe(true);
    expect(removeRes.status.hasSavedKey).toBe(false);
    expect(removeRes.status.source).toBe('env');
    expect(fs.existsSync(store.getFilePath())).toBe(false);
  });

  it('refuses plaintext fallback when safeStorage is unavailable', () => {
    const userDataDir = makeTempDir();
    const store = new DesktopSecretStore({
      userDataDir,
      safeStorage: createMockSafeStorage(false),
      envKeyReader: () => '',
    });

    const res = store.saveKey('AIzaSyShouldNotBeSavedPlaintext1234');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/DPAPI|unavailable/i);
    expect(fs.existsSync(store.getFilePath())).toBe(false);
    expect(store.getEffectiveKey()).toBe('');
  });

  it('fails closed on corrupt encrypted files and invalid API keys', () => {
    const userDataDir = makeTempDir();
    const store = new DesktopSecretStore({
      userDataDir,
      safeStorage: createMockSafeStorage(true),
      envKeyReader: () => '',
    });

    expect(store.saveKey('short').ok).toBe(false);
    expect(store.saveKey('AIzaSy bad whitespace 1234').ok).toBe(false);

    fs.mkdirSync(path.dirname(store.getFilePath()), { recursive: true });
    fs.writeFileSync(
      store.getFilePath(),
      JSON.stringify({ v: 1, cipherBase64: Buffer.from('corrupt').toString('base64') }),
      'utf8'
    );
    expect(store.readKey()).toBe('');
    expect(store.getStatus().hasSavedKey).toBe(false);
  });
});

describe('Phase 6 — AgentBridge & Offline Error Handling', () => {
  it('resolves bundled naina-agent.exe with Unicode cwd and fails gracefully if missing', async () => {
    const unicodeDir = path.join(makeTempDir(), 'Naina Space', 'नैना एजेंट');
    fs.mkdirSync(unicodeDir, { recursive: true });
    const fakeExe = path.join(unicodeDir, 'naina-agent.exe');
    fs.writeFileSync(fakeExe, 'stub', 'utf8');

    const resolvedPresent = resolveAgentCommand({ agentExecutable: fakeExe });
    expect(resolvedPresent.isBundledBinary).toBe(true);
    expect(resolvedPresent.command).toBe(fakeExe);
    expect(resolvedPresent.cwd).toBe(unicodeDir);
    expect(resolvedPresent.missingExecutable).toBe(false);

    const missingExe = path.join(unicodeDir, 'missing-naina-agent.exe');
    const resolvedMissing = resolveAgentCommand({ agentExecutable: missingExe });
    expect(resolvedMissing.isBundledBinary).toBe(true);
    expect(resolvedMissing.missingExecutable).toBe(true);

    const bridge = new AgentBridge({ agentExecutable: missingExe });
    const info = await bridge.start();
    expect(info.status).toBe('error');
    expect(info.message).toMatch(/missing/i);
  });

  it('classifies offline network failures separately from invalid API keys', () => {
    expect(mapGeminiError(new Error('getaddrinfo ENOTFOUND generativelanguage.googleapis.com')).code).toBe(
      'offline'
    );
    expect(mapGeminiError(new Error('API_KEY_INVALID: bad AIzaSyDummySecretValue1234567890')).code).toBe(
      'invalid_key'
    );
  });
});
