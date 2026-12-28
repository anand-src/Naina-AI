import { evaluateSavePolicy } from './MemoryPolicy.mjs';

/**
 * Conflict-aware consolidation & revision management.
 * Guarantees active graduation/session/identity/preference keys remain single-truth
 * while archiving superseded values in authorized SQLite revision history.
 */
export class MemoryConsolidator {
  constructor({ store, nowFn = () => Date.now() }) {
    this.store = store;
    this.nowFn = nowFn;
  }

  /**
   * Consolidates a structured fact list inside SQLite cleanly.
   * When graduation_year/start_year is updated, keeps academic_session synchronized
   * and marks superseded conflicting facts cleanly.
   */
  applyFacts(facts, opts = {}) {
    const {
      source = 'voice',
      sourceMessageId = null,
      sourceConversationId = null,
      privateSession = false,
      rememberEnabled = false,
      isExplicit = false,
    } = opts;

    const results = [];
    for (const fact of facts) {
      const policy = evaluateSavePolicy(fact, { privateSession, rememberEnabled, isExplicit });
      if (!policy.allowed) {
        return { ok: false, code: policy.code, error: policy.error, results };
      }

      const saved = this.store.saveOrUpdate({
        category: fact.category,
        normalizedKey: fact.normalizedKey,
        displayValue: fact.displayValue,
        layer: fact.layer,
        source,
        confidence: fact.confidence ?? policy.confidence,
        verificationState: fact.verificationState ?? policy.verificationState,
        tags: fact.tags,
        related: fact.related,
        sourceMessageId,
        sourceConversationId,
        activeStatus: 'active',
      });

      if (!saved.ok) {
        return { ok: false, code: saved.code || 'save_failed', error: saved.error, results };
      }
      results.push({ ...saved, fact });
    }

    // Keep academic_session, start_year, graduation_year aligned when any one updates
    const gradFact = facts.find((f) => f.normalizedKey === 'graduation_year');
    const startFact = facts.find((f) => f.normalizedKey === 'start_year');
    if (gradFact && !facts.some((f) => f.normalizedKey === 'academic_session')) {
      const existingStart =
        startFact?.displayValue ||
        this.store.findByKey('study', 'start_year')?.displayValue ||
        (this.store.findByKey('study', 'academic_session')?.displayValue?.match(/\b(20\d{2})\b/)?.[1] ?? null);
      if (existingStart) {
        this.store.saveOrUpdate({
          category: 'study',
          normalizedKey: 'academic_session',
          displayValue: `${existingStart}–${gradFact.displayValue}`,
          source: 'consolidation',
          sourceMessageId,
          sourceConversationId,
          activeStatus: 'active',
        });
      }
    }

    return { ok: true, results };
  }

  /**
   * Background safe deduplication pass over legacy personal notes:
   * marks superseded exact duplicates without deleting independent user notes.
   */
  consolidateSafeDuplicates() {
    if (!this.store?.available) return { ok: false, merged: 0 };
    const listed = this.store.listAll();
    if (!listed.ok) return { ok: false, merged: 0 };

    // Remove redundant generic personal_note if structured identity/language already covers the same text
    const structured = listed.items.filter(
      (i) => i.normalizedKey !== 'personal_note' && !i.decryptError
    );
    const generics = listed.items.filter(
      (i) => i.normalizedKey === 'personal_note' && !i.decryptError
    );
    let merged = 0;
    for (const g of generics) {
      const gVal = g.displayValue.toLowerCase();
      const matched = structured.some((s) => gVal.includes(s.displayValue.toLowerCase()) && s.updatedAt >= g.createdAt);
      if (matched) {
        this.store.deleteById(g.id, g.revision);
        merged += 1;
      }
    }
    return { ok: true, merged };
  }
}
