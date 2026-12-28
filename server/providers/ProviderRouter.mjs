import { randomUUID } from 'node:crypto';

/**
 * Authoritative Unified AI Routing Engine (Phase 15.2 Online-First).
 *
 * Unifies capability-aware provider status, routing priority, and automatic recovery:
 * - Deterministic Windows controls and personal Memory remain handled before cloud inference.
 * - Online-first mode NEVER silently falls back to local Qwen (`allowLocalFallback` defaults to false)
 *   and NEVER silently activates paid providers.
 * - Uses unique provider-attempt identifiers so failed partial streams cannot pollute fallback output,
 *   stale callbacks are ignored, and callers receive explicit reset hooks before fallback starts.
 */
export class ProviderRouter {
  #localModel;
  #openRouter;
  #metaMuse;
  #configuredChat;
  #cloudGateway;
  #hasGeminiKey;
  #allowLocalFallback;
  #activeAttemptId = null;

  /**
   * @param {{
   *   localModel?: any;
   *   openRouter?: any;
   *   metaMuse?: any;
   *   configuredChat?: any;
   *   cloudGateway?: any;
   *   hasGeminiKey?: () => boolean;
   *   allowLocalFallback?: boolean;
   * }} [deps]
   */
  constructor({
    localModel = null,
    openRouter = null,
    metaMuse = null,
    configuredChat = null,
    cloudGateway = null,
    hasGeminiKey = () => false,
    allowLocalFallback = false,
  } = {}) {
    this.#localModel = localModel;
    this.#openRouter = openRouter;
    this.#metaMuse = metaMuse;
    this.#configuredChat = configuredChat;
    this.#cloudGateway = cloudGateway;
    this.#hasGeminiKey = hasGeminiKey;
    this.#allowLocalFallback = Boolean(allowLocalFallback);
  }

  getStatusSnapshot() {
    return {
      onlineFirst: !this.#allowLocalFallback,
      gemini: {
        id: 'gemini',
        configured: Boolean(this.#hasGeminiKey()),
        supportsRealtimeVoice: true,
        supportsTools: true,
        supportsVision: true,
      },
      openrouter: this.#openRouter?.getPublicStatus
        ? this.#openRouter.getPublicStatus()
        : { configured: false, authenticated: false, status: 'not_configured' },
      meta: this.#metaMuse?.getPublicStatus
        ? this.#metaMuse.getPublicStatus()
        : { configured: false, status: 'not_configured' },
      omniroute: this.#configuredChat?.getPublicStatus
        ? this.#configuredChat.getPublicStatus('omniroute')
        : { configured: false },
      freellmapi: this.#configuredChat?.getPublicStatus
        ? this.#configuredChat.getPublicStatus('freellmapi')
        : { configured: false },
      gateway: this.#cloudGateway?.getPublicStatus
        ? this.#cloudGateway.getPublicStatus()
        : { configured: false, status: 'not_configured' },
      ...(this.#allowLocalFallback && this.#localModel
        ? {
            local: this.#localModel.getInfo
              ? this.#localModel.getInfo()
              : { status: this.#localModel.status || 'missing' },
          }
        : {}),
    };
  }

  isLocalReady() {
    return Boolean(
      this.#allowLocalFallback &&
      this.#localModel &&
      ['installed', 'ready'].includes(this.#localModel.status)
    );
  }

  #isOpenRouterUsable() {
    if (!this.#openRouter?.hasCredentials?.()) return false;
    const st = this.#openRouter.getPublicStatus();
    return st.status !== 'rate_limited' && st.status !== 'unauthorized';
  }

  #resolveCloudFallbackOrder(primaryId, { allowPaidFallback = false } = {}) {
    const order = [];
    const addCandidate = (id) => {
      const status = id === 'gateway' ? this.#cloudGateway?.getPublicStatus?.()
        : id === 'omniroute' ? this.#configuredChat?.getPublicStatus?.(id) : null;
      if (!allowPaidFallback && (status?.paid === true || status?.freeOnly === false)) return;
      if (id && id !== primaryId && !order.includes(id)) order.push(id);
    };

    if (this.#cloudGateway?.isReady?.()) {
      addCandidate('gateway');
    }
    if (this.#isOpenRouterUsable() && (this.#openRouter.freeOnly || allowPaidFallback)) {
      addCandidate('openrouter');
    }
    const omni = this.#configuredChat?.getPublicStatus?.('omniroute');
    if (omni?.configured && omni.status !== 'rate_limited') {
      addCandidate('omniroute');
    }
    const metaSt = this.#metaMuse?.getPublicStatus?.();
    if (allowPaidFallback && metaSt?.configured && metaSt?.paidAuthorized && metaSt?.status !== 'rate_limited') {
      addCandidate('meta');
    }
    if (this.#allowLocalFallback && this.isLocalReady()) {
      addCandidate('local');
    }
    return order;
  }

  /**
   * Selects text/chat provider respecting mode, authorization, and no-silent-paid / no-local-fallback rules.
   */
  selectProvider({ requestedProvider = 'auto', aiMode = 'automatic' } = {}) {
    if (aiMode === 'offline' && this.#allowLocalFallback) {
      return this.isLocalReady()
        ? { id: 'local', reason: 'offline_mode' }
        : { id: 'local', reason: 'local_model_unavailable' };
    }

    const req = String(requestedProvider || 'auto').toLowerCase();
    if (req === 'gateway') {
      if (this.#cloudGateway?.isReady?.()) {
        return { id: 'gateway', reason: 'user_selected' };
      }
      return { id: 'gateway', reason: 'gateway_not_ready' };
    }

    if (req === 'openrouter') {
      if (this.#isOpenRouterUsable()) {
        return { id: 'openrouter', reason: 'user_selected' };
      }
      const st = this.#openRouter?.getPublicStatus?.();
      return { id: 'openrouter', reason: st?.status === 'unauthorized' ? 'openrouter_unauthorized' : 'openrouter_not_ready' };
    }

    if (req === 'meta') {
      const metaSt = this.#metaMuse?.getPublicStatus?.();
      if (metaSt?.configured && metaSt?.paidAuthorized && metaSt?.status !== 'rate_limited') {
        return { id: 'meta', reason: 'user_selected' };
      }
      return { id: 'meta', reason: metaSt?.status || 'meta_not_ready' };
    }

    if (req === 'omniroute' || req === 'freellmapi') {
      const cfg = this.#configuredChat?.getPublicStatus?.(req);
      if (cfg?.configured && cfg?.status !== 'rate_limited') {
        return { id: req, reason: 'user_selected' };
      }
      return { id: req, reason: `${req}_not_ready` };
    }

    // Automatic selection when requestedProvider === 'auto'
    if (this.#cloudGateway?.isReady?.()) {
      return { id: 'gateway', reason: 'auto_cloud_gateway' };
    }
    if (this.#isOpenRouterUsable() && this.#openRouter.freeOnly) {
      return { id: 'openrouter', reason: 'auto_openrouter_free' };
    }
    if (this.#hasGeminiKey()) {
      return { id: 'gemini', reason: 'auto_gemini' };
    }
    const omni = this.#configuredChat?.getPublicStatus?.('omniroute');
    if (omni?.configured && omni.status !== 'rate_limited') {
      return { id: 'omniroute', reason: 'auto_omniroute' };
    }
    if (this.#allowLocalFallback && this.isLocalReady()) {
      return { id: 'local', reason: 'auto_local' };
    }
    return { id: 'openrouter', reason: 'no_cloud_provider_ready' };
  }

  /**
   * Executes one logical chat turn with strict attempt-ID isolation and buffer rollback on fallback.
   */
  async chat({
    providerId,
    aiMode = 'automatic',
    messages: initialMessages,
    messagesForProvider = null,
    signal = null,
    onDelta = null,
    onAttemptStart = null,
    onAttemptFailed = null,
    fallbackCandidates = null,
    canShareWithProvider = null,
    maxTokens = 320,
  }) {
    const attemptChat = async (targetId) => {
      const attemptId = randomUUID();
      this.#activeAttemptId = attemptId;
      const attemptAbort = new AbortController();
      const attemptSignal = signal
        ? AbortSignal.any([signal, attemptAbort.signal])
        : attemptAbort.signal;
      let streamedChunks = 0;

      onAttemptStart?.({ attemptId, providerId: targetId });

      const safeOnDelta = (token) => {
        if (attemptSignal.aborted || this.#activeAttemptId !== attemptId) {
          return;
        }
        streamedChunks += 1;
        onDelta?.(token, { attemptId, providerId: targetId });
      };

      try {
        attemptSignal.throwIfAborted();
        const messages = messagesForProvider ? messagesForProvider(targetId) : initialMessages;
        let res;
        if (targetId === 'gateway' && this.#cloudGateway) {
          res = await this.#cloudGateway.chat({ messages, signal: attemptSignal, onDelta: safeOnDelta, maxTokens });
        } else if (targetId === 'openrouter' && this.#openRouter) {
          res = await this.#openRouter.chat({ messages, signal: attemptSignal, onDelta: safeOnDelta, maxTokens });
        } else if (targetId === 'meta' && this.#metaMuse) {
          res = await this.#metaMuse.chat({ messages, signal: attemptSignal, onDelta: safeOnDelta, maxTokens });
        } else if ((targetId === 'omniroute' || targetId === 'freellmapi') && this.#configuredChat) {
          res = await this.#configuredChat.chat(targetId, { messages, signal: attemptSignal, onDelta: safeOnDelta, maxTokens });
          if (!res) throw new Error(`${targetId} unavailable`);
        } else if (targetId === 'local' && this.#allowLocalFallback && this.#localModel) {
          res = await this.#localModel.chat({ messages, signal: attemptSignal, onDelta: safeOnDelta });
          res = { ...res, model: 'Qwen3-1.7B-Q8_0' };
        } else {
          throw new Error(`Unsupported or unavailable provider: ${targetId}`);
        }
        if (this.#activeAttemptId === attemptId) {
          this.#activeAttemptId = null;
        }
        return { provider: targetId, attemptId, ...res };
      } catch (err) {
        attemptAbort.abort('attempt_failed');
        if (this.#activeAttemptId === attemptId) {
          this.#activeAttemptId = null;
        }
        onAttemptFailed?.({
          attemptId,
          providerId: targetId,
          hadPartialOutput: streamedChunks > 0,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    };

    try {
      return await attemptChat(providerId);
    } catch (err) {
      if (signal?.aborted || aiMode === 'offline') {
        throw err;
      }
      if (aiMode === 'automatic' || Array.isArray(fallbackCandidates)) {
        const candidates = Array.isArray(fallbackCandidates)
          ? fallbackCandidates.filter((id) => id && id !== providerId && id !== 'local')
          : this.#resolveCloudFallbackOrder(providerId);

        for (const candidate of candidates) {
          if (typeof canShareWithProvider === 'function' && !canShareWithProvider(candidate)) {
            continue;
          }
          try {
            const fallback = await attemptChat(candidate);
            return {
              ...fallback,
              recoveredFrom: providerId,
              recoveryReason: err instanceof Error ? err.message : String(err),
            };
          } catch {
            if (signal?.aborted) throw err;
          }
        }
      }
      throw err;
    }
  }
}
