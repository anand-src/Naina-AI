import { createHash, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';
import { OpenAiChat } from '../server/providers/OpenAiChat.mjs';

const META_API = 'https://api.meta.ai/v1';
const VOICE_API = 'wss://api.meta.ai/v1/voice/realtime';
const VOICE_SECONDS = 45;
const VOICE_RESERVATION = 15_000; // USD millionths: 45 seconds at $0.02/minute.
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

export class CloudLedger {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        token_hash TEXT UNIQUE NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS reservations (
        day TEXT NOT NULL, minute INTEGER NOT NULL, device TEXT NOT NULL, cost INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS reservation_day ON reservations(day, device, minute);
      DELETE FROM reservations WHERE day < date('now', '-7 days');
    `);
    try {
      this.db.exec(`ALTER TABLE devices ADD COLUMN revoked INTEGER NOT NULL DEFAULT 0`);
    } catch {}
    try {
      this.db.exec(`ALTER TABLE devices ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0`);
    } catch {}
  }

  enroll(device) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(device)) throw new Error('Invalid device ID.');
    const token = randomBytes(32).toString('hex');
    this.db.prepare(`INSERT INTO devices (id, token_hash, revoked, created_at) VALUES (?,?,0,?)
      ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash, revoked=0, created_at=excluded.created_at`)
      .run(device, tokenHash(token), Date.now());
    return token;
  }

  revoke(device) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(device)) throw new Error('Invalid device ID.');
    const res = this.db.prepare('UPDATE devices SET revoked=1 WHERE id=?').run(device);
    return res.changes > 0;
  }

  authenticate(header) {
    const token = typeof header === 'string' && /^Bearer ([0-9a-f]{64})$/i.exec(header)?.[1];
    return token
      ? this.db.prepare('SELECT id FROM devices WHERE token_hash=? AND COALESCE(revoked,0)=0').get(tokenHash(token))?.id
      : null;
  }

  getUsage(device, limits, now = Date.now()) {
    const day = new Date(now).toISOString().slice(0, 10);
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN device=? THEN cost ELSE 0 END),0) AS deviceUsed,
             COALESCE(SUM(cost),0) AS totalUsed,
             COUNT(CASE WHEN device=? THEN 1 END) AS deviceRequests
      FROM reservations WHERE day=?
    `).get(device, device, day);
    return {
      day,
      device,
      deviceUsedMillionths: Number(row?.deviceUsed || 0),
      userDailyCeilingMillionths: limits.userDaily,
      totalUsedMillionths: Number(row?.totalUsed || 0),
      totalDailyCeilingMillionths: limits.totalDaily,
      deviceRequestsToday: Number(row?.deviceRequests || 0),
    };
  }

  reserve(device, cost, { userDaily, totalDaily }, now = Date.now()) {
    const day = new Date(now).toISOString().slice(0, 10);
    const minute = Math.floor(now / 60_000);
    let transaction = false;
    try {
      this.db.exec('BEGIN IMMEDIATE');
      transaction = true;
      const totals = this.db.prepare(`
        SELECT COALESCE(SUM(cost),0) AS total,
               COALESCE(SUM(CASE WHEN device=? THEN cost ELSE 0 END),0) AS personal,
               COALESCE(SUM(CASE WHEN device=? AND minute>=? THEN 1 ELSE 0 END),0) AS recent
        FROM reservations WHERE day=?
      `).get(device, device, minute - 1, day);
      if (totals.total + cost > totalDaily || totals.personal + cost > userDaily || totals.recent >= 6) {
        this.db.exec('ROLLBACK');
        return false;
      }
      this.db.prepare('INSERT INTO reservations VALUES (?,?,?,?)').run(day, minute, device, cost);
      this.db.exec('COMMIT');
      return true;
    } catch {
      if (transaction) this.db.exec('ROLLBACK');
      return false;
    }
  }
}

async function parsePrompt(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5000) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  const { prompt } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 3000) {
    throw new Error('Invalid prompt.');
  }
  return prompt.trim();
}

export function createCloudBackend({
  ledger, apiKey, limits, textReservation, enableVoice = false, fetchFn = fetch,
  upstreamBaseUrl = META_API, defaultModel = 'muse-ember-1.1',
  providerId = 'meta',
  connectVoice = (url) => new WebSocket(url, { maxPayload: 256 * 1024, handshakeTimeout: 8_000 }),
}) {
  for (const limit of [limits.userDaily, limits.totalDaily, textReservation]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('A positive integer budget is required.');
  }
  if (!apiKey) throw new Error('Server-side provider key required.');
  const chat = new OpenAiChat({ baseUrl: upstreamBaseUrl, apiKey, fetchFn, model: defaultModel });
  const active = new Map(); // device -> AbortController
  let cooldownUntil = 0;
  let providerStatus = 'not_checked';
  const reject = (res, status) => res.writeHead(status, { Connection: 'close' }).end();
  const server = http.createServer({ maxHeaderSize: 4096, requestTimeout: 10_000 }, async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({ ok: true, service: 'naina-cloud-gateway', provider: providerId, voiceEnabled: Boolean(enableVoice) })
      );
    }
    const device = ledger.authenticate(req.headers.authorization);
    if (!device) return reject(res, 401);
    if (req.method === 'GET' && req.url === '/provider-health') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({ status: providerStatus, provider: providerId, model: defaultModel, cooldownActive: Date.now() < cooldownUntil })
      );
    }
    if (req.method === 'GET' && req.url === '/usage') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({ ok: true, usage: ledger.getUsage(device, limits) })
      );
    }
    if (req.method === 'GET' && req.url === '/diagnostics') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          ok: true,
          provider: providerId,
          providerStatus,
          activeConnections: active.size,
          voiceEnabled: Boolean(enableVoice),
          // Privacy-preserving diagnostics: aggregate counts only, zero prompts/keys/transcripts
          deviceUsage: ledger.getUsage(device, limits),
        })
      );
    }
    if (req.method === 'POST' && req.url === '/chat/cancel') {
      const controller = active.get(device);
      if (controller) {
        controller.abort('client_cancelled');
      }
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, cancelled: Boolean(controller) }));
    }
    if (req.method !== 'POST' || req.url !== '/chat') return reject(res, 404);
    if (active.has(device) || Date.now() < cooldownUntil || !ledger.reserve(device, textReservation, limits)) {
      return reject(res, 429);
    }
    const cancel = new AbortController();
    active.set(device, cancel);
    const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(35_000)]);
    res.once('close', () => cancel.abort());
    let prompt;
    try {
      prompt = await parsePrompt(req);
    } catch {
      reject(res, 400);
    }
    try {
      if (!prompt || signal.aborted) return;
      const result = await chat.chat({
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 160, signal,
        onDelta(delta) {
          if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
          if (res.writableLength > 128_000) cancel.abort();
          else res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        },
      });
      providerStatus = 'available';
      res.end(`data: ${JSON.stringify({ usage: result.usage, done: true })}\n\n`);
    } catch (error) {
      if (!res.destroyed) {
        providerStatus = 'unavailable';
        cooldownUntil = Date.now() + (error.status === 429 ? Math.min(300_000, Math.max(60_000, error.retryAfterMs)) : 15_000);
        if (res.headersSent) res.end('data: {"error":"provider_unavailable"}\n\n');
        else reject(res, 503);
      }
    } finally {
      active.delete(device);
    }
  });
  server.maxConnections = 32;
  const voice = new WebSocketServer({ noServer: true, maxPayload: 12_000 });
  server.on('upgrade', (req, socket, head) => {
    const device = ledger.authenticate(req.headers.authorization);
    if (!enableVoice || req.url !== '/voice' || !device || active.has(device) ||
        Date.now() < cooldownUntil || !ledger.reserve(device, VOICE_RESERVATION, limits)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    voice.handleUpgrade(req, socket, head, (client) => {
      const voiceAbort = new AbortController();
      active.set(device, voiceAbort);
      const upstream = connectVoice(VOICE_API);
      let ready = false;
      let closed = false;
      let remaining = VOICE_SECONDS * 48_000;
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        active.delete(device);
        client.terminate();
        upstream.terminate();
      };
      voiceAbort.signal.addEventListener('abort', close, { once: true });
      const timer = setTimeout(close, VOICE_SECONDS * 1000);
      client.on('error', close);
      client.on('close', close);
      upstream.on('error', () => {
        providerStatus = 'unavailable';
        cooldownUntil = Date.now() + 60_000;
        close();
      });
      upstream.on('close', close);
      upstream.on('open', () => upstream.send(JSON.stringify({
        model: 'muse-realtime-voice-1.0',
        authorization: { access_token: apiKey },
        session: {
          instructions: 'Reply briefly in the language spoken by the user. No tools or external lookups are available.',
          max_output_tokens: 160,
          audio: {
            input: { format: { type: 'audio/pcm', rate: 24_000 },
              turn_detection: { create_response: true, vad_settings: { type: 'native_vad', endpointing_delay_ms: 600 } } },
            output: { format: { type: 'audio/pcm', rate: 24_000 } },
          },
        },
      })));
      client.on('message', (body, binary) => {
        if (binary || !ready || upstream.readyState !== WebSocket.OPEN) return;
        let event;
        try { event = JSON.parse(body.toString()); } catch { return close(); }
        const type = event?.type;
        if (type !== 'response.cancel' && type !== 'input_audio_buffer.append') return;
        const message = { type };
        if (type === 'input_audio_buffer.append') {
          const audio = event.audio;
          if (typeof audio !== 'string' || !audio || audio.length > 8192 ||
              audio.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) return close();
          const bytes = Buffer.from(audio, 'base64').length;
          remaining -= bytes;
          if (bytes % 2 || remaining < 0) return close();
          message.audio = audio;
        }
        if (upstream.bufferedAmount > 128_000) return close();
        upstream.send(JSON.stringify({ event_id: randomUUID(), type, message }));
      });
      upstream.on('message', (body) => {
        let event;
        try { event = JSON.parse(body.toString()); } catch { return close(); }
        if (event.type === 'error') {
          providerStatus = 'unavailable';
          cooldownUntil = Date.now() + 60_000;
          return close();
        }
        if (event.type === 'session.created') {
          ready = true;
          providerStatus = 'available';
        }
        const fields = {
          'session.created': null,
          'response.created': null,
          'input_audio_buffer.speech_started': null,
          'response.output_audio.delta': 'delta',
          'conversation.item.input_audio_transcription.completed': 'transcript',
          'response.output_audio_transcript.done': 'transcript',
          'response.done': null,
        };
        if (!ready || client.readyState !== WebSocket.OPEN || !Object.hasOwn(fields, event.type)) return;
        if (client.bufferedAmount > 128_000) return close();
        const field = fields[event.type];
        const value = field && event.message?.[field];
        client.send(JSON.stringify({ type: event.type, ...(typeof value === 'string' ? { [field]: value } : {}) }));
      });
    });
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const filename = process.env.NAINA_BACKEND_DB;
  if (!filename || !path.isAbsolute(filename)) throw new Error('Set NAINA_BACKEND_DB to an absolute server-local path.');
  const ledger = new CloudLedger(filename);
  if (process.argv[2] === 'enroll') {
    console.log(ledger.enroll(process.argv[3]));
    ledger.db.close();
  } else {
    const app = createCloudBackend({
      ledger, apiKey: process.env.NAINA_BACKEND_META_KEY,
      enableVoice: process.env.NAINA_BACKEND_ENABLE_VOICE === '1',
      textReservation: Number(process.env.NAINA_BACKEND_CHAT_RESERVATION_MICROUSD),
      limits: {
        userDaily: Number(process.env.NAINA_BACKEND_DEVICE_DAILY_MICROUSD),
        totalDaily: Number(process.env.NAINA_BACKEND_TOTAL_DAILY_MICROUSD),
      },
    });
    app.listen(Number(process.env.NAINA_BACKEND_PORT || 8797), '127.0.0.1');
  }
}
