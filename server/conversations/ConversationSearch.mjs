import { extractBlindedFtsTokens } from '../memory/MemoryVectorIndex.mjs';

function localDayStartMs(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function getConversationDateBucket(updatedAtMs, nowMs = Date.now()) {
  const todayStart = localDayStartMs(nowMs);
  const msgDayStart = localDayStartMs(updatedAtMs);
  const diffDays = Math.round((todayStart - msgDayStart) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'Previous 7 days';
  if (diffDays <= 30) return 'Previous 30 days';
  return 'Older';
}

export function groupConversationsByDate(conversations = [], nowMs = Date.now()) {
  const order = ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older'];
  const groups = Object.fromEntries(order.map((k) => [k, []]));
  for (const conv of conversations) {
    const bucket = getConversationDateBucket(conv.updatedAt || conv.createdAt || nowMs, nowMs);
    groups[bucket].push(conv);
  }
  return order.map((label) => ({ label, items: groups[label] })).filter((g) => g.items.length > 0);
}

/**
 * Privacy-safe encrypted conversation search over HMAC-blinded tokens + decrypted titles/previews.
 */
export class ConversationSearch {
  constructor({ conversationStore }) {
    this.store = conversationStore;
  }

  search(queryText, { includeArchived = false, limit = 30 } = {}) {
    if (!this.store?.available) return [];
    const q = String(queryText ?? '').trim();
    const all = this.store.listConversations({ includeArchived, limit: 300 });
    if (!q) return all.slice(0, limit);

    const qLower = q.toLowerCase();
    const salt = this.store.memoryStore?._getOrCreateFtsSalt?.() || 'naina-conv-salt';
    const blinded = extractBlindedFtsTokens(q, salt).slice(0, 10);

    const tokenHitCounts = new Map();
    if (blinded.length > 0 && this.store.db) {
      const placeholders = blinded.map(() => '?').join(', ');
      const rows = this.store.db
        .prepare(
          `SELECT conversation_id, COUNT(DISTINCT token_hash) AS hits
           FROM conversation_tokens
           WHERE token_hash IN (${placeholders})
           GROUP BY conversation_id`
        )
        .all(...blinded);
      for (const r of rows) {
        tokenHitCounts.set(String(r.conversation_id), Number(r.hits ?? 0));
      }
    }

    const scored = [];
    for (const conv of all) {
      let score = 0;
      if (conv.title.toLowerCase().includes(qLower)) score += 20;
      if (conv.lastMessagePreview.toLowerCase().includes(qLower)) score += 10;
      if (conv.projectSlug && conv.projectSlug.toLowerCase().includes(qLower)) score += 12;
      const hits = tokenHitCounts.get(conv.conversationId) || 0;
      score += hits * 6;
      if (score > 0) scored.push({ conv, score, matchedTokens: hits });
    }
    scored.sort((a, b) => b.score - a.score || b.conv.updatedAt - a.conv.updatedAt);
    return scored.slice(0, limit).map((s) => s.conv);
  }
}
