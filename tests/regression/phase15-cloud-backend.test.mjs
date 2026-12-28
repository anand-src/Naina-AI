import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import WebSocket, { WebSocketServer } from 'ws';
import { CloudLedger, createCloudBackend } from '../../cloud-backend/server.mjs';

test('device enrollment, rotation, individual and shared backend ceilings', () => {
  const ledger = new CloudLedger(':memory:');
  try {
    const oldToken = ledger.enroll('device1');
    const newToken = ledger.enroll('device1');
    assert.notEqual(oldToken, newToken);
    assert.equal(ledger.authenticate(`Bearer ${oldToken}`), undefined);
    assert.equal(ledger.authenticate(`Bearer ${newToken}`), 'device1');
    const limits = { userDaily: 10, totalDaily: 17 };
    assert.equal(ledger.reserve('device1', 9, limits), true);
    assert.equal(ledger.reserve('device1', 2, limits), false);
    assert.equal(ledger.reserve('device2', 8, limits), true);
    assert.equal(ledger.reserve('device3', 1, limits), false);
    const usage = ledger.getUsage('device1', limits);
    assert.equal(usage.deviceUsedMillionths, 9);
    assert.equal(ledger.revoke('device1'), true);
    assert.equal(ledger.authenticate(`Bearer ${newToken}`), undefined);
  } finally {
    ledger.db.close();
  }
});

test('authenticates chat and enforces quota before sending a request upstream', async () => {
  const ledger = new CloudLedger(':memory:');
  const token = ledger.enroll('desktop-test');
  let requests = 0;
  const server = createCloudBackend({
    ledger, apiKey: 'test-provider-key', limits: { userDaily: 100, totalDaily: 100 }, textReservation: 100,
    fetchFn: async (url, options) => {
      requests++;
      assert.equal(url, 'https://api.meta.ai/v1/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer test-provider-key');
      assert.equal(JSON.parse(options.body).max_tokens, 160);
      return new Response('data: {"choices":[{"delta":{"content":"Working"}}]}\n\ndata: [DONE]\n\n');
    },
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/chat`;
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    const request = { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{"prompt":"Hello"}' };
    assert.match(await (await fetch(url, request)).text(), /Working/);
    assert.equal((await fetch(url, request)).status, 429);
    assert.equal(requests, 1);
  } finally {
    server.close();
    server.closeAllConnections();
    ledger.db.close();
  }
});

test('builds the official realtime handshake on the server and forwards only audio/cancel', async () => {
  const ledger = new CloudLedger(':memory:');
  const token = ledger.enroll('desktop-voice-test');
  const upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(upstream, 'listening');
  const relay = createCloudBackend({
    ledger, apiKey: 'voice-server-only', limits: { userDaily: 15_000, totalDaily: 15_000 }, textReservation: 50,
    enableVoice: true,
    connectVoice: (url) => {
      assert.equal(url, 'wss://api.meta.ai/v1/voice/realtime');
      return new WebSocket(`ws://127.0.0.1:${upstream.address().port}`);
    },
  }).listen(0, '127.0.0.1');
  await once(relay, 'listening');
  const upstreamConnection = once(upstream, 'connection');
  const client = new WebSocket(`ws://127.0.0.1:${relay.address().port}/voice`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  try {
    const [provider] = await upstreamConnection;
    const [handshake] = await once(provider, 'message');
    assert.equal(JSON.parse(handshake.toString()).authorization.access_token, 'voice-server-only');
    const ready = once(client, 'message');
    provider.send('{"type":"session.created","message":{"private":"voice-server-only"}}');
    assert.equal((await ready)[0].toString(), '{"type":"session.created"}');
    const audio = once(provider, 'message');
    client.send('{"type":"session.update","model":"other"}');
    client.send('{"type":"input_audio_buffer.append","audio":"AAA="}');
    assert.deepEqual(JSON.parse((await audio)[0].toString()).message, {
      type: 'input_audio_buffer.append', audio: 'AAA=',
    });
    const output = once(client, 'message');
    provider.send('{"type":"response.output_audio.delta","message":{"delta":"AAA="}}');
    assert.deepEqual(JSON.parse((await output)[0].toString()), { type: 'response.output_audio.delta', delta: 'AAA=' });
    const disconnected = once(provider, 'close');
    client.close();
    await disconnected;
  } finally {
    client.terminate();
    for (const socket of upstream.clients) socket.terminate();
    upstream.close();
    relay.close();
    ledger.db.close();
  }
});
