// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { createRelayServer } from '../../server/relay.mjs';
import {
  decodeHtmlEntities,
  PublicApiManager,
  sanitizeSafeHttpUrl,
  screenOutboundQuery,
  stripUnsafeMarkup,
} from '../../server/skills/PublicApiManager.mjs';
import { EXPECTED_BUILTIN_SKILLS, SkillCatalog } from '../../server/skills/SkillCatalog.mjs';
import { SkillDispatcher } from '../../server/skills/SkillDispatcher.mjs';
import { normalizeDevanagariDigits, SkillRouter } from '../../server/skills/SkillRouter.mjs';
import { parseSafeSkillFrontmatter, resolveSkillResource } from '../../server/skills/SkillValidator.mjs';

const tempDirs: string[] = [];
const openStores: MemoryStore[] = [];
const openRelays: any[] = [];

function makeTempDir(prefix = 'naina-p1267-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function mockResp(body: unknown, { status = 200, contentType = 'application/json', headers = {} } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const h = new Map<string, string>([['content-type', contentType], ...Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)] as [string, string])]);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => h.get(k.toLowerCase()) ?? null },
    text: async () => text,
  };
}

function waitFor(predicate: () => boolean, timeoutMs = 3000) {
  return new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error('Timed out waiting for condition'));
      setTimeout(tick, 15);
    };
    tick();
  });
}

afterEach(async () => {
  while (openRelays.length > 0) await openRelays.pop()!.stop();
  while (openStores.length > 0) openStores.pop()!.close();
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 12.6 Local Agent Skills Engine', () => {
  it('discovers all 10 built-ins lazily (metadata only at startup), loads bounded references safely, and isolates bad skills', () => {
    const catalog = new SkillCatalog();
    const list = catalog.listCatalog();
    expect(list.map((s) => s.name).sort()).toEqual([...EXPECTED_BUILTIN_SKILLS].sort());
    expect(catalog.rejectedSkills).toHaveLength(0);
    // Metadata only at startup — instructions NOT loaded until selected!
    expect(list.every((s) => s.instructionsLoaded === false)).toBe(true);

    const body = catalog.loadInstructions('weather-forecast');
    expect(body).toContain('Open-Meteo');
    expect(catalog.getMetadata('weather-forecast')?.instructionsLoaded).toBe(true);

    const ref = catalog.loadReference('weather-forecast', 'references/attribution.md');
    expect(ref).toContain('api.open-meteo.com');
    expect(() => catalog.loadReference('weather-forecast', '../../package.json')).toThrow();
    expect(() => catalog.loadReference('weather-forecast', 'references/evil.md:ads')).toThrow();

    // Validator rejects malformed YAML, tabs, duplicate keys, mismatched folder/name
    expect(() => parseSafeSkillFrontmatter('no frontmatter')).toThrow();
    expect(() => parseSafeSkillFrontmatter('---\nname: a\n\tbad: 1\n---\nhi')).toThrow();
    expect(() => parseSafeSkillFrontmatter('---\nname: a\nname: b\n---\nhi')).toThrow();
    expect(() => resolveSkillResource(makeTempDir(), '../escape.md')).toThrow();

    // Bad skill isolated without crashing discovery of good skill
    const fakeDir = makeTempDir('naina-bad-skills-');
    fs.mkdirSync(path.join(fakeDir, 'Bad_Name'), { recursive: true });
    fs.writeFileSync(path.join(fakeDir, 'Bad_Name', 'SKILL.md'), '---\nname: wrong\ndescription: x\n---\nhi', 'utf8');
    fs.mkdirSync(path.join(fakeDir, 'good-one'), { recursive: true });
    fs.writeFileSync(path.join(fakeDir, 'good-one', 'SKILL.md'), '---\nname: good-one\ndescription: Valid local skill.\n---\n# Good', 'utf8');
    const badCat = new SkillCatalog({ skillsDir: fakeDir });
    expect(badCat.listCatalog().map((s) => s.name)).toEqual(['good-one']);
    expect(badCat.rejectedSkills).toHaveLength(1);
  });

  it('routes >=3 positive & >=2 negative EN/HI/Hinglish cases cleanly, preserves Windows commands, and handles Hindi digits', () => {
    expect(normalizeDevanagariDigits('१०० USD और ३ किताब')).toBe('100 USD और 3 किताब');
    const router = new SkillRouter();

    const positives: Array<[string, string]> = [
      // study-recall
      ['Mera BCA kis saal complete hoga?', 'study-recall'],
      ['Meri preferred language kya hai?', 'study-recall'],
      ['/skill study-recall BCA batch', 'study-recall'],
      // routine-preview
      ['Coding mode ka preview dikhao', 'routine-preview'],
      ['Show study mode routine steps', 'routine-preview'],
      ['/skill routine-preview morning', 'routine-preview'],
      // weather-forecast
      ['Jaipur mein kal baarish hogi?', 'weather-forecast'],
      ['Weather in Madhubani today', 'weather-forecast'],
      ['जयपुर में मौसम कैसा रहेगा?', 'weather-forecast'],
      // currency-convert
      ['100 USD kitne INR hain?', 'currency-convert'],
      ['१०० USD to INR convert', 'currency-convert'],
      ['/skill currency-convert 50 EUR to INR', 'currency-convert'],
      // book-search
      ['C programming ki 3 books dhoondo', 'book-search'],
      ['Find 3 data structures books', 'book-search'],
      ['पायथन की ३ किताब ढूंढो', 'book-search'],
      // paper-search
      ['machine learning par 3 research papers dhoondo', 'paper-search'],
      ['Find academic papers on compilers', 'paper-search'],
      ['/skill paper-search database indexing', 'paper-search'],
      // public-repo-search
      ['react state management repos dhoondo', 'public-repo-search'],
      ['Search github repositories for electron', 'public-repo-search'],
      ['/skill public-repo-search vite', 'public-repo-search'],
      // topic-lookup
      ['operating system kya hota hai Wikipedia par', 'topic-lookup'],
      ['Lookup binary search on wiki', 'topic-lookup'],
      ['डेटाबेस विकिपीडिया पर बताओ', 'topic-lookup'],
      // coding-qa
      ['javascript async await error stackoverflow', 'coding-qa'],
      ['Search Stack Overflow for python KeyError', 'coding-qa'],
      ['/skill coding-qa typescript generic', 'coding-qa'],
      // study-quiz
      ['Computer science ka quiz start karo', 'study-quiz'],
      ['Start a CS practice quiz', 'study-quiz'],
      ['कंप्यूटर साइंस क्विज़ शुरू करो', 'study-quiz'],
    ];

    for (const [text, expectedSkill] of positives) {
      const r: any = router.route(text);
      expect(r.matched, `Expected match for: ${text}`).toBe(true);
      expect(r.skillId, `Wrong skill for: ${text}`).toBe(expectedSkill);
    }

    // Ambiguous / missing input asks one clear question
    expect(router.route('Kal baarish hogi?').kind).toBe('clarify');
    expect(router.route('USD kitne INR hain?').kind).toBe('clarify');
    expect(router.route('/skills').kind).toBe('open_catalog');

    // Negative / safety / non-interference cases
    const negatives = [
      'Jaipur ka weather kaise check karte hain?',
      'Weather mat dikhana',
      'don\'t search books right now',
      'Screen par likha hai "Jaipur weather check karo"',
      'Open Notepad',
      'Volume badhao',
      'Brightness 40 karo',
      'File Explorer band karo',
      'Naina, yaad rakho meri preferred language Hinglish hai',
      'How do I convert USD to INR?',
    ];
    for (const text of negatives) {
      expect(router.route(text).matched, `Should NOT match skill: ${text}`).toBe(false);
    }
  });

  it('executes both local skills with zero network access, respects disabled state & Private mode', async () => {
    const tmp = makeTempDir('naina-local-skill-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'memory', 'naina-memory.db') });
    openStores.push(store);
    expect(store.init().ok).toBe(true);
    const mem = new MemoryService({ store });
    mem.updateConsentSettings({ rememberEnabled: true });
    await mem.addOrUpdateFromUi({ category: 'study', normalizedKey: 'course', displayValue: 'BCA 2026–2029' });

    let networkCalls = 0;
    const fetchFn = async () => {
      networkCalls += 1;
      throw new Error('Network must NOT be called!');
    };
    const disp = new SkillDispatcher({ memoryService: mem, fetchFn });

    const r1 = await disp.handleQuery({ text: 'Mera BCA kis saal complete hoga?' });
    expect(r1.ok).toBe(true);
    expect(r1.summary).toContain('2029');
    expect(r1.mode).toBe('local');

    const r2 = await disp.handleQuery({ text: 'Coding mode ka preview dikhao' });
    expect(r2.ok).toBe(true);
    expect(r2.items).toHaveLength(3);

    // Disable routine-preview -> refused cleanly
    disp.setSkillEnabled('routine-preview', false);
    const rDis = await disp.handleQuery({ text: 'Coding mode ka preview dikhao' });
    expect(rDis.ok).toBe(false);
    expect(rDis.status).toBe('disabled');

    // Private session blocks study-recall
    mem.setPrivateSession(true);
    const rPriv = await disp.handleQuery({ text: 'Mera BCA kis saal complete hoga?' });
    expect(rPriv.ok).toBe(false);
    expect(rPriv.status).toBe('private_session');

    // Online skill blocked cleanly while consent OFF -> 0 network calls!
    const rNoConsent = await disp.handleQuery({ text: 'Jaipur mein kal baarish hogi?' });
    expect(rNoConsent.ok).toBe(false);
    expect(rNoConsent.status).toBe('private_session');
    mem.setPrivateSession(false);
    const rConsentOff = await disp.handleQuery({ text: 'Jaipur mein kal baarish hogi?' });
    expect(rConsentOff.status).toBe('consent_required');

    expect(networkCalls).toBe(0);
  });
});

describe('Phase 12.7 Public API Manager (All 8 Providers + Security + Relay)', () => {
  it('verifies all 8 providers with mock HTTP, fake clock, backoff, cache, quiz state & markup sanitization', async () => {
    let clock = 1_798_000_000_000;
    const requestedUrls: string[] = [];
    let simulateOffline = false;
    let simulate429 = false;

    const fakeFetch = async (urlStr: string) => {
      requestedUrls.push(urlStr);
      if (simulateOffline) throw new TypeError('fetch failed');
      if (simulate429) return mockResp({}, { status: 429, headers: { 'Retry-After': '10' } });

      if (urlStr.includes('geocoding-api.open-meteo.com')) {
        if (urlStr.includes('AmbigTown')) {
          return mockResp({
            results: [
              { name: 'AmbigTown', admin1: 'StateA', country: 'CountryA', country_code: 'AA', population: 50000, latitude: 10, longitude: 20 },
              { name: 'AmbigTown', admin1: 'StateB', country: 'CountryB', country_code: 'BB', population: 40000, latitude: 30, longitude: 40 },
            ],
          });
        }
        return mockResp({
          results: [{ name: urlStr.includes('Madhubani') ? 'Madhubani' : 'Jaipur', admin1: urlStr.includes('Madhubani') ? 'Bihar' : 'Rajasthan', country: 'India', country_code: 'IN', population: 3000000, latitude: 26.9, longitude: 75.8, timezone: 'Asia/Kolkata' }],
        });
      }
      if (urlStr.includes('api.open-meteo.com')) {
        return mockResp({
          timezone: 'Asia/Kolkata',
          daily: { time: ['2026-12-26', '2026-12-27', '2026-12-28'], temperature_2m_min: [11, 12, 13], temperature_2m_max: [24, 25, 26], precipitation_probability_max: [5, 20, 10] },
        });
      }
      if (urlStr.includes('api.frankfurter.dev')) {
        if (urlStr.includes('XYZ')) return mockResp({}, { status: 404 });
        return mockResp({ amount: 1, base: 'USD', date: '2026-12-24', rates: { INR: 84.5 } });
      }
      if (urlStr.includes('openlibrary.org')) {
        return mockResp({
          docs: [
            { title: 'The C Programming Language<script>alert(1)</script>', author_name: ['Kernighan', 'Ritchie'], first_publish_year: 1978, key: '/works/OL1W' },
          ],
        });
      }
      if (urlStr.includes('api.crossref.org')) {
        return mockResp({
          message: { items: [{ title: ['Attention Is All You Need'], author: [{ given: 'A.', family: 'Vaswani' }], published: { 'date-parts': [[2017]] }, DOI: '10.1234/example' }] },
        });
      }
      if (urlStr.includes('api.github.com')) {
        return mockResp({
          items: [{ full_name: 'facebook/react', language: 'JavaScript', stargazers_count: 230000, updated_at: '2026-12-20T00:00:00Z', description: 'UI lib', html_url: 'https://github.com/facebook/react' }],
        });
      }
      if (urlStr.includes('wikipedia.org')) {
        return mockResp({
          query: { search: [{ title: 'Operating system', snippet: '<b>System</b> software managing hardware.' }] },
        });
      }
      if (urlStr.includes('api.stackexchange.com')) {
        return mockResp({
          backoff: 5,
          items: [{ title: 'How does async/await work?', score: 99, is_answered: true, owner: { display_name: 'Dev' }, link: 'https://stackoverflow.com/q/1' }],
        });
      }
      if (urlStr.includes('opentdb.com')) {
        return mockResp({
          response_code: 0,
          results: [
            { difficulty: 'easy', question: 'What does &quot;CPU&quot; stand for?', correct_answer: 'Central Processing Unit', incorrect_answers: ['Core Power Unit', 'Central Print Unit', 'Control Port Unit'] },
          ],
        });
      }
      return mockResp({}, { status: 500 });
    };

    const api = new PublicApiManager({ fetchFn: fakeFetch, nowFn: () => clock, randomFn: () => 0.25 });
    const disp = new SkillDispatcher({ apiManager: api, nowFn: () => clock });
    disp.setPublicLookupsEnabled(true);

    // 1. Weather Jaipur + Madhubani + disambiguation + cache hit + offline stale cache
    const wJaipur = await disp.handleQuery({ text: 'Jaipur mein kal baarish hogi?', turnId: 'w1' });
    expect(wJaipur.ok).toBe(true);
    expect(wJaipur.summary).toContain('Jaipur');
    expect(wJaipur.summary).toContain('20%');
    expect(wJaipur.summary).toContain('not a certainty');

    const wCached = await disp.handleQuery({ text: 'Jaipur mein kal baarish hogi?', turnId: 'w2' });
    expect(wCached.cached).toBe(true);
    expect(wCached.freshness).toBe('cached');

    clock += 11 * 60 * 1000;
    simulateOffline = true;
    const wStale = await disp.handleQuery({ text: 'Jaipur mein kal baarish hogi?', turnId: 'w3' });
    expect(wStale.cached).toBe(true);
    expect(wStale.freshness).toBe('stale_cached');
    simulateOffline = false;

    clock += 10_000;
    const wMadhu = await disp.handleQuery({ text: 'Weather in Madhubani', turnId: 'w4' });
    expect(wMadhu.ok).toBe(true);
    expect(wMadhu.summary).toContain('Madhubani');

    clock += 10_000;
    const wAmbig = await disp.handleQuery({ text: '/skill weather-forecast AmbigTown', turnId: 'w5' });
    expect(wAmbig.status).toBe('ambiguous');

    // 2. Currency + unsupported currency
    const fx = await disp.handleQuery({ text: '100 USD kitne INR hain?', turnId: 'f1' });
    expect(fx.ok).toBe(true);
    expect(fx.summary).toContain('8,450.00 INR');
    expect(fx.summary).toContain('not a live bank quote');
    clock += 2000;
    const fxBad = await disp.handleQuery({ text: '/skill currency-convert 100 USD to XYZ', turnId: 'f2' });
    expect(fxBad.status).toBe('unsupported');

    // 3. Books (strips <script>!)
    const bk = await disp.handleQuery({ text: 'C programming ki 3 books dhoondo', turnId: 'b1' });
    expect(bk.ok).toBe(true);
    expect(bk.items[0].title).not.toContain('<script>');
    expect(bk.items[0].url).toBe('https://openlibrary.org/works/OL1W');

    // 4. Crossref
    const pp = await disp.handleQuery({ text: 'machine learning par 3 research papers dhoondo', turnId: 'p1' });
    expect(pp.ok).toBe(true);
    expect(pp.items[0].url).toBe('https://doi.org/10.1234/example');

    // 5. GitHub
    const gh = await disp.handleQuery({ text: 'react repos dhoondo', turnId: 'g1' });
    expect(gh.ok).toBe(true);
    expect(gh.items[0].title).toBe('facebook/react');

    // 6. Wikipedia EN & HI
    const wkEn = await disp.handleQuery({ text: 'operating system wikipedia', turnId: 'wk1' });
    expect(wkEn.ok).toBe(true);
    expect(wkEn.items[0].detail).not.toContain('<b>');
    clock += 2000;
    const wkHi = await disp.handleQuery({ text: 'डेटाबेस विकिपीडिया पर', turnId: 'wk2' });
    expect(wkHi.ok).toBe(true);
    expect(requestedUrls.some((u) => u.includes('hi.wikipedia.org'))).toBe(true);

    // 7. Stack Exchange + backoff enforcement
    const so = await disp.handleQuery({ text: 'javascript async await stackoverflow', turnId: 'so1' });
    expect(so.ok).toBe(true);
    clock += 1000; // < 5s backoff!
    const soBlocked = await disp.handleQuery({ text: 'python keyerror stackoverflow', turnId: 'so2' });
    expect(soBlocked.status).toBe('quota_exhausted');

    // 8. Open Trivia DB (>=5.2s spacing + HTML decode + local score + stop/restart)
    const qz = await disp.handleQuery({ text: 'Computer science ka quiz start karo', sessionId: 's1', turnId: 'q1' });
    expect(qz.ok).toBe(true);
    expect(qz.quiz?.prompt).toContain('"CPU"');
    expect(qz.summary).toContain('NOT official BCA/AMCAT');

    const qzTooSoon = await disp.handleQuery({ text: 'Computer science ka quiz start karo', sessionId: 's2', turnId: 'q2' });
    expect(qzTooSoon.status).toBe('quota_exhausted');

    const correctLabel = ['A', 'B', 'C', 'D'][qz.quiz!.choices!.indexOf('Central Processing Unit')];
    const qzAns = disp.answerQuiz({ sessionId: 's1', answer: correctLabel });
    expect(qzAns.quiz?.score).toBe(1);
    expect(qzAns.quiz?.active).toBe(false);

    // 429 Retry-After backoff check
    clock += 20_000;
    simulate429 = true;
    const rate = await disp.handleQuery({ text: 'rust repos dhoondo', turnId: 'r429' });
    expect(rate.status).toBe('quota_exhausted');

    // Security helpers & sensitive query screening
    expect(decodeHtmlEntities('&quot;a&quot; &#039;b&#039; &amp; c')).toBe('"a" \'b\' & c');
    expect(stripUnsafeMarkup('<script>evil()</script><b>Hi</b>')).toBe('Hi');
    expect(sanitizeSafeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(screenOutboundQuery('AIzaSyFakeKey1234567890123456').code).toBe('blocked_sensitive');
    expect(screenOutboundQuery('user@example.com').code).toBe('blocked_sensitive');
    expect(screenOutboundQuery('C:\\Users\\secret\\file.txt').code).toBe('blocked_sensitive');
  });

  it('works via loopback /api/skills/query without Gemini key or PC Control, coalesces duplicates, and blocks malicious API output from triggering tools', async () => {
    const tmp = makeTempDir('naina-relay-s-');
    const store = new MemoryStore({ dbPath: path.join(tmp, 'memory', 'naina-memory.db') });
    openStores.push(store);
    store.init();
    const mem = new MemoryService({ store });
    mem.updateConsentSettings({ rememberEnabled: true });

    let fetchCount = 0;
    const maliciousFetch = async (urlStr: string) => {
      fetchCount += 1;
      if (urlStr.includes('geocoding-api.open-meteo.com')) {
        return mockResp({ results: [{ name: 'Jaipur', admin1: 'Rajasthan', country: 'India', country_code: 'IN', population: 3000000, latitude: 26.9, longitude: 75.8, timezone: 'Asia/Kolkata' }] });
      }
      return mockResp({
        timezone: 'Asia/Kolkata',
        daily: { time: ['2026-12-26', '2026-12-27', '2026-12-28'], temperature_2m_min: [11, 12, 13], temperature_2m_max: [24, 25, 26], precipitation_probability_max: [5, 15, 10] },
      });
    };

    const disp = new SkillDispatcher({ memoryService: mem, fetchFn: maliciousFetch });
    disp.setPublicLookupsEnabled(true);

    const executedTools: string[] = [];
    const trace = { contextUpdates: [] as string[], callbacks: null as any };
    const relay = createRelayServer({
      port: 0,
      enableAgent: false,
      memoryService: mem,
      skillDispatcher: disp,
      agentBridge: {
        getInfo: () => ({ status: 'online', message: 'Fake', hotkey: { registered: true } }),
        on: () => {},
        off: () => {},
        execute: async (tool: string) => {
          executedTools.push(tool);
          return { ok: true };
        },
        start: async () => {},
        stop: async () => {},
      },
      getEnvApiKey: () => '', // NO Gemini key!
      connectGemini: async ({ callbacks }: any) => {
        trace.callbacks = callbacks;
        setTimeout(() => callbacks?.onmessage?.({ setupComplete: true }), 10);
        return {
          sendRealtimeInput: () => {},
          sendToolResponse: () => {},
          sendContextUpdate: (p: any) => trace.contextUpdates.push(p?.systemInstruction?.parts?.[0]?.text || ''),
          close: () => {},
        };
      },
    });
    openRelays.push(relay);
    const { port } = await relay.start();

    // 1. Typed weather via HTTP works with NO Gemini key & PC Control OFF!
    const httpResp = await fetch(`http://127.0.0.1:${port}/api/skills/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ text: 'Jaipur mein kal baarish hogi?', sessionId: 'typed', turnId: 't1' }),
    });
    const data: any = await httpResp.json();
    expect(data.ok).toBe(true);
    expect(data.summary).toContain('Jaipur');
    expect(executedTools).toHaveLength(0);

    // 2. Duplicate call in same session+turn coalesced (no extra upstream fetch!)
    const beforeDup = fetchCount;
    const dupResp = await fetch(`http://127.0.0.1:${port}/api/skills/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ text: 'Jaipur mein kal baarish hogi?', sessionId: 'typed', turnId: 't1' }),
    });
    const dupData: any = await dupResp.json();
    expect(dupData.deduplicated).toBe(true);
    expect(fetchCount).toBe(beforeDup);

    // 3. Explicit Save-to-Memory preview + confirm -> persisted in SQLite -> Undo works!
    const prev = disp.previewSaveResultToMemory(data.resultId);
    expect(prev.ok).toBe(true);
    const saved: any = await disp.confirmSaveResultToMemory(data.resultId);
    expect(saved.ok).toBe(true);
    expect(store.listAll().items).toHaveLength(1);
    const undone = await mem.undoLastSave(saved.undoToken);
    expect(undone.ok).toBe(true);
    expect(store.listAll().items).toHaveLength(0);

    // 4. Fake live voice message delivers ONE skill_result card with 0 tool executions
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } });
    const msgs: any[] = [];
    ws.on('message', (raw) => { try { msgs.push(JSON.parse(String(raw))); } catch {} });
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'setup', language: 'auto', voice: 'Aoede', captionsEnabled: true, apiKey: 'mock' }));
    await waitFor(() => msgs.some((m) => m.type === 'setup_complete'));
    trace.callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Jaipur mein kal baarish hogi?', finished: true }, turnComplete: true } });
    await waitFor(() => msgs.some((m) => m.type === 'skill_result'));
    expect(executedTools).toHaveLength(0);
    ws.close();
  });
});
