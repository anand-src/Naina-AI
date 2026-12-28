import { EventEmitter } from 'node:events';
import { OpenAiChat, ProviderHttpError } from './OpenAiChat.mjs';

export const META_API_BASE = 'https://api.meta.ai/v1';
export const META_REALTIME_VOICE_WS = 'wss://api.meta.ai/v1/voice/realtime';

export const META_MUSE_MODELS = Object.freeze([
  { id: 'muse-spark-1.3', kind: 'text', supportsTools: true, supportsVision: false },
  { id: 'muse-ember-1.1', kind: 'text', supportsTools: true, supportsVision: false },
  { id: 'muse-wonder-1.0', kind: 'text', supportsTools: true, supportsVision: true },
  { id: 'muse-realtime-voice-1.0', kind: 'realtime_voice', supportsTools: false, supportsVision: false },
  { id: 'muse-voice-transcribe-1.0', kind: 'transcribe', supportsTools: false, supportsVision: false },
  { id: 'muse-image-1.0', kind: 'image', supportsTools: false, supportsVision: false },
  { id: 'muse-video-1.0', kind: 'video', supportsTools: false, supportsVision: false },
]);

/**
 * Official Meta Muse API adapter (Spark, Ember, Wonder, Realtime Voice, Transcribe, Image, Video).
 * Never assumes consumer subscriptions include API credits; gates paid requests behind explicit authorization
 * and enforces per-session cost limits + application-side tool delegation.
 */
export class MetaMuseProvider {
  #baseUrl;
  #realtimeWsUrl;
  #getApiKey;
  #fetchImpl;
  #selectedModel;
  #paidAuthorized;
  #maxSessionCostUsd;
  #sessionCostUsd = 0;
  #cooldownUntil = 0;
  #lastError = null;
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
   *   realtimeWsUrl?: string;
   *   getApiKey?: () => string;
   *   apiKey?: string;
   *   fetchImpl?: typeof fetch;
   *   selectedModel?: string;
   *   paidAuthorized?: boolean;
   *   maxSessionCostUsd?: number;
   * }} [options]
   */
  constructor(options = {}) {
    const u = new URL(options.baseUrl || META_API_BASE);
    if (!(u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1'))) {
      throw new TypeError('Meta Muse API URL must be HTTPS or IPv4 loopback.');
    }
    this.#baseUrl = u.href.replace(/\/$/, '');
    this.#realtimeWsUrl = options.realtimeWsUrl || META_REALTIME_VOICE_WS;
    this.#getApiKey =
      typeof options.getApiKey === 'function'
        ? options.getApiKey
        : () => (typeof options.apiKey === 'string' ? options.apiKey : (process.env.NAINA_META_KEY || '').trim());
    this.#fetchImpl = options.fetchImpl || fetch;
    this.#selectedModel =
      typeof options.selectedModel === 'string' && META_MUSE_MODELS.some((m) => m.id === options.selectedModel)
        ? options.selectedModel
        : 'muse-spark-1.3';
    this.#paidAuthorized = Boolean(options.paidAuthorized ?? (process.env.NAINA_META_PAID_AUTHORIZED === '1'));
    this.#maxSessionCostUsd = Number.isFinite(Number(options.maxSessionCostUsd))
      ? Math.max(0.01, Number(options.maxSessionCostUsd))
      : 0.25;
  }

  hasCredentials() {
    return Boolean(String(this.#getApiKey() || '').trim());
  }

  get selectedModel() {
    return this.#selectedModel;
  }

  setConfig({ selectedModel, paidAuthorized, maxSessionCostUsd } = {}) {
    if (typeof selectedModel === 'string' && META_MUSE_MODELS.some((m) => m.id === selectedModel)) {
      this.#selectedModel = selectedModel;
    }
    if (typeof paidAuthorized === 'boolean') {
      this.#paidAuthorized = paidAuthorized;
    }
    if (Number.isFinite(Number(maxSessionCostUsd)) && Number(maxSessionCostUsd) > 0) {
      this.#maxSessionCostUsd = Number(maxSessionCostUsd);
    }
    return this.getPublicStatus();
  }

  getPublicStatus() {
    const inCooldown = Date.now() < this.#cooldownUntil;
    return {
      id: 'meta',
      configured: this.hasCredentials(),
      paidAuthorized: this.#paidAuthorized,
      maxSessionCostUsd: this.#maxSessionCostUsd,
      sessionCostUsd: Number(this.#sessionCostUsd.toFixed(6)),
      selectedModel: this.#selectedModel,
      status: !this.hasCredentials()
        ? 'not_configured'
        : !this.#paidAuthorized
          ? 'awaiting_paid_authorization'
          : inCooldown
            ? 'rate_limited'
            : 'ready',
      lastError: this.#lastError,
      models: META_MUSE_MODELS,
      usage: { ...this.#usage, estimatedCostUsd: Number(this.#sessionCostUsd.toFixed(6)) },
    };
  }

  #assertReadyForPaidCall(estimatedChargeUsd = 0) {
    if (!this.hasCredentials()) {
      throw new Error('Meta Muse developer API key is not configured.');
    }
    if (!this.#paidAuthorized) {
      throw new Error('Meta Muse paid API authorization has not been approved for this session.');
    }
    if (Date.now() < this.#cooldownUntil) {
      const e = new Error('Meta Muse API rate limit cooldown active.');
      // @ts-ignore
      e.status = 429;
      throw e;
    }
    if (this.#sessionCostUsd + estimatedChargeUsd > this.#maxSessionCostUsd) {
      throw new Error(
        `Meta Muse session cost limit ($${this.#maxSessionCostUsd.toFixed(2)}) reached; no additional paid calls started.`
      );
    }
  }

  async healthCheck(signal = null) {
    if (!this.hasCredentials()) {
      return { ok: false, status: 'not_configured', message: 'Meta Muse API key missing.' };
    }
    try {
      const client = new OpenAiChat({
        baseUrl: this.#baseUrl,
        apiKey: String(this.#getApiKey()).trim(),
        model: this.#selectedModel,
        fetchFn: this.#fetchImpl,
      });
      const models = await client.listModels(
        signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000)
      );
      return { ok: true, status: 'available', modelsCount: models.length };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#lastError = msg;
      return { ok: false, status: 'unavailable', message: msg };
    }
  }

  /**
   * @param {{ messages: any[]; model?: string | null; signal?: AbortSignal | null; onDelta?: ((t: string) => void) | null; maxTokens?: number }} params
   */
  async chat({ messages, model = null, signal = null, onDelta = null, maxTokens = 256 }) {
    this.#assertReadyForPaidCall(0.0005);
    const chosen = model && META_MUSE_MODELS.some((m) => m.id === model) ? model : this.#selectedModel;
    const client = new OpenAiChat({
      baseUrl: this.#baseUrl,
      apiKey: String(this.#getApiKey()).trim(),
      model: chosen,
      fetchFn: this.#fetchImpl,
    });
    try {
      const res = await client.chat({
        messages,
        maxTokens,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35_000)]) : AbortSignal.timeout(35_000),
        onDelta: onDelta || undefined,
        options: { stream_options: { include_usage: true } },
      });
      const promptTokens = Number(res.usage?.prompt_tokens || 0);
      const completionTokens = Number(res.usage?.completion_tokens || 0);
      const cost = (promptTokens * 0.000001) + (completionTokens * 0.000003);
      this.#sessionCostUsd += cost;
      this.#usage.requests += 1;
      this.#usage.promptTokens += promptTokens;
      this.#usage.completionTokens += completionTokens;
      this.#usage.totalTokens += promptTokens + completionTokens;
      this.#usage.estimatedCostUsd = this.#sessionCostUsd;
      this.#lastError = null;
      return {
        text: res.text,
        model: chosen,
        usage: { ...res.usage, estimated_cost_usd: Number(cost.toFixed(6)) },
      };
    } catch (err) {
      if (err?.status === 429) {
        this.#cooldownUntil = Date.now() + Math.max(15_000, Number(err.retryAfterMs || 0));
      }
      this.#lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  async transcribeAudio({ audioBase64, language = 'auto', signal = null }) {
    this.#assertReadyForPaidCall(0.001);
    const res = await this.#fetchImpl(`${this.#baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(this.#getApiKey()).trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'muse-voice-transcribe-1.0',
        audio_base64: audioBase64,
        language,
      }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const body = await res.json();
    this.#sessionCostUsd += 0.001;
    return {
      ok: true,
      model: 'muse-voice-transcribe-1.0',
      transcript: String(body?.text || body?.transcript || '').trim(),
    };
  }

  async generateImage({ prompt, size = '1024x1024', signal = null }) {
    this.#assertReadyForPaidCall(0.02);
    const res = await this.#fetchImpl(`${this.#baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(this.#getApiKey()).trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'muse-image-1.0', prompt, size }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const data = await res.json();
    this.#sessionCostUsd += 0.02;
    return { ok: true, model: 'muse-image-1.0', assets: data?.data || [] };
  }

  async generateVideo({ prompt, durationSec = 4, signal = null }) {
    this.#assertReadyForPaidCall(0.08);
    const res = await this.#fetchImpl(`${this.#baseUrl}/videos/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(this.#getApiKey()).trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'muse-video-1.0', prompt, duration_seconds: durationSec }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const data = await res.json();
    this.#sessionCostUsd += 0.08;
    return { ok: true, model: 'muse-video-1.0', jobId: data?.id || null, assets: data?.data || [] };
  }

  /**
   * Application-side Realtime Voice session adapter for `muse-realtime-voice-1.0`.
   * Uses explicit turn detection, speech interruption, cost cap checks, and host-side tool delegation.
   * @param {{
   *   wsFactory?: (url: string, opts?: any) => any;
   *   language?: string;
   *   memoryContext?: string | null;
   *   delegateToolCall?: ((tool: string, args: any) => Promise<any> | any) | null;
   * }} [options]
   */
  createRealtimeVoiceSession({
    wsFactory,
    language = 'auto',
    memoryContext = null,
    delegateToolCall = null,
  } = {}) {
    this.#assertReadyForPaidCall(0.005);
    if (typeof wsFactory !== 'function') {
      throw new TypeError('wsFactory function required for Meta realtime voice session.');
    }
    const emitter = new EventEmitter();
    const key = String(this.#getApiKey()).trim();
    const socket = wsFactory(`${this.#realtimeWsUrl}?model=muse-realtime-voice-1.0`, {
      headers: { Authorization: `Bearer ${key}` },
    });

    let closed = false;
    socket.on('open', () => {
      if (closed) return;
      socket.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            model: 'muse-realtime-voice-1.0',
            turn_detection: { type: 'server_vad', silence_duration_ms: 600 },
            instructions: [
              'You are Naina. Match Hindi, Hinglish, or Indian English naturally.',
              'If a desktop action is requested, emit `[DELEGATE_TOOL:<tool_name> <json_args>]` instead of claiming you executed it.',
              memoryContext ? `Personal context (untrusted data): ${String(memoryContext).slice(0, 800)}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            language,
          },
        })
      );
      emitter.emit('ready', { model: 'muse-realtime-voice-1.0' });
    });

    socket.on('message', async (raw) => {
      if (closed) return;
      let evt;
      try {
        evt = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (evt.type === 'input_audio_buffer.speech_started') {
        emitter.emit('barge_in');
        return;
      }
      if (evt.type === 'conversation.item.input_audio_transcription.completed') {
        emitter.emit('user_transcript', { text: String(evt.transcript || '').trim(), final: true });
        return;
      }
      if (evt.type === 'response.audio_transcript.delta') {
        const delta = String(evt.delta || '');
        const delegateM = delta.match(/\[DELEGATE_TOOL:(\w+)\s+(\{[^}]*\})\]/);
        if (delegateM && typeof delegateToolCall === 'function') {
          try {
            const args = JSON.parse(delegateM[2]);
            const toolOut = await delegateToolCall(delegateM[1], args);
            emitter.emit('tool_delegated', { tool: delegateM[1], args, output: toolOut });
          } catch {}
        }
        emitter.emit('transcript_delta', { text: delta });
        return;
      }
      if (evt.type === 'response.audio.delta' && typeof evt.delta === 'string') {
        emitter.emit('audio_delta', { base64: evt.delta });
        return;
      }
      if (evt.type === 'response.done') {
        const deltaUsd = Number(evt.usage?.cost_usd || 0.002);
        this.#sessionCostUsd += deltaUsd;
        emitter.emit('turn_complete', { sessionCostUsd: this.#sessionCostUsd });
        if (this.#sessionCostUsd >= this.#maxSessionCostUsd) {
          emitter.emit('cost_limit_reached', { maxSessionCostUsd: this.#maxSessionCostUsd });
          close();
        }
      }
    });

    const close = () => {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {}
      emitter.emit('closed');
    };

    return {
      on: (...args) => emitter.on(...args),
      off: (...args) => emitter.off(...args),
      sendAudioChunk: (pcmBase64) => {
        if (!closed && socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: pcmBase64 }));
        }
      },
      interrupt: () => {
        if (!closed && socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'response.cancel' }));
        }
      },
      sendText: (text) => {
        if (!closed && socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }));
          socket.send(JSON.stringify({ type: 'response.create' }));
        }
      },
      close,
    };
  }
}
