import { detectSensitiveOrForbiddenMemory } from '../memory/MemorySafety.mjs';

export const ALLOWED_PUBLIC_HOSTS = Object.freeze(
  new Set([
    'geocoding-api.open-meteo.com',
    'api.open-meteo.com',
    'api.frankfurter.dev',
    'openlibrary.org',
    'api.crossref.org',
    'api.github.com',
    'en.wikipedia.org',
    'hi.wikipedia.org',
    'api.stackexchange.com',
    'opentdb.com',
    'api.dictionaryapi.dev',
    'api.mymemory.translated.net',
    'date.nager.at',
  ])
);

const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_REDIRECTS = 2;
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_CONCURRENT = 3;
const MAX_CACHE_ENTRIES = 48;
const USER_AGENT = 'NainaAI/0.1.15 (personal-windows-assistant; keyless-public-read)';

const PROVIDER_MIN_SPACING_MS = {
  'open-meteo': 250,
  frankfurter: 500,
  'open-library': 1000,
  crossref: 1000,
  github: 6000, // 10 req/min unauthenticated search limit
  wikipedia: 400,
  stackexchange: 1000,
  opentdb: 5200, // Open Trivia DB requires >= 5s between requests
  dictionaryapi: 400,
  mymemory: 500,
  'nager-date': 500,
};

const PROVIDER_CACHE_TTL_MS = {
  'open-meteo': 10 * 60 * 1000, // 10 min (labelled cached + age, never presented as live!)
  frankfurter: 30 * 60 * 1000, // 30 min (ECB daily reference rates)
  'open-library': 15 * 60 * 1000,
  crossref: 15 * 60 * 1000,
  github: 5 * 60 * 1000,
  wikipedia: 15 * 60 * 1000,
  stackexchange: 10 * 60 * 1000,
  opentdb: 0, // Do not cache quiz questions across new starts
  dictionaryapi: 30 * 60 * 1000,
  mymemory: 10 * 60 * 1000,
  'nager-date': 60 * 60 * 1000,
};

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const LOCAL_PATH_RE = /[A-Za-z]:\\|\/Users\/|\/home\/|Naina Brain|\.obsidian|naina-memory\.db/i;

export function decodeHtmlEntities(raw) {
  return String(raw ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

export function stripUnsafeMarkup(raw, maxLen = 320) {
  const withoutScripts = String(raw ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const decoded = decodeHtmlEntities(withoutScripts);
  return decoded
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeSafeHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function screenOutboundQuery(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, code: 'missing_input', error: 'Query cannot be empty.' };
  if (s.length > 120) return { ok: false, code: 'query_too_long', error: 'Keep public lookup queries concise (under 120 characters).' };
  const secret = detectSensitiveOrForbiddenMemory(s);
  if (secret.blocked) {
    return { ok: false, code: 'blocked_sensitive', error: 'Sensitive credentials or private IDs are never sent to public APIs.' };
  }
  if (EMAIL_RE.test(s) || LOCAL_PATH_RE.test(s)) {
    return { ok: false, code: 'blocked_sensitive', error: 'Emails, local file paths, and vault references are blocked from public lookups.' };
  }
  return { ok: true, value: s };
}

function makeErrorResult({ skillId, provider, providerLabel, status, reason, sourceUrl = null, nowMs }) {
  return {
    ok: false,
    status,
    skillId,
    provider,
    providerLabel,
    sourceUrl,
    queryTime: new Date(nowMs).toISOString(),
    dataDate: null,
    units: null,
    summary: reason,
    items: [],
    freshness: 'unavailable',
    cached: false,
    cacheAgeMs: 0,
    reason,
    attribution: providerLabel,
  };
}

function parseRetryAfterMs(headerVal, nowMs) {
  if (!headerVal) return 0;
  const sec = Number(headerVal);
  if (Number.isFinite(sec) && sec > 0) return Math.min(sec * 1000, 120_000);
  const dt = Date.parse(headerVal);
  if (Number.isFinite(dt) && dt > nowMs) return Math.min(dt - nowMs, 120_000);
  return 0;
}

/**
 * Hardened Phase 12.7 Public API Manager.
 * Fixed HTTPS destinations ONLY — never exposes a generic fetch tool.
 * Enforces timeouts, cancellation, concurrency cap, per-service rate limits,
 * Retry-After/backoff, in-flight dedupe, short-lived TTL cache, and untrusted output sanitization.
 */
export class PublicApiManager {
  constructor(options = {}) {
    this.fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.randomFn = options.randomFn ?? Math.random;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxConcurrent = options.maxConcurrent ?? MAX_CONCURRENT;
    this.inFlightCount = 0;
    this.inFlightMap = new Map(); // cacheKey -> Promise
    this.cache = new Map(); // cacheKey -> { at, ttlMs, value }
    this.lastCallAt = new Map(); // provider -> ms
    this.backoffUntil = new Map(); // provider -> ms
    this.stats = {
      requestsSent: 0,
      cacheHits: 0,
      blockedSensitive: 0,
      errors: 0,
    };
  }

  getStats() {
    return {
      ...this.stats,
      cacheEntries: this.cache.size,
      inFlight: this.inFlightCount,
      backoffsActive: Array.from(this.backoffUntil.entries())
        .filter(([, until]) => until > this.nowFn())
        .map(([provider, until]) => ({ provider, retryAfterMs: until - this.nowFn() })),
    };
  }

  clearCache() {
    const cleared = this.cache.size;
    this.cache.clear();
    return { ok: true, cleared };
  }

  _getCached(key) {
    const hit = this.cache.get(key);
    if (!hit) return null;
    const age = this.nowFn() - hit.at;
    if (age > hit.ttlMs) {
      // Keep expired record briefly in bounded LRU map so offline/timeout fallback can serve clearly-labelled stale data.
      return null;
    }
    return { value: hit.value, cacheAgeMs: Math.max(0, age) };
  }

  _getStaleCached(key) {
    const hit = this.cache.get(key);
    if (!hit) return null;
    return { value: hit.value, cacheAgeMs: Math.max(0, this.nowFn() - hit.at) };
  }

  _setCached(key, provider, value) {
    const ttlMs = PROVIDER_CACHE_TTL_MS[provider] ?? 0;
    if (ttlMs <= 0) return;
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, { at: this.nowFn(), ttlMs, value });
  }

  async _fetchJsonSafe(rawUrl, { provider, headers = {}, signal, skipRateCheck = false }) {
    const nowMs = this.nowFn();
    const backoff = this.backoffUntil.get(provider) || 0;
    if (backoff > nowMs) {
      const waitSec = Math.ceil((backoff - nowMs) / 1000);
      return { ok: false, status: 'quota_exhausted', reason: `Rate limit active for ${provider}. Retry in ${waitSec}s.` };
    }

    if (!skipRateCheck) {
      const minSpacing = PROVIDER_MIN_SPACING_MS[provider] ?? 500;
      const lastAt = this.lastCallAt.get(provider) || 0;
      if (lastAt > 0 && nowMs - lastAt < minSpacing) {
        return {
          ok: false,
          status: 'quota_exhausted',
          reason: `Please wait ${Math.ceil((minSpacing - (nowMs - lastAt)) / 1000)}s before querying ${provider} again.`,
        };
      }
    }

    if (this.inFlightCount >= this.maxConcurrent) {
      return { ok: false, status: 'quota_exhausted', reason: 'Too many concurrent public lookups. Try again shortly.' };
    }

    let currentUrl = rawUrl;
    let redirects = 0;

    this.inFlightCount += 1;
    this.lastCallAt.set(provider, nowMs);
    this.stats.requestsSent += 1;

    const localController = new AbortController();
    const timer = setTimeout(() => localController.abort(), this.timeoutMs);
    const onExternalAbort = () => localController.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        this.inFlightCount -= 1;
        return { ok: false, status: 'cancelled', reason: 'Lookup cancelled.' };
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      while (true) {
        let parsed;
        try {
          parsed = new URL(currentUrl);
        } catch {
          return { ok: false, status: 'malformed_data', reason: 'Invalid provider URL.' };
        }
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
          return { ok: false, status: 'unsupported', reason: 'Blocked non-HTTPS or non-standard provider URL.' };
        }
        if (!ALLOWED_PUBLIC_HOSTS.has(parsed.hostname.toLowerCase())) {
          return { ok: false, status: 'unsupported', reason: `Disallowed host blocked: ${parsed.hostname}` };
        }

        const resp = await this.fetchFn(parsed.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: localController.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': USER_AGENT,
            ...headers,
          },
        });

        // Follow redirects ONLY if staying on allowlisted HTTPS hosts
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers?.get?.('location');
          if (!loc || redirects >= MAX_REDIRECTS) {
            return { ok: false, status: 'malformed_data', reason: 'Provider redirect limit exceeded.' };
          }
          currentUrl = new URL(loc, parsed).toString();
          redirects += 1;
          continue;
        }

        if (resp.status === 429 || resp.status === 503) {
          const retryMs = parseRetryAfterMs(resp.headers?.get?.('retry-after'), this.nowFn()) || 30_000;
          this.backoffUntil.set(provider, this.nowFn() + retryMs);
          this.stats.errors += 1;
          return {
            ok: false,
            status: 'quota_exhausted',
            reason: `${provider} rate limited (${resp.status}). Wait ~${Math.ceil(retryMs / 1000)}s.`,
          };
        }

        if (!resp.ok) {
          this.stats.errors += 1;
          return {
            ok: false,
            status: resp.status === 404 ? 'no_results' : 'provider_error',
            reason: `${provider} returned HTTP ${resp.status}.`,
          };
        }

        const ct = String(resp.headers?.get?.('content-type') || '').toLowerCase();
        if (ct && !ct.includes('json')) {
          this.stats.errors += 1;
          return { ok: false, status: 'malformed_data', reason: `${provider} returned unexpected content-type.` };
        }

        const text = await resp.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
          this.stats.errors += 1;
          return { ok: false, status: 'malformed_data', reason: `${provider} response exceeded safe size cap.` };
        }

        let json;
        try {
          json = JSON.parse(text);
        } catch {
          this.stats.errors += 1;
          return { ok: false, status: 'malformed_data', reason: `${provider} returned invalid JSON.` };
        }

        if (provider === 'stackexchange' && typeof json?.backoff === 'number' && json.backoff > 0) {
          this.backoffUntil.set(provider, this.nowFn() + Math.min(json.backoff * 1000, 120_000));
        }
        return { ok: true, data: json, finalUrl: parsed.toString() };
      }
    } catch (err) {
      this.stats.errors += 1;
      if (signal?.aborted) {
        return { ok: false, status: 'cancelled', reason: 'Lookup cancelled.' };
      }
      if (err?.name === 'AbortError') {
        return { ok: false, status: 'timeout', reason: `${provider} request timed out.` };
      }
      return { ok: false, status: 'offline', reason: `Could not reach ${provider} (network offline or blocked).` };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      this.inFlightCount -= 1;
    }
  }

  async _runWithCacheAndDedupe({ cacheKey, provider, skillId, providerLabel, fn, signal }) {
    if (provider !== 'opentdb') {
      const fresh = this._getCached(cacheKey);
      if (fresh) {
        this.stats.cacheHits += 1;
        return {
          ...fresh.value,
          cached: true,
          cacheAgeMs: fresh.cacheAgeMs,
          freshness: 'cached',
        };
      }
    }

    if (this.inFlightMap.has(cacheKey)) {
      return this.inFlightMap.get(cacheKey);
    }

    const p = (async () => {
      const res = await fn();
      if (res.ok) {
        this._setCached(cacheKey, provider, res);
        return res;
      }
      // On offline/timeout, optionally surface stale cached data CLEARLY labelled stale/cached (never as live!)
      if (provider !== 'opentdb' && (res.status === 'offline' || res.status === 'timeout')) {
        const stale = this._getStaleCached(cacheKey);
        if (stale) {
          this.stats.cacheHits += 1;
          return {
            ...stale.value,
            cached: true,
            cacheAgeMs: stale.cacheAgeMs,
            freshness: 'stale_cached',
            reason: `${res.reason} Showing older cached data (${Math.round(stale.cacheAgeMs / 60000)}m old).`,
          };
        }
      }
      return makeErrorResult({
        skillId,
        provider,
        providerLabel,
        status: res.status || 'provider_error',
        reason: res.reason || 'Lookup failed.',
        nowMs: this.nowFn(),
      });
    })();

    this.inFlightMap.set(cacheKey, p);
    try {
      return await p;
    } finally {
      if (this.inFlightMap.get(cacheKey) === p) {
        this.inFlightMap.delete(cacheKey);
      }
      if (signal?.aborted) {
        // do not retain cancelled entries
        this.cache.delete(cacheKey);
      }
    }
  }

  // --- 1. Open-Meteo (weather-forecast) ---
  async fetchWeather({ city, dayOffset = 0 }, { signal } = {}) {
    const screened = screenOutboundQuery(city);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({ skillId: 'weather-forecast', provider: 'open-meteo', providerLabel: 'Open-Meteo', status: screened.code, reason: screened.error, nowMs: this.nowFn() });
    }
    const safeOffset = Math.min(2, Math.max(0, Number(dayOffset) || 0));
    const cacheKey = `weather:${screened.value.toLowerCase()}:${safeOffset}`;

    return this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'open-meteo',
      skillId: 'weather-forecast',
      providerLabel: 'Open-Meteo',
      signal,
      fn: async () => {
        const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
        geoUrl.searchParams.set('name', screened.value);
        geoUrl.searchParams.set('count', '5');
        geoUrl.searchParams.set('language', 'en');
        geoUrl.searchParams.set('format', 'json');

        const geo = await this._fetchJsonSafe(geoUrl.toString(), { provider: 'open-meteo', signal });
        if (!geo.ok) return geo;

        const results = Array.isArray(geo.data?.results) ? geo.data.results : [];
        if (results.length === 0) {
          return { ok: false, status: 'no_results', reason: `No city matched "${screened.value}".` };
        }

        // Disambiguate if multiple countries/states share the exact same city name without obvious top match
        const top = results[0];
        const exactSameName = results.filter(
          (r) => String(r?.name || '').toLowerCase() === screened.value.toLowerCase()
        );
        if (
          exactSameName.length > 1 &&
          exactSameName[0].country_code !== exactSameName[1].country_code &&
          (exactSameName[0].population || 0) < (exactSameName[1].population || 0) * 3
        ) {
          const choices = exactSameName.slice(0, 3).map((r) => `${stripUnsafeMarkup(r.name)}, ${stripUnsafeMarkup(r.admin1 || '')} ${stripUnsafeMarkup(r.country || '')}`.replace(/\s+/g, ' ').trim());
          return { ok: false, status: 'ambiguous', reason: `Multiple cities match "${screened.value}": ${choices.join(' | ')}. Please specify state or country.` };
        }

        const lat = Number(top.latitude);
        const lon = Number(top.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          return { ok: false, status: 'malformed_data', reason: 'Geocoding returned invalid coordinates.' };
        }

        const fcUrl = new URL('https://api.open-meteo.com/v1/forecast');
        fcUrl.searchParams.set('latitude', String(lat));
        fcUrl.searchParams.set('longitude', String(lon));
        fcUrl.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max');
        fcUrl.searchParams.set('timezone', 'auto');
        fcUrl.searchParams.set('forecast_days', '3');

        // Subrequest (geocoding -> forecast) is legitimate for the same logical query!
        const fc = await this._fetchJsonSafe(fcUrl.toString(), { provider: 'open-meteo', signal, skipRateCheck: true });
        if (!fc.ok) return fc;

        const daily = fc.data?.daily;
        if (!daily || !Array.isArray(daily.time) || !daily.time[safeOffset]) {
          return { ok: false, status: 'malformed_data', reason: 'Forecast missing requested day.' };
        }
        const dateStr = stripUnsafeMarkup(daily.time[safeOffset], 20);
        const tz = stripUnsafeMarkup(fc.data?.timezone || top.timezone || 'local', 48);
        const tMax = daily.temperature_2m_max?.[safeOffset];
        const tMin = daily.temperature_2m_min?.[safeOffset];
        const rainProb = daily.precipitation_probability_max?.[safeOffset];
        const locLabel = [stripUnsafeMarkup(top.name, 48), stripUnsafeMarkup(top.admin1 || '', 48), stripUnsafeMarkup(top.country || '', 48)]
          .filter(Boolean)
          .join(', ');

        const rainText = typeof rainProb === 'number' ? `${rainProb}% rain chance` : 'rain probability unavailable';
        const tempText =
          typeof tMin === 'number' && typeof tMax === 'number' ? `${tMin}°C–${tMax}°C` : 'temperature unavailable';

        return {
          ok: true,
          status: 'ok',
          skillId: 'weather-forecast',
          provider: 'open-meteo',
          providerLabel: 'Open-Meteo',
          sourceUrl: 'https://open-meteo.com/',
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: `${dateStr} (${tz})`,
          units: '°C / %',
          summary: `${locLabel} (${dateStr}): ${tempText}, ${rainText}. Forecast is an estimate, not a certainty.`,
          items: [
            {
              title: locLabel,
              subtitle: `Date: ${dateStr} · Timezone: ${tz}`,
              detail: `Temp: ${tempText} · Rain probability: ${rainText}`,
              url: 'https://open-meteo.com/',
            },
          ],
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'Weather data by Open-Meteo.com (CC BY 4.0, non-commercial personal use).',
        };
      },
    });
  }

  // --- 2. Frankfurter (currency-convert) ---
  async fetchCurrency({ amount, base, quote }, { signal } = {}) {
    const numAmt = Number(amount);
    const b = String(base || '').trim().toUpperCase();
    const q = String(quote || '').trim().toUpperCase();
    if (!Number.isFinite(numAmt) || numAmt <= 0 || numAmt > 1_000_000_000) {
      return makeErrorResult({ skillId: 'currency-convert', provider: 'frankfurter', providerLabel: 'Frankfurter', status: 'missing_input', reason: 'Amount must be a positive number up to 1,000,000,000.', nowMs: this.nowFn() });
    }
    if (!/^[A-Z]{3}$/.test(b) || !/^[A-Z]{3}$/.test(q) || b === q) {
      return makeErrorResult({ skillId: 'currency-convert', provider: 'frankfurter', providerLabel: 'Frankfurter', status: 'unsupported', reason: 'Use two distinct 3-letter ISO currency codes (e.g. USD to INR).', nowMs: this.nowFn() });
    }

    const cacheKey = `fx:${b}:${q}`;
    const res = await this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'frankfurter',
      skillId: 'currency-convert',
      providerLabel: 'Frankfurter (ECB)',
      signal,
      fn: async () => {
        const u = new URL('https://api.frankfurter.dev/v1/latest');
        u.searchParams.set('base', b);
        u.searchParams.set('symbols', q);
        const r = await this._fetchJsonSafe(u.toString(), { provider: 'frankfurter', signal });
        if (!r.ok) {
          if (r.status === 'no_results') {
            return { ok: false, status: 'unsupported', reason: `Currency pair ${b} → ${q} is not supported by Frankfurter ECB reference rates.` };
          }
          return r;
        }
        const rate = r.data?.rates?.[q];
        const rateDate = stripUnsafeMarkup(r.data?.date || '', 20);
        if (typeof rate !== 'number' || !Number.isFinite(rate)) {
          return { ok: false, status: 'unsupported', reason: `Rate for ${b} → ${q} unavailable.` };
        }
        return {
          ok: true,
          status: 'ok',
          skillId: 'currency-convert',
          provider: 'frankfurter',
          providerLabel: 'Frankfurter (ECB)',
          sourceUrl: 'https://frankfurter.dev/',
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: rateDate,
          units: `${b} → ${q}`,
          meta: { rate, base: b, quote: q, rateDate },
          summary: '',
          items: [],
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'ECB reference rates via Frankfurter (not a live bank or card quote).',
        };
      },
    });

    if (!res.ok || !res.meta?.rate) return res;
    const converted = Math.round(numAmt * res.meta.rate * 100) / 100;
    const formatted = converted.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      ...res,
      summary: `${numAmt} ${b} ≈ ${formatted} ${q} (rate ${res.meta.rate}, ECB date ${res.meta.rateDate} — not a live bank quote).`,
      items: [
        {
          title: `${numAmt} ${b} = ${formatted} ${q}`,
          subtitle: `1 ${b} = ${res.meta.rate} ${q} · Rounded to 2 decimals`,
          detail: `Reference rate date: ${res.meta.rateDate} (ECB via Frankfurter; not a live bank quote).`,
          url: 'https://frankfurter.dev/',
        },
      ],
    };
  }

  // --- 3. Open Library (book-search) ---
  async fetchBooks({ query, limit = 3 }, { signal } = {}) {
    const screened = screenOutboundQuery(query);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({ skillId: 'book-search', provider: 'open-library', providerLabel: 'Open Library', status: screened.code, reason: screened.error, nowMs: this.nowFn() });
    }
    const max = Math.min(3, Math.max(1, Number(limit) || 3));
    const cacheKey = `books:${screened.value.toLowerCase()}:${max}`;

    return this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'open-library',
      skillId: 'book-search',
      providerLabel: 'Open Library',
      signal,
      fn: async () => {
        const u = new URL('https://openlibrary.org/search.json');
        u.searchParams.set('q', screened.value);
        u.searchParams.set('limit', String(max));
        u.searchParams.set('fields', 'title,author_name,first_publish_year,key');
        const r = await this._fetchJsonSafe(u.toString(), { provider: 'open-library', signal });
        if (!r.ok) return r;
        const docs = Array.isArray(r.data?.docs) ? r.data.docs.slice(0, max) : [];
        if (docs.length === 0) {
          return { ok: false, status: 'no_results', reason: `No books found for "${screened.value}".` };
        }
        const items = docs.map((d) => {
          const title = stripUnsafeMarkup(d.title || 'Untitled', 120);
          const authors = Array.isArray(d.author_name) ? d.author_name.slice(0, 2).map((a) => stripUnsafeMarkup(a, 60)).join(', ') : 'Unknown author';
          const year = d.first_publish_year ? String(d.first_publish_year) : 'Year unknown';
          const rawKey = typeof d.key === 'string' && d.key.startsWith('/works/') ? d.key : '';
          return {
            title,
            subtitle: `${authors} · ${year}`,
            detail: 'Metadata only — free PDF availability is not guaranteed.',
            url: rawKey ? sanitizeSafeHttpUrl(`https://openlibrary.org${rawKey}`) : 'https://openlibrary.org/',
          };
        });
        return {
          ok: true,
          status: 'ok',
          skillId: 'book-search',
          provider: 'open-library',
          providerLabel: 'Open Library',
          sourceUrl: 'https://openlibrary.org/',
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
          units: `${items.length} books`,
          summary: `${items.length} books found for "${screened.value}": ${items.map((i) => i.title).join('; ')}.`,
          items,
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'Book metadata from Open Library (Internet Archive).',
        };
      },
    });
  }

  // --- 4. Crossref (paper-search) ---
  async fetchPapers({ query, limit = 3 }, { signal } = {}) {
    const screened = screenOutboundQuery(query);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({ skillId: 'paper-search', provider: 'crossref', providerLabel: 'Crossref', status: screened.code, reason: screened.error, nowMs: this.nowFn() });
    }
    const max = Math.min(3, Math.max(1, Number(limit) || 3));
    const cacheKey = `papers:${screened.value.toLowerCase()}:${max}`;

    return this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'crossref',
      skillId: 'paper-search',
      providerLabel: 'Crossref',
      signal,
      fn: async () => {
        const u = new URL('https://api.crossref.org/works');
        u.searchParams.set('query', screened.value);
        u.searchParams.set('rows', String(max));
        u.searchParams.set('select', 'title,author,published,DOI');
        const r = await this._fetchJsonSafe(u.toString(), { provider: 'crossref', signal });
        if (!r.ok) return r;
        const rows = Array.isArray(r.data?.message?.items) ? r.data.message.items.slice(0, max) : [];
        if (rows.length === 0) {
          return { ok: false, status: 'no_results', reason: `No research papers found for "${screened.value}".` };
        }
        const items = rows.map((p) => {
          const title = stripUnsafeMarkup(Array.isArray(p.title) ? p.title[0] : p.title || 'Untitled paper', 160);
          const authors = Array.isArray(p.author)
            ? p.author.slice(0, 3).map((a) => stripUnsafeMarkup([a.given, a.family].filter(Boolean).join(' '), 48)).filter(Boolean).join(', ')
            : 'Author unknown';
          const year = p.published?.['date-parts']?.[0]?.[0] ? String(p.published['date-parts'][0][0]) : 'Year unknown';
          const doi = typeof p.DOI === 'string' && p.DOI.trim() ? p.DOI.trim() : null;
          return {
            title,
            subtitle: `${authors || 'Author unknown'} · ${year}`,
            detail: doi ? `Metadata only · DOI: ${stripUnsafeMarkup(doi, 80)}` : 'Bibliographic metadata only (no full text).',
            url: doi ? sanitizeSafeHttpUrl(`https://doi.org/${doi}`) : 'https://www.crossref.org/',
          };
        });
        return {
          ok: true,
          status: 'ok',
          skillId: 'paper-search',
          provider: 'crossref',
          providerLabel: 'Crossref',
          sourceUrl: 'https://www.crossref.org/',
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
          units: `${items.length} papers`,
          summary: `${items.length} paper metadata records found for "${screened.value}".`,
          items,
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'Bibliographic metadata from Crossref (CC BY 4.0) — full text not fetched.',
        };
      },
    });
  }

  // --- 5. GitHub REST (public-repo-search) ---
  async fetchRepos({ query, limit = 3 }, { signal } = {}) {
    const screened = screenOutboundQuery(query);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({ skillId: 'public-repo-search', provider: 'github', providerLabel: 'GitHub REST', status: screened.code, reason: screened.error, nowMs: this.nowFn() });
    }
    const max = Math.min(3, Math.max(1, Number(limit) || 3));
    const cacheKey = `gh:${screened.value.toLowerCase()}:${max}`;

    return this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'github',
      skillId: 'public-repo-search',
      providerLabel: 'GitHub REST',
      signal,
      fn: async () => {
        const u = new URL('https://api.github.com/search/repositories');
        u.searchParams.set('q', screened.value);
        u.searchParams.set('per_page', String(max));
        u.searchParams.set('sort', 'stars');
        u.searchParams.set('order', 'desc');
        const r = await this._fetchJsonSafe(u.toString(), {
          provider: 'github',
          headers: { Accept: 'application/vnd.github+json' },
          signal,
        });
        if (!r.ok) return r;
        const repos = Array.isArray(r.data?.items) ? r.data.items.slice(0, max) : [];
        if (repos.length === 0) {
          return { ok: false, status: 'no_results', reason: `No public repositories found for "${screened.value}".` };
        }
        const items = repos.map((repo) => ({
          title: stripUnsafeMarkup(repo.full_name || repo.name || 'repo', 100),
          subtitle: `${stripUnsafeMarkup(repo.language || 'Unknown lang', 32)} · ★ ${Number(repo.stargazers_count || 0)} · Updated ${String(repo.updated_at || '').slice(0, 10)}`,
          detail: stripUnsafeMarkup(repo.description || 'Public repository metadata only.', 180),
          url: sanitizeSafeHttpUrl(repo.html_url),
        }));
        return {
          ok: true,
          status: 'ok',
          skillId: 'public-repo-search',
          provider: 'github',
          providerLabel: 'GitHub REST',
          sourceUrl: 'https://github.com/search',
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
          units: `${items.length} public repos`,
          summary: `${items.length} public GitHub repos found for "${screened.value}".`,
          items,
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'Public repository metadata via GitHub REST API (no clone/execution).',
        };
      },
    });
  }

  // --- 6. Wikipedia MediaWiki Action API (topic-lookup) ---
  async fetchWikipedia({ query, lang = 'en' }, { signal } = {}) {
    const screened = screenOutboundQuery(query);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({ skillId: 'topic-lookup', provider: 'wikipedia', providerLabel: 'Wikipedia', status: screened.code, reason: screened.error, nowMs: this.nowFn() });
    }
    const safeLang = lang === 'hi' ? 'hi' : 'en';
    const host = safeLang === 'hi' ? 'hi.wikipedia.org' : 'en.wikipedia.org';
    const cacheKey = `wiki:${safeLang}:${screened.value.toLowerCase()}`;

    return this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'wikipedia',
      skillId: 'topic-lookup',
      providerLabel: safeLang === 'hi' ? 'Wikipedia (HI)' : 'Wikipedia (EN)',
      signal,
      fn: async () => {
        const u = new URL(`https://${host}/w/api.php`);
        u.searchParams.set('action', 'query');
        u.searchParams.set('list', 'search');
        u.searchParams.set('srsearch', screened.value);
        u.searchParams.set('srlimit', '3');
        u.searchParams.set('utf8', '1');
        u.searchParams.set('format', 'json');

        const r = await this._fetchJsonSafe(u.toString(), { provider: 'wikipedia', signal });
        if (!r.ok) return r;
        const hits = Array.isArray(r.data?.query?.search) ? r.data.query.search.slice(0, 3) : [];
        if (hits.length === 0) {
          return { ok: false, status: 'no_results', reason: `No ${safeLang.toUpperCase()} Wikipedia article found for "${screened.value}".` };
        }
        const items = hits.map((h) => {
          const title = stripUnsafeMarkup(h.title || 'Article', 100);
          const snippet = stripUnsafeMarkup(h.snippet || '', 220);
          const url = sanitizeSafeHttpUrl(`https://${host}/wiki/${encodeURIComponent(String(h.title || '').replace(/ /g, '_'))}`);
          return {
            title,
            subtitle: safeLang === 'hi' ? 'Hindi Wikipedia' : 'English Wikipedia',
            detail: snippet || 'No snippet available.',
            url,
          };
        });
        return {
          ok: true,
          status: 'ok',
          skillId: 'topic-lookup',
          provider: 'wikipedia',
          providerLabel: safeLang === 'hi' ? 'Wikipedia (HI)' : 'Wikipedia (EN)',
          sourceUrl: items[0].url || `https://${host}/`,
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
          units: `${items.length} matches`,
          summary: `${items[0].title}: ${items[0].detail}`,
          items,
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'Content snippets via Wikipedia (CC BY-SA 4.0) — not general web search.',
        };
      },
    });
  }

  // --- 7. Stack Exchange API (coding-qa) ---
  async fetchStackOverflow({ query, limit = 3 }, { signal } = {}) {
    const screened = screenOutboundQuery(query);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({ skillId: 'coding-qa', provider: 'stackexchange', providerLabel: 'Stack Overflow', status: screened.code, reason: screened.error, nowMs: this.nowFn() });
    }
    const max = Math.min(3, Math.max(1, Number(limit) || 3));
    const cacheKey = `so:${screened.value.toLowerCase()}:${max}`;

    return this._runWithCacheAndDedupe({
      cacheKey,
      provider: 'stackexchange',
      skillId: 'coding-qa',
      providerLabel: 'Stack Overflow',
      signal,
      fn: async () => {
        const u = new URL('https://api.stackexchange.com/2.3/search/advanced');
        u.searchParams.set('order', 'desc');
        u.searchParams.set('sort', 'relevance');
        u.searchParams.set('site', 'stackoverflow');
        u.searchParams.set('pagesize', String(max));
        u.searchParams.set('q', screened.value);

        const r = await this._fetchJsonSafe(u.toString(), { provider: 'stackexchange', signal });
        if (!r.ok) return r;
        const rows = Array.isArray(r.data?.items) ? r.data.items.slice(0, max) : [];
        if (rows.length === 0) {
          return { ok: false, status: 'no_results', reason: `No Stack Overflow questions found for "${screened.value}".` };
        }
        const items = rows.map((q) => ({
          title: stripUnsafeMarkup(q.title || 'Question', 140),
          subtitle: `Score: ${Number(q.score || 0)} · ${q.is_answered ? 'Answered' : 'Unanswered'} · By ${stripUnsafeMarkup(q.owner?.display_name || 'Anonymous', 40)}`,
          detail: 'Inspect manually on Stack Overflow — snippets are never auto-executed.',
          url: sanitizeSafeHttpUrl(q.link),
        }));
        return {
          ok: true,
          status: 'ok',
          skillId: 'coding-qa',
          provider: 'stackexchange',
          providerLabel: 'Stack Overflow',
          sourceUrl: 'https://stackoverflow.com/',
          queryTime: new Date(this.nowFn()).toISOString(),
          dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
          units: `${items.length} questions`,
          summary: `${items.length} Stack Overflow questions found for "${screened.value}".`,
          items,
          freshness: 'fresh',
          cached: false,
          cacheAgeMs: 0,
          reason: null,
          attribution: 'User contributions via Stack Exchange API (CC BY-SA 4.0).',
        };
      },
    });
  }

  // --- 8. Open Trivia DB (study-quiz) ---
  async fetchQuizBatch({ amount = 5 }, { signal } = {}) {
    const count = Math.min(10, Math.max(1, Number(amount) || 5));
    const u = new URL('https://opentdb.com/api.php');
    u.searchParams.set('amount', String(count));
    u.searchParams.set('category', '18'); // Science: Computers
    u.searchParams.set('type', 'multiple');

    const r = await this._fetchJsonSafe(u.toString(), { provider: 'opentdb', signal });
    if (!r.ok) {
      return makeErrorResult({
        skillId: 'study-quiz',
        provider: 'opentdb',
        providerLabel: 'Open Trivia DB',
        status: r.status || 'provider_error',
        reason: r.reason || 'Could not fetch quiz questions.',
        nowMs: this.nowFn(),
      });
    }
    const code = Number(r.data?.response_code ?? -1);
    if (code === 5) {
      this.backoffUntil.set('opentdb', this.nowFn() + 5500);
      return makeErrorResult({
        skillId: 'study-quiz',
        provider: 'opentdb',
        providerLabel: 'Open Trivia DB',
        status: 'quota_exhausted',
        reason: 'Open Trivia DB requires 5 seconds between requests. Please retry shortly.',
        nowMs: this.nowFn(),
      });
    }
    const rawResults = Array.isArray(r.data?.results) ? r.data.results : [];
    if (code !== 0 || rawResults.length === 0) {
      return makeErrorResult({
        skillId: 'study-quiz',
        provider: 'opentdb',
        providerLabel: 'Open Trivia DB',
        status: 'no_results',
        reason: 'No computer science quiz questions returned right now.',
        nowMs: this.nowFn(),
      });
    }

    const questions = rawResults.map((item) => {
      const prompt = stripUnsafeMarkup(item.question || '', 300);
      const correct = stripUnsafeMarkup(item.correct_answer || '', 120);
      const incorrect = Array.isArray(item.incorrect_answers)
        ? item.incorrect_answers.map((ans) => stripUnsafeMarkup(ans, 120)).filter(Boolean)
        : [];
      const choices = [correct, ...incorrect];
      // Local Fisher-Yates shuffle
      for (let i = choices.length - 1; i > 0; i--) {
        const j = Math.floor(this.randomFn() * (i + 1));
        [choices[i], choices[j]] = [choices[j], choices[i]];
      }
      const correctIndex = choices.indexOf(correct);
      return {
        prompt,
        difficulty: stripUnsafeMarkup(item.difficulty || 'mixed', 16),
        choices,
        correctIndex,
        correctLabel: ['A', 'B', 'C', 'D'][correctIndex] || 'A',
      };
    });

    return {
      ok: true,
      status: 'ok',
      provider: 'opentdb',
      providerLabel: 'Open Trivia DB',
      sourceUrl: 'https://opentdb.com/',
      questions,
      attribution: 'General practice trivia via Open Trivia DB (CC BY-SA 4.0) — NOT official BCA or AMCAT questions.',
    };
  }

  // --- 9. Free Dictionary API (dictionary-lookup) ---
  async fetchDictionary({ word }, { signal } = {}) {
    const cleanWord = String(word || '').trim().toLowerCase().replace(/[^a-z-]/g, '');
    const screened = screenOutboundQuery(cleanWord);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({
        skillId: 'dictionary-lookup',
        provider: 'dictionaryapi',
        providerLabel: 'Free Dictionary API',
        status: screened.code,
        reason: screened.error,
        nowMs: this.nowFn(),
      });
    }
    const cacheKey = `dict:${screened.value}`;
    const hit = this._getCached(cacheKey);
    if (hit) {
      this.stats.cacheHits += 1;
      return { ...hit.value, cached: true, cacheAgeMs: hit.cacheAgeMs };
    }
    const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(screened.value)}`;
    const r = await this._fetchJsonSafe(url, { provider: 'dictionaryapi', signal });
    if (!r.ok) {
      return makeErrorResult({
        skillId: 'dictionary-lookup',
        provider: 'dictionaryapi',
        providerLabel: 'Free Dictionary API',
        status: r.status || 'provider_error',
        reason: r.reason || 'Dictionary lookup unavailable.',
        nowMs: this.nowFn(),
      });
    }
    const entry = Array.isArray(r.data) ? r.data[0] : null;
    const meanings = Array.isArray(entry?.meanings) ? entry.meanings : [];
    const items = [];
    for (const m of meanings.slice(0, 3)) {
      const pos = stripUnsafeMarkup(m.partOfSpeech || '', 32);
      const defs = Array.isArray(m.definitions) ? m.definitions : [];
      for (const d of defs.slice(0, 2)) {
        const defText = stripUnsafeMarkup(d.definition || '', 220);
        if (defText) {
          items.push({
            title: `${screened.value} (${pos || 'term'})`,
            subtitle: d.example ? `Example: ${stripUnsafeMarkup(d.example, 120)}` : '',
            detail: defText,
            url: sanitizeSafeHttpUrl(entry?.sourceUrls?.[0]) || 'https://dictionaryapi.dev/',
          });
        }
      }
    }
    if (items.length === 0) {
      return makeErrorResult({
        skillId: 'dictionary-lookup',
        provider: 'dictionaryapi',
        providerLabel: 'Free Dictionary API',
        status: 'no_results',
        reason: `No English definition found for "${screened.value}".`,
        nowMs: this.nowFn(),
      });
    }
    const out = {
      ok: true,
      status: 'ok',
      skillId: 'dictionary-lookup',
      provider: 'dictionaryapi',
      providerLabel: 'Free Dictionary API',
      sourceUrl: sanitizeSafeHttpUrl(entry?.sourceUrls?.[0]) || 'https://dictionaryapi.dev/',
      queryTime: new Date(this.nowFn()).toISOString(),
      dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
      units: `${items.length} definition(s)`,
      summary: `${screened.value}: ${items[0].detail}`,
      items,
      freshness: 'fresh',
      cached: false,
      cacheAgeMs: 0,
      reason: null,
      attribution: 'Definitions via Free Dictionary API (dictionaryapi.dev, Wiktionary CC BY-SA).',
    };
    this._setCached(cacheKey, 'dictionaryapi', out);
    return out;
  }

  // --- 10. Translation (MyMemory keyless API, short safe phrases only) ---
  async fetchTranslation({ text, sourceLang = 'en', targetLang = 'hi' }, { signal } = {}) {
    const screened = screenOutboundQuery(text);
    if (!screened.ok) {
      if (screened.code === 'blocked_sensitive') this.stats.blockedSensitive += 1;
      return makeErrorResult({
        skillId: 'text-translate',
        provider: 'mymemory',
        providerLabel: 'MyMemory Translate',
        status: screened.code,
        reason: screened.error,
        nowMs: this.nowFn(),
      });
    }
    const fromCode = /^[a-z]{2}$/i.test(sourceLang) ? sourceLang.toLowerCase() : 'en';
    const toCode = /^[a-z]{2}$/i.test(targetLang) ? targetLang.toLowerCase() : 'hi';
    const u = new URL('https://api.mymemory.translated.net/get');
    u.searchParams.set('q', screened.value);
    u.searchParams.set('langpair', `${fromCode}|${toCode}`);
    const r = await this._fetchJsonSafe(u.toString(), { provider: 'mymemory', signal });
    if (!r.ok) {
      return makeErrorResult({
        skillId: 'text-translate',
        provider: 'mymemory',
        providerLabel: 'MyMemory Translate',
        status: r.status || 'provider_error',
        reason: r.reason || 'Translation service unavailable.',
        nowMs: this.nowFn(),
      });
    }
    const translated = stripUnsafeMarkup(r.data?.responseData?.translatedText || '', 260);
    if (!translated) {
      return makeErrorResult({
        skillId: 'text-translate',
        provider: 'mymemory',
        providerLabel: 'MyMemory Translate',
        status: 'no_results',
        reason: 'No translation returned.',
        nowMs: this.nowFn(),
      });
    }
    return {
      ok: true,
      status: 'ok',
      skillId: 'text-translate',
      provider: 'mymemory',
      providerLabel: 'MyMemory Translate',
      sourceUrl: 'https://mymemory.translated.net/',
      queryTime: new Date(this.nowFn()).toISOString(),
      dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
      units: `${fromCode}->${toCode}`,
      summary: `Translation (${fromCode} -> ${toCode}): ${translated}`,
      items: [{ title: translated, subtitle: `Source (${fromCode}): ${screened.value}`, detail: translated, url: null }],
      freshness: 'fresh',
      cached: false,
      cacheAgeMs: 0,
      reason: null,
      attribution: 'Untrusted machine translation via MyMemory public API.',
    };
  }

  // --- 11. Public Holidays (Nager.Date keyless public API) ---
  async fetchHolidays({ countryCode = 'IN', year = null }, { signal } = {}) {
    const code = String(countryCode || 'IN').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'US';
    const yr = Number.isInteger(Number(year)) && Number(year) >= 2020 && Number(year) <= 2035
      ? Number(year)
      : new Date(this.nowFn()).getUTCFullYear();
    const cacheKey = `holidays:${code}:${yr}`;
    const hit = this._getCached(cacheKey);
    if (hit) {
      this.stats.cacheHits += 1;
      return { ...hit.value, cached: true, cacheAgeMs: hit.cacheAgeMs };
    }
    const url = `https://date.nager.at/api/v3/PublicHolidays/${yr}/${code}`;
    const r = await this._fetchJsonSafe(url, { provider: 'nager-date', signal });
    if (!r.ok) {
      return makeErrorResult({
        skillId: 'public-holidays',
        provider: 'nager-date',
        providerLabel: 'Nager.Date Holidays',
        status: r.status || 'provider_error',
        reason: r.reason || 'Public holidays lookup unavailable.',
        nowMs: this.nowFn(),
      });
    }
    const list = Array.isArray(r.data) ? r.data : [];
    const items = list.slice(0, 8).map((h) => ({
      title: stripUnsafeMarkup(h?.localName || h?.name || 'Holiday', 80),
      subtitle: stripUnsafeMarkup(h?.date || '', 32),
      detail: stripUnsafeMarkup(h?.name || '', 100),
      url: 'https://date.nager.at/',
    }));
    const out = {
      ok: true,
      status: items.length > 0 ? 'ok' : 'no_results',
      skillId: 'public-holidays',
      provider: 'nager-date',
      providerLabel: 'Nager.Date Holidays',
      sourceUrl: 'https://date.nager.at/',
      queryTime: new Date(this.nowFn()).toISOString(),
      dataDate: String(yr),
      units: `${items.length} holidays`,
      summary: items.length > 0
        ? `${code} (${yr}) public holidays: ${items.slice(0, 3).map((i) => `${i.title} (${i.subtitle})`).join(', ')}.`
        : `No public holidays listed by Nager.Date for ${code} in ${yr}.`,
      items,
      freshness: 'fresh',
      cached: false,
      cacheAgeMs: 0,
      reason: null,
      attribution: 'Public holiday calendar via date.nager.at (untrusted reference data).',
    };
    this._setCached(cacheKey, 'nager-date', out);
    return out;
  }

  // --- 12. News / Current Events Feed (Wikimedia REST Featured News) ---
  async fetchNewsHeadlines({ lang = 'en' } = {}, { signal } = {}) {
    const dt = new Date(this.nowFn());
    const yyyy = String(dt.getUTCFullYear());
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const host = lang === 'hi' ? 'hi.wikipedia.org' : 'en.wikipedia.org';
    const url = `https://${host}/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`;
    const r = await this._fetchJsonSafe(url, { provider: 'wikipedia', signal });
    if (!r.ok) {
      return makeErrorResult({
        skillId: 'news-headlines',
        provider: 'wikipedia',
        providerLabel: 'Wikimedia Current Events',
        status: r.status || 'provider_error',
        reason: r.reason || 'Current events feed unavailable.',
        nowMs: this.nowFn(),
      });
    }
    const rawNews = Array.isArray(r.data?.news) ? r.data.news : [];
    const items = rawNews.slice(0, 5).map((n) => {
      const story = stripUnsafeMarkup(n?.story || '', 240);
      const firstLink = n?.links?.[0];
      return {
        title: stripUnsafeMarkup(firstLink?.titles?.normalized || firstLink?.title || 'Current event', 90),
        subtitle: `${yyyy}-${mm}-${dd}`,
        detail: story,
        url: sanitizeSafeHttpUrl(firstLink?.content_urls?.desktop?.page) || `https://${host}/`,
      };
    }).filter((i) => i.detail);

    return {
      ok: items.length > 0,
      status: items.length > 0 ? 'ok' : 'no_results',
      skillId: 'news-headlines',
      provider: 'wikipedia',
      providerLabel: 'Wikimedia Current Events',
      sourceUrl: `https://${host}/wiki/Portal:Current_events`,
      queryTime: dt.toISOString(),
      dataDate: `${yyyy}-${mm}-${dd}`,
      units: `${items.length} headlines`,
      summary: items.length > 0 ? `Top headlines (${yyyy}-${mm}-${dd}): ${items[0].detail}` : 'No news summaries returned today.',
      items,
      freshness: 'fresh',
      cached: false,
      cacheAgeMs: 0,
      reason: items.length > 0 ? null : 'No news entries found.',
      attribution: 'Untrusted summary data via Wikimedia REST Featured Feed (CC BY-SA 4.0).',
    };
  }
}
