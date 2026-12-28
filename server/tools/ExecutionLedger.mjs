/**
 * Bounded per-session execution ledger keyed by user utterance, ordered clause,
 * normalized action, canonical target, and validated arguments.
 *
 * Guarantees:
 * - Reserve BEFORE asynchronous execution so concurrent duplicates coalesce.
 * - Retain terminal outcomes across `turn_closed` for late duplicates (even with new Gemini call IDs).
 * - Short TTL and hard entry cap prevent unbounded growth or stale replay.
 * - Never grants fresh authorization from cached outcomes; a genuinely new utterance creates a new key.
 * - Invalidates all in-flight reservations on cancel, PC OFF, disconnect, Emergency Stop, or target change.
 */

export const DEFAULT_LEDGER_MAX_ENTRIES = 128;
export const DEFAULT_LEDGER_TTL_MS = 120_000;
export const MAX_CLOSED_UTTERANCES = 8;

function canonicalizeArgs(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return '{}';
  const sorted = {};
  for (const key of Object.keys(args).sort()) {
    const val = args[key];
    if (val !== undefined) sorted[key] = val;
  }
  return JSON.stringify(sorted);
}

export class ExecutionLedger {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_LEDGER_MAX_ENTRIES;
    this.ttlMs = options.ttlMs ?? DEFAULT_LEDGER_TTL_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.sessionEpoch = 1;
    /** @type {Map<string, any>} */
    this.entries = new Map();
    /** @type {Map<string, string>} semantic fallback alias -> primary entry key */
    this.aliases = new Map();
    /** @type {Map<string, Set<string>>} utteranceId -> Set<entryKey> */
    this.byUtterance = new Map();
    /** @type {Array<{ utteranceId: string, turnId: number, closedAt: number }>} */
    this.closedUtterances = [];
    /** @type {Array<{ action: string, canonicalTarget: string, argsKey: string, output: any, status: string, at: number, cloudConsumed: boolean }>} */
    this.recentCrossSource = [];
  }

  static canonicalizeArgs(args) {
    return canonicalizeArgs(args);
  }

  static buildKey({ utteranceId, clauseIndex = 0, action, canonicalTarget = '', args = {} }) {
    const target = String(canonicalTarget || '').toLowerCase();
    const argsKey = typeof args === 'string' ? args : canonicalizeArgs(args);
    return `${utteranceId}|c${clauseIndex}|${action}|${target}|${argsKey}`;
  }

  static buildAliasKey({ utteranceId, action, canonicalTarget = '' }) {
    return `${utteranceId}|alias|${action}|${String(canonicalTarget || '').toLowerCase()}`;
  }

  prune() {
    const now = this.nowFn();
    for (const [key, entry] of this.entries.entries()) {
      if (entry.status !== 'in_flight' && now - entry.updatedAt > this.ttlMs) {
        this._deleteEntry(key, entry);
      }
    }
    while (this.entries.size > this.maxEntries) {
      let evicted = false;
      for (const [key, entry] of this.entries.entries()) {
        if (entry.status !== 'in_flight') {
          this._deleteEntry(key, entry);
          evicted = true;
          break;
        }
      }
      if (!evicted) break;
    }
    this.closedUtterances = this.closedUtterances.filter(
      (item) => now - item.closedAt <= this.ttlMs
    );
    while (this.closedUtterances.length > MAX_CLOSED_UTTERANCES) {
      this.closedUtterances.shift();
    }
  }

  _deleteEntry(key, entry) {
    this.entries.delete(key);
    const uttSet = this.byUtterance.get(entry.utteranceId);
    if (uttSet) {
      uttSet.delete(key);
      if (uttSet.size === 0) this.byUtterance.delete(entry.utteranceId);
    }
    if (Array.isArray(entry.aliasKeys)) {
      for (const ak of entry.aliasKeys) {
        if (this.aliases.get(ak) === key) this.aliases.delete(ak);
      }
    }
  }

  noteUtteranceClosed(utteranceId, turnId) {
    if (!utteranceId) return;
    const now = this.nowFn();
    this.closedUtterances = this.closedUtterances.filter((u) => u.utteranceId !== utteranceId);
    this.closedUtterances.push({ utteranceId, turnId, closedAt: now });
    while (this.closedUtterances.length > MAX_CLOSED_UTTERANCES) {
      this.closedUtterances.shift();
    }
    this.prune();
  }

  getLatestClosedUtterance() {
    this.prune();
    if (this.closedUtterances.length === 0) return null;
    return this.closedUtterances[this.closedUtterances.length - 1];
  }

  _matchExistingInUtterance({ utteranceId, action, canonicalTarget = '', args = {} }) {
    const aliasKey = ExecutionLedger.buildAliasKey({ utteranceId, action, canonicalTarget });
    const aliasedPrimaryKey = this.aliases.get(aliasKey);
    if (aliasedPrimaryKey && this.entries.has(aliasedPrimaryKey)) {
      return this.entries.get(aliasedPrimaryKey);
    }

    const uttKeys = this.byUtterance.get(utteranceId);
    if (!uttKeys) return null;
    const target = String(canonicalTarget || '').toLowerCase();
    const argsKey = typeof args === 'string' ? args : canonicalizeArgs(args);

    for (const k of uttKeys) {
      const entry = this.entries.get(k);
      if (!entry) continue;
      if (
        entry.action === action &&
        entry.canonicalTarget === target &&
        entry.argsKey === argsKey
      ) {
        return entry;
      }
    }
    return null;
  }

  /**
   * Look up a duplicate inside an active utterance OR on the most recently closed utterance
   * (for late Gemini duplicates arriving after turnComplete with a changed callId).
   * Never creates or grants fresh authorization.
   */
  findDuplicate({ utteranceId, allowClosedFallback = false, action, canonicalTarget = '', args = {} }) {
    this.prune();
    if (utteranceId) {
      const direct = this._matchExistingInUtterance({ utteranceId, action, canonicalTarget, args });
      if (direct) return { matchKind: 'same_utterance', entry: direct };
    }
    if (allowClosedFallback) {
      // Only match the most recent closed utterance so an older request can never hijack a newer flow.
      const latestClosed = this.getLatestClosedUtterance();
      if (latestClosed) {
        const closedMatch = this._matchExistingInUtterance({
          utteranceId: latestClosed.utteranceId,
          action,
          canonicalTarget,
          args,
        });
        if (
          closedMatch &&
          ['completed', 'verified', 'manual_required', 'already_in_state', 'needs_user_choice', 'denied', 'in_flight'].includes(
            closedMatch.status
          )
        ) {
          return { matchKind: 'late_closed_utterance', entry: closedMatch };
        }
      }
    }
    return null;
  }

  reserve({ utteranceId, clauseIndex = 0, action, canonicalTarget = '', args = {}, callId }) {
    this.prune();
    const existing = this._matchExistingInUtterance({ utteranceId, action, canonicalTarget, args });
    if (existing) {
      return {
        status: existing.status === 'in_flight' ? 'coalesce' : 'duplicate',
        key: existing.key,
        entry: existing,
      };
    }

    const target = String(canonicalTarget || '').toLowerCase();
    const argsKey = typeof args === 'string' ? args : canonicalizeArgs(args);
    const key = ExecutionLedger.buildKey({ utteranceId, clauseIndex, action, canonicalTarget: target, args: argsKey });
    let resolveFn;
    const promise = new Promise((resolve) => {
      resolveFn = resolve;
    });
    const now = this.nowFn();
    const entry = {
      key,
      utteranceId,
      clauseIndex,
      action,
      canonicalTarget: target,
      argsKey,
      callId,
      status: 'in_flight',
      sessionEpoch: this.sessionEpoch,
      createdAt: now,
      updatedAt: now,
      result: null,
      output: null,
      message: null,
      aliasKeys: [],
      promise,
      _resolve: resolveFn,
    };
    this.entries.set(key, entry);
    let uttSet = this.byUtterance.get(utteranceId);
    if (!uttSet) {
      uttSet = new Set();
      this.byUtterance.set(utteranceId, uttSet);
    }
    uttSet.add(key);
    this.prune();
    return { status: 'reserved', key, entry };
  }

  addFallbackAlias({ utteranceId, action, canonicalTarget = '', targetKey }) {
    const entry = this.entries.get(targetKey);
    if (!entry) return false;
    const ak = ExecutionLedger.buildAliasKey({ utteranceId, action, canonicalTarget });
    this.aliases.set(ak, targetKey);
    entry.aliasKeys.push(ak);
    return true;
  }

  settle(key, { status, result = null, output = null, message = null }) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.status = status;
    entry.updatedAt = this.nowFn();
    entry.result = result;
    entry.output = output;
    entry.message = message;
    if (entry._resolve) {
      const r = entry._resolve;
      entry._resolve = null;
      r({ status, result, output, message });
    }
    this.prune();
    return true;
  }

  hasActionInUtterance(utteranceId, canonicalTarget = null) {
    this.prune();
    const uttKeys = this.byUtterance.get(utteranceId);
    if (!uttKeys || uttKeys.size === 0) return false;
    if (!canonicalTarget) return true;
    const target = String(canonicalTarget).toLowerCase();
    for (const k of uttKeys) {
      const entry = this.entries.get(k);
      if (entry && entry.canonicalTarget === target) return true;
    }
    return false;
  }

  invalidateInFlight(reason = 'cancelled') {
    this.sessionEpoch += 1;
    const invalidatedKeys = [];
    for (const [key, entry] of this.entries.entries()) {
      if (entry.status === 'in_flight') {
        entry.status = 'cancelled';
        entry.updatedAt = this.nowFn();
        entry.output = { ok: false, cancelled: true, status: reason };
        if (entry._resolve) {
          const r = entry._resolve;
          entry._resolve = null;
          r({ status: 'cancelled', result: null, output: entry.output, message: reason });
        }
        invalidatedKeys.push(key);
      }
    }
    return invalidatedKeys;
  }

  recordCrossSourceFastpath({ action, canonicalTarget = '', args = {}, output = null, status = 'completed' }) {
    const now = this.nowFn();
    this.recentCrossSource = this.recentCrossSource.filter((item) => now - item.at <= 8000);
    this.recentCrossSource.push({
      action,
      canonicalTarget: String(canonicalTarget || '').toLowerCase(),
      argsKey: canonicalizeArgs(args),
      output,
      status,
      at: now,
      cloudConsumed: false,
    });
    if (this.recentCrossSource.length > 16) {
      this.recentCrossSource.shift();
    }
  }

  consumeCrossSourceFastpath({ action, canonicalTarget = '', args = {} }) {
    const now = this.nowFn();
    this.recentCrossSource = this.recentCrossSource.filter((item) => now - item.at <= 8000);
    const target = String(canonicalTarget || '').toLowerCase();
    const argsKey = canonicalizeArgs(args);
    for (let i = this.recentCrossSource.length - 1; i >= 0; i--) {
      const item = this.recentCrossSource[i];
      if (
        !item.cloudConsumed &&
        item.action === action &&
        item.canonicalTarget === target &&
        item.argsKey === argsKey
      ) {
        item.cloudConsumed = true;
        return item;
      }
    }
    return null;
  }

  clearAll(reason = 'reset') {
    this.invalidateInFlight(reason);
    this.entries.clear();
    this.aliases.clear();
    this.byUtterance.clear();
    this.closedUtterances = [];
    this.recentCrossSource = [];
  }
}
