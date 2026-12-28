# Naina Cloud Gateway (`cloud-backend/`) — Deployment & Operations Guide

This standalone Node backend (`node:sqlite` + `ws`) lets an owner host an authorized cloud gateway for **Naina AI Online (`0.1.27`)** so approved friends can sign in with a per-device token without copying upstream provider API keys to client machines.

## Features
- **HTTPS + SSE `/chat` & WebSocket `/voice`:** Streaming text deltas (`text/event-stream`), realtime 24 kHz PCM voice relay, explicit turn boundaries, and `POST /chat/cancel` mid-stream abort.
- **Per-User / Device Authentication & Revocation:** `node cloud-backend/server.mjs enroll <device-id>` mints a 64-hex-char bearer token (`SHA-256` hashed in SQLite `devices` table); revoking (`ledger.revoke(deviceId)`) immediately rejects future `/chat`, `/voice`, `/usage`, and `/diagnostics` calls with `HTTP 401`.
- **Quotas, Cost Ceilings & Rate Limits:** SQLite atomic `reservations` transaction enforces `userDaily` and `totalDaily` budgets (microdollars) + 6-requests/min burst cap, plus `429` upstream cooldowns.
- **Privacy-Preserving Telemetry (`GET /usage`, `GET /diagnostics`, `GET /provider-health`):** Returns aggregate token/budget counters and upstream status ONLY — never persists user prompts, transcripts, audio, or auth headers to SQLite or disk logs.
- **Desktop Integration (`CloudGatewayProvider.mjs`):** Configured inside **Settings -> AI Engine / Advanced -> Naina Cloud Gateway** via HTTPS endpoint URL + device token (zero shared keys inside `.exe` or `app.asar`).

## Deployment Requirements (Owner Action Needed Before Public Use)
1. Provision an HTTPS/WSS reverse proxy (e.g., Caddy, Nginx, or Cloudflare Tunnel) pointing `https://gateway.yourdomain` -> `http://127.0.0.1:8797`.
2. Set `NAINA_BACKEND_DB` to an absolute server-local SQLite path, set `NAINA_BACKEND_META_KEY` (or configured OpenAI-compatible upstream key) server-side, and set positive integer limits (`NAINA_BACKEND_DEVICE_DAILY_MICROUSD`, `NAINA_BACKEND_TOTAL_DAILY_MICROUSD`, `NAINA_BACKEND_CHAT_RESERVATION_MICROUSD`).
3. Enable `NAINA_BACKEND_ENABLE_VOICE=1` only if you want `WS /voice` live sessions active (45s hard session cap).
4. Run contract tests locally anytime via `node --test tests/regression/phase15-cloud-backend.test.mjs`. Live cloud deployment and paid infrastructure activation remain paused unless explicitly authorized by the owner.
