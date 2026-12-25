import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryCrypto, MemoryDecryptError } from './MemoryCrypto.mjs';
import {
  detectSensitiveOrForbiddenMemory,
  normalizeDisplayValue,
  normalizeMemoryKey,
  validateCategory,
} from './MemorySafety.mjs';

const MIGRATIONS = [
  {
    version: 1,
    name: 'initial_memory_schema',
    apply(db, nowMs) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS memory_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          remember_enabled INTEGER NOT NULL DEFAULT 0,
          share_with_gemini INTEGER NOT NULL DEFAULT 0,
          proactive_enabled INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS memories (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL CHECK (category IN ('profile', 'preferences', 'study', 'projects', 'routines')),
          normalized_key TEXT NOT NULL,
          value_payload TEXT NOT NULL,
          protection TEXT NOT NULL,
          source TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          UNIQUE (category, normalized_key)
        );
      `);
      db.prepare(
        `INSERT OR IGNORE INTO memory_settings (id, remember_enabled, share_with_gemini, proactive_enabled, updated_at)
         VALUES (1, 0, 0, 0, ?)`
      ).run(nowMs);
    },
  },
];

export const DEFAULT_MEMORY_SETTINGS = Object.freeze({
  rememberEnabled: false,
  shareWithGemini: false,
  proactiveEnabled: false,
});

function isSubpath(childPath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function resolveDesktopMemoryDbPath({ userDataDir, projectRoot }) {
  if (!userDataDir || typeof userDataDir !== 'string' || !userDataDir.trim()) {
    throw new Error('Desktop userData directory is required for local memory storage.');
  }
  const resolvedUserData = path.resolve(userDataDir);
  if (projectRoot && isSubpath(resolvedUserData, projectRoot)) {
    throw new Error('Memory database path must live outside the project workspace and source tree.');
  }
  return path.join(resolvedUserData, 'memory', 'naina-memory.db');
}

export class MemoryStore {
  constructor(options = {}) {
    this.dbPath = options.dbPath;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.crypto = options.crypto ?? new MemoryCrypto({ safeStorage: options.safeStorage ?? null });
    this.db = null;
    this.available = false;
    this.storageError = null;
    this.schemaVersion = 0;
  }

  init() {
    if (!this.dbPath || typeof this.dbPath !== 'string') {
      this.available = false;
      this.storageError = 'Memory database path not configured.';
      return { ok: false, error: this.storageError };
    }
    let db = null;
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      db = new DatabaseSync(this.dbPath, { timeout: 3000 });
      db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = ON;');
      const integrity = db.prepare('PRAGMA quick_check(1);').get();
      const checkVal = integrity ? Object.values(integrity)[0] : 'ok';
      if (String(checkVal).toLowerCase() !== 'ok') {
        db.close();
        db = null;
        this.available = false;
        this.storageError = 'Local memory database integrity check failed. File left untouched.';
        return { ok: false, code: 'corrupt_database', error: this.storageError };
      }

      this._runMigrations(db);
      this.db = db;
      this.available = true;
      this.storageError = null;
      return { ok: true, schemaVersion: this.schemaVersion };
    } catch (err) {
      if (db) {
        try {
          db.close();
        } catch {
          // Ignore close failure
        }
      }
      if (this.db) {
        try {
          this.db.close();
        } catch {
          // Ignore close failure
        }
        this.db = null;
      }
      this.available = false;
      this.storageError = this._classifySqliteError(err);
      return { ok: false, code: 'storage_error', error: this.storageError };
    }
  }

  _classifySqliteError(err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('corrupt') || msg.includes('not a database') || msg.includes('malformed')) {
      return 'Memory database appears corrupted or unreadable. Existing file preserved without deletion.';
    }
    if (msg.includes('busy') || msg.includes('locked')) {
      return 'Memory database is locked by another handle. Voice and PC controls stay available.';
    }
    return 'Local memory database is currently unavailable.';
  }

  _runMigrations(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `);
    const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations').get();
    let current = Number(row?.ver ?? 0);

    for (const migration of MIGRATIONS) {
      if (migration.version <= current) continue;
      db.exec('BEGIN IMMEDIATE;');
      try {
        migration.apply(db, this.nowFn());
        db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
        ).run(migration.version, migration.name, this.nowFn());
        db.exec('COMMIT;');
        current = migration.version;
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // Ignore rollback failure
        }
        throw err;
      }
    }
    this.schemaVersion = current;
  }

  close() {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close error
      }
      this.db = null;
    }
    this.available = false;
  }

  getStatus() {
    return {
      available: this.available,
      error: this.storageError,
      schemaVersion: this.schemaVersion,
      protectionMode: this.crypto.getProtectionMode(),
      protectionDescription: this.crypto.getProtectionDescription(),
    };
  }

  getSettings() {
    if (!this.available || !this.db) {
      return { ok: false, settings: { ...DEFAULT_MEMORY_SETTINGS }, error: this.storageError };
    }
    try {
      const row = this.db
        .prepare(
          'SELECT remember_enabled, share_with_gemini, proactive_enabled FROM memory_settings WHERE id = 1'
        )
        .get();
      if (!row) {
        return { ok: true, settings: { ...DEFAULT_MEMORY_SETTINGS } };
      }
      return {
        ok: true,
        settings: {
          rememberEnabled: Boolean(row.remember_enabled),
          shareWithGemini: Boolean(row.share_with_gemini),
          proactiveEnabled: Boolean(row.proactive_enabled),
        },
      };
    } catch (err) {
      this.storageError = this._classifySqliteError(err);
      return { ok: false, settings: { ...DEFAULT_MEMORY_SETTINGS }, error: this.storageError };
    }
  }

  updateSettings(patch = {}) {
    if (!this.available || !this.db) {
      return { ok: false, settings: { ...DEFAULT_MEMORY_SETTINGS }, error: this.storageError };
    }
    try {
      const currentRes = this.getSettings();
      const next = {
        rememberEnabled:
          typeof patch.rememberEnabled === 'boolean'
            ? patch.rememberEnabled
            : currentRes.settings.rememberEnabled,
        shareWithGemini:
          typeof patch.shareWithGemini === 'boolean'
            ? patch.shareWithGemini
            : currentRes.settings.shareWithGemini,
        proactiveEnabled:
          typeof patch.proactiveEnabled === 'boolean'
            ? patch.proactiveEnabled
            : currentRes.settings.proactiveEnabled,
      };
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db
          .prepare(
            `UPDATE memory_settings
             SET remember_enabled = ?, share_with_gemini = ?, proactive_enabled = ?, updated_at = ?
             WHERE id = 1`
          )
          .run(
            next.rememberEnabled ? 1 : 0,
            next.shareWithGemini ? 1 : 0,
            next.proactiveEnabled ? 1 : 0,
            this.nowFn()
          );
        this.db.exec('COMMIT;');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // Ignore
        }
        throw err;
      }
      return { ok: true, settings: next };
    } catch (err) {
      this.storageError = this._classifySqliteError(err);
      return { ok: false, settings: { ...DEFAULT_MEMORY_SETTINGS }, error: this.storageError };
    }
  }

  _hydrateRow(row) {
    try {
      const displayValue = this.crypto.decrypt(row.value_payload, row.protection);
      return {
        id: row.id,
        category: row.category,
        normalizedKey: row.normalized_key,
        displayValue,
        protection: row.protection,
        source: row.source,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
        revision: Number(row.revision),
        decryptError: false,
      };
    } catch (err) {
      return {
        id: row.id,
        category: row.category,
        normalizedKey: row.normalized_key,
        displayValue: '',
        protection: row.protection,
        source: row.source,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
        revision: Number(row.revision),
        decryptError: true,
        error: err instanceof MemoryDecryptError ? err.message : 'Unable to decrypt entry.',
      };
    }
  }

  listAll() {
    if (!this.available || !this.db) {
      return { ok: false, items: [], error: this.storageError };
    }
    try {
      const rows = this.db
        .prepare(
          `SELECT id, category, normalized_key, value_payload, protection, source, created_at, updated_at, revision
           FROM memories
           ORDER BY updated_at DESC`
        )
        .all();
      return { ok: true, items: rows.map((r) => this._hydrateRow(r)) };
    } catch (err) {
      this.storageError = this._classifySqliteError(err);
      return { ok: false, items: [], error: this.storageError };
    }
  }

  findByCategoryAndKey(category, normalizedKey) {
    if (!this.available || !this.db) return null;
    try {
      const cat = validateCategory(category);
      const key = normalizeMemoryKey(normalizedKey);
      const row = this.db
        .prepare(
          `SELECT id, category, normalized_key, value_payload, protection, source, created_at, updated_at, revision
           FROM memories
           WHERE category = ? AND normalized_key = ?`
        )
        .get(cat, key);
      return row ? this._hydrateRow(row) : null;
    } catch {
      return null;
    }
  }

  findById(id) {
    if (!this.available || !this.db || typeof id !== 'string' || !id) return null;
    try {
      const row = this.db
        .prepare(
          `SELECT id, category, normalized_key, value_payload, protection, source, created_at, updated_at, revision
           FROM memories
           WHERE id = ?`
        )
        .get(id);
      return row ? this._hydrateRow(row) : null;
    } catch {
      return null;
    }
  }

  /**
   * @param {{
   *   id?: string | null;
   *   category: string;
   *   normalizedKey: string;
   *   displayValue: string;
   *   source?: string;
   *   expectedRevision?: number | null;
   * }} input
   */
  saveOrUpdate({
    id = null,
    category,
    normalizedKey,
    displayValue,
    source = 'ui_manual',
    expectedRevision = null,
  }) {
    if (!this.available || !this.db) {
      return { ok: false, code: 'storage_unavailable', error: this.storageError };
    }

    let validCategory;
    try {
      validCategory = validateCategory(category);
    } catch (err) {
      return { ok: false, code: 'invalid_category', error: err.message };
    }

    const cleanValue = normalizeDisplayValue(displayValue);
    const guard = detectSensitiveOrForbiddenMemory(cleanValue);
    if (guard.blocked) {
      return { ok: false, code: guard.reason, error: guard.message };
    }

    const cleanKey = normalizeMemoryKey(normalizedKey, cleanValue);
    const now = this.nowFn();
    const encrypted = this.crypto.encrypt(cleanValue);

    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        if (id) {
          const existingRow = this.db
            .prepare('SELECT id, revision FROM memories WHERE id = ?')
            .get(id);
          if (!existingRow) {
            this.db.exec('ROLLBACK;');
            return { ok: false, code: 'not_found', error: 'Memory entry no longer exists.' };
          }
          if (expectedRevision !== null && Number(existingRow.revision) !== Number(expectedRevision)) {
            this.db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'revision_mismatch',
              error: 'Memory was edited or replaced before this confirmation completed.',
            };
          }
          const collision = this.db
            .prepare('SELECT id FROM memories WHERE category = ? AND normalized_key = ? AND id != ?')
            .get(validCategory, cleanKey, id);
          if (collision) {
            this.db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'duplicate_key',
              error: 'Another memory with the same category and key already exists.',
            };
          }
          this.db
            .prepare(
              `UPDATE memories
               SET category = ?, normalized_key = ?, value_payload = ?, protection = ?, source = ?, updated_at = ?, revision = revision + 1
               WHERE id = ?`
            )
            .run(
              validCategory,
              cleanKey,
              encrypted.payload,
              encrypted.protection,
              String(source || 'ui_manual').slice(0, 32),
              now,
              id
            );
          this.db.exec('COMMIT;');
          return { ok: true, action: 'updated', item: this.findById(id) };
        }

        const existingSameKey = this.db
          .prepare(
            'SELECT id, value_payload, protection, revision FROM memories WHERE category = ? AND normalized_key = ?'
          )
          .get(validCategory, cleanKey);

        if (existingSameKey) {
          if (
            expectedRevision !== null &&
            Number(existingSameKey.revision) !== Number(expectedRevision)
          ) {
            this.db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'revision_mismatch',
              error: 'Memory changed before confirmation; review the latest version first.',
            };
          }
          const hydratedExisting = this._hydrateRow(existingSameKey);
          if (
            !hydratedExisting.decryptError &&
            hydratedExisting.displayValue.toLowerCase() === cleanValue.toLowerCase()
          ) {
            this.db.exec('COMMIT;');
            return {
              ok: true,
              action: 'deduplicated',
              item: this.findById(existingSameKey.id),
            };
          }
          this.db
            .prepare(
              `UPDATE memories
               SET value_payload = ?, protection = ?, source = ?, updated_at = ?, revision = revision + 1
               WHERE id = ?`
            )
            .run(
              encrypted.payload,
              encrypted.protection,
              String(source || 'ui_manual').slice(0, 32),
              now,
              existingSameKey.id
            );
          this.db.exec('COMMIT;');
          return { ok: true, action: 'updated', item: this.findById(existingSameKey.id) };
        }

        const newId = crypto.randomUUID();
        this.db
          .prepare(
            `INSERT INTO memories (id, category, normalized_key, value_payload, protection, source, created_at, updated_at, revision)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
          )
          .run(
            newId,
            validCategory,
            cleanKey,
            encrypted.payload,
            encrypted.protection,
            String(source || 'ui_manual').slice(0, 32),
            now,
            now
          );
        this.db.exec('COMMIT;');
        return { ok: true, action: 'inserted', item: this.findById(newId) };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // Ignore
        }
        throw err;
      }
    } catch (err) {
      this.storageError = this._classifySqliteError(err);
      return { ok: false, code: 'storage_error', error: this.storageError };
    }
  }

  /**
   * @param {string} id
   * @param {number | null} [expectedRevision]
   */
  deleteById(id, expectedRevision = null) {
    if (!this.available || !this.db) {
      return { ok: false, code: 'storage_unavailable', error: this.storageError };
    }
    if (typeof id !== 'string' || !id) {
      return { ok: false, code: 'invalid_id', error: 'Invalid memory ID.' };
    }
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const existing = this.db.prepare('SELECT id, revision FROM memories WHERE id = ?').get(id);
        if (!existing) {
          this.db.exec('ROLLBACK;');
          return { ok: false, code: 'not_found', error: 'Memory entry not found.' };
        }
        if (expectedRevision !== null && Number(existing.revision) !== Number(expectedRevision)) {
          this.db.exec('ROLLBACK;');
          return { ok: false, code: 'revision_mismatch', error: 'Memory changed; refresh before deleting.' };
        }
        this.db.prepare('DELETE FROM memories WHERE id = ?').run(id);
        this.db.exec('COMMIT;');
        return { ok: true, deletedId: id };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // Ignore
        }
        throw err;
      }
    } catch (err) {
      this.storageError = this._classifySqliteError(err);
      return { ok: false, code: 'storage_error', error: this.storageError };
    }
  }

  clearAll() {
    if (!this.available || !this.db) {
      return { ok: false, code: 'storage_unavailable', error: this.storageError };
    }
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const info = this.db.prepare('DELETE FROM memories').run();
        this.db.exec('COMMIT;');
        return { ok: true, clearedCount: Number(info?.changes ?? 0) };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // Ignore
        }
        throw err;
      }
    } catch (err) {
      this.storageError = this._classifySqliteError(err);
      return { ok: false, code: 'storage_error', error: this.storageError };
    }
  }
}
