export class ProviderHttpError extends Error {
  constructor(response) {
    super(`Provider returned HTTP ${response.status}`);
    this.status = response.status;
    const retryAfter = response.headers.get('retry-after');
    this.retryAfterMs = retryAfter === null ? 0 :
      Math.max(0, Number.isFinite(Number(retryAfter)) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) || 0;
  }
}

export class OpenAiChat {
  constructor({ baseUrl, apiKey, model, fetchFn = fetch }) {
    const url = new URL(baseUrl);
    if (url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
      throw new TypeError('A secure API endpoint or IPv4 loopback endpoint is required.');
    }
    this.baseUrl = url.href.replace(/\/$/, '');
    this.model = model;
    this.fetch = fetchFn;
    this.headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  }

  async request(path, options) {
    const response = await this.fetch(`${this.baseUrl}/${path}`, {
      ...options, headers: this.headers, redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderHttpError(response);
    }
    return response;
  }

  async listModels(signal) {
    const response = await this.request('models', { signal });
    const body = await response.json();
    return Array.isArray(body.data) ? body.data.map((item) => item.id).filter((id) => typeof id === 'string') : [];
  }

  async chat({ messages, signal, onDelta, maxTokens = 256, options = {} }) {
    const response = await this.request('chat/completions', {
      method: 'POST',
      body: JSON.stringify({ ...options, model: this.model, messages, max_tokens: maxTokens, stream: true }),
      signal,
    });
    let text = '';
    let usage = null;
    let pending = '';
    let complete = false;
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      pending += chunk;
      if (pending.length > 256_000) throw new Error('Provider event was too large.');
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          complete = true;
          break;
        }
        const event = JSON.parse(data);
        if (event.error) throw new Error('Provider stream failed.');
        if (event.usage) usage = event.usage;
        const token = event.choices?.[0]?.delta?.content;
        if (typeof token === 'string') {
          text += token;
          onDelta?.(token);
        }
      }
      if (complete) break;
    }
    if (!complete || !text.trim()) throw new Error('Provider reply was incomplete.');
    return { text: text.trim(), usage };
  }
}
