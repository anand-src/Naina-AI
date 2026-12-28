import crypto from 'node:crypto';
import { extractBlindedFtsTokens } from '../memory/MemoryVectorIndex.mjs';
import { buildConversationSummaryText, generateConversationTitle } from './ConversationSummary.mjs';

function makeSalt(store) {
  return store?._getOrCreateFtsSalt?.() || 'naina-conv-salt';
}

export class ConversationStore {
  /**
   * Shares the authoritative MemoryStore SQLite handle + DPAPI MemoryCrypto.
   * Never creates a separate database.
   */
  constructor({ memoryStore, nowFn = () => Date.now() }) {
    this.memoryStore = memoryStore;
    this.nowFn = nowFn;
  }

  get db() {
    return this.memoryStore?.db ?? null;
  }

  get crypto() {
    return this.memoryStore?.crypto ?? null;
  }

  get available() {
    return Boolean(this.memoryStore?.available && this.db && this.crypto);
  }

  _encryptText(val) {
    const res = this.crypto.encrypt(String(val ?? ''));
    return res;
  }

  _decryptText(payload, protection, fallback = '') {
    if (!payload) return fallback;
    try {
      return this.crypto.decrypt(payload, protection);
    } catch {
      return fallback;
    }
  }

  _hydrateConversationRow(row) {
    if (!row) return null;
    const title = this._decryptText(row.title_encrypted, row.title_protection, 'Untitled conversation');
    const preview = row.last_message_preview_encrypted
      ? this._decryptText(row.last_message_preview_encrypted, row.last_message_protection, '')
      : '';
    return {
      id: String(row.conversation_id),
      conversationId: String(row.conversation_id),
      sessionId: row.session_id || null,
      title,
      language: String(row.language || 'auto'),
      projectSlug: row.project_slug || null,
      pinned: Boolean(row.pinned),
      archived: Boolean(row.archived),
      isPrivate: Boolean(row.is_private),
      messageCount: Number(row.message_count ?? 0),
      lastMessagePreview: preview,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      deletedAt: row.deleted_at ? Number(row.deleted_at) : null,
    };
  }

  _hydrateMessageRow(row) {
    if (!row) return null;
    let memoryRefs = [];
    try {
      const parsed = JSON.parse(row.memory_refs_json || '[]');
      if (Array.isArray(parsed)) memoryRefs = parsed.map(String);
    } catch {
      memoryRefs = [];
    }
    return {
      id: String(row.message_id),
      messageId: String(row.message_id),
      conversationId: String(row.conversation_id),
      sessionId: row.session_id || null,
      logicalTurnId: String(row.logical_turn_id),
      requestId: row.request_id || null,
      sourceEventId: row.source_event_id || null,
      role: row.role,
      content: this._decryptText(row.content_encrypted, row.protection, ''),
      modality: String(row.modality || 'text'),
      language: String(row.language || 'auto'),
      projectSlug: row.project_slug || null,
      completionState: String(row.completion_state || 'finalized'),
      memoryRefs,
      toolOutcomeSummary: row.tool_outcome_summary_encrypted
        ? this._decryptText(row.tool_outcome_summary_encrypted, row.tool_outcome_protection, '')
        : null,
      seq: Number(row.seq ?? 0),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  createConversation({
    conversationId = null,
    sessionId = null,
    title = 'New Conversation',
    language = 'auto',
    projectSlug = null,
    isPrivate = false,
  } = {}) {
    if (!this.available) return { ok: false, error: 'Conversation store unavailable.' };
    if (isPrivate) return { ok: false, code: 'private_session', error: 'Private conversations are not persisted.' };

    const id = conversationId || crypto.randomUUID();
    const now = this.nowFn();
    const cleanTitle = String(title || 'New Conversation').trim().slice(0, 120) || 'New Conversation';
    const encTitle = this._encryptText(cleanTitle);

    this.db
      .prepare(
        `INSERT OR IGNORE INTO conversations (
           conversation_id, session_id, title_encrypted, title_protection,
           language, project_slug, pinned, archived, is_private, message_count,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)`
      )
      .run(
        id,
        sessionId ? String(sessionId).slice(0, 64) : null,
        encTitle.payload,
        encTitle.protection,
        String(language || 'auto').slice(0, 24),
        projectSlug ? String(projectSlug).slice(0, 64) : null,
        now,
        now
      );

    return { ok: true, conversation: this.getConversation(id) };
  }

  getConversation(conversationId) {
    if (!this.available || !conversationId) return null;
    const row = this.db
      .prepare('SELECT * FROM conversations WHERE conversation_id = ? AND deleted_at IS NULL')
      .get(String(conversationId));
    return this._hydrateConversationRow(row);
  }

  listConversations({ includeArchived = false, pinnedOnly = false, limit = 200 } = {}) {
    if (!this.available) return [];
    const clauses = ['deleted_at IS NULL', 'is_private = 0'];
    if (!includeArchived) clauses.push('archived = 0');
    if (pinnedOnly) clauses.push('pinned = 1');
    const rows = this.db
      .prepare(
        `SELECT * FROM conversations
         WHERE ${clauses.join(' AND ')}
         ORDER BY pinned DESC, updated_at DESC
         LIMIT ?`
      )
      .all(Math.max(1, Math.min(1000, Number(limit) || 200)));
    return rows.map((r) => this._hydrateConversationRow(r)).filter(Boolean);
  }

  getLastActiveConversation() {
    if (!this.available) return null;
    const row = this.db
      .prepare(
        `SELECT * FROM conversations
         WHERE deleted_at IS NULL AND is_private = 0 AND archived = 0 AND message_count > 0
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .get();
    return this._hydrateConversationRow(row);
  }

  renameConversation(conversationId, title) {
    if (!this.available || !conversationId) return { ok: false, error: 'Unavailable.' };
    const clean = String(title || '').trim().slice(0, 120);
    if (!clean) return { ok: false, error: 'Title cannot be empty.' };
    const enc = this._encryptText(clean);
    const info = this.db
      .prepare(
        `UPDATE conversations
         SET title_encrypted = ?, title_protection = ?, updated_at = ?
         WHERE conversation_id = ? AND deleted_at IS NULL`
      )
      .run(enc.payload, enc.protection, this.nowFn(), String(conversationId));
    if (Number(info?.changes ?? 0) === 0) return { ok: false, error: 'Conversation not found.' };
    this.setMetadata(conversationId, 'custom_title', 'true');
    return { ok: true, conversation: this.getConversation(conversationId) };
  }

  setPinned(conversationId, pinned) {
    if (!this.available || !conversationId) return { ok: false };
    this.db
      .prepare('UPDATE conversations SET pinned = ?, updated_at = ? WHERE conversation_id = ? AND deleted_at IS NULL')
      .run(pinned ? 1 : 0, this.nowFn(), String(conversationId));
    return { ok: true, conversation: this.getConversation(conversationId) };
  }

  setArchived(conversationId, archived) {
    if (!this.available || !conversationId) return { ok: false };
    this.db
      .prepare('UPDATE conversations SET archived = ?, updated_at = ? WHERE conversation_id = ? AND deleted_at IS NULL')
      .run(archived ? 1 : 0, this.nowFn(), String(conversationId));
    return { ok: true, conversation: this.getConversation(conversationId) };
  }

  deleteConversation(conversationId) {
    if (!this.available || !conversationId) return { ok: false };
    const cid = String(conversationId);
    const useSavepoint = Boolean(this.db.isTransaction);
    const spName = `sp_conv_${now}_${Math.floor(Math.random() * 10000)}`;
    const beginTx = () => this.db.exec(useSavepoint ? `SAVEPOINT ${spName};` : 'BEGIN IMMEDIATE;');
    const commitTx = () => this.db.exec(useSavepoint ? `RELEASE SAVEPOINT ${spName};` : 'COMMIT;');
    const rollbackTx = () =>
      this.db.exec(useSavepoint ? `ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};` : 'ROLLBACK;');

    beginTx();
    try {
      this.db.prepare('DELETE FROM conversation_tokens WHERE conversation_id = ?').run(cid);
      this.db.prepare('DELETE FROM message_events WHERE conversation_id = ?').run(cid);
      this.db.prepare('DELETE FROM conversation_memory_links WHERE conversation_id = ?').run(cid);
      this.db.prepare('DELETE FROM conversation_metadata WHERE conversation_id = ?').run(cid);
      this.db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(cid);
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(cid);
      const info = this.db.prepare('DELETE FROM conversations WHERE conversation_id = ?').run(cid);
      this.db.exec('COMMIT;');
      return {
        ok: Number(info?.changes ?? 0) > 0,
        independentMemoriesPreserved: true,
        note: 'Conversation deleted permanently. Independently saved personal memories in Memory/Obsidian remain preserved unless you explicitly forget them.',
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  setMetadata(conversationId, key, val) {
    if (!this.available || !conversationId || !key) return;
    const enc = this._encryptText(String(val ?? ''));
    this.db
      .prepare(
        `INSERT INTO conversation_metadata (conversation_id, meta_key, meta_value_encrypted, protection, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id, meta_key) DO UPDATE SET
           meta_value_encrypted = excluded.meta_value_encrypted,
           protection = excluded.protection,
           updated_at = excluded.updated_at`
      )
      .run(String(conversationId), String(key).slice(0, 64), enc.payload, enc.protection, this.nowFn());
  }

  getMetadata(conversationId, key) {
    if (!this.available || !conversationId || !key) return null;
    const row = this.db
      .prepare('SELECT meta_value_encrypted, protection FROM conversation_metadata WHERE conversation_id = ? AND meta_key = ?')
      .get(String(conversationId), String(key));
    if (!row) return null;
    return this._decryptText(row.meta_value_encrypted, row.protection, null);
  }

  /**
   * Idempotent finalized message write guarded by (conversation_id, logical_turn_id, role)
   * and optional source_event_id uniqueness. Duplicate events update cleanly without
   * creating extra rows.
   * @param {{ conversationId: string, sessionId?: string|null, logicalTurnId: string,
   * requestId?: string|null, sourceEventId?: string|null, role: string, content: string,
   * modality?: string, language?: string, projectSlug?: string|null, completionState?: string,
   * memoryRefs?: unknown[], toolOutcomeSummary?: string|null, messageId?: string|null }} params
   */
  appendFinalizedMessage({
    conversationId,
    sessionId = null,
    logicalTurnId,
    requestId = null,
    sourceEventId = null,
    role,
    content,
    modality = 'text',
    language = 'auto',
    projectSlug = null,
    completionState = 'finalized',
    memoryRefs = [],
    toolOutcomeSummary = null,
    messageId = null,
  }) {
    if (!this.available) return { ok: false, error: 'Conversation store unavailable.' };
    if (completionState !== 'finalized' && completionState !== 'interrupted') {
      return { ok: false, code: 'incomplete_fragment', error: 'Only finalized messages are persisted.' };
    }
    const cleanText = String(content ?? '').trim();
    if (!cleanText || !conversationId || !logicalTurnId || !['user', 'assistant', 'system'].includes(role)) {
      return { ok: false, code: 'invalid_message', error: 'Missing required message fields.' };
    }

    const cid = String(conversationId);
    const normSessionId = sessionId ? String(sessionId) : null;
    const turnIdStr = String(logicalTurnId).slice(0, 96);
    const evIdStr = sourceEventId ? String(sourceEventId).slice(0, 96) : null;
    const now = this.nowFn();

    const existsRow = this.db.prepare('SELECT 1 AS ok FROM conversations WHERE conversation_id = ?').get(cid);
    if (!existsRow) {
      this.createConversation({ conversationId: cid, sessionId: normSessionId, language, projectSlug });
    }

    const encContent = this._encryptText(cleanText);
    const encTool = toolOutcomeSummary ? this._encryptText(String(toolOutcomeSummary).slice(0, 300)) : null;
    const encPreview = this._encryptText(cleanText.slice(0, 140));
    const refsJson = JSON.stringify(Array.isArray(memoryRefs) ? memoryRefs.slice(0, 16) : []);

    const useSavepoint = Boolean(this.db.isTransaction);
    const spName = `sp_conv_${now}_${Math.floor(Math.random() * 10000)}`;
    const beginTx = () => this.db.exec(useSavepoint ? `SAVEPOINT ${spName};` : 'BEGIN IMMEDIATE;');
    const commitTx = () => this.db.exec(useSavepoint ? `RELEASE SAVEPOINT ${spName};` : 'COMMIT;');
    const rollbackTx = () =>
      this.db.exec(useSavepoint ? `ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};` : 'ROLLBACK;');

    beginTx();
    try {
      // An upstream event ID is only meaningful within its conversation, session, and role.
      let existing = null;
      if (evIdStr) {
        existing = this.db.prepare(
          `SELECT message_id, seq, session_id FROM messages
           WHERE conversation_id = ? AND COALESCE(session_id, '') = ? AND role = ? AND source_event_id = ?`
        ).get(cid, normSessionId || '', role, evIdStr);
      }
      let matchedTurnRow = null;
      let effectiveTurnId = turnIdStr;
      if (!existing) {
        const findTurn = this.db.prepare(
          'SELECT message_id, seq, session_id FROM messages WHERE conversation_id = ? AND logical_turn_id = ? AND role = ?'
        );
        matchedTurnRow = findTurn.get(cid, turnIdStr, role);
        if (matchedTurnRow) {
          if (normSessionId && matchedTurnRow.session_id === normSessionId) {
            existing = matchedTurnRow;
          } else {
            const suffix = normSessionId
              ? crypto.createHash('sha256').update(JSON.stringify([normSessionId, turnIdStr])).digest('hex').slice(0, 32)
              : crypto.randomUUID();
            effectiveTurnId = `${turnIdStr.slice(0, 94 - suffix.length)}::${suffix}`;
            const scopedTurn = findTurn.get(cid, effectiveTurnId, role);
            if (normSessionId && scopedTurn?.session_id === normSessionId) existing = scopedTurn;
          }
        }
      }

      if (existing) {
        // Idempotent update in place (same live session / exact source event only)
        this.db
          .prepare(
            `UPDATE messages
             SET content_encrypted = ?, protection = ?,
                 request_id = COALESCE(?, request_id),
                 completion_state = ?,
                 memory_refs_json = ?,
                 tool_outcome_summary_encrypted = COALESCE(?, tool_outcome_summary_encrypted),
                 tool_outcome_protection = COALESCE(?, tool_outcome_protection),
                 updated_at = ?
             WHERE message_id = ?`
          )
          .run(
            encContent.payload,
            encContent.protection,
            requestId ? String(requestId).slice(0, 96) : null,
            completionState,
            refsJson,
            encTool?.payload ?? null,
            encTool?.protection ?? null,
            now,
            existing.message_id
          );
        this.db
          .prepare(
            `UPDATE conversations
             SET last_message_preview_encrypted = ?, last_message_protection = ?, updated_at = ?
             WHERE conversation_id = ?`
          )
          .run(encPreview.payload, encPreview.protection, now, cid);
        commitTx();
        const msg = this.getMessage(existing.message_id);
        if (msg) this._indexMessageTokens(msg);
        return { ok: true, deduplicated: true, message: msg };
      }

      const lastSeqRow = this.db
        .prepare('SELECT seq FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1')
        .get(cid);
      const nextSeq = Number(lastSeqRow?.seq ?? 0) + 1;
      const msgId = messageId || crypto.randomUUID();

      this.db
        .prepare(
          `INSERT INTO messages (
             message_id, conversation_id, session_id, logical_turn_id, request_id, source_event_id,
             role, content_encrypted, protection, modality, language, project_slug,
             completion_state, memory_refs_json, tool_outcome_summary_encrypted, tool_outcome_protection,
             seq, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          msgId,
          cid,
          normSessionId,
          effectiveTurnId,
          requestId ? String(requestId).slice(0, 96) : null,
          evIdStr,
          role,
          encContent.payload,
          encContent.protection,
          String(modality || 'text').slice(0, 24),
          String(language || 'auto').slice(0, 24),
          projectSlug ? String(projectSlug).slice(0, 64) : null,
          completionState,
          refsJson,
          encTool?.payload ?? null,
          encTool?.protection ?? null,
          nextSeq,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO message_events (event_id, conversation_id, message_id, event_type, payload_encrypted, protection, created_at)
           VALUES (?, ?, ?, 'finalized', NULL, NULL, ?)`
        )
        .run(crypto.randomUUID(), cid, msgId, now);

      this.db
        .prepare(
          `UPDATE conversations
           SET message_count = message_count + 1, last_message_preview_encrypted = ?, last_message_protection = ?,
               project_slug = COALESCE(?, project_slug), updated_at = ?
           WHERE conversation_id = ?`
        )
        .run(
          encPreview.payload,
          encPreview.protection,
          projectSlug ? String(projectSlug).slice(0, 64) : null,
          now,
          cid
        );

      const newCount = Number(
        this.db.prepare('SELECT message_count FROM conversations WHERE conversation_id = ?').get(cid)?.message_count ?? 1
      );

      commitTx();

      const inserted = this.getMessage(msgId);
      if (inserted) this._indexMessageTokens(inserted);

      // Update title automatically on early user messages if user hasn't renamed manually
      if (role === 'user' && newCount <= 4 && !this.getMetadata(cid, 'custom_title')) {
        const earlyMsgs = this.listMessages(cid, { limit: 6 }).messages;
        const autoTitle = generateConversationTitle(earlyMsgs, projectSlug);
        const encT = this._encryptText(autoTitle);
        this.db
          .prepare('UPDATE conversations SET title_encrypted = ?, title_protection = ? WHERE conversation_id = ?')
          .run(encT.payload, encT.protection, cid);
      }

      // Periodically refresh encrypted conversation summary without penalizing huge threads
      if (newCount === 2 || (newCount <= 60 && newCount % 6 === 0) || newCount % 500 === 0) {
        this.refreshConversationSummary(cid);
      }

      return { ok: true, deduplicated: false, message: inserted };
    } catch (err) {
      try {
        rollbackTx();
      } catch {
        // ignore
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * High-throughput encrypted batch writer using reused prepared statements inside a single transaction.
   */
  appendBatchMessages(conversationId, entries = []) {
    if (!this.available || !conversationId || !Array.isArray(entries) || entries.length === 0) {
      return { ok: false, inserted: 0 };
    }
    const cid = String(conversationId);
    const now = this.nowFn();
    const existsRow = this.db.prepare('SELECT 1 AS ok FROM conversations WHERE conversation_id = ?').get(cid);
    if (!existsRow) {
      this.createConversation({ conversationId: cid });
    }
    const lastSeqRow = this.db
      .prepare('SELECT seq FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1')
      .get(cid);
    let nextSeq = Number(lastSeqRow?.seq ?? 0) + 1;

    const insertStmt = this.db.prepare(
      `INSERT OR IGNORE INTO messages (
         message_id, conversation_id, session_id, logical_turn_id, request_id, source_event_id,
         role, content_encrypted, protection, modality, language, project_slug,
         completion_state, memory_refs_json, tool_outcome_summary_encrypted, tool_outcome_protection,
         seq, created_at, updated_at
       ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'text', 'auto', NULL, 'finalized', '[]', NULL, NULL, ?, ?, ?)`
    );
    const useSp = Boolean(this.db.isTransaction);
    this.db.exec(useSp ? 'SAVEPOINT sp_conv_batch;' : 'BEGIN IMMEDIATE;');
    let inserted = 0;
    try {
      for (const e of entries) {
        const enc = this._encryptText(String(e.content || ''));
        const info = insertStmt.run(
          e.messageId || crypto.randomUUID(),
          cid,
          String(e.logicalTurnId || `turn-${nextSeq}`),
          e.requestId ? String(e.requestId) : null,
          e.sourceEventId ? String(e.sourceEventId) : null,
          e.role === 'assistant' ? 'assistant' : 'user',
          enc.payload,
          enc.protection,
          nextSeq++,
          now,
          now
        );
        inserted += Number(info?.changes ?? 0);
      }
      this.db
        .prepare('UPDATE conversations SET message_count = message_count + ?, updated_at = ? WHERE conversation_id = ?')
        .run(inserted, now, cid);
      this.db.exec(useSp ? 'RELEASE SAVEPOINT sp_conv_batch;' : 'COMMIT;');
      return { ok: true, inserted };
    } catch (err) {
      try {
        this.db.exec(useSp ? 'ROLLBACK TO SAVEPOINT sp_conv_batch; RELEASE SAVEPOINT sp_conv_batch;' : 'ROLLBACK;');
      } catch {
        // ignore
      }
      return { ok: false, inserted, error: err instanceof Error ? err.message : String(err) };
    }
  }

  getMessage(messageId) {
    if (!this.available || !messageId) return null;
    const row = this.db.prepare('SELECT * FROM messages WHERE message_id = ?').get(String(messageId));
    return this._hydrateMessageRow(row);
  }

  /**
   * Paged chronological message loader (fast for 100+ and 50,000+ message conversations).
   */
  listMessages(conversationId, { limit = 100, beforeSeq = null } = {}) {
    if (!this.available || !conversationId) return { messages: [], hasMore: false, totalCount: 0 };
    const cid = String(conversationId);
    const lim = Math.max(1, Math.min(500, Number(limit) || 100));
    const totalCount = Number(
      this.db.prepare('SELECT message_count AS cnt FROM conversations WHERE conversation_id = ?').get(cid)?.cnt ?? 0
    );
    const rows =
      beforeSeq !== null && Number.isFinite(Number(beforeSeq))
        ? this.db
            .prepare(
              `SELECT * FROM messages
               WHERE conversation_id = ? AND seq < ?
               ORDER BY seq DESC
               LIMIT ?`
            )
            .all(cid, Number(beforeSeq), lim)
        : this.db
            .prepare(
              `SELECT * FROM messages
               WHERE conversation_id = ?
               ORDER BY seq DESC
               LIMIT ?`
            )
            .all(cid, lim);
    const ordered = rows.reverse().map((r) => this._hydrateMessageRow(r)).filter(Boolean);
    const firstSeq = ordered[0]?.seq ?? 0;
    const hasMore = firstSeq > 1;
    return { messages: ordered, hasMore, totalCount };
  }

  linkMemory(conversationId, messageId, memoryId, relation = 'extracted') {
    if (!this.available || !conversationId || !memoryId) return;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO conversation_memory_links (link_id, conversation_id, message_id, memory_id, relation, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        String(conversationId),
        messageId ? String(messageId) : null,
        String(memoryId),
        String(relation || 'extracted').slice(0, 32),
        this.nowFn()
      );
  }

  refreshConversationSummary(conversationId) {
    if (!this.available || !conversationId) return null;
    const cid = String(conversationId);
    const { messages, totalCount } = this.listMessages(cid, { limit: 40 });
    const built = buildConversationSummaryText(messages);
    if (!built.summaryText) return null;
    const enc = this._encryptText(built.summaryText);
    const now = this.nowFn();
    this.db
      .prepare(
        `INSERT INTO conversation_summaries (summary_id, conversation_id, summary_encrypted, protection, message_count_covered, source_message_ids_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id) DO UPDATE SET
           summary_encrypted = excluded.summary_encrypted,
           protection = excluded.protection,
           message_count_covered = excluded.message_count_covered,
           source_message_ids_json = excluded.source_message_ids_json,
           updated_at = excluded.updated_at`
      )
      .run(
        crypto.randomUUID(),
        cid,
        enc.payload,
        enc.protection,
        totalCount,
        JSON.stringify(built.sourceMessageIds),
        now
      );
    return built.summaryText;
  }

  getConversationSummary(conversationId) {
    if (!this.available || !conversationId) return null;
    const row = this.db
      .prepare('SELECT * FROM conversation_summaries WHERE conversation_id = ?')
      .get(String(conversationId));
    if (!row) return null;
    return {
      summary: this._decryptText(row.summary_encrypted, row.protection, ''),
      messageCountCovered: Number(row.message_count_covered ?? 0),
      updatedAt: Number(row.updated_at),
    };
  }

  _indexMessageTokens(msg) {
    if (!this.available || !msg?.messageId || !msg.content) return;
    const salt = makeSalt(this.memoryStore);
    const tokens = extractBlindedFtsTokens(msg.content, salt).slice(0, 24);
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO conversation_tokens (token_hash, conversation_id, message_id) VALUES (?, ?, ?)'
    );
    for (const tok of tokens) {
      stmt.run(tok, msg.conversationId, msg.messageId);
    }
  }

  listAllMessages(conversationId) {
    if (!this.available || !conversationId) return [];
    const conv = this.getConversation(conversationId);
    if (!conv) return [];
    const allMsgs = [];
    let beforeSeq = null;
    while (true) {
      const page = this.listMessages(conversationId, { limit: 500, beforeSeq });
      if (page.messages.length === 0) break;
      allMsgs.unshift(...page.messages);
      if (!page.hasMore) break;
      beforeSeq = page.messages[0].seq;
    }
    return allMsgs;
  }

  exportMarkdown(conversationId) {
    const conv = this.getConversation(conversationId);
    if (!conv) return null;
    const allMsgs = this.listAllMessages(conversationId);
    const lines = [
      `# ${conv.title}`,
      '',
      `- Created: ${new Date(conv.createdAt).toLocaleString()}`,
      `- Messages: ${allMsgs.length}`,
      '',
      '---',
      '',
    ];
    for (const m of allMsgs) {
      const who = m.role === 'assistant' ? 'Naina' : m.role === 'user' ? 'You' : 'System';
      const ts = new Date(m.createdAt).toLocaleString();
      lines.push(`### ${who} · ${ts}`, '', m.content, '');
    }
    return { title: conv.title, markdown: lines.join('\n') };
  }
}
