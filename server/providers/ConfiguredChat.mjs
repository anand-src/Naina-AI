import { OpenAiChat } from './OpenAiChat.mjs';

const META_MODELS = new Set(['muse-spark-1.3', 'muse-ember-1.1', 'muse-wonder-1.0']);

export class ConfiguredChat {
  #providers = new Map();
  #fetchImpl;
  #allowDevelopment;

  constructor({ env = process.env, allowDevelopment = false, fetchImpl = fetch } = {}) {
    this.#fetchImpl = fetchImpl;
    this.#allowDevelopment = Boolean(allowDevelopment);
    this.#add('meta', 'https://api.meta.ai/v1', env.NAINA_META_KEY, env.NAINA_META_MODEL,
      env.NAINA_META_ENABLED === '1' && META_MODELS.has(env.NAINA_META_MODEL));

    const approved = (env.NAINA_OMNIROUTE_ALLOWLIST || '')
      .split(',')
      .map((model) => model.trim())
      .filter(Boolean);
    const trustedModel =
      /^[\w.-]+\/[\w./:-]+$/.test(env.NAINA_OMNIROUTE_MODEL || '') &&
      !/^auto(?:$|[/:])/i.test(env.NAINA_OMNIROUTE_MODEL || '');
    this.#add(
      'omniroute',
      env.NAINA_OMNIROUTE_URL,
      env.NAINA_OMNIROUTE_KEY,
      env.NAINA_OMNIROUTE_MODEL,
      env.NAINA_OMNIROUTE_ENABLED === '1' && trustedModel && approved.includes(env.NAINA_OMNIROUTE_MODEL),
      { allowlist: approved, experimentalDevOnly: false }
    );

    let freeUrl;
    try {
      freeUrl = new URL(env.NAINA_FREELLMAPI_URL || '');
    } catch {}
    this.#add(
      'freellmapi',
      freeUrl?.href,
      env.NAINA_FREELLMAPI_KEY,
      env.NAINA_FREELLMAPI_MODEL,
      this.#allowDevelopment && env.NAINA_FREELLMAPI_ENABLED === '1' && freeUrl?.hostname === '127.0.0.1',
      { allowlist: env.NAINA_FREELLMAPI_MODEL ? [env.NAINA_FREELLMAPI_MODEL] : [], experimentalDevOnly: true }
    );
  }

  #add(id, baseUrl, apiKey, model, enabled, extra = {}) {
    if (!enabled || !baseUrl || !apiKey || !model) return;
    try {
      this.#providers.set(id, {
        client: new OpenAiChat({ baseUrl, apiKey, model, fetchFn: this.#fetchImpl }),
        cooldownUntil: 0,
        busy: false,
        status: 'configured',
        usage: { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        allowlist: Array.isArray(extra.allowlist) ? extra.allowlist : [],
        experimentalDevOnly: Boolean(extra.experimentalDevOnly),
      });
    } catch {
      // Invalid optional gateway config never blocks startup.
    }
  }

  /**
   * @param {{ baseUrl?: string; apiKey?: string; model?: string; allowlist?: string[]; enabled?: boolean }} [params]
   */
  configureOmniRoute({ baseUrl, apiKey, model, allowlist = [], enabled = true } = {}) {
    const cleanAllow = (Array.isArray(allowlist) ? allowlist : [])
      .map((m) => String(m || '').trim())
      .filter((m) => /^[\w.-]+\/[\w./:-]+$/.test(m) && !/^auto(?:$|[/:])/i.test(m));
    const chosen = String(model || '').trim();
    if (!enabled || !baseUrl || !apiKey || !chosen || !cleanAllow.includes(chosen)) {
      this.#providers.delete('omniroute');
      return { ok: false, reason: 'OmniRoute requires HTTPS/127.0.0.1 URL, API key, and model in explicit allowlist.' };
    }
    this.#add('omniroute', baseUrl, apiKey, chosen, true, { allowlist: cleanAllow, experimentalDevOnly: false });
    return { ok: this.#providers.has('omniroute'), status: this.getPublicStatus('omniroute') };
  }

  hasProvider(id) {
    return this.#providers.has(id);
  }

  getPublicStatus(id) {
    const p = this.#providers.get(id);
    if (!p) {
      return { id, configured: false, status: 'not_configured', model: null, allowlist: [] };
    }
    const inCooldown = Date.now() < p.cooldownUntil;
    return {
      id,
      configured: true,
      status: inCooldown ? 'rate_limited' : p.status,
      model: p.client.model,
      allowlist: p.allowlist,
      experimentalDevOnly: p.experimentalDevOnly,
      usage: { ...p.usage },
    };
  }

  async discoverModels(id, signal = null) {
    const p = this.#providers.get(id);
    if (!p) return [];
    const listed = await p.client.listModels(
      signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000)
    );
    if (p.allowlist.length > 0) {
      return listed.filter((m) => p.allowlist.includes(m));
    }
    return listed;
  }

  /**
   * @param {string} id
   * @param {{ prompt?: string | null; messages?: any[] | null; signal?: AbortSignal | null; onDelta?: ((t: string) => void) | null; maxTokens?: number; allowQuotaFallback?: boolean }} [options]
   */
  async chat(id, { prompt = null, messages = null, signal = null, onDelta = null, maxTokens = 256, allowQuotaFallback = true } = {}) {
    const provider = this.#providers.get(id);
    if (!provider || provider.busy || Date.now() < provider.cooldownUntil) return null;
    provider.busy = true;
    const msgList = Array.isArray(messages) ? messages : [{ role: 'user', content: String(prompt || '') }];
    try {
      const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(35_000)]) : AbortSignal.timeout(35_000);
      const result = await provider.client.chat({
        messages: msgList,
        maxTokens,
        signal: reqSignal,
        onDelta: onDelta || undefined,
        options: { stream_options: { include_usage: true } },
      });
      provider.status = 'available';
      if (result.usage) {
        provider.usage.requests += 1;
        provider.usage.promptTokens += Number(result.usage.prompt_tokens || 0);
        provider.usage.completionTokens += Number(result.usage.completion_tokens || 0);
        provider.usage.totalTokens += Number(result.usage.total_tokens || 0);
      }
      return result;
    } catch (error) {
      // Explicit allowlist fallback within OmniRoute on 429 quota exhaustion
      if (
        id === 'omniroute' &&
        allowQuotaFallback &&
        error?.status === 429 &&
        provider.allowlist.length > 1 &&
        !signal?.aborted
      ) {
        const alt = provider.allowlist.find((m) => m !== provider.client.model);
        if (alt) {
          const prev = provider.client.model;
          provider.client.model = alt;
          try {
            return await provider.client.chat({
              messages: msgList,
              maxTokens,
              signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35_000)]) : AbortSignal.timeout(35_000),
              onDelta: onDelta || undefined,
            });
          } catch {
            provider.client.model = prev;
          }
        }
      }
      if (!signal?.aborted) {
        provider.status = 'unavailable';
        provider.cooldownUntil = Date.now() + Math.min(300_000, Math.max(
          error?.status === 429 ? 60_000 : 15_000,
          error?.retryAfterMs || 0
        ));
      }
      throw error;
    } finally {
      provider.busy = false;
    }
  }

  async health(id, signal = null) {
    const provider = this.#providers.get(id);
    if (!provider) return { status: 'not configured' };
    if (Date.now() < provider.cooldownUntil) return { status: 'cooldown' };
    try {
      const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000);
      const models = await provider.client.listModels(reqSignal);
      return { status: models.includes(provider.client.model) ? 'available' : 'configured model not listed' };
    } catch {
      return { status: 'unavailable' };
    }
  }
}
