import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { ProviderHttpError } from './OpenAiChat.mjs';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_FREE_ROUTER_ID = 'openrouter/free';

function base64UrlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function isFreeOpenRouterModel(modelId, pricing = null) {
  const id = String(modelId || '').trim();
  if (!id) return false;
  if (id === OPENROUTER_FREE_ROUTER_ID || id.endsWith(':free')) return true;
  if (pricing && typeof pricing === 'object') {
    const p = Number(pricing.prompt);
    const c = Number(pricing.completion);
    if (Number.isFinite(p) && Number.isFinite(c) && p === 0 && c === 0) {
      return true;
    }
  }
  return false;
}

export function normalizeOpenRouterModel(raw) {
  if (!raw || typeof raw.id !== 'string') return null;
  const pricing = raw.pricing || null;
  const inputModalities = Array.isArray(raw.architecture?.input_modalities)
    ? raw.architecture.input_modalities
    : [];
  const supportedParams = Array.isArray(raw.supported_parameters)
    ? raw.supported_parameters
    : [];
  const isFree = isFreeOpenRouterModel(raw.id, pricing);
  const promptPerToken = Number(pricing?.prompt || 0) || 0;
  const completionPerToken = Number(pricing?.completion || 0) || 0;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : raw.id,
    contextLength: Number(raw.context_length) || 0,
    isFree,
    supportsTools: supportedParams.includes('tools'),
    supportsVision: inputModalities.includes('image') || String(raw.architecture?.modality || '').includes('image'),
    supportsReasoning: supportedParams.includes('reasoning') || supportedParams.includes('include_reasoning'),
    pricing: {
      promptPerToken,
      completionPerToken,
      promptPer1MUsd: Number((promptPerToken * 1_000_000).toFixed(4)),
      completionPer1MUsd: Number((completionPerToken * 1_000_000).toFixed(4)),
    },
  };
}

/**
 * Genuine optional OpenRouter integration for Naina AI:
 * - Bearer auth + OAuth PKCE ("Continue with OpenRouter") via loopback callback
 * - Dynamic `/api/v1/models` catalog with capability & free-model discovery
 * - Strict `freeOnly` enforcement (`openrouter/free` / `:free` — never silent paid fallback)
 * - SSE streaming, tool calling, multimodal vision payloads, usage/cost/quota tracking, and 429 recovery
 */
export class OpenRouterProvider {
  #baseUrl;
  #authUrl;
  #getApiKey;
  #fetchImpl;
  #selectedModel;
  #freeOnly;
  #modelsCache = [];
  #modelsCachedAt = 0;
  #cooldownUntil = 0;
  #lastError = null;
  #authVerified = null;
  #verifiedKeyHash = null;
  #activeOAuth = null;
  #usage = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
  };

  /**
   * @param {{
   *   baseUrl?: string;
   *   authUrl?: string;
   *   getApiKey?: () => string;
   *   apiKey?: string;
   *   fetchImpl?: typeof fetch;
   *   selectedModel?: string;
   *   freeOnly?: boolean;
   * }} [options]
   */
  constructor(options = {}) {
    const url = new URL(options.baseUrl || OPENROUTER_BASE_URL);
    if (
      !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    ) {
      throw new TypeError('OpenRouter base URL must be HTTPS or IPv4 loopback.');
    }
    this.#baseUrl = url.href.replace(/\/$/, '');
    this.#authUrl = options.authUrl || OPENROUTER_AUTH_URL;
    this.#getApiKey =
      typeof options.getApiKey === 'function'
        ? options.getApiKey
        : () => (typeof options.apiKey === 'string' ? options.apiKey : '');
    this.#fetchImpl = options.fetchImpl || fetch;
    this.#freeOnly = options.freeOnly !== false;
    this.#selectedModel =
      typeof options.selectedModel === 'string' && options.selectedModel.trim()
        ? options.selectedModel.trim()
        : OPENROUTER_FREE_ROUTER_ID;
  }

  hasCredentials() {
    return Boolean(String(this.#getApiKey() || '').trim());
  }

  #syncKeyState() {
    const key = String(this.#getApiKey() || '').trim();
    if (!key) {
      this.#authVerified = null;
      this.#verifiedKeyHash = null;
      return '';
    }
    const nextHash = createHash('sha256').update(key).digest('hex');
    if (this.#verifiedKeyHash && this.#verifiedKeyHash !== nextHash) {
      this.#authVerified = null;
      this.#lastError = null;
    }
    this.#verifiedKeyHash = nextHash;
    return key;
  }

  get isAuthenticated() {
    this.#syncKeyState();
    return Boolean(this.hasCredentials() && this.#authVerified === true);
  }

  get freeOnly() {
    return this.#freeOnly;
  }

  get selectedModel() {
    return this.resolveModel(this.#selectedModel);
  }

  setConfig({ selectedModel, freeOnly } = {}) {
    if (typeof freeOnly === 'boolean') {
      this.#freeOnly = freeOnly;
    }
    if (typeof selectedModel === 'string' && selectedModel.trim()) {
      const candidate = selectedModel.trim();
      if (this.#freeOnly && !this.isModelAllowedInFreeOnly(candidate)) {
        this.#selectedModel = OPENROUTER_FREE_ROUTER_ID;
      } else {
        this.#selectedModel = candidate;
      }
    } else if (this.#freeOnly && !this.isModelAllowedInFreeOnly(this.#selectedModel)) {
      this.#selectedModel = OPENROUTER_FREE_ROUTER_ID;
    }
    return this.getPublicStatus();
  }

  isModelAllowedInFreeOnly(modelId) {
    const meta = this.#modelsCache.find((m) => m.id === modelId);
    return isFreeOpenRouterModel(modelId, meta ? { prompt: meta.pricing.promptPerToken, completion: meta.pricing.completionPerToken } : null);
  }

  resolveModel(requestedModel = null) {
    const candidate = (requestedModel || this.#selectedModel || OPENROUTER_FREE_ROUTER_ID).trim();
    if (!this.#freeOnly) return candidate;
    return this.isModelAllowedInFreeOnly(candidate) ? candidate : OPENROUTER_FREE_ROUTER_ID;
  }

  getUsageSnapshot() {
    return {
      ...this.#usage,
      estimatedCostUsd: Number(this.#usage.estimatedCostUsd.toFixed(6)),
    };
  }

  getPublicStatus() {
    this.#syncKeyState();
    const configured = this.hasCredentials();
    const inCooldown = Date.now() < this.#cooldownUntil;
    const status = !configured
      ? 'not_configured'
      : this.#authVerified === false
        ? 'unauthorized'
        : inCooldown
          ? 'rate_limited'
          : this.#authVerified === true
            ? 'connected'
            : 'unverified';
    return {
      id: 'openrouter',
      configured,
      authenticated: this.#authVerified === true,
      freeOnly: this.#freeOnly,
      selectedModel: this.selectedModel,
      status,
      cooldownUntil: inCooldown ? this.#cooldownUntil : 0,
      lastError: this.#lastError,
      cachedModelsCount: this.#modelsCache.length,
      usage: this.getUsageSnapshot(),
      oauthPending: Boolean(this.#activeOAuth),
    };
  }

  #buildHeaders({ withAuth = true } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://naina.local',
      'X-Title': 'Naina AI',
    };
    if (withAuth) {
      const key = String(this.#getApiKey() || '').trim();
      if (!key) throw new Error('OpenRouter API key not configured.');
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  /**
   * @param {{ forceRefresh?: boolean; freeOnly?: boolean | null; signal?: AbortSignal | null }} [options]
   * @returns {Promise<Array<{ id: string; name: string; contextLength: number; isFree: boolean; supportsTools: boolean; supportsVision: boolean; supportsReasoning: boolean; pricing: any }>>}
   */
  async listModels({ forceRefresh = false, freeOnly = null, signal = null } = {}) {
    const filterFree = typeof freeOnly === 'boolean' ? freeOnly : this.#freeOnly;
    if (!forceRefresh && this.#modelsCache.length > 0 && Date.now() - this.#modelsCachedAt < 5 * 60_000) {
      return filterFree ? this.#modelsCache.filter((m) => m.isFree) : this.#modelsCache;
    }
    const headers = {
      'HTTP-Referer': 'https://naina.local',
      'X-Title': 'Naina AI',
    };
    const key = String(this.#getApiKey() || '').trim();
    if (key) headers.Authorization = `Bearer ${key}`;

    const res = await this.#fetchImpl(`${this.#baseUrl}/models`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const body = await res.json();
    const list = Array.isArray(body?.data) ? body.data.map(normalizeOpenRouterModel).filter(Boolean) : [];
    if (!list.some((m) => m.id === OPENROUTER_FREE_ROUTER_ID)) {
      list.unshift({
        id: OPENROUTER_FREE_ROUTER_ID,
        name: 'OpenRouter Free Router (Auto)',
        contextLength: 128000,
        isFree: true,
        supportsTools: true,
        supportsVision: false,
        supportsReasoning: false,
        pricing: { promptPerToken: 0, completionPerToken: 0, promptPer1MUsd: 0, completionPer1MUsd: 0 },
      });
    }
    this.#modelsCache = list;
    this.#modelsCachedAt = Date.now();
    this.#lastError = null;
    return filterFree ? list.filter((m) => m.isFree) : list;
  }

  async getKeyStatus(signal = null) {
    this.#syncKeyState();
    if (!this.hasCredentials()) {
      this.#authVerified = null;
      return { ok: false, configured: false, authenticated: false, error: 'OpenRouter API key not configured.' };
    }
    const res = await this.#fetchImpl(`${this.#baseUrl}/key`, {
      method: 'GET',
      headers: this.#buildHeaders(),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 401 || res.status === 403) {
        this.#authVerified = false;
        this.#lastError = `OpenRouter authentication failed (HTTP ${res.status}).`;
      }
      throw new ProviderHttpError(res);
    }
    const body = await res.json();
    const data = body?.data || body || {};
    this.#authVerified = true;
    this.#lastError = null;
    return {
      ok: true,
      configured: true,
      authenticated: true,
      label: data.label || null,
      limitUsd: data.limit ?? null,
      limitRemainingUsd: data.limit_remaining ?? null,
      usageUsd: data.usage ?? null,
      isFreeTier: Boolean(data.is_free_tier),
    };
  }

  async healthCheck(signal = null) {
    this.#syncKeyState();
    if (!this.hasCredentials()) {
      return { ok: false, authenticated: false, status: 'not_configured', message: 'Connect OpenRouter via OAuth or API key first.' };
    }
    if (Date.now() < this.#cooldownUntil) {
      return { ok: false, authenticated: this.#authVerified === true, status: 'rate_limited', message: 'OpenRouter is cooling down after rate limit.' };
    }
    try {
      // Security & auth correctness fix: GET /models succeeds publicly even with an invalid/expired/revoked key,
      // so authentication MUST be strictly validated via GET /key first and auth errors MUST NOT be swallowed.
      const keyInfo = await this.getKeyStatus(signal);
      if (!keyInfo?.ok) {
        this.#authVerified = false;
        return {
          ok: false,
          authenticated: false,
          status: 'unauthorized',
          message: keyInfo?.error || 'OpenRouter API key verification failed.',
        };
      }
      if (keyInfo.limitRemainingUsd !== null && Number(keyInfo.limitRemainingUsd) <= 0 && !this.#freeOnly) {
        return {
          ok: false,
          authenticated: true,
          status: 'quota_exhausted',
          message: 'OpenRouter credits exhausted; switch to Free-Only mode (`openrouter/free`).',
          keyInfo,
        };
      }
      const models = await this.listModels({ forceRefresh: false, signal });
      return {
        ok: true,
        authenticated: true,
        status: 'available',
        modelsCount: models.length,
        selectedModel: this.selectedModel,
        keyInfo,
      };
    } catch (err) {
      const httpStatus = Number(err?.status || 0);
      const isAuthErr = httpStatus === 401 || httpStatus === 403;
      if (isAuthErr) {
        this.#authVerified = false;
      }
      const msg = isAuthErr
        ? `Invalid, expired, or revoked OpenRouter API key (HTTP ${httpStatus}).`
        : err instanceof Error
          ? err.message
          : String(err);
      this.#lastError = msg;
      return {
        ok: false,
        authenticated: false,
        status: isAuthErr ? 'unauthorized' : 'unavailable',
        ...(httpStatus ? { httpStatus } : {}),
        message: msg,
      };
    }
  }

  /**
   * @param {{
   *   messages: any[];
   *   model?: string | null;
   *   tools?: any[] | null;
   *   signal?: AbortSignal | null;
   *   onDelta?: ((token: string) => void) | null;
   *   maxTokens?: number;
   *   temperature?: number;
   * }} params
   */
  async chat({
    messages,
    model = null,
    tools = null,
    signal = null,
    onDelta = null,
    maxTokens = 512,
    temperature = 0.4,
  }) {
    if (!this.hasCredentials()) {
      throw new Error('OpenRouter API key is not configured.');
    }
    if (Date.now() < this.#cooldownUntil) {
      const err = new Error('OpenRouter is rate-limited; retry shortly.');
      // @ts-ignore
      err.status = 429;
      throw err;
    }

    const requested = (model || this.#selectedModel || OPENROUTER_FREE_ROUTER_ID).trim();
    if (this.#freeOnly && model && !this.isModelAllowedInFreeOnly(requested)) {
      throw new Error(`Free-only mode blocked non-free model "${requested}". Use openrouter/free or a :free model.`);
    }
    const effectiveModel = this.resolveModel(requested);
    const meta = this.#modelsCache.find((m) => m.id === effectiveModel);

    const payload = {
      model: effectiveModel,
      messages,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (Array.isArray(tools) && tools.length > 0 && (meta?.supportsTools !== false)) {
      payload.tools = tools;
    }

    let attempt = 0;
    let lastErr = null;
    while (attempt < 2) {
      attempt += 1;
    try {
      const res = await this.#executeStreamChat(payload, meta, signal, onDelta);
      this.#syncKeyState();
      this.#authVerified = true;
      return res;
    } catch (err) {
        lastErr = err;
        if (signal?.aborted) throw err;
        const status = Number(err?.status || 0);
        if (status === 401 || status === 403) {
          this.#authVerified = false;
          this.#lastError = `OpenRouter authentication rejected (HTTP ${status}).`;
          throw err;
        }
        if (status === 429) {
          const retryMs = Math.min(180_000, Math.max(15_000, Number(err?.retryAfterMs || 0)));
          this.#cooldownUntil = Date.now() + retryMs;
          this.#lastError = `HTTP 429 rate-limited (${Math.round(retryMs / 1000)}s cooldown)`;
          throw err;
        }
        if ((status === 502 || status === 503 || status === 504) && attempt < 2) {
          await delay(400, undefined, { signal: signal || undefined });
          continue;
        }
        this.#lastError = err instanceof Error ? err.message : String(err);
        throw err;
      }
    }
    throw lastErr;
  }

  async #executeStreamChat(payload, meta, signal, onDelta) {
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(45_000)])
      : AbortSignal.timeout(45_000);
    const response = await this.#fetchImpl(`${this.#baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.#buildHeaders(),
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: reqSignal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderHttpError(response);
    }

    let text = '';
    let usage = null;
    const toolCallAcc = new Map();
    let pending = '';
    let complete = false;

    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      pending += chunk;
      if (pending.length > 512_000) throw new Error('OpenRouter SSE event was too large.');
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          complete = true;
          break;
        }
        let event;
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        if (event.error) {
          const code = Number(event.error.code || 0);
          const e = new Error(event.error.message || 'OpenRouter stream error.');
          // @ts-ignore
          e.status = code;
          throw e;
        }
        if (event.usage) usage = event.usage;
        const choice = event.choices?.[0];
        const token = choice?.delta?.content;
        if (typeof token === 'string' && token.length > 0) {
          text += token;
          onDelta?.(token);
        }
        const deltaCalls = choice?.delta?.tool_calls;
        if (Array.isArray(deltaCalls)) {
          for (const dc of deltaCalls) {
            const idx = Number(dc?.index ?? 0);
            const cur = toolCallAcc.get(idx) || {
              id: dc?.id || `call_${idx}`,
              type: 'function',
              function: { name: '', arguments: '' },
            };
            if (dc?.id) cur.id = dc.id;
            if (dc?.function?.name) cur.function.name += dc.function.name;
            if (typeof dc?.function?.arguments === 'string') {
              cur.function.arguments += dc.function.arguments;
            }
            toolCallAcc.set(idx, cur);
          }
        }
      }
      if (complete) break;
    }

    const toolCalls = Array.from(toolCallAcc.values()).filter((tc) => tc.function.name);
    if (!complete && !text.trim() && toolCalls.length === 0) {
      throw new Error('OpenRouter reply was incomplete.');
    }

    const promptTokens = Number(usage?.prompt_tokens || 0);
    const completionTokens = Number(usage?.completion_tokens || 0);
    const totalTokens = Number(usage?.total_tokens || promptTokens + completionTokens);
    const costUsd = meta
      ? promptTokens * meta.pricing.promptPerToken + completionTokens * meta.pricing.completionPerToken
      : Number(usage?.cost || 0) || 0;

    this.#usage.requests += 1;
    this.#usage.promptTokens += promptTokens;
    this.#usage.completionTokens += completionTokens;
    this.#usage.totalTokens += totalTokens;
    this.#usage.estimatedCostUsd += costUsd;
    this.#lastError = null;

    return {
      text: text.trim(),
      toolCalls,
      model: payload.model,
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
        estimated_cost_usd: Number(costUsd.toFixed(6)),
      },
    };
  }

  /**
   * Starts a loopback PKCE flow ("Continue with OpenRouter") on 127.0.0.1.
   * Exchanges code for API key via POST /api/v1/auth/keys and invokes `onKeyReceived(key)`
   * so caller persists into Windows DPAPI without returning plaintext secrets to renderer.
   * @param {{ onKeyReceived?: (key: string) => Promise<void> | void; timeoutMs?: number }} [options]
   */
  async startOAuthPkce({ onKeyReceived, timeoutMs = 300_000 } = {}) {
    this.cancelOAuthPkce();
    const codeVerifier = base64UrlEncode(randomBytes(32));
    const codeChallenge = base64UrlEncode(createHash('sha256').update(codeVerifier).digest());
    const state = base64UrlEncode(randomBytes(16));

    let resolveDone;
    const completionPromise = new Promise((resolve) => {
      resolveDone = resolve;
    });

    const server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        if (u.pathname !== '/openrouter/callback') {
          res.writeHead(404).end('Not found');
          return;
        }
        const errParam = u.searchParams.get('error');
        const code = u.searchParams.get('code');
        const returnedState = u.searchParams.get('state');
        if (errParam || !code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><h3>OpenRouter sign-in cancelled or invalid.</h3><p>You can close this tab.</p></body></html>');
          this.cancelOAuthPkce();
          resolveDone({ ok: false, error: errParam || 'OAuth state mismatch or missing code.' });
          return;
        }

        const exchangeRes = await this.#fetchImpl(`${this.#baseUrl}/auth/keys`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            code_verifier: codeVerifier,
            code_challenge_method: 'S256',
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        });
        if (!exchangeRes.ok) {
          await exchangeRes.body?.cancel();
          res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><h3>Failed to exchange OpenRouter authorization code.</h3></body></html>');
          this.cancelOAuthPkce();
          resolveDone({ ok: false, error: `Token exchange failed (${exchangeRes.status}).` });
          return;
        }
        const payload = await exchangeRes.json();
        const apiKey = typeof payload?.key === 'string' ? payload.key.trim() : '';
        if (!apiKey) {
          res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><h3>OpenRouter did not return an API key.</h3></body></html>');
          this.cancelOAuthPkce();
          resolveDone({ ok: false, error: 'Missing key in OpenRouter auth response.' });
          return;
        }
        await onKeyReceived?.(apiKey);
        this.#cooldownUntil = 0;
        this.#lastError = null;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body style="font-family:sans-serif;padding:24px;"><h2>Connected to OpenRouter!</h2><p>Your API credential is stored in protected Windows storage. You may close this window and return to Naina AI.</p></body></html>');
        this.cancelOAuthPkce();
        resolveDone({ ok: true, connected: true });
      } catch (err) {
        res.writeHead(500).end('OAuth callback error');
        this.cancelOAuthPkce();
        resolveDone({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Could not bind loopback callback server.');
    }

    const callbackUrl = `http://127.0.0.1:${addr.port}/openrouter/callback?state=${encodeURIComponent(state)}`;
    const authUrl = `${this.#authUrl}?callback_url=${encodeURIComponent(callbackUrl)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;

    const timer = setTimeout(() => {
      this.cancelOAuthPkce();
      resolveDone({ ok: false, error: 'OpenRouter sign-in timed out.' });
    }, timeoutMs);
    timer.unref?.();

    this.#activeOAuth = { server, timer, resolveDone };
    return { authUrl, callbackUrl, completionPromise };
  }

  cancelOAuthPkce() {
    if (!this.#activeOAuth) return;
    const { server, timer } = this.#activeOAuth;
    this.#activeOAuth = null;
    clearTimeout(timer);
    try {
      server.close();
      server.closeAllConnections?.();
    } catch {}
  }
}
