/**
 * Builds non-private cross-session restore & LLM personalization context without ever
 * replaying audio, tool calls, third-party messages, or Windows automation actions.
 */
export class ConversationContext {
  constructor({ conversationStore }) {
    this.store = conversationStore;
  }

  loadRestoreContext(conversationId, { recentLimit = 12 } = {}) {
    if (!this.store?.available || !conversationId) {
      return { ok: false, conversation: null, messages: [], summary: null, replayActionsBlocked: true };
    }
    const conv = this.store.getConversation(conversationId);
    if (!conv || conv.isPrivate) {
      return { ok: false, conversation: null, messages: [], summary: null, replayActionsBlocked: true };
    }
    const page = this.store.listMessages(conversationId, { limit: recentLimit });
    const summary = this.store.getConversationSummary(conversationId)?.summary || null;
    return {
      ok: true,
      conversation: conv,
      messages: page.messages,
      hasMore: page.hasMore,
      totalCount: page.totalCount,
      summary,
      // Safety invariant: restored conversations display history & context text only;
      // historical assistant audio, PC tools, or actions are NEVER replayed.
      replayActionsBlocked: true,
    };
  }

  /**
   * Consistent typed model-context payload consumed by Gemini relay personalization.
   * Never exposes private conversations.
   */
  buildModelContext(conversationId = null, recentLimit = 6) {
    const empty = {
      conversationId: null,
      title: null,
      projectSlug: null,
      summaryText: '',
      recentTurns: [],
      unfinishedDiscussion: '',
      crossChatSummary: '',
    };
    if (!this.store?.available) return empty;

    let conv = conversationId ? this.store.getConversation(conversationId) : null;
    if (conv && conv.isPrivate) {
      return empty;
    }

    const lim = Math.max(1, Math.min(20, Number(recentLimit) || 6));
    let summaryText = '';
    let recentTurns = [];
    let unfinishedDiscussion = '';

    if (conv) {
      summaryText = this.store.getConversationSummary(conv.conversationId)?.summary || '';
      const page = this.store.listMessages(conv.conversationId, { limit: lim });
      recentTurns = (page.messages || []).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || ''),
        createdAt: m.createdAt,
        completionState: m.completionState || 'finalized',
      }));
      const lastMsg = recentTurns[recentTurns.length - 1];
      if (lastMsg && (lastMsg.role === 'user' || lastMsg.completionState === 'interrupted')) {
        unfinishedDiscussion = String(lastMsg.content || '').slice(0, 180);
      }
    }

    // Gather bounded cross-chat continuity summary from the latest prior non-private chat
    let crossChatSummary = '';
    const recentConvs = this.store.listConversations({ includeArchived: false, limit: 4 }) || [];
    const priorConv = recentConvs.find(
      (c) => c && !c.isPrivate && c.messageCount > 0 && (!conv || c.conversationId !== conv.conversationId)
    );
    if (priorConv) {
      const priorSum = this.store.getConversationSummary(priorConv.conversationId)?.summary || '';
      const priorLast = priorConv.lastMessagePreview || '';
      const label = priorConv.title && priorConv.title !== 'New Conversation' ? `${priorConv.title}: ` : '';
      const snippet = (priorSum || priorLast || '').trim();
      if (snippet) {
        crossChatSummary = `${label}${snippet}`.slice(0, 260);
      }
      if (!unfinishedDiscussion) {
        const priorMsgs = this.store.listMessages(priorConv.conversationId, { limit: 2 }).messages || [];
        const priorTail = priorMsgs[priorMsgs.length - 1];
        if (priorTail && (priorTail.role === 'user' || priorTail.completionState === 'interrupted')) {
          unfinishedDiscussion = String(priorTail.content || '').slice(0, 180);
        }
      }
    }

    return {
      conversationId: conv?.conversationId || null,
      title: conv?.title || null,
      projectSlug: conv?.projectSlug || null,
      summaryText: String(summaryText || ''),
      recentTurns,
      unfinishedDiscussion,
      crossChatSummary,
    };
  }
}
