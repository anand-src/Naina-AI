import { ConversationContext } from './ConversationContext.mjs';
import { ConversationSearch, groupConversationsByDate } from './ConversationSearch.mjs';
import { ConversationStore } from './ConversationStore.mjs';

export class ConversationService {
  constructor({ memoryService, nowFn = () => Date.now(), onChanged = null }) {
    this.memoryService = memoryService;
    this.store = new ConversationStore({
      memoryStore: memoryService?.store,
      nowFn,
    });
    this.search = new ConversationSearch({ conversationStore: this.store });
    this.context = new ConversationContext({ conversationStore: this.store });
    this.nowFn = nowFn;
    this.activeConversationId = null;
    this.onChanged = typeof onChanged === 'function' ? onChanged : null;
  }

  _notifyChanged(reason) {
    if (this.onChanged) {
      try {
        this.onChanged(reason);
      } catch {
        // Non-fatal
      }
    }
  }

  isHistoryEnabled() {
    const st = this.memoryService?.getPublicState?.();
    if (!st || st.privateSession) return false;
    return st.saveConversationHistory !== false;
  }

  getActiveConversationId() {
    return this.activeConversationId;
  }

  setActiveConversationId(conversationId = null) {
    this.activeConversationId = conversationId ? String(conversationId) : null;
    return this.activeConversationId;
  }

  ensureActiveConversation({ language = 'auto', projectSlug = null, title = 'New Conversation' } = {}) {
    if (!this.isHistoryEnabled() || !this.store.available) {
      return { ok: false, skippedPrivateOrDisabled: true, conversation: null };
    }
    if (this.activeConversationId) {
      const existing = this.store.getConversation(this.activeConversationId);
      if (existing && !existing.archived && !existing.isPrivate) {
        return { ok: true, conversation: existing };
      }
    }
    const created = this.store.createConversation({ title, language, projectSlug });
    if (created.ok && created.conversation) {
      this.activeConversationId = created.conversation.conversationId;
    }
    return created;
  }

  /**
   * @param {{ title?: string; language?: string; projectSlug?: string | null }} [opts]
   */
  startNewConversation({ title = 'New Conversation', language = 'auto', projectSlug = null } = {}) {
    if (!this.isHistoryEnabled() || !this.store.available) {
      this.activeConversationId = null;
      return { ok: false, skippedPrivateOrDisabled: true, conversation: null };
    }
    const created = this.store.createConversation({ title, language, projectSlug });
    if (created.ok && created.conversation) {
      this.activeConversationId = created.conversation.conversationId;
      this._notifyChanged('created');
    }
    return created;
  }

  recordTurnMessage(params) {
    if (!this.isHistoryEnabled() || !this.store.available) {
      return { ok: false, skippedPrivateOrDisabled: true };
    }
    let cid = params.conversationId || this.activeConversationId;
    if (!cid) {
      const ensured = this.ensureActiveConversation({
        language: params.language || 'auto',
        projectSlug: params.projectSlug || null,
      });
      cid = ensured.conversation?.conversationId || null;
    }
    if (!cid) return { ok: false, error: 'Could not allocate conversation.' };
    this.activeConversationId = cid;
    const res = this.store.appendFinalizedMessage({ ...params, conversationId: cid });
    if (res?.ok && !res.deduplicated) {
      this._notifyChanged('message_appended');
    }
    return res;
  }

  listGrouped({ query = '', includeArchived = false, pinnedOnly = false } = {}) {
    if (!this.store.available) return { ok: false, groups: [], conversations: [] };
    const items = query.trim()
      ? this.search.search(query, { includeArchived })
      : this.store.listConversations({ includeArchived, pinnedOnly });
    return {
      ok: true,
      conversations: items,
      groups: groupConversationsByDate(items, this.nowFn()),
    };
  }

  reopenConversation(conversationId, opts = {}) {
    const res = this.context.loadRestoreContext(conversationId, opts);
    if (res.ok && res.conversation) {
      this.activeConversationId = res.conversation.conversationId;
    }
    return res;
  }

  buildModelContext(conversationId = this.activeConversationId, recentLimit = 6) {
    return this.context.buildModelContext(conversationId, recentLimit);
  }

  resumeLastActive(opts = {}) {
    const last = this.store.getLastActiveConversation();
    if (!last) return { ok: false, conversation: null, messages: [], replayActionsBlocked: true };
    return this.reopenConversation(last.conversationId, opts);
  }

  getMessagesPage(conversationId, opts = {}) {
    return this.store.listMessages(conversationId, opts);
  }

  rename(conversationId, title) {
    return this.store.renameConversation(conversationId, title);
  }

  pin(conversationId, pinned) {
    return this.store.setPinned(conversationId, pinned);
  }

  archive(conversationId, archived) {
    const res = this.store.setArchived(conversationId, archived);
    if (archived && this.activeConversationId === conversationId) {
      this.activeConversationId = null;
    }
    return res;
  }

  delete(conversationId) {
    const res = this.store.deleteConversation(conversationId);
    if (res.ok && this.activeConversationId === conversationId) {
      this.activeConversationId = null;
    }
    return res;
  }

  exportMarkdown(conversationId) {
    return this.store.exportMarkdown(conversationId);
  }

  /**
   * Explicitly opt-in lossless full conversation export to Obsidian `Naina Brain/Conversations/`.
   * Never truncates content; splits large threads cleanly into linked parts and verifies readback
   * count plus first/middle/final message integrity before returning `ok: true`.
   * @param {string} conversationId
   * @param {{ explicitUserAction?: boolean; maxBytesPerPart?: number; maxMessagesPerPart?: number }} [opts]
   */
  async exportToObsidian(conversationId, { explicitUserAction = false, maxBytesPerPart, maxMessagesPerPart } = {}) {
    const st = this.memoryService?.getPublicState?.();
    if (!st || st.privateSession) {
      return { ok: false, error: 'Private session is active.' };
    }
    if (!explicitUserAction && !st.exportFullConversationsObsidian) {
      return { ok: false, code: 'opt_in_required', error: 'Full conversation sync to Obsidian is opt-in.' };
    }
    const vaultPath = this.memoryService?.store?.getSettings?.()?.vaultPath || st.vaultPathDisplay || null;
    if (!st.vaultConnected || st.storageMode !== 'obsidian' || !vaultPath) {
      return { ok: false, code: 'vault_disconnected', error: 'Obsidian vault is not connected.' };
    }
    const conv = this.store.getConversation(conversationId);
    if (!conv || conv.isPrivate) {
      return { ok: false, error: conv?.isPrivate ? 'Private conversation cannot be exported.' : 'Conversation not found.' };
    }
    const messages = this.store.listAllMessages(conversationId);
    if (!messages || messages.length === 0) {
      return { ok: false, code: 'empty_conversation', error: 'Conversation has no finalized messages to export.' };
    }
    let prevMeta = null;
    try {
      const rawMeta = this.store.getMetadata(conversationId, 'obsidian_export_meta');
      if (rawMeta) prevMeta = JSON.parse(rawMeta);
    } catch {
      prevMeta = null;
    }

    const summary = this.store.getConversationSummary(conversationId)?.summary || null;
    const vaultAdapter = this.memoryService.vaultAdapter;
    const written = await vaultAdapter.writeConversationArchive({
      vaultPath,
      conversation: conv,
      messages,
      summary,
      prevMeta,
      ...(maxBytesPerPart ? { maxBytesPerPart } : {}),
      ...(maxMessagesPerPart ? { maxMessagesPerPart } : {}),
    });
    if (!written?.ok) {
      return written;
    }

    this.store.setMetadata(
      conversationId,
      'obsidian_export_meta',
      JSON.stringify({
        baseRelNoExt: written.baseRelNoExt,
        partRelPaths: written.partRelPaths,
        partHashes: written.partHashes,
        lastExportedSeq: written.lastExportedSeq,
        verifiedMessageCount: written.verifiedMessageCount,
        exportedAt: this.nowFn(),
      })
    );
    await this.memoryService._refreshHomeIndex();

    return {
      ok: true,
      relPath: written.relPath,
      partRelPaths: written.partRelPaths,
      totalParts: written.totalParts,
      verifiedMessageCount: written.verifiedMessageCount,
      diskConfirmed: true,
      disclosure: 'Obsidian Markdown files inside OneDrive may synchronize off-device.',
    };
  }
}
