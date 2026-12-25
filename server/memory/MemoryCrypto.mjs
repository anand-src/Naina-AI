export const PROTECTION_DPAPI = 'dpapi_safestorage';
export const PROTECTION_PLAIN = 'local_sqlite_unencrypted';

export class MemoryDecryptError extends Error {
  constructor(message = 'Failed to decrypt stored memory value.') {
    super(message);
    this.name = 'MemoryDecryptError';
    this.code = 'decrypt_failed';
  }
}

export class MemoryCrypto {
  constructor(options = {}) {
    this.safeStorage = options.safeStorage ?? null;
  }

  isDpapiAvailable() {
    try {
      return Boolean(
        this.safeStorage &&
          typeof this.safeStorage.isEncryptionAvailable === 'function' &&
          this.safeStorage.isEncryptionAvailable() &&
          typeof this.safeStorage.encryptString === 'function' &&
          typeof this.safeStorage.decryptString === 'function'
      );
    } catch {
      return false;
    }
  }

  getProtectionMode() {
    return this.isDpapiAvailable() ? PROTECTION_DPAPI : PROTECTION_PLAIN;
  }

  getProtectionDescription() {
    if (this.isDpapiAvailable()) {
      return 'Protected on disk via Windows DPAPI (Electron safeStorage); local database remains isolated to this Windows user account.';
    }
    return 'OS-protected key storage unavailable in this runtime; values are stored in local per-user SQLite outside OneDrive and browser storage.';
  }

  encrypt(plaintext) {
    const raw = String(plaintext ?? '');
    if (this.isDpapiAvailable()) {
      const buf = this.safeStorage.encryptString(raw);
      return {
        payload: `dpapi:v1:${Buffer.from(buf).toString('base64')}`,
        protection: PROTECTION_DPAPI,
      };
    }
    return {
      payload: `plain:v1:${Buffer.from(raw, 'utf8').toString('base64')}`,
      protection: PROTECTION_PLAIN,
    };
  }

  decrypt(payload, protectionTag = PROTECTION_PLAIN) {
    if (typeof payload !== 'string' || !payload) {
      throw new MemoryDecryptError('Empty encrypted payload.');
    }
    if (payload.startsWith('dpapi:v1:')) {
      if (!this.isDpapiAvailable()) {
        throw new MemoryDecryptError('DPAPI safeStorage is unavailable to decrypt saved value.');
      }
      const b64 = payload.slice('dpapi:v1:'.length);
      try {
        return this.safeStorage.decryptString(Buffer.from(b64, 'base64'));
      } catch {
        throw new MemoryDecryptError('Windows DPAPI decryption failed for stored entry.');
      }
    }
    if (payload.startsWith('plain:v1:')) {
      const b64 = payload.slice('plain:v1:'.length);
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    if (protectionTag === PROTECTION_PLAIN) {
      return payload;
    }
    throw new MemoryDecryptError('Unrecognized stored value encoding.');
  }
}
