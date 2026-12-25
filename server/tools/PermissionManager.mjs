import crypto from 'node:crypto';
import {
  CATEGORY_A_ROUTINE_DEVICE_TOOLS,
  CATEGORY_B_POWER_TOOLS,
} from './ToolRegistry.mjs';

export const DEFAULT_APPROVAL_TTL_MS = 45_000;

export class PermissionManager {
  constructor(options = {}) {
    this.sessionId = options.sessionId || crypto.randomUUID();
    this.pcControlEnabled = Boolean(options.pcControlEnabled ?? false);
    this.askBeforeOpeningApps = Boolean(options.askBeforeOpeningApps ?? false);
    this.quickControlsEnabled = Boolean(
      options.quickControlsEnabled ?? this.pcControlEnabled
    );
    this.approvalTtlMs = options.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS;
    this.cancellationGeneration = 0;
    this.sessionInvalidated = false;
    this.pending = new Map();
    this.consumedIds = new Set();
    this.cancelledIds = new Set();
    this.dispatchedIds = new Set();
  }

  getSessionId() {
    return this.sessionId;
  }

  getCancellationGeneration() {
    return this.cancellationGeneration;
  }

  isPcControlEnabled() {
    return this.pcControlEnabled && !this.sessionInvalidated;
  }

  isAskBeforeOpeningApps() {
    return this.askBeforeOpeningApps;
  }

  isQuickControlsEnabled() {
    return this.pcControlEnabled && !this.sessionInvalidated && this.quickControlsEnabled;
  }

  setAskBeforeOpeningApps(ask) {
    // Saving/toggling this preference never auto-enables PC Control.
    this.askBeforeOpeningApps = Boolean(ask);
    return this.askBeforeOpeningApps;
  }

  setQuickControlsEnabled(enabled) {
    // Never auto-enables PC Control when turning Quick controls on.
    this.quickControlsEnabled = Boolean(enabled);
    return this.isQuickControlsEnabled();
  }

  setPcControlEnabled(enabled) {
    if (this.sessionInvalidated) {
      this.pcControlEnabled = false;
      this.quickControlsEnabled = false;
      return false;
    }
    const next = Boolean(enabled);
    this.pcControlEnabled = next;
    if (next) {
      // Quick controls default to ON whenever PC Control is explicitly enabled.
      this.quickControlsEnabled = true;
    } else {
      this.quickControlsEnabled = false;
      this.cancellationGeneration += 1;
      this.rejectAllPending('pc_control_disabled', 'PC Control was turned off.');
    }
    return this.pcControlEnabled;
  }

  /**
   * Evaluate server-side direct launch eligibility for allowlisted open_app calls.
   * Rejects if PC Control is OFF, Ask mode is ON, callId is duplicate, or direct user intent is unverified.
   */
  authorizeDirectLaunch({ callId, tool, args, userIntentVerified }) {
    if (this.sessionInvalidated) {
      return { eligible: false, reason: 'session_closed', message: 'Session is closed.' };
    }
    if (!this.pcControlEnabled) {
      return { eligible: false, reason: 'pc_control_disabled', message: 'PC Control is disabled.' };
    }
    if (this.askBeforeOpeningApps) {
      return { eligible: false, reason: 'ask_mode_enabled' };
    }
    if (tool !== 'open_app') {
      return { eligible: false, reason: 'tool_requires_approval' };
    }
    const keys = args && typeof args === 'object' ? Object.keys(args) : [];
    if (keys.length !== 1 || keys[0] !== 'app_name' || typeof args.app_name !== 'string') {
      return { eligible: false, reason: 'invalid_arguments' };
    }
    if (!callId || typeof callId !== 'string') {
      return { eligible: false, reason: 'invalid_call_id' };
    }
    if (
      this.pending.has(callId) ||
      this.consumedIds.has(callId) ||
      this.dispatchedIds.has(callId) ||
      this.cancelledIds.has(callId)
    ) {
      return {
        eligible: false,
        reason: 'duplicate_call_id',
        message: `Duplicate or already-processed tool call ID '${callId}'.`,
      };
    }
    if (!userIntentVerified) {
      return { eligible: false, reason: 'unverified_direct_intent' };
    }

    this.consumedIds.add(callId);
    return {
      eligible: true,
      generation: this.cancellationGeneration,
    };
  }

  /**
   * Category A direct execution policy for routine device controls (volume, brightness,
   * battery, charging, media, read-only system summary, app focus).
   * Intentionally ignores askBeforeOpeningApps; requires PC Control ON, Quick controls ON,
   * unique session callId, and verified spoken intent. Never permits Category B power actions.
   */
  authorizeRoutineDeviceAction({ callId, tool, userIntentVerified }) {
    if (this.sessionInvalidated) {
      return { eligible: false, reason: 'session_closed', message: 'Session is closed.' };
    }
    if (!this.pcControlEnabled) {
      return { eligible: false, reason: 'pc_control_disabled', message: 'PC Control is disabled.' };
    }
    if (CATEGORY_B_POWER_TOOLS.has(tool)) {
      return { eligible: false, reason: 'power_confirmation_required' };
    }
    if (!CATEGORY_A_ROUTINE_DEVICE_TOOLS.has(tool)) {
      return { eligible: false, reason: 'tool_requires_approval' };
    }
    if (!callId || typeof callId !== 'string') {
      return { eligible: false, reason: 'invalid_call_id' };
    }
    if (
      this.pending.has(callId) ||
      this.consumedIds.has(callId) ||
      this.dispatchedIds.has(callId) ||
      this.cancelledIds.has(callId)
    ) {
      return {
        eligible: false,
        reason: 'duplicate_call_id',
        message: `Duplicate or already-processed tool call ID '${callId}'.`,
      };
    }
    if (!this.quickControlsEnabled) {
      return { eligible: false, reason: 'quick_controls_disabled' };
    }
    if (!userIntentVerified) {
      return { eligible: false, reason: 'unverified_routine_intent' };
    }

    this.consumedIds.add(callId);
    return {
      eligible: true,
      generation: this.cancellationGeneration,
    };
  }

  /**
   * Evaluate narrow single-app status inspection eligibility (`check_app_status` or
   * single-app STATUS_QUERY routing). Requires PC Control ON and a unique session callId;
   * intentionally does NOT depend on askBeforeOpeningApps.
   */
  authorizeNarrowStatusCheck({ callId }) {
    if (this.sessionInvalidated) {
      return { eligible: false, reason: 'session_closed', message: 'Session is closed.' };
    }
    if (!this.pcControlEnabled) {
      return { eligible: false, reason: 'pc_control_disabled', message: 'PC Control is disabled.' };
    }
    if (!callId || typeof callId !== 'string') {
      return { eligible: false, reason: 'invalid_call_id', message: 'Missing tool call ID.' };
    }
    if (
      this.pending.has(callId) ||
      this.consumedIds.has(callId) ||
      this.dispatchedIds.has(callId) ||
      this.cancelledIds.has(callId)
    ) {
      return {
        eligible: false,
        reason: 'duplicate_call_id',
        message: `Duplicate or already-processed tool call ID '${callId}'.`,
      };
    }

    this.consumedIds.add(callId);
    return {
      eligible: true,
      generation: this.cancellationGeneration,
    };
  }

  /**
   * Category A direct execution policy for routine device controls (volume, brightness,
   * battery, charging, media, read-only system summary, app focus).
   * Intentionally ignores askBeforeOpeningApps; requires PC Control ON, Quick controls ON,
   * unique session callId, and verified spoken intent. Never permits Category B power actions.
   */
  authorizeRoutineDeviceAction({ callId, tool, userIntentVerified }) {
    if (this.sessionInvalidated) {
      return { eligible: false, reason: 'session_closed', message: 'Session is closed.' };
    }
    if (!this.pcControlEnabled) {
      return { eligible: false, reason: 'pc_control_disabled', message: 'PC Control is disabled.' };
    }
    if (CATEGORY_B_POWER_TOOLS.has(tool)) {
      return { eligible: false, reason: 'power_confirmation_required' };
    }
    if (!CATEGORY_A_ROUTINE_DEVICE_TOOLS.has(tool)) {
      return { eligible: false, reason: 'tool_requires_approval' };
    }
    if (!callId || typeof callId !== 'string') {
      return { eligible: false, reason: 'invalid_call_id' };
    }
    if (
      this.pending.has(callId) ||
      this.consumedIds.has(callId) ||
      this.dispatchedIds.has(callId) ||
      this.cancelledIds.has(callId)
    ) {
      return {
        eligible: false,
        reason: 'duplicate_call_id',
        message: `Duplicate or already-processed tool call ID '${callId}'.`,
      };
    }
    if (!this.quickControlsEnabled) {
      return { eligible: false, reason: 'quick_controls_disabled' };
    }
    if (!userIntentVerified) {
      return { eligible: false, reason: 'unverified_routine_intent' };
    }

    this.consumedIds.add(callId);
    return {
      eligible: true,
      generation: this.cancellationGeneration,
    };
  }

  requestApproval({ callId, tool, args, description }) {
    if (this.sessionInvalidated) {
      return { ok: false, reason: 'session_closed', message: 'Session is closed.' };
    }
    if (!this.pcControlEnabled) {
      return { ok: false, reason: 'pc_control_disabled', message: 'PC Control is disabled.' };
    }
    if (!callId || typeof callId !== 'string') {
      return { ok: false, reason: 'invalid_call_id', message: 'Missing tool call ID.' };
    }
    if (
      this.pending.has(callId) ||
      this.consumedIds.has(callId) ||
      this.dispatchedIds.has(callId) ||
      this.cancelledIds.has(callId)
    ) {
      return {
        ok: false,
        reason: 'duplicate_call_id',
        message: `Duplicate or already-processed tool call ID '${callId}'.`,
      };
    }

    const token = crypto.randomBytes(16).toString('hex');
    const createdAt = Date.now();
    const expiresAt = createdAt + this.approvalTtlMs;
    const generation = this.cancellationGeneration;

    let resolvePromise;
    const promise = new Promise((resolve) => {
      resolvePromise = resolve;
    });

    const timeoutHandle = setTimeout(() => {
      this.expireApproval(callId);
    }, this.approvalTtlMs);

    const record = {
      callId,
      sessionId: this.sessionId,
      token,
      tool,
      args,
      description,
      generation,
      createdAt,
      expiresAt,
      timeoutHandle,
      resolve: resolvePromise,
    };
    this.pending.set(callId, record);

    return {
      ok: true,
      generation,
      request: {
        callId,
        sessionId: this.sessionId,
        token,
        tool,
        args,
        category: description.category,
        title: description.title,
        target: description.target,
        ...(description.preview !== undefined ? { preview: description.preview } : {}),
        ...(description.details ? { details: description.details } : {}),
        expiresAt,
      },
      promise,
    };
  }

  resolveApproval(callId, token, decision) {
    if (this.sessionInvalidated) {
      return {
        ok: false,
        reason: 'session_closed',
        message: 'Originating session is no longer active.',
      };
    }

    const record = this.pending.get(callId);
    if (!record || record.sessionId !== this.sessionId) {
      return {
        ok: false,
        reason: 'stale_approval',
        message: 'Approval request is missing, expired, or belongs to another session.',
      };
    }
    if (record.token !== token) {
      return {
        ok: false,
        reason: 'invalid_token',
        message: 'Invalid approval token.',
      };
    }
    if (Date.now() > record.expiresAt) {
      this.expireApproval(callId);
      return {
        ok: false,
        reason: 'stale_approval',
        message: 'Approval request timed out.',
      };
    }

    clearTimeout(record.timeoutHandle);
    this.pending.delete(callId);
    this.consumedIds.add(callId);

    const stillValid =
      decision === 'allow_once' &&
      this.pcControlEnabled &&
      !this.sessionInvalidated &&
      record.generation === this.cancellationGeneration &&
      !this.cancelledIds.has(callId);

    if (!stillValid) {
      this.cancelledIds.add(callId);
    }

    record.resolve({
      approved: stillValid,
      reason: stillValid
        ? 'approved'
        : this.pcControlEnabled
          ? 'user_cancelled'
          : 'pc_control_disabled',
      generation: record.generation,
    });

    return { ok: true, approved: stillValid };
  }

  /**
   * Final synchronous check immediately before dispatching to the worker.
   * Prevents the Emergency Stop / disconnect / per-ID cancellation race.
   */
  canDispatch(callId, expectedGeneration, options = {}) {
    if (this.sessionInvalidated) {
      return { ok: false, reason: 'session_closed', message: 'Session disconnected before execution.' };
    }
    if (!this.pcControlEnabled) {
      return { ok: false, reason: 'emergency_stopped', message: 'PC Control disabled before execution.' };
    }
    if (options.requireAskOff && this.askBeforeOpeningApps) {
      return {
        ok: false,
        reason: 'ask_mode_enabled',
        message: 'Ask before opening applications was enabled before dispatch.',
      };
    }
    if (options.requireQuickControlsOn && !this.quickControlsEnabled) {
      return {
        ok: false,
        reason: 'quick_controls_disabled',
        message: 'Quick controls were disabled before execution.',
      };
    }
    if (expectedGeneration !== this.cancellationGeneration) {
      return {
        ok: false,
        reason: 'emergency_stopped',
        message: 'Action aborted by cancellation generation update before dispatch.',
      };
    }
    if (this.cancelledIds.has(callId)) {
      return { ok: false, reason: 'cancelled_by_session', message: 'Tool call was cancelled.' };
    }
    if (this.dispatchedIds.has(callId)) {
      return { ok: false, reason: 'duplicate_call_id', message: 'Tool call already dispatched.' };
    }
    return { ok: true };
  }

  markDispatched(callId) {
    this.dispatchedIds.add(callId);
  }

  /**
   * Cancel only the explicitly named call IDs without incrementing cancellationGeneration,
   * so independent pending or approved calls remain valid.
   */
  cancelByIds(ids = []) {
    const cancelled = [];
    for (const id of ids) {
      if (!id || typeof id !== 'string') continue;
      const record = this.pending.get(id);
      const wasActiveOrKnown = Boolean(record) || this.consumedIds.has(id);
      if (!wasActiveOrKnown) {
        // Unknown IDs must leave all existing pending/approved requests intact.
        continue;
      }
      this.cancelledIds.add(id);
      if (!record) continue;
      clearTimeout(record.timeoutHandle);
      this.pending.delete(id);
      this.consumedIds.add(id);
      record.resolve({
        approved: false,
        reason: 'cancelled_by_session',
        generation: record.generation,
      });
      cancelled.push(id);
    }
    return cancelled;
  }

  triggerEmergencyStop() {
    this.pcControlEnabled = false;
    this.quickControlsEnabled = false;
    this.cancellationGeneration += 1;
    return this.rejectAllPending('emergency_stopped', 'Emergency stop triggered by user.');
  }

  invalidateSession() {
    this.sessionInvalidated = true;
    this.pcControlEnabled = false;
    this.quickControlsEnabled = false;
    this.cancellationGeneration += 1;
    return this.rejectAllPending('session_closed', 'Session disconnected.');
  }

  rejectAllPending(reason, message) {
    const cancelledIds = [];
    for (const [callId, record] of this.pending.entries()) {
      clearTimeout(record.timeoutHandle);
      this.pending.delete(callId);
      this.consumedIds.add(callId);
      this.cancelledIds.add(callId);
      record.resolve({
        approved: false,
        reason,
        message,
        generation: record.generation,
      });
      cancelledIds.push(callId);
    }
    return cancelledIds;
  }

  expireApproval(callId) {
    const record = this.pending.get(callId);
    if (!record) return;
    clearTimeout(record.timeoutHandle);
    this.pending.delete(callId);
    this.consumedIds.add(callId);
    this.cancelledIds.add(callId);
    record.resolve({
      approved: false,
      reason: 'approval_timed_out',
      generation: record.generation,
    });
  }

  getPendingCount() {
    return this.pending.size;
  }
}
