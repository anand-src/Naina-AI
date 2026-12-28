import fs from 'node:fs';
import path from 'node:path';

export interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

export interface SecretStatus {
  available: boolean;
  hasSavedKey: boolean;
  source: 'dpapi_safestorage' | 'env' | 'none';
  updatedAt: number | null;
  protectionLabel: string;
}

interface StoredSecretEnvelope {
  v: 1;
  cipherBase64: string;
  updatedAt: number;
}

/**
 * OS-protected per-user Gemini API key storage using Electron safeStorage (Windows DPAPI).
 * Never falls back to plaintext disk writes, browser storage, SQLite memory, argv, or logs.
 */
export class DesktopSecretStore {
  private readonly userDataDir: string;
  private readonly secretFilePath: string;
  private readonly safeStorage: SafeStorageLike | null;
  private readonly envKeyReader: () => string;

  constructor(options: {
    userDataDir: string;
    safeStorage?: SafeStorageLike | null;
    envKeyReader?: () => string;
    secretFileName?: string;
    labelPrefix?: string;
  }) {
    this.userDataDir = path.resolve(options.userDataDir);
    const fileName = options.secretFileName || 'gemini-key.enc.json';
    this.secretFilePath = path.join(this.userDataDir, 'secrets', fileName);
    this.safeStorage = options.safeStorage ?? null;
    this.envKeyReader =
      options.envKeyReader ?? (() => (process.env.GEMINI_API_KEY || '').trim());
  }

  isProtectionAvailable(): boolean {
    try {
      return Boolean(this.safeStorage?.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  getFilePath(): string {
    return this.secretFilePath;
  }

  readKey(): string {
    if (!this.isProtectionAvailable() || !fs.existsSync(this.secretFilePath)) {
      return '';
    }
    try {
      const raw = fs.readFileSync(this.secretFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredSecretEnvelope>;
      if (parsed?.v !== 1 || typeof parsed.cipherBase64 !== 'string' || !parsed.cipherBase64) {
        return '';
      }
      const cipherBuf = Buffer.from(parsed.cipherBase64, 'base64');
      const decrypted = this.safeStorage!.decryptString(cipherBuf).trim();
      return decrypted;
    } catch {
      // Corrupt or different-Windows-account DPAPI payload: fail closed without crashing voice app
      return '';
    }
  }

  getEffectiveKey(): string {
    return this.readKey() || this.envKeyReader();
  }

  getStatus(): SecretStatus {
    const available = this.isProtectionAvailable();
    let hasSavedKey = false;
    let updatedAt: number | null = null;

    if (available && fs.existsSync(this.secretFilePath)) {
      try {
        const raw = fs.readFileSync(this.secretFilePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoredSecretEnvelope>;
        if (parsed?.v === 1 && typeof parsed.cipherBase64 === 'string' && parsed.cipherBase64.length > 0) {
          // Confirm decryptable by current Windows user account without exposing plaintext
          const plain = this.safeStorage!.decryptString(Buffer.from(parsed.cipherBase64, 'base64')).trim();
          if (plain.length > 0) {
            hasSavedKey = true;
            updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : null;
          }
        }
      } catch {
        hasSavedKey = false;
      }
    }

    const hasEnv = Boolean(this.envKeyReader());
    const source: SecretStatus['source'] = hasSavedKey
      ? 'dpapi_safestorage'
      : hasEnv
        ? 'env'
        : 'none';

    return {
      available,
      hasSavedKey,
      source,
      updatedAt,
      protectionLabel: available
        ? 'Windows DPAPI (safeStorage, current Windows user only)'
        : 'OS encryption unavailable (use session-only key)',
    };
  }

  saveKey(apiKeyRaw: string): { ok: boolean; error?: string; status: SecretStatus } {
    if (!this.isProtectionAvailable()) {
      return {
        ok: false,
        error:
          'Windows DPAPI credential protection (safeStorage) is unavailable here. Use a session-only API key in memory instead.',
        status: this.getStatus(),
      };
    }

    const trimmed = typeof apiKeyRaw === 'string' ? apiKeyRaw.trim() : '';
    if (trimmed.length < 10 || /\s/.test(trimmed)) {
      return {
        ok: false,
        error: 'Enter a valid non-empty API key (no spaces or line breaks).',
        status: this.getStatus(),
      };
    }

    const cipherBuf = this.safeStorage!.encryptString(trimmed);
    const envelope: StoredSecretEnvelope = {
      v: 1,
      cipherBase64: cipherBuf.toString('base64'),
      updatedAt: Date.now(),
    };

    const dir = path.dirname(this.secretFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.secretFilePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.secretFilePath);

    return {
      ok: true,
      status: this.getStatus(),
    };
  }

  removeKey(): { ok: boolean; status: SecretStatus } {
    try {
      if (fs.existsSync(this.secretFilePath)) {
        fs.unlinkSync(this.secretFilePath);
      }
    } catch {
      // Ignore missing/locked unlink
    }
    return {
      ok: true,
      status: this.getStatus(),
    };
  }
}
