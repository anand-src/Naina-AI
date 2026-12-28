import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryCrypto, MemoryDecryptError } from './MemoryCrypto.mjs';
import {
  defaultLayerForCategory,
  detectSensitiveOrForbiddenMemory,
  MAX_DAILY_SUMMARY_LEN,
  MEMORY_LAYERS,
  normalizeDisplayValue,
  normalizeMemoryKey,
  validateCategory,
} from './MemorySafety.mjs';
import {
  BUILTIN_EMBEDDING_MODEL_ID,
  computeVectorContentHash,
  decodeAndVerifyNeuralVectorRecord,
  decodeAndVerifyVectorRecord,
  encodeNeuralVectorRecord,
  encodeVectorRecord,
  extractBlindedFtsTokens,
  normalizeVectorInput,
  vectorizeText,
} from './MemoryVectorIndex.mjs';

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
  {
    version: 2,
    name: 'phase12_5_obsidian_brain',
    apply(db) {
      // Preserve every v1 row verbatim while widening category CHECK to include 'daily' and 'tasks'.
      const prevCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM memories').get();
      const prevCount = Number(prevCountRow?.cnt ?? 0);

      db.exec(`
        CREATE TABLE memories_v2 (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL CHECK (category IN ('profile', 'preferences', 'study', 'projects', 'routines', 'daily', 'tasks')),
          normalized_key TEXT NOT NULL,
          value_payload TEXT NOT NULL,
          protection TEXT NOT NULL,
          source TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          UNIQUE (category, normalized_key)
        );

        INSERT INTO memories_v2 (id, category, normalized_key, value_payload, protection, source, created_at, updated_at, revision)
        SELECT id, category, normalized_key, value_payload, protection, source, created_at, updated_at, revision
        FROM memories;
      `);

      const nextCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM memories_v2').get();
      if (Number(nextCountRow?.cnt ?? -1) !== prevCount) {
        throw new Error('Schema v2 migration row count verification failed; rolling back.');
      }

      db.exec(`
        DROP TABLE memories;
        ALTER TABLE memories_v2 RENAME TO memories;
      `);

      // Add Phase 12.5 opt-in settings columns without altering any existing v1 consent value.
      const existingCols = new Set(
        db.prepare('PRAGMA table_info(memory_settings)').all().map((r) => String(r.name))
      );
      const addCol = (colName, defSql) => {
        if (!existingCols.has(colName)) {
          db.exec(`ALTER TABLE memory_settings ADD COLUMN ${colName} ${defSql}`);
        }
      };
      addCol('storage_mode', "TEXT NOT NULL DEFAULT 'local'");
      addCol('vault_path', 'TEXT');
      addCol('vault_label', 'TEXT');
      addCol('vault_connected_at', 'INTEGER');
      addCol('last_sync_at', 'INTEGER');
      addCol('vault_sync_paused', 'INTEGER NOT NULL DEFAULT 0');
      addCol('suggest_memories_enabled', 'INTEGER NOT NULL DEFAULT 0');
      addCol('daily_summaries_enabled', 'INTEGER NOT NULL DEFAULT 0');

      db.exec(`
        CREATE TABLE IF NOT EXISTS vault_links (
          memory_id TEXT PRIMARY KEY,
          naina_id TEXT NOT NULL UNIQUE,
          rel_path TEXT,
          folder TEXT,
          last_disk_hash TEXT,
          last_synced_revision INTEGER NOT NULL DEFAULT 0,
          sync_state TEXT NOT NULL DEFAULT 'local_only',
          is_mirrored INTEGER NOT NULL DEFAULT 0,
          due_date TEXT,
          completed INTEGER,
          day_key TEXT,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS deleted_tombstones (
          naina_id TEXT PRIMARY KEY,
          category TEXT NOT NULL,
          normalized_key TEXT NOT NULL,
          prev_rel_path TEXT,
          reason TEXT NOT NULL,
          deleted_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sync_queue (
          op_id TEXT PRIMARY KEY,
          naina_id TEXT NOT NULL,
          memory_id TEXT,
          op_type TEXT NOT NULL,
          payload_encrypted TEXT,
          protection TEXT,
          expected_hash TEXT,
          epoch INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          status TEXT NOT NULL DEFAULT 'pending'
        );

        CREATE TABLE IF NOT EXISTS vault_conflicts (
          conflict_id TEXT PRIMARY KEY,
          naina_id TEXT NOT NULL,
          memory_id TEXT,
          category TEXT,
          normalized_key TEXT,
          rel_path TEXT,
          conflict_copy_path TEXT,
          local_payload_encrypted TEXT,
          local_protection TEXT,
          external_payload_encrypted TEXT,
          external_protection TEXT,
          reason TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          resolved_at INTEGER,
          resolution TEXT
        );

        CREATE TABLE IF NOT EXISTS daily_events (
          event_id TEXT PRIMARY KEY,
          day_key TEXT NOT NULL,
          event_type TEXT NOT NULL,
          summary_payload_encrypted TEXT NOT NULL,
          protection TEXT NOT NULL,
          naina_id TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS brain_meta (
          key TEXT PRIMARY KEY,
          value TEXT
        );
      `);
    },
  },
  {
    version: 3,
    name: 'phase13_second_brain',
    apply(db) {
      const prevCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM memories').get();
      const prevCount = Number(prevCountRow?.cnt ?? 0);

      db.exec(`
        CREATE TABLE memories_v3 (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL CHECK (
            category IN (
              'profile', 'preferences', 'study', 'projects', 'routines', 'daily', 'tasks',
              'knowledge', 'dates', 'decisions', 'goals', 'weekly', 'conversations', 'archive'
            )
          ),
          layer TEXT NOT NULL DEFAULT 'semantic',
          normalized_key TEXT NOT NULL,
          value_payload TEXT NOT NULL,
          protection TEXT NOT NULL,
          source TEXT NOT NULL,
          confidence REAL NOT NULL DEFAULT 1.0,
          verification_state TEXT NOT NULL DEFAULT 'verified',
          importance INTEGER NOT NULL DEFAULT 3,
          tags_json TEXT NOT NULL DEFAULT '[]',
          related_json TEXT NOT NULL DEFAULT '[]',
          archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          UNIQUE (category, normalized_key)
        );

        INSERT INTO memories_v3 (
          id, category, layer, normalized_key, value_payload, protection, source,
          created_at, updated_at, revision
        )
        SELECT
          id,
          category,
          CASE
            WHEN category IN ('daily') THEN 'episodic'
            WHEN category IN ('projects') THEN 'project'
            WHEN category IN ('tasks') THEN 'prospective'
            WHEN category IN ('routines') THEN 'procedural'
            ELSE 'semantic'
          END,
          normalized_key,
          value_payload,
          protection,
          source,
          created_at,
          updated_at,
          revision
        FROM memories;
      `);

      const nextCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM memories_v3').get();
      if (Number(nextCountRow?.cnt ?? -1) !== prevCount) {
        throw new Error('Schema v3 migration row count verification failed; rolling back.');
      }

      db.exec(`
        DROP TABLE memories;
        ALTER TABLE memories_v3 RENAME TO memories;
      `);

      const existingCols = new Set(
        db.prepare('PRAGMA table_info(memory_settings)').all().map((r) => String(r.name))
      );
      const addCol = (colName, defSql) => {
        if (!existingCols.has(colName)) {
          db.exec(`ALTER TABLE memory_settings ADD COLUMN ${colName} ${defSql}`);
        }
      };
      addCol('local_tts_enabled', 'INTEGER NOT NULL DEFAULT 0');
      addCol('memory_mode', "TEXT NOT NULL DEFAULT 'manual'");
      addCol('embedding_model_id', `TEXT NOT NULL DEFAULT '${BUILTIN_EMBEDDING_MODEL_ID}'`);
      addCol('embedding_opt_in', 'INTEGER NOT NULL DEFAULT 0');
      addCol('weekly_summaries_enabled', 'INTEGER NOT NULL DEFAULT 0');

      // Preserve existing user preference: if suggest_memories_enabled was ON, initialize mode to 'suggest'.
      db.exec(`
        UPDATE memory_settings
        SET memory_mode = CASE WHEN suggest_memories_enabled = 1 THEN 'suggest' ELSE 'manual' END
        WHERE id = 1 AND memory_mode = 'manual';
      `);

      db.exec(`
        CREATE TABLE IF NOT EXISTS memory_vectors (
          memory_id TEXT PRIMARY KEY,
          model_id TEXT NOT NULL,
          dim INTEGER NOT NULL,
          vector_payload TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          checksum TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS project_records (
          project_slug TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          payload_encrypted TEXT NOT NULL,
          protection TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS memory_revisions (
          rev_id TEXT PRIMARY KEY,
          memory_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          prev_payload_encrypted TEXT,
          protection TEXT,
          change_reason TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);

      try {
        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
            memory_id UNINDEXED,
            category UNINDEXED,
            normalized_key,
            content,
            tags,
            tokenize = 'unicode61'
          );
        `);
      } catch {
        // FTS5 optional fallback when compiled without FTS5
      }
    },
  },
  {
    version: 4,
    name: 'phase14_13_persistent_conversations',
    apply(db) {
      // Additive columns on memories preserving all existing IDs, revisions, and links verbatim
      const memCols = new Set(
        db.prepare('PRAGMA table_info(memories)').all().map((r) => String(r.name))
      );
      if (!memCols.has('source_message_id')) {
        db.exec('ALTER TABLE memories ADD COLUMN source_message_id TEXT');
      }
      if (!memCols.has('source_conversation_id')) {
        db.exec('ALTER TABLE memories ADD COLUMN source_conversation_id TEXT');
      }
      if (!memCols.has('active_status')) {
        db.exec("ALTER TABLE memories ADD COLUMN active_status TEXT NOT NULL DEFAULT 'active'");
      }

      const settingCols = new Set(
        db.prepare('PRAGMA table_info(memory_settings)').all().map((r) => String(r.name))
      );
      const addSet = (name, defSql) => {
        if (!settingCols.has(name)) {
          db.exec(`ALTER TABLE memory_settings ADD COLUMN ${name} ${defSql}`);
        }
      };
      addSet('save_conversation_history', 'INTEGER NOT NULL DEFAULT 1');
      addSet('export_daily_summaries_obsidian', 'INTEGER NOT NULL DEFAULT 0');
      addSet('export_full_conversations_obsidian', 'INTEGER NOT NULL DEFAULT 0');
      addSet('mcp_local_enabled', 'INTEGER NOT NULL DEFAULT 1');
      addSet('mcp_external_servers_json', "TEXT NOT NULL DEFAULT '[]'");

      db.exec(`
        CREATE TABLE IF NOT EXISTS conversations (
          conversation_id TEXT PRIMARY KEY,
          session_id TEXT,
          title_encrypted TEXT NOT NULL,
          title_protection TEXT NOT NULL,
          language TEXT NOT NULL DEFAULT 'auto',
          project_slug TEXT,
          pinned INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0,
          is_private INTEGER NOT NULL DEFAULT 0,
          message_count INTEGER NOT NULL DEFAULT 0,
          last_message_preview_encrypted TEXT,
          last_message_protection TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(archived, pinned DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS messages (
          message_id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL,
          session_id TEXT,
          logical_turn_id TEXT NOT NULL,
          request_id TEXT,
          source_event_id TEXT,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
          content_encrypted TEXT NOT NULL,
          protection TEXT NOT NULL,
          modality TEXT NOT NULL DEFAULT 'text',
          language TEXT NOT NULL DEFAULT 'auto',
          project_slug TEXT,
          completion_state TEXT NOT NULL DEFAULT 'finalized',
          memory_refs_json TEXT NOT NULL DEFAULT '[]',
          tool_outcome_summary_encrypted TEXT,
          tool_outcome_protection TEXT,
          seq INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE (conversation_id, logical_turn_id, role)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_source_event
          ON messages(conversation_id, source_event_id)
          WHERE source_event_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_messages_conv_seq ON messages(conversation_id, seq ASC);

        CREATE TABLE IF NOT EXISTS conversation_summaries (
          summary_id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL UNIQUE,
          summary_encrypted TEXT NOT NULL,
          protection TEXT NOT NULL,
          message_count_covered INTEGER NOT NULL DEFAULT 0,
          source_message_ids_json TEXT NOT NULL DEFAULT '[]',
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS conversation_memory_links (
          link_id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL,
          message_id TEXT,
          memory_id TEXT NOT NULL,
          relation TEXT NOT NULL DEFAULT 'extracted',
          created_at INTEGER NOT NULL,
          UNIQUE (conversation_id, message_id, memory_id, relation)
        );

        CREATE TABLE IF NOT EXISTS message_events (
          event_id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL,
          message_id TEXT,
          event_type TEXT NOT NULL,
          payload_encrypted TEXT,
          protection TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_message_events_conv ON message_events(conversation_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS conversation_metadata (
          conversation_id TEXT NOT NULL,
          meta_key TEXT NOT NULL,
          meta_value_encrypted TEXT NOT NULL,
          protection TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (conversation_id, meta_key)
        );

        CREATE TABLE IF NOT EXISTS conversation_tokens (
          token_hash TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          PRIMARY KEY (token_hash, conversation_id, message_id)
        );
        CREATE INDEX IF NOT EXISTS idx_conversation_tokens_conv ON conversation_tokens(conversation_id);
      `);
    },
  },
  {
    version: 5,
    name: 'scope_conversation_events_to_session_and_role',
    apply(db) {
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_scoped_source_event
          ON messages(conversation_id, COALESCE(session_id, ''), role, source_event_id)
          WHERE source_event_id IS NOT NULL;
        DROP INDEX IF EXISTS idx_messages_source_event;
      `);
    },
  },
];

export const KNOWN_CLOUD_PROVIDERS = Object.freeze([
  'gemini',
  'openrouter',
  'meta',
  'omniroute',
  'freellmapi',
  'gateway',
]);

export const DEFAULT_PROVIDER_CAPABILITIES = Object.freeze({
  currentQuestion: false,
  recentHistory: false,
  memoryExcerpts: false,
  screenImages: false,
  documents: false,
  creativeUploads: false,
});

export function normalizeProviderPermissions(raw, legacyShareWithGemini = false) {
  let parsed = {};
  if (typeof raw === 'string' && raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === 'object') {
    parsed = raw;
  }
  const out = {};
  const keys = new Set([
    ...KNOWN_CLOUD_PROVIDERS,
    ...Object.keys(parsed).filter((k) => /^[a-z0-9_-]{2,32}$/i.test(k)),
  ]);
  for (const id of keys) {
    const entry = parsed[id] && typeof parsed[id] === 'object' ? parsed[id] : null;
    const isLegacyGemini = id === 'gemini' && !entry && Boolean(legacyShareWithGemini);
    out[id] = {
      currentQuestion: entry ? Boolean(entry.currentQuestion) : isLegacyGemini,
      recentHistory: entry ? Boolean(entry.recentHistory) : isLegacyGemini,
      memoryExcerpts: entry ? Boolean(entry.memoryExcerpts) : isLegacyGemini,
      screenImages: entry ? Boolean(entry.screenImages) : isLegacyGemini,
      documents: entry ? Boolean(entry.documents) : false,
      creativeUploads: entry ? Boolean(entry.creativeUploads) : false,
    };
  }
  return out;
}

export const DEFAULT_MEMORY_SETTINGS = Object.freeze({
  rememberEnabled: false,
  shareWithGemini: false,
  providerPermissions: normalizeProviderPermissions({}),
  proactiveEnabled: false,
  localTtsEnabled: false,
  localTtsVoice: null,
  localTtsRate: 1.0,
  localTtsVolume: 85,
  desktopPcControlEnabled: true,
  suggestMemoriesEnabled: false,
  memoryMode: 'manual',
  dailySummariesEnabled: false,
  weeklySummariesEnabled: false,
  embeddingModelId: BUILTIN_EMBEDDING_MODEL_ID,
  embeddingOptIn: false,
  storageMode: 'local',
  vaultPath: null,
  vaultLabel: null,
  vaultConnectedAt: null,
  lastSyncAt: null,
  vaultSyncPaused: false,
  saveConversationHistory: true,
  exportDailySummariesObsidian: false,
  exportFullConversationsObsidian: false,
  mcpLocalEnabled: true,
  mcpExternalServersJson: '[]',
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
    this.ftsSupported = false;
    this.lastRepairedVectorsCount = 0;
    this._vecCache = new Map();
    this._ftsSalt = null;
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
      db = new DatabaseSync(this.dbPath, { timeout: 5000 });
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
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
      this._ensureAdditiveSettingsColumns(db);
      this.db = db;
      this.ftsSupported = this._probeFts5(db);
      this.available = true;
      this.storageError = null;
      this._backfillMissingIndexesIfEmpty();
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

  _ensureAdditiveSettingsColumns(db) {
    const existingCols = new Set(
      db.prepare('PRAGMA table_info(memory_settings)').all().map((r) => String(r.name))
    );
    const addCol = (name, defSql) => {
      if (!existingCols.has(name)) {
        db.exec(`ALTER TABLE memory_settings ADD COLUMN ${name} ${defSql}`);
      }
    };
    addCol('local_tts_enabled', 'INTEGER NOT NULL DEFAULT 0');
    addCol('local_tts_voice', 'TEXT');
    addCol('local_tts_rate', 'REAL NOT NULL DEFAULT 1.0');
    addCol('local_tts_volume', 'INTEGER NOT NULL DEFAULT 85');
    addCol('memory_mode', "TEXT NOT NULL DEFAULT 'manual'");
    addCol('embedding_model_id', `TEXT NOT NULL DEFAULT '${BUILTIN_EMBEDDING_MODEL_ID}'`);
    addCol('embedding_opt_in', 'INTEGER NOT NULL DEFAULT 0');
    addCol('weekly_summaries_enabled', 'INTEGER NOT NULL DEFAULT 0');
    addCol('desktop_pc_control_enabled', 'INTEGER NOT NULL DEFAULT 1');
    addCol('save_conversation_history', 'INTEGER NOT NULL DEFAULT 1');
    addCol('export_daily_summaries_obsidian', 'INTEGER NOT NULL DEFAULT 0');
    addCol('export_full_conversations_obsidian', 'INTEGER NOT NULL DEFAULT 0');
    addCol('mcp_local_enabled', 'INTEGER NOT NULL DEFAULT 1');
    addCol('mcp_external_servers_json', "TEXT NOT NULL DEFAULT '[]'");
    addCol('provider_permissions_json', "TEXT NOT NULL DEFAULT '{}'");
  }

  _probeFts5(db) {
    try {
      const row = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memories_fts'")
        .get();
      if (!row) {
        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
            memory_id UNINDEXED,
            category UNINDEXED,
            normalized_key,
            content,
            tags,
            tokenize = 'unicode61'
          );
        `);
      }
      return true;
    } catch {
      return false;
    }
  }

  _backfillMissingIndexesIfEmpty() {
    if (!this.db) return;
    try {
      const memCount = Number(this.db.prepare('SELECT COUNT(*) AS cnt FROM memories').get()?.cnt ?? 0);
      if (memCount === 0) return;
      const vecCount = Number(this.db.prepare('SELECT COUNT(*) AS cnt FROM memory_vectors').get()?.cnt ?? 0);
      if (vecCount < memCount) {
        this.rebuildIndexes();
      } else if (this.ftsSupported) {
        const ftsCount = Number(this.db.prepare('SELECT COUNT(*) AS cnt FROM memories_fts').get()?.cnt ?? 0);
        if (ftsCount < memCount) {
          this.rebuildIndexes();
        }
      }
    } catch {
      // Non-fatal lazy index backfill
    }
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
      ftsSupported: this.ftsSupported,
      lastRepairedVectorsCount: this.lastRepairedVectorsCount,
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
          `SELECT remember_enabled, share_with_gemini, proactive_enabled, local_tts_enabled,
                  local_tts_voice, local_tts_rate, local_tts_volume,
                  storage_mode, vault_path, vault_label, vault_connected_at,
                  last_sync_at, vault_sync_paused, suggest_memories_enabled,
                  memory_mode, daily_summaries_enabled, weekly_summaries_enabled,
                  embedding_model_id, embedding_opt_in, desktop_pc_control_enabled,
                  save_conversation_history, export_daily_summaries_obsidian,
                  export_full_conversations_obsidian, mcp_local_enabled, mcp_external_servers_json,
                  provider_permissions_json
           FROM memory_settings WHERE id = 1`
        )
        .get();
      if (!row) {
        return { ok: true, settings: { ...DEFAULT_MEMORY_SETTINGS } };
      }
      const legacyGemini = Boolean(row.share_with_gemini);
      const providerPermissions = normalizeProviderPermissions(row.provider_permissions_json, legacyGemini);
      const rawMode = String(row.memory_mode || '');
      const suggestOn = Boolean(row.suggest_memories_enabled);
      const memoryMode =
        rawMode === 'auto' || rawMode === 'suggest' || rawMode === 'manual'
          ? rawMode
          : suggestOn
            ? 'suggest'
            : 'manual';
      return {
        ok: true,
        settings: {
          rememberEnabled: Boolean(row.remember_enabled),
          shareWithGemini: legacyGemini,
          providerPermissions,
          proactiveEnabled: Boolean(row.proactive_enabled),
          localTtsEnabled: Boolean(row.local_tts_enabled),
          localTtsVoice: typeof row.local_tts_voice === 'string' && row.local_tts_voice.trim()
            ? row.local_tts_voice.trim()
            : null,
          localTtsRate: Number.isFinite(Number(row.local_tts_rate))
            ? Math.min(1.6, Math.max(0.6, Number(row.local_tts_rate)))
            : 1.0,
          localTtsVolume: Number.isFinite(Number(row.local_tts_volume))
            ? Math.min(100, Math.max(0, Math.round(Number(row.local_tts_volume))))
            : 85,
          storageMode: row.storage_mode === 'obsidian' ? 'obsidian' : 'local',
          vaultPath: row.vault_path || null,
          vaultLabel: row.vault_label || null,
          vaultConnectedAt: row.vault_connected_at ? Number(row.vault_connected_at) : null,
          lastSyncAt: row.last_sync_at ? Number(row.last_sync_at) : null,
          vaultSyncPaused: Boolean(row.vault_sync_paused),
          suggestMemoriesEnabled: suggestOn || memoryMode === 'suggest',
          memoryMode,
          dailySummariesEnabled: Boolean(row.daily_summaries_enabled),
          weeklySummariesEnabled: Boolean(row.weekly_summaries_enabled),
          embeddingModelId: row.embedding_model_id || BUILTIN_EMBEDDING_MODEL_ID,
          embeddingOptIn: Boolean(row.embedding_opt_in),
          desktopPcControlEnabled:
            row.desktop_pc_control_enabled === undefined || row.desktop_pc_control_enabled === null
              ? true
              : Boolean(row.desktop_pc_control_enabled),
          saveConversationHistory:
            row.save_conversation_history === undefined || row.save_conversation_history === null
              ? true
              : Boolean(row.save_conversation_history),
          exportDailySummariesObsidian: Boolean(row.export_daily_summaries_obsidian),
          exportFullConversationsObsidian: Boolean(row.export_full_conversations_obsidian),
          mcpLocalEnabled:
            row.mcp_local_enabled === undefined || row.mcp_local_enabled === null
              ? true
              : Boolean(row.mcp_local_enabled),
          mcpExternalServersJson: typeof row.mcp_external_servers_json === 'string' && row.mcp_external_servers_json.trim()
            ? row.mcp_external_servers_json
            : '[]',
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
      const cur = currentRes.settings;
      let nextMode = cur.memoryMode || 'manual';
      let nextSuggest = cur.suggestMemoriesEnabled;
      if (patch.memoryMode === 'manual' || patch.memoryMode === 'suggest' || patch.memoryMode === 'auto') {
        nextMode = patch.memoryMode;
        nextSuggest = patch.memoryMode === 'suggest';
      } else if (typeof patch.suggestMemoriesEnabled === 'boolean') {
        nextSuggest = patch.suggestMemoriesEnabled;
        if (nextSuggest && nextMode === 'manual') nextMode = 'suggest';
        if (!nextSuggest && nextMode === 'suggest') nextMode = 'manual';
      }
      const nextPerms = normalizeProviderPermissions(cur.providerPermissions || {}, cur.shareWithGemini);
      if (typeof patch.shareWithGemini === 'boolean') {
        nextPerms.gemini = {
          ...nextPerms.gemini,
          currentQuestion: patch.shareWithGemini,
          recentHistory: patch.shareWithGemini,
          memoryExcerpts: patch.shareWithGemini,
          screenImages: patch.shareWithGemini,
        };
      }
      if (patch.providerPermissions && typeof patch.providerPermissions === 'object') {
        for (const [provId, caps] of Object.entries(patch.providerPermissions)) {
          if (!/^[a-z0-9_-]{2,32}$/i.test(provId) || !caps || typeof caps !== 'object') continue;
          const base = nextPerms[provId] || { ...DEFAULT_PROVIDER_CAPABILITIES };
          nextPerms[provId] = {
            currentQuestion: typeof caps.currentQuestion === 'boolean' ? caps.currentQuestion : base.currentQuestion,
            recentHistory: typeof caps.recentHistory === 'boolean' ? caps.recentHistory : base.recentHistory,
            memoryExcerpts: typeof caps.memoryExcerpts === 'boolean' ? caps.memoryExcerpts : base.memoryExcerpts,
            screenImages: typeof caps.screenImages === 'boolean' ? caps.screenImages : base.screenImages,
            documents: typeof caps.documents === 'boolean' ? caps.documents : base.documents,
            creativeUploads: typeof caps.creativeUploads === 'boolean' ? caps.creativeUploads : base.creativeUploads,
          };
        }
      }
      const next = {
        rememberEnabled:
          typeof patch.rememberEnabled === 'boolean' ? patch.rememberEnabled : cur.rememberEnabled,
        shareWithGemini:
          typeof patch.shareWithGemini === 'boolean'
            ? patch.shareWithGemini
            : Boolean(nextPerms.gemini?.memoryExcerpts),
        providerPermissions: nextPerms,
        proactiveEnabled:
          typeof patch.proactiveEnabled === 'boolean' ? patch.proactiveEnabled : cur.proactiveEnabled,
        localTtsEnabled:
          typeof patch.localTtsEnabled === 'boolean' ? patch.localTtsEnabled : cur.localTtsEnabled,
        localTtsVoice:
          patch.localTtsVoice === null
            ? null
            : typeof patch.localTtsVoice === 'string'
              ? (patch.localTtsVoice.trim() || null)
              : (cur.localTtsVoice ?? null),
        localTtsRate:
          typeof patch.localTtsRate === 'number' && Number.isFinite(patch.localTtsRate)
            ? Math.min(1.6, Math.max(0.6, Number(patch.localTtsRate.toFixed(2))))
            : (cur.localTtsRate ?? 1.0),
        localTtsVolume:
          typeof patch.localTtsVolume === 'number' && Number.isFinite(patch.localTtsVolume)
            ? Math.min(100, Math.max(0, Math.round(patch.localTtsVolume)))
            : (cur.localTtsVolume ?? 85),
        storageMode:
          patch.storageMode === 'obsidian' || patch.storageMode === 'local'
            ? patch.storageMode
            : cur.storageMode,
        vaultPath:
          patch.vaultPath === null || typeof patch.vaultPath === 'string'
            ? patch.vaultPath
            : cur.vaultPath,
        vaultLabel:
          patch.vaultLabel === null || typeof patch.vaultLabel === 'string'
            ? patch.vaultLabel
            : cur.vaultLabel,
        vaultConnectedAt:
          patch.vaultConnectedAt === null || typeof patch.vaultConnectedAt === 'number'
            ? patch.vaultConnectedAt
            : cur.vaultConnectedAt,
        lastSyncAt:
          patch.lastSyncAt === null || typeof patch.lastSyncAt === 'number'
            ? patch.lastSyncAt
            : cur.lastSyncAt,
        vaultSyncPaused:
          typeof patch.vaultSyncPaused === 'boolean' ? patch.vaultSyncPaused : cur.vaultSyncPaused,
        suggestMemoriesEnabled: nextSuggest,
        memoryMode: nextMode,
        dailySummariesEnabled:
          typeof patch.dailySummariesEnabled === 'boolean'
            ? patch.dailySummariesEnabled
            : cur.dailySummariesEnabled,
        weeklySummariesEnabled:
          typeof patch.weeklySummariesEnabled === 'boolean'
            ? patch.weeklySummariesEnabled
            : cur.weeklySummariesEnabled,
        embeddingModelId:
          typeof patch.embeddingModelId === 'string' && patch.embeddingModelId.trim()
            ? patch.embeddingModelId.trim()
            : cur.embeddingModelId || BUILTIN_EMBEDDING_MODEL_ID,
        embeddingOptIn:
          typeof patch.embeddingOptIn === 'boolean' ? patch.embeddingOptIn : cur.embeddingOptIn,
        desktopPcControlEnabled:
          typeof patch.desktopPcControlEnabled === 'boolean'
            ? patch.desktopPcControlEnabled
            : (cur.desktopPcControlEnabled ?? true),
        saveConversationHistory:
          typeof patch.saveConversationHistory === 'boolean'
            ? patch.saveConversationHistory
            : (cur.saveConversationHistory ?? true),
        exportDailySummariesObsidian:
          typeof patch.exportDailySummariesObsidian === 'boolean'
            ? patch.exportDailySummariesObsidian
            : Boolean(cur.exportDailySummariesObsidian),
        exportFullConversationsObsidian:
          typeof patch.exportFullConversationsObsidian === 'boolean'
            ? patch.exportFullConversationsObsidian
            : Boolean(cur.exportFullConversationsObsidian),
        mcpLocalEnabled:
          typeof patch.mcpLocalEnabled === 'boolean'
            ? patch.mcpLocalEnabled
            : (cur.mcpLocalEnabled ?? true),
        mcpExternalServersJson:
          typeof patch.mcpExternalServersJson === 'string'
            ? patch.mcpExternalServersJson
            : (cur.mcpExternalServersJson ?? '[]'),
      };
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db
          .prepare(
            `UPDATE memory_settings
             SET remember_enabled = ?, share_with_gemini = ?, proactive_enabled = ?, local_tts_enabled = ?,
                 local_tts_voice = ?, local_tts_rate = ?, local_tts_volume = ?,
                 storage_mode = ?, vault_path = ?, vault_label = ?, vault_connected_at = ?,
                 last_sync_at = ?, vault_sync_paused = ?, suggest_memories_enabled = ?,
                 memory_mode = ?, daily_summaries_enabled = ?, weekly_summaries_enabled = ?,
                 embedding_model_id = ?, embedding_opt_in = ?, desktop_pc_control_enabled = ?,
                 save_conversation_history = ?, export_daily_summaries_obsidian = ?,
                 export_full_conversations_obsidian = ?, mcp_local_enabled = ?, mcp_external_servers_json = ?,
                 provider_permissions_json = ?, updated_at = ?
             WHERE id = 1`
          )
          .run(
            next.rememberEnabled ? 1 : 0,
            next.shareWithGemini ? 1 : 0,
            next.proactiveEnabled ? 1 : 0,
            next.localTtsEnabled ? 1 : 0,
            next.localTtsVoice,
            next.localTtsRate,
            next.localTtsVolume,
            next.storageMode,
            next.vaultPath,
            next.vaultLabel,
            next.vaultConnectedAt,
            next.lastSyncAt,
            next.vaultSyncPaused ? 1 : 0,
            next.suggestMemoriesEnabled ? 1 : 0,
            next.memoryMode,
            next.dailySummariesEnabled ? 1 : 0,
            next.weeklySummariesEnabled ? 1 : 0,
            next.embeddingModelId,
            next.embeddingOptIn ? 1 : 0,
            next.desktopPcControlEnabled ? 1 : 0,
            next.saveConversationHistory ? 1 : 0,
            next.exportDailySummariesObsidian ? 1 : 0,
            next.exportFullConversationsObsidian ? 1 : 0,
            next.mcpLocalEnabled ? 1 : 0,
            next.mcpExternalServersJson,
            JSON.stringify(next.providerPermissions || {}),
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
    let tags = [];
    let related = [];
    try {
      tags = Array.isArray(JSON.parse(row.tags_json || '[]')) ? JSON.parse(row.tags_json || '[]') : [];
    } catch {
      tags = [];
    }
    try {
      related = Array.isArray(JSON.parse(row.related_json || '[]')) ? JSON.parse(row.related_json || '[]') : [];
    } catch {
      related = [];
    }
    const baseMeta = {
      layer: MEMORY_LAYERS.includes(row.layer) ? row.layer : defaultLayerForCategory(row.category),
      confidence: Number.isFinite(Number(row.confidence)) ? Number(row.confidence) : 1.0,
      verificationState: String(row.verification_state || 'verified'),
      importance: Number.isFinite(Number(row.importance)) ? Number(row.importance) : 3,
      tags,
      related,
      archived: Boolean(row.archived),
      sourceMessageId: row.source_message_id || null,
      sourceConversationId: row.source_conversation_id || null,
      activeStatus: String(row.active_status || 'active'),
    };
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
        ...baseMeta,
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
        ...baseMeta,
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
          `SELECT id, category, layer, normalized_key, value_payload, protection, source,
                  confidence, verification_state, importance, tags_json, related_json, archived,
                  source_message_id, source_conversation_id, active_status,
                  created_at, updated_at, revision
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
          `SELECT id, category, layer, normalized_key, value_payload, protection, source,
                  confidence, verification_state, importance, tags_json, related_json, archived,
                  source_message_id, source_conversation_id, active_status,
                  created_at, updated_at, revision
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
          `SELECT id, category, layer, normalized_key, value_payload, protection, source,
                  confidence, verification_state, importance, tags_json, related_json, archived,
                  source_message_id, source_conversation_id, active_status,
                  created_at, updated_at, revision
           FROM memories
           WHERE id = ?`
        )
        .get(id);
      return row ? this._hydrateRow(row) : null;
    } catch {
      return null;
    }
  }

  _getOrCreateFtsSalt() {
    if (this._ftsSalt) return this._ftsSalt;
    if (!this.db) return 'fallback-salt';
    try {
      const row = this.db.prepare("SELECT value FROM brain_meta WHERE key = 'fts_salt_enc'").get();
      if (row && typeof row.value === 'string' && row.value) {
        const parsed = JSON.parse(row.value);
        this._ftsSalt = this.crypto.decrypt(parsed.payload, parsed.protection);
        return this._ftsSalt;
      }
      const rawSalt = crypto.randomBytes(16).toString('hex');
      const enc = this.crypto.encrypt(rawSalt);
      this.db
        .prepare("INSERT OR REPLACE INTO brain_meta (key, value) VALUES ('fts_salt_enc', ?)")
        .run(JSON.stringify(enc));
      this._ftsSalt = rawSalt;
      return rawSalt;
    } catch {
      this._ftsSalt = 'naina-fts-local';
      return this._ftsSalt;
    }
  }

  _upsertFtsAndVectorForItem(item, modelId = BUILTIN_EMBEDDING_MODEL_ID) {
    if (!this.db || !item || item.decryptError || !item.displayValue) return;
    const salt = this._getOrCreateFtsSalt();
    const keyTokens = extractBlindedFtsTokens(String(item.normalizedKey || '').replace(/_/g, ' '), salt);
    const valTokens = extractBlindedFtsTokens(item.displayValue, salt);
    const tagTokens = extractBlindedFtsTokens(Array.isArray(item.tags) ? item.tags.join(' ') : '', salt);

    if (this.ftsSupported) {
      try {
        this.db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(String(item.id));
        this.db
          .prepare(
            'INSERT INTO memories_fts (memory_id, category, normalized_key, content, tags) VALUES (?, ?, ?, ?, ?)'
          )
          .run(
            String(item.id),
            String(item.category),
            keyTokens.join(' '),
            valTokens.join(' '),
            tagTokens.join(' ')
          );
      } catch {
        // fallback gracefully if FTS table busy/corrupt
      }
    }

    try {
      const contentHash = computeVectorContentHash(item.displayValue, item.category, item.normalizedKey);
      const vec = vectorizeText(item.displayValue, {
        category: item.category,
        normalizedKey: item.normalizedKey,
      });
      const rec = encodeVectorRecord(vec, contentHash, modelId);
      this.db
        .prepare(
          `INSERT INTO memory_vectors (memory_id, model_id, dim, vector_payload, content_hash, checksum, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(memory_id) DO UPDATE SET
             model_id = excluded.model_id,
             dim = excluded.dim,
             vector_payload = excluded.vector_payload,
             content_hash = excluded.content_hash,
             checksum = excluded.checksum,
             updated_at = excluded.updated_at`
        )
        .run(
          String(item.id),
          rec.modelId,
          rec.dim,
          rec.vectorPayload,
          rec.contentHash,
          rec.checksum,
          this.nowFn()
        );
      const fresh = vectorizeText(item.displayValue, {
        category: item.category,
        normalizedKey: item.normalizedKey,
      });
      this._vecCache.set(String(item.id), { contentHash, vec: fresh });
    } catch {
      // Non-fatal
    }
  }

  _deleteFtsAndVectorForId(memoryId) {
    if (!this.db || !memoryId) return;
    this._vecCache.delete(String(memoryId));
    if (this.ftsSupported) {
      try {
        this.db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(String(memoryId));
      } catch {
        // ignore
      }
    }
    try {
      this.db.prepare('DELETE FROM memory_vectors WHERE memory_id = ?').run(String(memoryId));
    } catch {
      // ignore
    }
    try {
      this.db.prepare('DELETE FROM memory_neural_vectors WHERE memory_id = ?').run(String(memoryId));
    } catch {
      // ignore
    }
    if (this._neuralVecCache) {
      for (const cache of this._neuralVecCache.values()) {
        cache.delete(String(memoryId));
      }
    }
  }

  searchFts(queryText, limit = 30) {
    if (!this.available || !this.db || !this.ftsSupported) return new Map();
    const salt = this._getOrCreateFtsSalt();
    const blindedTokens = extractBlindedFtsTokens(queryText, salt).slice(0, 8);
    if (blindedTokens.length === 0) return new Map();
    const matchExpr = blindedTokens.map((t) => `"${t}"`).join(' OR ');
    try {
      const rows = this.db
        .prepare(
          `SELECT memory_id, bm25(memories_fts) AS rank
           FROM memories_fts
           WHERE memories_fts MATCH ?
           ORDER BY rank ASC
           LIMIT ?`
        )
        .all(matchExpr, limit);
      const scores = new Map();
      for (const r of rows) {
        // SQLite FTS5 bm25() is negative (more negative = better match)
        const bm = Number(r.rank ?? 0);
        const normScore = Number.isFinite(bm) ? Math.max(0.5, 6.0 / (1 + Math.max(0, Math.abs(bm)))) : 1.0;
        scores.set(String(r.memory_id), normScore);
      }
      return scores;
    } catch {
      return new Map();
    }
  }

  getVerifiedVectorMap(items = []) {
    const map = new Map();
    let repaired = 0;
    if (!this.available || !this.db) return { vectors: map, repaired };

    // Fast warm path: if all requested items already match cached SHA-256 content hashes in RAM, zero SQLite/base64 overhead!
    let allCached = items.length > 0;
    for (const item of items) {
      if (!item || item.decryptError || !item.displayValue) continue;
      const expectedHash = computeVectorContentHash(item.displayValue, item.category, item.normalizedKey);
      const cached = this._vecCache.get(String(item.id));
      if (!cached || cached.contentHash !== expectedHash) {
        allCached = false;
        break;
      }
      map.set(String(item.id), cached.vec);
    }
    if (allCached) {
      this.lastRepairedVectorsCount = 0;
      return { vectors: map, repaired: 0 };
    }

    map.clear();
    const modelId = this.getSettings().settings?.embeddingModelId || BUILTIN_EMBEDDING_MODEL_ID;
    let rowsById = new Map();
    try {
      const rows = this.db.prepare('SELECT * FROM memory_vectors').all();
      rowsById = new Map(rows.map((r) => [String(r.memory_id), r]));
    } catch {
      rowsById = new Map();
    }

    for (const item of items) {
      if (!item || item.decryptError || !item.displayValue) continue;
      const expectedHash = computeVectorContentHash(item.displayValue, item.category, item.normalizedKey);
      const cached = this._vecCache.get(String(item.id));
      if (cached && cached.contentHash === expectedHash && rowsById.has(String(item.id))) {
        const rowCheck = rowsById.get(String(item.id));
        if (rowCheck && rowCheck.checksum) {
          map.set(String(item.id), cached.vec);
          continue;
        }
      }
      const row = rowsById.get(String(item.id));
      const check = row ? decodeAndVerifyVectorRecord(row, expectedHash) : { valid: false, reason: 'missing' };
      if (check.valid) {
        this._vecCache.set(String(item.id), { contentHash: expectedHash, vec: check.vector });
        map.set(String(item.id), check.vector);
      } else {
        // Automatic self-healing recovery on missing or corrupted vector rows!
        this._upsertFtsAndVectorForItem(item, modelId);
        repaired += 1;
        const fresh = vectorizeText(item.displayValue, {
          category: item.category,
          normalizedKey: item.normalizedKey,
        });
        this._vecCache.set(String(item.id), { contentHash: expectedHash, vec: fresh });
        map.set(String(item.id), fresh);
      }
    }
    this.lastRepairedVectorsCount = repaired;
    return { vectors: map, repaired };
  }

  rebuildIndexes() {
    if (!this.available || !this.db) {
      return { ok: false, error: this.storageError };
    }
    this._vecCache.clear();
    const startMs = Date.now();
    const listed = this.listAll();
    if (!listed.ok) return { ok: false, error: listed.error };
    const modelId = this.getSettings().settings?.embeddingModelId || BUILTIN_EMBEDDING_MODEL_ID;
    try {
      this.db.prepare('DELETE FROM memory_vectors').run();
      try {
        this.db.prepare('DELETE FROM memory_neural_vectors').run();
        this._neuralVecCache?.clear();
      } catch {
        // ignore if table not yet created
      }
      if (this.ftsSupported) {
        try {
          this.db.prepare('DELETE FROM memories_fts').run();
        } catch {
          // recreate if FTS virtual table damaged
          try {
            this.db.exec('DROP TABLE IF EXISTS memories_fts;');
            this.ftsSupported = this._probeFts5(this.db);
          } catch {
            this.ftsSupported = false;
          }
        }
      }
      let indexed = 0;
      for (const item of listed.items) {
        if (item.decryptError || !item.displayValue) continue;
        this._upsertFtsAndVectorForItem(item, modelId);
        indexed += 1;
      }
      return {
        ok: true,
        indexedCount: indexed,
        ftsSupported: this.ftsSupported,
        modelId,
        durationMs: Math.max(0, Date.now() - startMs),
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  inspectIndexStats() {
    if (!this.available || !this.db) return { available: false, memoryCount: 0, vectorCount: 0, ftsCount: 0 };
    const memoryCount = Number(this.db.prepare('SELECT COUNT(*) AS c FROM memories').get()?.c ?? 0);
    const vectorCount = Number(this.db.prepare('SELECT COUNT(*) AS c FROM memory_vectors').get()?.c ?? 0);
    let ftsCount = 0;
    if (this.ftsSupported) {
      try {
        ftsCount = Number(this.db.prepare('SELECT COUNT(*) AS c FROM memories_fts').get()?.c ?? 0);
      } catch {
        ftsCount = 0;
      }
    }
    return {
      available: true,
      ftsSupported: this.ftsSupported,
      memoryCount,
      vectorCount,
      ftsCount,
      repairedVectorsCount: this.lastRepairedVectorsCount,
    };
  }

  saveProjectRecord(slug, record) {
    if (!this.available || !this.db || !slug) return { ok: false };
    const cleanSlug = normalizeMemoryKey(slug);
    const displayName = String(record?.name || record?.displayName || cleanSlug).trim().slice(0, 80);
    const enc = this.crypto.encrypt(JSON.stringify(record || {}));
    const now = this.nowFn();
    this.db
      .prepare(
        `INSERT INTO project_records (project_slug, display_name, payload_encrypted, protection, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(project_slug) DO UPDATE SET
           display_name = excluded.display_name,
           payload_encrypted = excluded.payload_encrypted,
           protection = excluded.protection,
           updated_at = excluded.updated_at`
      )
      .run(cleanSlug, displayName, enc.payload, enc.protection, now);
    return { ok: true, projectSlug: cleanSlug, displayName, updatedAt: now };
  }

  getProjectRecord(slug) {
    if (!this.available || !this.db || !slug) return null;
    const row = this.db
      .prepare('SELECT * FROM project_records WHERE project_slug = ?')
      .get(normalizeMemoryKey(slug));
    if (!row) return null;
    try {
      const parsed = JSON.parse(this.crypto.decrypt(row.payload_encrypted, row.protection));
      return { projectSlug: row.project_slug, displayName: row.display_name, updatedAt: Number(row.updated_at), ...parsed };
    } catch {
      return null;
    }
  }

  listProjectRecords() {
    if (!this.available || !this.db) return [];
    const rows = this.db.prepare('SELECT * FROM project_records ORDER BY updated_at DESC').all();
    const out = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(this.crypto.decrypt(row.payload_encrypted, row.protection));
        out.push({ projectSlug: row.project_slug, displayName: row.display_name, updatedAt: Number(row.updated_at), ...parsed });
      } catch {
        // skip undecryptable
      }
    }
    return out;
  }

  listRevisions(memoryId) {
    if (!this.available || !this.db || !memoryId) return [];
    const rows = this.db
      .prepare('SELECT * FROM memory_revisions WHERE memory_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(String(memoryId));
    return rows.map((r) => {
      let prevValue = '';
      try {
        if (r.prev_payload_encrypted) prevValue = this.crypto.decrypt(r.prev_payload_encrypted, r.protection);
      } catch {
        prevValue = '[unreadable]';
      }
      return {
        revId: String(r.rev_id),
        revision: Number(r.revision),
        prevValue,
        reason: String(r.change_reason),
        createdAt: Number(r.created_at),
      };
    });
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
    allowDailySummary = false,
    allowStructuredBody = false,
    layer = null,
    confidence = null,
    verificationState = null,
    importance = null,
    tags = null,
    related = null,
    archived = null,
    changeReason = 'updated',
    sourceMessageId = null,
    sourceConversationId = null,
    activeStatus = 'active',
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

    const isStructured =
      (allowDailySummary && (validCategory === 'daily' || validCategory === 'weekly')) ||
      (allowStructuredBody &&
        (validCategory === 'daily' ||
          validCategory === 'weekly' ||
          validCategory === 'projects' ||
          validCategory === 'decisions' ||
          validCategory === 'conversations'));

    let cleanValue;
    if (isStructured) {
      cleanValue = String(displayValue ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_DAILY_SUMMARY_LEN);
      if (!cleanValue) {
        return { ok: false, code: 'empty_value', error: 'Memory content cannot be empty.' };
      }
      for (const line of cleanValue.split('\n')) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        const guard = detectSensitiveOrForbiddenMemory(trimmedLine.slice(0, 240));
        if (guard.blocked && guard.reason !== 'value_too_long') {
          return { ok: false, code: guard.reason, error: guard.message };
        }
      }
    } else {
      cleanValue = normalizeDisplayValue(displayValue);
      const guard = detectSensitiveOrForbiddenMemory(cleanValue);
      if (guard.blocked) {
        return { ok: false, code: guard.reason, error: guard.message };
      }
    }

    const cleanKey = normalizeMemoryKey(normalizedKey, cleanValue);
    const now = this.nowFn();
    const encrypted = this.crypto.encrypt(cleanValue);
    const resolvedLayer = MEMORY_LAYERS.includes(layer) ? layer : defaultLayerForCategory(validCategory);
    const resolvedConfidence =
      confidence !== null && Number.isFinite(Number(confidence))
        ? Math.max(0.1, Math.min(1.0, Number(confidence)))
        : 1.0;
    const resolvedVerState =
      typeof verificationState === 'string' && verificationState.trim()
        ? verificationState.trim().slice(0, 24)
        : 'verified';
    const resolvedImportance =
      importance !== null && Number.isFinite(Number(importance))
        ? Math.max(1, Math.min(5, Math.round(Number(importance))))
        : 3;
    const resolvedTagsJson = JSON.stringify(
      Array.isArray(tags) ? tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : []
    );
    const resolvedRelatedJson = JSON.stringify(
      Array.isArray(related) ? related.map((r) => String(r).trim()).filter(Boolean).slice(0, 12) : []
    );
    const resolvedArchived = archived === true ? 1 : 0;

    const useSavepoint = Boolean(this.db.isTransaction);
    const spName = `sp_mem_${this._mutationSeq + 1}`;
    const beginTx = () => this.db.exec(useSavepoint ? `SAVEPOINT ${spName};` : 'BEGIN IMMEDIATE;');
    const commitTx = () => this.db.exec(useSavepoint ? `RELEASE SAVEPOINT ${spName};` : 'COMMIT;');
    const rollbackTx = () =>
      this.db.exec(useSavepoint ? `ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};` : 'ROLLBACK;');

    try {
      beginTx();
      try {
        if (id) {
          const existingRow = this.db
            .prepare('SELECT id, revision, value_payload, protection, tags_json, related_json, importance, archived FROM memories WHERE id = ?')
            .get(id);
          if (!existingRow) {
            rollbackTx();
            return { ok: false, code: 'not_found', error: 'Memory entry no longer exists.' };
          }
          if (expectedRevision !== null && Number(existingRow.revision) !== Number(expectedRevision)) {
            rollbackTx();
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
            rollbackTx();
            return {
              ok: false,
              code: 'duplicate_key',
              error: 'Another memory with the same category and key already exists.',
            };
          }
          this.db
            .prepare(
              `INSERT INTO memory_revisions (rev_id, memory_id, revision, prev_payload_encrypted, protection, change_reason, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              id,
              Number(existingRow.revision),
              existingRow.value_payload,
              existingRow.protection,
              String(changeReason || 'updated').slice(0, 48),
              now
            );
          this.db
            .prepare(
              `UPDATE memories
               SET category = ?, layer = ?, normalized_key = ?, value_payload = ?, protection = ?, source = ?,
                   confidence = ?, verification_state = ?, importance = ?, tags_json = ?, related_json = ?, archived = ?,
                   source_message_id = COALESCE(?, source_message_id),
                   source_conversation_id = COALESCE(?, source_conversation_id),
                   active_status = ?,
                   updated_at = ?, revision = revision + 1
               WHERE id = ?`
            )
            .run(
              validCategory,
              resolvedLayer,
              cleanKey,
              encrypted.payload,
              encrypted.protection,
              String(source || 'ui_manual').slice(0, 32),
              resolvedConfidence,
              resolvedVerState,
              importance !== null ? resolvedImportance : Number(existingRow.importance ?? 3),
              Array.isArray(tags) ? resolvedTagsJson : String(existingRow.tags_json || '[]'),
              Array.isArray(related) ? resolvedRelatedJson : String(existingRow.related_json || '[]'),
              archived !== null ? resolvedArchived : Number(existingRow.archived ?? 0),
              sourceMessageId ? String(sourceMessageId) : null,
              sourceConversationId ? String(sourceConversationId) : null,
              String(activeStatus || 'active'),
              now,
              id
            );
          commitTx();
          const updatedItem = this.findById(id);
          if (updatedItem) this._upsertFtsAndVectorForItem(updatedItem);
          return { ok: true, action: 'updated', item: updatedItem };
        }

        const existingSameKey = this.db
          .prepare(
            'SELECT id, value_payload, protection, revision, tags_json, related_json, importance, archived FROM memories WHERE category = ? AND normalized_key = ?'
          )
          .get(validCategory, cleanKey);

        if (existingSameKey) {
          if (
            expectedRevision !== null &&
            Number(existingSameKey.revision) !== Number(expectedRevision)
          ) {
            rollbackTx();
            return {
              ok: false,
              code: 'revision_mismatch',
              error: 'Memory changed before confirmation; review the latest version first.',
            };
          }
          const hydratedExisting = this._hydrateRow(existingSameKey);
          if (
            archived === null &&
            !hydratedExisting.decryptError &&
            hydratedExisting.displayValue.toLowerCase() === cleanValue.toLowerCase()
          ) {
            commitTx();
            const existingItem = this.findById(existingSameKey.id);
            if (existingItem) this._upsertFtsAndVectorForItem(existingItem);
            return {
              ok: true,
              action: 'deduplicated',
              item: existingItem,
            };
          }
          this.db
            .prepare(
              `INSERT INTO memory_revisions (rev_id, memory_id, revision, prev_payload_encrypted, protection, change_reason, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              existingSameKey.id,
              Number(existingSameKey.revision),
              existingSameKey.value_payload,
              existingSameKey.protection,
              String(changeReason || 'updated').slice(0, 48),
              now
            );
          this.db
            .prepare(
              `UPDATE memories
               SET layer = ?, value_payload = ?, protection = ?, source = ?,
                   confidence = ?, verification_state = ?, importance = ?, tags_json = ?, related_json = ?, archived = ?,
                   source_message_id = COALESCE(?, source_message_id),
                   source_conversation_id = COALESCE(?, source_conversation_id),
                   active_status = ?,
                   updated_at = ?, revision = revision + 1
               WHERE id = ?`
            )
            .run(
              resolvedLayer,
              encrypted.payload,
              encrypted.protection,
              String(source || 'ui_manual').slice(0, 32),
              resolvedConfidence,
              resolvedVerState,
              importance !== null ? resolvedImportance : Number(existingSameKey.importance ?? 3),
              Array.isArray(tags) ? resolvedTagsJson : String(existingSameKey.tags_json || '[]'),
              Array.isArray(related) ? resolvedRelatedJson : String(existingSameKey.related_json || '[]'),
              archived !== null ? resolvedArchived : Number(existingSameKey.archived ?? 0),
              sourceMessageId ? String(sourceMessageId) : null,
              sourceConversationId ? String(sourceConversationId) : null,
              String(activeStatus || 'active'),
              now,
              existingSameKey.id
            );
          commitTx();
          const updatedItem = this.findById(existingSameKey.id);
          if (updatedItem) this._upsertFtsAndVectorForItem(updatedItem);
          return { ok: true, action: 'updated', item: updatedItem };
        }

        const newId = crypto.randomUUID();
        this.db
          .prepare(
            `INSERT INTO memories (id, category, layer, normalized_key, value_payload, protection, source, confidence, verification_state, importance, tags_json, related_json, archived, source_message_id, source_conversation_id, active_status, created_at, updated_at, revision)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
          )
          .run(
            newId,
            validCategory,
            resolvedLayer,
            cleanKey,
            encrypted.payload,
            encrypted.protection,
            String(source || 'ui_manual').slice(0, 32),
            resolvedConfidence,
            resolvedVerState,
            resolvedImportance,
            resolvedTagsJson,
            resolvedRelatedJson,
            resolvedArchived,
            sourceMessageId ? String(sourceMessageId) : null,
            sourceConversationId ? String(sourceConversationId) : null,
            String(activeStatus || 'active'),
            now,
            now
          );
        commitTx();
        const insertedItem = this.findById(newId);
        if (insertedItem) this._upsertFtsAndVectorForItem(insertedItem);
        return { ok: true, action: 'inserted', item: insertedItem };
      } catch (err) {
        try {
          rollbackTx();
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
        this.db.prepare('DELETE FROM memory_revisions WHERE memory_id = ?').run(id);
        this.db.exec('COMMIT;');
        this._deleteFtsAndVectorForId(id);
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
        this.db.prepare('DELETE FROM vault_links').run();
        this.db.prepare('DELETE FROM sync_queue').run();
        this.db.prepare('DELETE FROM vault_conflicts').run();
        this.db.prepare('DELETE FROM memory_vectors').run();
        try {
          this.db.prepare('DELETE FROM memory_neural_vectors').run();
          this._neuralVecCache?.clear();
        } catch {
          // ignore if table not yet created
        }
        this.db.prepare('DELETE FROM memory_revisions').run();
        this.db.prepare('DELETE FROM project_records').run();
        if (this.ftsSupported) {
          try {
            this.db.prepare('DELETE FROM memories_fts').run();
          } catch {
            // ignore
          }
        }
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

  // --- Phase 12.5 Vault links, tombstones, encrypted queue, conflicts & daily events ---

  getVaultLinkByMemoryId(memoryId) {
    if (!this.available || !this.db || !memoryId) return null;
    try {
      const row = this.db
        .prepare('SELECT * FROM vault_links WHERE memory_id = ?')
        .get(String(memoryId));
      return row ? this._mapVaultLink(row) : null;
    } catch {
      return null;
    }
  }

  getVaultLinkByNainaId(nainaId) {
    if (!this.available || !this.db || !nainaId) return null;
    try {
      const row = this.db
        .prepare('SELECT * FROM vault_links WHERE naina_id = ?')
        .get(String(nainaId));
      return row ? this._mapVaultLink(row) : null;
    } catch {
      return null;
    }
  }

  listVaultLinks() {
    if (!this.available || !this.db) return [];
    try {
      return this.db
        .prepare('SELECT * FROM vault_links')
        .all()
        .map((r) => this._mapVaultLink(r));
    } catch {
      return [];
    }
  }

  _mapVaultLink(row) {
    return {
      memoryId: String(row.memory_id),
      nainaId: String(row.naina_id),
      relPath: row.rel_path || null,
      folder: row.folder || null,
      lastDiskHash: row.last_disk_hash || null,
      lastSyncedRevision: Number(row.last_synced_revision ?? 0),
      syncState: String(row.sync_state || 'local_only'),
      isMirrored: Boolean(row.is_mirrored),
      dueDate: row.due_date || null,
      completed: row.completed === null || row.completed === undefined ? null : Boolean(row.completed),
      dayKey: row.day_key || null,
      updatedAt: Number(row.updated_at ?? 0),
    };
  }

  upsertVaultLink(link) {
    if (!this.available || !this.db || !link?.memoryId) return { ok: false };
    try {
      const nainaId = link.nainaId || link.memoryId;
      this.db
        .prepare(
          `INSERT INTO vault_links
             (memory_id, naina_id, rel_path, folder, last_disk_hash, last_synced_revision, sync_state, is_mirrored, due_date, completed, day_key, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(memory_id) DO UPDATE SET
             rel_path = excluded.rel_path,
             folder = excluded.folder,
             last_disk_hash = excluded.last_disk_hash,
             last_synced_revision = excluded.last_synced_revision,
             sync_state = excluded.sync_state,
             is_mirrored = excluded.is_mirrored,
             due_date = excluded.due_date,
             completed = excluded.completed,
             day_key = excluded.day_key,
             updated_at = excluded.updated_at`
        )
        .run(
          String(link.memoryId),
          String(nainaId),
          link.relPath ?? null,
          link.folder ?? null,
          link.lastDiskHash ?? null,
          Number(link.lastSyncedRevision ?? 0),
          String(link.syncState || 'local_only'),
          link.isMirrored ? 1 : 0,
          link.dueDate ?? null,
          link.completed === null || link.completed === undefined ? null : link.completed ? 1 : 0,
          link.dayKey ?? null,
          this.nowFn()
        );
      return { ok: true, link: this.getVaultLinkByMemoryId(link.memoryId) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  deleteVaultLink(memoryId) {
    if (!this.available || !this.db || !memoryId) return;
    try {
      this.db.prepare('DELETE FROM vault_links WHERE memory_id = ?').run(String(memoryId));
    } catch {
      // ignore
    }
  }

  addTombstone({ nainaId, category, normalizedKey, prevRelPath = null, reason = 'deleted' }) {
    if (!this.available || !this.db || !nainaId) return;
    try {
      this.db
        .prepare(
          `INSERT INTO deleted_tombstones (naina_id, category, normalized_key, prev_rel_path, reason, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(naina_id) DO UPDATE SET
             deleted_at = excluded.deleted_at,
             reason = excluded.reason,
             prev_rel_path = COALESCE(excluded.prev_rel_path, deleted_tombstones.prev_rel_path)`
        )
        .run(
          String(nainaId),
          String(category || 'preferences'),
          String(normalizedKey || 'note'),
          prevRelPath ?? null,
          String(reason || 'deleted'),
          this.nowFn()
        );
    } catch {
      // ignore
    }
  }

  hasTombstone(nainaId) {
    if (!this.available || !this.db || !nainaId) return false;
    try {
      const row = this.db
        .prepare('SELECT naina_id FROM deleted_tombstones WHERE naina_id = ?')
        .get(String(nainaId));
      return Boolean(row);
    } catch {
      return false;
    }
  }

  removeTombstone(nainaId) {
    if (!this.available || !this.db || !nainaId) return;
    try {
      this.db.prepare('DELETE FROM deleted_tombstones WHERE naina_id = ?').run(String(nainaId));
    } catch {
      // ignore
    }
  }

  enqueueSyncOp({ nainaId, memoryId = null, opType, payloadObj = null, expectedHash = null, epoch = 0 }) {
    if (!this.available || !this.db || !nainaId) return { ok: false };
    try {
      let encPayload = null;
      let protection = null;
      if (payloadObj !== null) {
        const enc = this.crypto.encrypt(JSON.stringify(payloadObj));
        encPayload = enc.payload;
        protection = enc.protection;
      }
      // Deduplicate pending ops for same nainaId so retries stay idempotent
      this.db
        .prepare("DELETE FROM sync_queue WHERE naina_id = ? AND status = 'pending'")
        .run(String(nainaId));
      const opId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO sync_queue (op_id, naina_id, memory_id, op_type, payload_encrypted, protection, expected_hash, epoch, created_at, attempts, last_error, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'pending')`
        )
        .run(
          opId,
          String(nainaId),
          memoryId ?? null,
          String(opType),
          encPayload,
          protection,
          expectedHash ?? null,
          Number(epoch ?? 0),
          this.nowFn()
        );
      return { ok: true, opId };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  listPendingSyncOps() {
    if (!this.available || !this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM sync_queue WHERE status = 'pending' ORDER BY created_at ASC")
        .all();
      return rows.map((row) => {
        let payload = null;
        if (row.payload_encrypted) {
          try {
            payload = JSON.parse(this.crypto.decrypt(row.payload_encrypted, row.protection));
          } catch {
            payload = null;
          }
        }
        return {
          opId: String(row.op_id),
          nainaId: String(row.naina_id),
          memoryId: row.memory_id || null,
          opType: String(row.op_type),
          payload,
          expectedHash: row.expected_hash || null,
          epoch: Number(row.epoch ?? 0),
          createdAt: Number(row.created_at ?? 0),
          attempts: Number(row.attempts ?? 0),
          lastError: row.last_error || null,
        };
      });
    } catch {
      return [];
    }
  }

  completeSyncOp(opId) {
    if (!this.available || !this.db || !opId) return;
    try {
      this.db.prepare('DELETE FROM sync_queue WHERE op_id = ?').run(String(opId));
    } catch {
      // ignore
    }
  }

  cancelPendingSyncForNainaId(nainaId) {
    if (!this.available || !this.db || !nainaId) return;
    try {
      this.db.prepare('DELETE FROM sync_queue WHERE naina_id = ?').run(String(nainaId));
    } catch {
      // ignore
    }
  }

  markSyncOpError(opId, errorMsg) {
    if (!this.available || !this.db || !opId) return;
    try {
      this.db
        .prepare('UPDATE sync_queue SET attempts = attempts + 1, last_error = ? WHERE op_id = ?')
        .run(String(errorMsg || 'sync_failed').slice(0, 200), String(opId));
    } catch {
      // ignore
    }
  }

  addConflict({
    nainaId,
    memoryId = null,
    category = null,
    normalizedKey = null,
    relPath = null,
    conflictCopyPath = null,
    localValue = '',
    externalValue = '',
    reason = 'divergent_edit',
  }) {
    if (!this.available || !this.db || !nainaId) return { ok: false };
    try {
      // Replace unresolved duplicate conflict for the same nainaId + reason
      this.db
        .prepare(
          'DELETE FROM vault_conflicts WHERE naina_id = ? AND resolved_at IS NULL AND reason = ?'
        )
        .run(String(nainaId), String(reason));
      const encLocal = this.crypto.encrypt(String(localValue ?? ''));
      const encExt = this.crypto.encrypt(String(externalValue ?? ''));
      const conflictId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO vault_conflicts
             (conflict_id, naina_id, memory_id, category, normalized_key, rel_path, conflict_copy_path, local_payload_encrypted, local_protection, external_payload_encrypted, external_protection, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          conflictId,
          String(nainaId),
          memoryId ?? null,
          category ?? null,
          normalizedKey ?? null,
          relPath ?? null,
          conflictCopyPath ?? null,
          encLocal.payload,
          encLocal.protection,
          encExt.payload,
          encExt.protection,
          String(reason),
          this.nowFn()
        );
      return { ok: true, conflictId };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  listOpenConflicts() {
    if (!this.available || !this.db) return [];
    try {
      const rows = this.db
        .prepare('SELECT * FROM vault_conflicts WHERE resolved_at IS NULL ORDER BY created_at DESC')
        .all();
      return rows.map((row) => {
        let localValue = '';
        let externalValue = '';
        try {
          if (row.local_payload_encrypted) {
            localValue = this.crypto.decrypt(row.local_payload_encrypted, row.local_protection);
          }
        } catch {
          localValue = '[unreadable]';
        }
        try {
          if (row.external_payload_encrypted) {
            externalValue = this.crypto.decrypt(
              row.external_payload_encrypted,
              row.external_protection
            );
          }
        } catch {
          externalValue = '[unreadable]';
        }
        return {
          conflictId: String(row.conflict_id),
          nainaId: String(row.naina_id),
          memoryId: row.memory_id || null,
          category: row.category || 'preferences',
          normalizedKey: row.normalized_key || 'note',
          relPath: row.rel_path || null,
          conflictCopyPath: row.conflict_copy_path || null,
          localValue,
          externalValue,
          reason: String(row.reason || 'divergent_edit'),
          createdAt: Number(row.created_at ?? 0),
        };
      });
    } catch {
      return [];
    }
  }

  markConflictResolved(conflictId, resolution) {
    if (!this.available || !this.db || !conflictId) return;
    try {
      this.db
        .prepare('UPDATE vault_conflicts SET resolved_at = ?, resolution = ? WHERE conflict_id = ?')
        .run(this.nowFn(), String(resolution || 'resolved'), String(conflictId));
    } catch {
      // ignore
    }
  }

  recordDailyEvent({ dayKey, eventType, summaryText, nainaId = null }) {
    if (!this.available || !this.db || !dayKey || !summaryText) return { ok: false };
    const cleanText = String(summaryText).trim().slice(0, 240);
    const guard = detectSensitiveOrForbiddenMemory(cleanText);
    if (guard.blocked) return { ok: false, code: guard.reason };
    try {
      const enc = this.crypto.encrypt(cleanText);
      const eventId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO daily_events (event_id, day_key, event_type, summary_payload_encrypted, protection, naina_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          eventId,
          String(dayKey),
          String(eventType || 'note'),
          enc.payload,
          enc.protection,
          nainaId ?? null,
          this.nowFn()
        );
      return { ok: true, eventId };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  listDailyEvents(dayKey) {
    if (!this.available || !this.db || !dayKey) return [];
    try {
      const rows = this.db
        .prepare('SELECT * FROM daily_events WHERE day_key = ? ORDER BY created_at ASC')
        .all(String(dayKey));
      const out = [];
      for (const row of rows) {
        if (row.naina_id && this.hasTombstone(row.naina_id)) continue; // Never resurrect forgotten facts in summaries!
        try {
          const text = this.crypto.decrypt(row.summary_payload_encrypted, row.protection);
          out.push({
            eventId: String(row.event_id),
            dayKey: String(row.day_key),
            eventType: String(row.event_type),
            text,
            nainaId: row.naina_id || null,
            createdAt: Number(row.created_at ?? 0),
          });
        } catch {
          // Skip undecryptable entries
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  deleteDailyEventsForNainaId(nainaId) {
    if (!this.available || !this.db || !nainaId) return;
    try {
      this.db.prepare('DELETE FROM daily_events WHERE naina_id = ?').run(String(nainaId));
    } catch {
      // ignore
    }
  }

  cleanupLocalVaultCache() {
    if (!this.available || !this.db) return { ok: false, error: this.storageError };
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const q = this.db.prepare('DELETE FROM sync_queue').run();
        const c = this.db.prepare('DELETE FROM vault_conflicts').run();
        const l = this.db
          .prepare(
            "UPDATE vault_links SET is_mirrored = 0, sync_state = 'local_only', last_disk_hash = NULL"
          )
          .run();
        this.db.exec('COMMIT;');
        return {
          ok: true,
          clearedQueue: Number(q?.changes ?? 0),
          clearedConflicts: Number(c?.changes ?? 0),
          unlinkedRows: Number(l?.changes ?? 0),
        };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // ignore
        }
        throw err;
      }
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  _ensureNeuralVectorTable() {
    if (!this.available || !this.db) return false;
    if (this._neuralVectorTableReady) return true;
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS memory_neural_vectors (
          memory_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          dim INTEGER NOT NULL,
          vector_payload TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          checksum TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (memory_id, model_id)
        );
        CREATE INDEX IF NOT EXISTS idx_neural_vectors_model ON memory_neural_vectors(model_id);
      `);
      this._neuralVectorTableReady = true;
      if (!this._neuralVecCache) {
        this._neuralVecCache = new Map();
      }
      return true;
    } catch {
      return false;
    }
  }

  getNeuralVectorMap(items = [], modelId, expectedDim = null) {
    const vectors = new Map();
    const missingItems = [];
    let staleCount = 0;
    if (!this.available || !this.db || !modelId || !this._ensureNeuralVectorTable()) {
      return { vectors, missingItems: [...items], staleCount };
    }
    let cache = this._neuralVecCache.get(String(modelId));
    if (!cache) {
      cache = new Map();
      this._neuralVecCache.set(String(modelId), cache);
    }

    const rowById = new Map();
    try {
      const rows = this.db
        .prepare('SELECT * FROM memory_neural_vectors WHERE model_id = ?')
        .all(String(modelId));
      for (const r of rows) {
        rowById.set(String(r.memory_id), r);
      }
    } catch {
      return { vectors, missingItems: [...items], staleCount };
    }

    for (const item of items) {
      if (!item || !item.id || item.decryptError) continue;
      const id = String(item.id);
      const contentHash = computeVectorContentHash(
        item.displayValue,
        item.category,
        item.normalizedKey
      );
      const cached = cache.get(id);
      if (
        cached &&
        cached.contentHash === contentHash &&
        (!expectedDim || cached.vec.length === Number(expectedDim))
      ) {
        vectors.set(id, cached.vec);
        continue;
      }
      const existing = rowById.get(id);
      if (existing) {
        const decoded = decodeAndVerifyNeuralVectorRecord(
          existing,
          contentHash,
          String(modelId),
          expectedDim
        );
        if (decoded.valid) {
          cache.set(id, { contentHash, vec: decoded.vector });
          vectors.set(id, decoded.vector);
          continue;
        }
        staleCount += 1;
      }
      missingItems.push(item);
    }

    return { vectors, missingItems, staleCount };
  }

  upsertNeuralVectors(records = [], modelId) {
    if (!this.available || !this.db || !modelId || !this._ensureNeuralVectorTable()) {
      return { ok: false, inserted: 0 };
    }
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: true, inserted: 0 };
    }
    let cache = this._neuralVecCache.get(String(modelId));
    if (!cache) {
      cache = new Map();
      this._neuralVecCache.set(String(modelId), cache);
    }
    const now = this.nowFn();
    const stmt = this.db.prepare(
      `INSERT INTO memory_neural_vectors (memory_id, model_id, dim, vector_payload, content_hash, checksum, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(memory_id, model_id) DO UPDATE SET
         model_id = excluded.model_id,
         dim = excluded.dim,
         vector_payload = excluded.vector_payload,
         content_hash = excluded.content_hash,
         checksum = excluded.checksum,
         updated_at = excluded.updated_at`
    );
    let inserted = 0;
    try {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        for (const item of records) {
          if (!item || !item.id || !item.vector) continue;
          const contentHash =
            item.contentHash ||
            computeVectorContentHash(item.displayValue, item.category, item.normalizedKey);
          const encoded = encodeNeuralVectorRecord(item.vector, contentHash, String(modelId));
          stmt.run(
            String(item.id),
            encoded.modelId,
            encoded.dim,
            encoded.vectorPayload,
            encoded.contentHash,
            encoded.checksum,
            now
          );
          const f32 = item.vector instanceof Float32Array ? item.vector : Float32Array.from(item.vector);
          cache.set(String(item.id), { contentHash, vec: f32 });
          inserted += 1;
        }
        this.db.exec('COMMIT;');
        return { ok: true, inserted };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // ignore
        }
        throw err;
      }
    } catch (err) {
      return { ok: false, inserted, error: err.message };
    }
  }

  /** @param {string | null} [modelId] */
  invalidateNeuralVectors(modelId = null) {
    if (!this.available || !this.db || !this._ensureNeuralVectorTable()) {
      return { ok: false, deleted: 0 };
    }
    try {
      let info;
      if (modelId) {
        info = this.db
          .prepare('DELETE FROM memory_neural_vectors WHERE model_id = ?')
          .run(String(modelId));
        this._neuralVecCache?.delete(String(modelId));
      } else {
        info = this.db.prepare('DELETE FROM memory_neural_vectors').run();
        this._neuralVecCache?.clear();
      }
      return { ok: true, deleted: Number(info?.changes ?? 0) };
    } catch (err) {
      return { ok: false, deleted: 0, error: err.message };
    }
  }

  /** @param {string | null} [modelId] */
  getNeuralIndexStats(modelId = null) {
    if (!this.available || !this.db || !this._ensureNeuralVectorTable()) {
      return { totalCount: 0, modelCount: 0 };
    }
    try {
      const totalCount = Number(
        this.db.prepare('SELECT COUNT(*) AS c FROM memory_neural_vectors').get()?.c ?? 0
      );
      const modelCount = modelId
        ? Number(
            this.db
              .prepare('SELECT COUNT(*) AS c FROM memory_neural_vectors WHERE model_id = ?')
              .get(String(modelId))?.c ?? 0
          )
        : totalCount;
      return { totalCount, modelCount };
    } catch {
      return { totalCount: 0, modelCount: 0 };
    }
  }

  _ensureResearchNotesTable() {
    if (!this.available || !this.db) return false;
    if (this._researchNotesTableReady) return true;
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS research_notes (
          note_id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          summary_payload_encrypted TEXT NOT NULL,
          findings_payload_encrypted TEXT NOT NULL,
          sources_payload_encrypted TEXT NOT NULL,
          meta_payload_encrypted TEXT NOT NULL,
          protection TEXT NOT NULL,
          related_project TEXT,
          tags_json TEXT NOT NULL DEFAULT '[]',
          rel_path TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_research_notes_updated ON research_notes(updated_at DESC);
      `);
      this._researchNotesTableReady = true;
      return true;
    } catch {
      return false;
    }
  }

  saveResearchNote({
    noteId,
    slug,
    title,
    summary = '',
    findings = [],
    sources = [],
    relatedProject = null,
    topicFolder = 'Knowledge',
    tags = [],
    userNotes = '',
    interpretation = '',
    relPath = null,
    retrievedAt = null,
  }) {
    if (!this.available || !this.db || !this._ensureResearchNotesTable()) {
      return { ok: false, error: 'Research note storage unavailable.' };
    }
    const cleanId = String(noteId || '').trim();
    const cleanSlug = String(slug || '').trim();
    const cleanTitle = String(title || '').trim();
    if (!cleanId || !cleanSlug || !cleanTitle) {
      return { ok: false, error: 'Research note requires valid noteId, slug, and title.' };
    }
    const now = this.nowFn();
    try {
      const encSummary = this.crypto.encrypt(String(summary || ''));
      const encFindings = this.crypto.encrypt(JSON.stringify(Array.isArray(findings) ? findings : []));
      const encSources = this.crypto.encrypt(JSON.stringify(Array.isArray(sources) ? sources : []));
      const encMeta = this.crypto.encrypt(
        JSON.stringify({
          topicFolder: String(topicFolder || 'Knowledge'),
          userNotes: String(userNotes || ''),
          interpretation: String(interpretation || ''),
          retrievedAt: retrievedAt || null,
        })
      );
      const existing = this.db
        .prepare('SELECT created_at FROM research_notes WHERE note_id = ? OR slug = ?')
        .get(cleanId, cleanSlug);
      const createdAt = existing ? Number(existing.created_at) : now;

      this.db
        .prepare(
          `INSERT INTO research_notes (
             note_id, slug, title,
             summary_payload_encrypted, findings_payload_encrypted,
             sources_payload_encrypted, meta_payload_encrypted,
             protection, related_project, tags_json, rel_path, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(note_id) DO UPDATE SET
             slug = excluded.slug,
             title = excluded.title,
             summary_payload_encrypted = excluded.summary_payload_encrypted,
             findings_payload_encrypted = excluded.findings_payload_encrypted,
             sources_payload_encrypted = excluded.sources_payload_encrypted,
             meta_payload_encrypted = excluded.meta_payload_encrypted,
             protection = excluded.protection,
             related_project = excluded.related_project,
             tags_json = excluded.tags_json,
             rel_path = COALESCE(excluded.rel_path, research_notes.rel_path),
             updated_at = excluded.updated_at`
        )
        .run(
          cleanId,
          cleanSlug,
          cleanTitle,
          encSummary.payload,
          encFindings.payload,
          encSources.payload,
          encMeta.payload,
          encSummary.protection,
          relatedProject ? String(relatedProject) : null,
          JSON.stringify(Array.isArray(tags) ? tags : []),
          relPath ? String(relPath) : null,
          createdAt,
          now
        );
      return { ok: true, noteId: cleanId, slug: cleanSlug, relPath: relPath || null, updatedAt: now };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  _decryptResearchRow(row) {
    if (!row) return null;
    try {
      const summary = this.crypto.decrypt(row.summary_payload_encrypted, row.protection);
      const findings = JSON.parse(this.crypto.decrypt(row.findings_payload_encrypted, row.protection) || '[]');
      const sources = JSON.parse(this.crypto.decrypt(row.sources_payload_encrypted, row.protection) || '[]');
      const meta = JSON.parse(this.crypto.decrypt(row.meta_payload_encrypted, row.protection) || '{}');
      let tags = [];
      try {
        tags = JSON.parse(row.tags_json || '[]');
      } catch {
        tags = [];
      }
      return {
        noteId: String(row.note_id),
        slug: String(row.slug),
        title: String(row.title),
        summary,
        findings: Array.isArray(findings) ? findings : [],
        sources: Array.isArray(sources) ? sources : [],
        relatedProject: row.related_project || null,
        topicFolder: meta.topicFolder || 'Knowledge',
        userNotes: meta.userNotes || '',
        interpretation: meta.interpretation || '',
        retrievedAt: meta.retrievedAt || null,
        tags: Array.isArray(tags) ? tags : [],
        relPath: row.rel_path || null,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      };
    } catch {
      return null;
    }
  }

  getResearchNote(noteIdOrSlug) {
    if (!this.available || !this.db || !noteIdOrSlug || !this._ensureResearchNotesTable()) return null;
    const key = String(noteIdOrSlug).trim();
    const row = this.db
      .prepare('SELECT * FROM research_notes WHERE note_id = ? OR slug = ? LIMIT 1')
      .get(key, key);
    return this._decryptResearchRow(row);
  }

  searchResearchNotes(queryText = '', limit = 20) {
    if (!this.available || !this.db || !this._ensureResearchNotesTable()) return [];
    const rows = this.db
      .prepare('SELECT * FROM research_notes ORDER BY updated_at DESC LIMIT 200')
      .all();
    const q = String(queryText || '').trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];
    const results = [];
    for (const r of rows) {
      const dec = this._decryptResearchRow(r);
      if (!dec) continue;
      if (tokens.length === 0) {
        results.push(dec);
        continue;
      }
      const haystack = [
        dec.title,
        dec.summary,
        ...(dec.findings || []),
        ...((dec.sources || []).map((s) => `${s.title || ''} ${s.url || ''}`)),
        dec.relatedProject || '',
        ...(dec.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      if (tokens.every((t) => haystack.includes(t)) || haystack.includes(q)) {
        results.push(dec);
      }
    }
    return results.slice(0, Math.max(1, limit));
  }

  deleteResearchNote(noteId) {
    if (!this.available || !this.db || !noteId || !this._ensureResearchNotesTable()) {
      return { ok: false };
    }
    try {
      const info = this.db.prepare('DELETE FROM research_notes WHERE note_id = ?').run(String(noteId));
      return { ok: true, deleted: Number(info?.changes ?? 0) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
