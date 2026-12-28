import { setTimeout as delay } from 'node:timers/promises';
import { ProviderHttpError } from './OpenAiChat.mjs';

/**
 * Desktop client for the optional Naina Cloud Gateway (`cloud-backend/server.mjs`).
 * Allows authorized recipients to connect with an enrolled device bearer token without
 * embedding shared upstream provider keys inside client bundles or EXEs.
 */
export class CloudGatewayProvider {
  #baseUrl;
  #tokenOverride = '';
  #getToken;
  #fetchImpl;
  #cooldownUntil = 0;
  #lastError = null;
  #lastDiagnostics = null;
  #usage = {
    requests: 0,
    totalTokens: 0,
  };

  /**
   * @param {{
   *   baseUrl?: string;
   *   getToken?: () => string;
   *   token?: string;
   *   fetchImpl?: typeof fetch;
   * }} [options]
   */
  constructor(options = {}) {
    this.#getToken =
      typeof options.getToken === 'function'
        ? options.getToken
        : () => (this.#tokenOverride || (typeof options.token === 'string' ? options.token : (process.env.NAINA_CLOUD_GATEWAY_TOKEN || '').trim()));
    this.#fetchImpl = options.fetchImpl || fetch;
    this.setBaseUrl(options.baseUrl ?? (process.env.NAINA_CLOUD_GATEWAY_URL || ''));
  }

  setToken(token) {
    this.#tokenOverride = typeof token === 'string' ? token.trim() : '';
  }

  setBaseUrl(baseUrl) {
    const raw = String(baseUrl || '').trim();
    if (!raw) {
      this.#baseUrl = '';
      return '';
    }
    const u = new URL(raw);
    if (!(u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1'))) {
      throw new TypeError('Naina Cloud Gateway URL must use HTTPS or 127.0.0.1 loopback.');
    }
    this.#baseUrl = u.href.replace(/\/$/, '');
    return this.#baseUrl;
  }

  hasCredentials() {
    return Boolean(this.#baseUrl && String(this.#getToken() || '').trim());
  }

  isReady() {
    return this.hasCredentials() && Date.now() >= this.#cooldownUntil;
  }

  getPublicStatus() {
    const inCooldown = Date.now() < this.#cooldownUntil;
    return {
      id: 'gateway',
      configured: this.hasCredentials(),
      endpointConfigured: Boolean(this.#baseUrl),
      endpointOrigin: this.#baseUrl ? new URL(this.#baseUrl).origin : null,
      status: !this.hasCredentials() ? 'not_configured' : inCooldown ? 'rate_limited' : 'ready',
      cooldownUntil: inCooldown ? this.#cooldownUntil : 0,
      lastError: this.#lastError,
      usage: { ...this.#usage },
      diagnostics: this.#lastDiagnostics,
    };
  }

  #headers(extra = {}) {
    const token = String(this.#getToken() || '').trim();
    if (!this.#baseUrl || !token) {
      throw new Error('Naina Cloud Gateway endpoint or device token is not configured.');
    }
    return {
      Authorization: `Bearer ${token}`,
      ...extra,
    };
  }

  async healthCheck(signal = null) {
    if (!this.hasCredentials()) {
      return { ok: false, status: 'not_configured', message: 'Naina Cloud Gateway URL or device token not set.' };
    }
    try {
      const res = await this.#fetchImpl(`${this.#baseUrl}/diagnostics`, {
        method: 'GET',
        headers: this.#headers(),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new ProviderHttpError(res);
      }
      const data = await res.json();
      this.#lastDiagnostics = data;
      this.#lastError = null;
      return { ok: true, status: data.providerStatus || 'available', diagnostics: data };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#lastError = msg;
      return { ok: false, status: 'unavailable', message: msg };
    }
  }

  async getUsage(signal = null) {
    if (!this.hasCredentials()) return { ok: false, error: 'Not configured' };
    const res = await this.#fetchImpl(`${this.#baseUrl}/usage`, {
      method: 'GET',
      headers: this.#headers(),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    return await res.json();
  }

  async cancelRemoteChat() {
    if (!this.hasCredentials()) return { ok: false };
    try {
      const res = await this.#fetchImpl(`${this.#baseUrl}/chat/cancel`, {
        method: 'POST',
        headers: this.#headers(),
        redirect: 'error',
        signal: AbortSignal.timeout(4_000),
      });
      if (!res.ok) {
        await res.body?.cancel();
        return { ok: false };
      }
      return await res.json();
    } catch {
      return { ok: false };
    }
  }

  async chat({ messages, signal = null, onDelta = null }) {
    if (!this.hasCredentials()) {
      throw new Error('Naina Cloud Gateway is not configured.');
    }
    if (Date.now() < this.#cooldownUntil) {
      const err = new Error('Naina Cloud Gateway cooldown active.');
      // @ts-ignore
      err.status = 429;
      throw err;
    }

    const lastUser = [...(messages || [])].reverse().find((m) => m?.role === 'user');
    const prompt = typeof lastUser?.content === 'string'
      ? lastUser.content
      : Array.isArray(lastUser?.content)
        ? lastUser.content.map((p) => (p?.type === 'text' ? p.text : '')).filter(Boolean).join(' ')
        : '';

    const onAbort = () => {
      void this.cancelRemoteChat();
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    try {
      const reqSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(40_000)])
        : AbortSignal.timeout(40_000);
      const res = await this.#fetchImpl(`${this.#baseUrl}/chat`, {
        method: 'POST',
        headers: this.#headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prompt: String(prompt || '').slice(0, 2900) }),
        redirect: 'error',
        signal: reqSignal,
      });
      if (!res.ok) {
        await res.body?.cancel();
        if (res.status === 429) {
          this.#cooldownUntil = Date.now() + 20_000;
        }
        throw new ProviderHttpError(res);
      }

      let text = '';
      let usage = null;
      let pending = '';
      let done = false;
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        pending += chunk;
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          let ev;
          try {
            ev = JSON.parse(payload);
          } catch {
            continue;
          }
          if (ev.error) throw new Error(String(ev.error));
          if (typeof ev.delta === 'string' && ev.delta) {
            text += ev.delta;
            onDelta?.(ev.delta);
          }
          if (ev.usage) usage = ev.usage;
          if (ev.done) done = true;
        }
        if (done) break;
      }

      this.#usage.requests += 1;
      this.#usage.totalTokens += Number(usage?.total_tokens || 0);
      this.#lastError = null;
      return {
        text: text.trim(),
        model: 'naina-cloud-gateway',
        usage: usage || { total_tokens: 0 },
      };
    } catch (err) {
      if (!signal?.aborted) {
        this.#lastError = err instanceof Error ? err.message : String(err);
        if (err?.status === 503) await delay(50);
      }
      throw err;
    } finally {
      signal?.removeEventListener?.('abort', onAbort);
    }
  }
}
