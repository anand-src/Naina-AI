import { ProviderHttpError } from './OpenAiChat.mjs';

export const DEFAULT_MUSE_CREATIVE_BASE = 'https://api.useapi.net/v1/muse';

/**
 * Optional isolated creative media integration (`useapi/muse-api` compatible REST/MCP pattern).
 * Security & privacy invariants:
 * - Kept strictly separate from desktop PC control and permanent memory.
 * - Never auto-connects personal accounts or collects/stores owner passwords.
 * - Rejects account reset / account management actions.
 * - Requires explicit per-upload consent (`consentConfirmed === true`) before uploading private media.
 */
export class MuseCreativeProvider {
  #baseUrl;
  #getToken;
  #enabled;
  #fetchImpl;
  #jobs = new Map();

  /**
   * @param {{
   *   baseUrl?: string;
   *   getToken?: () => string;
   *   apiToken?: string;
   *   enabled?: boolean;
   *   fetchImpl?: typeof fetch;
   * }} [options]
   */
  constructor(options = {}) {
    const url = new URL(options.baseUrl || DEFAULT_MUSE_CREATIVE_BASE);
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
      throw new TypeError('Muse Creative endpoint must be HTTPS or IPv4 loopback.');
    }
    this.#baseUrl = url.href.replace(/\/$/, '');
    this.#getToken =
      typeof options.getToken === 'function'
        ? options.getToken
        : () => (typeof options.apiToken === 'string' ? options.apiToken : '');
    this.#enabled = Boolean(options.enabled);
    this.#fetchImpl = options.fetchImpl || fetch;
  }

  get enabled() {
    return this.#enabled;
  }

  setEnabled(enabled) {
    this.#enabled = Boolean(enabled);
    return this.getStatus();
  }

  getStatus() {
    return {
      id: 'muse_creative',
      enabled: this.#enabled,
      configured: Boolean(String(this.#getToken() || '').trim()),
      isolatedFromDesktopControl: true,
      isolatedFromMemory: true,
      activeJobs: Array.from(this.#jobs.values()),
    };
  }

  #assertReady(action) {
    if (!this.#enabled) {
      throw new Error('Optional Muse Creative integration is disabled.');
    }
    const lower = String(action || '').toLowerCase();
    if (/reset|password|credential|account_delete|cookie|login/.test(lower)) {
      throw new Error('Account management and credential actions are blocked on creative tools.');
    }
    const token = String(this.#getToken() || '').trim();
    if (!token) {
      throw new Error('Creative API token is not configured.');
    }
    return token;
  }

  async createImage({ prompt, aspectRatio = '1:1', signal = null }) {
    const token = this.#assertReady('image_generate');
    return await this.#submitJob('/images/create', { prompt, aspect_ratio: aspectRatio }, token, 'image_generate', signal);
  }

  async editImage({ prompt, assetId, editMode = 'edit', signal = null }) {
    const token = this.#assertReady('image_edit');
    return await this.#submitJob('/images/edit', { prompt, asset_id: assetId, mode: editMode }, token, 'image_edit', signal);
  }

  async enhancePhoto({ assetId, scale = 2, signal = null }) {
    const token = this.#assertReady('photo_enhance');
    return await this.#submitJob('/images/enhance', { asset_id: assetId, scale }, token, 'photo_enhance', signal);
  }

  async createVideo({ prompt, durationSec = 4, signal = null }) {
    const token = this.#assertReady('video_generate');
    return await this.#submitJob('/videos/create', { prompt, duration_seconds: durationSec }, token, 'video_generate', signal);
  }

  async uploadPrivateMedia({ fileBase64, mimeType, consentConfirmed = false, signal = null }) {
    if (consentConfirmed !== true) {
      throw new Error('Explicit user consent is required before uploading private media or documents.');
    }
    const token = this.#assertReady('upload_media');
    const res = await this.#fetchImpl(`${this.#baseUrl}/assets/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_base64: fileBase64, mime_type: mimeType }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const data = await res.json();
    return { ok: true, assetId: data?.asset_id || data?.id || null };
  }

  async getJobStatus(jobId, signal = null) {
    const token = this.#assertReady('job_status');
    const res = await this.#fetchImpl(`${this.#baseUrl}/jobs/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const data = await res.json();
    const record = {
      jobId,
      status: data?.status || 'pending',
      progress: Number(data?.progress ?? 0),
      assets: Array.isArray(data?.assets) ? data.assets : [],
    };
    this.#jobs.set(jobId, record);
    return record;
  }

  async #submitJob(endpoint, body, token, kind, signal) {
    const res = await this.#fetchImpl(`${this.#baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25_000)]) : AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProviderHttpError(res);
    }
    const data = await res.json();
    const job = {
      ok: true,
      kind,
      jobId: data?.job_id || data?.id || null,
      status: data?.status || 'queued',
      progress: Number(data?.progress ?? 0),
      assets: Array.isArray(data?.assets) ? data.assets : [],
    };
    if (job.jobId) this.#jobs.set(job.jobId, job);
    return job;
  }
}
