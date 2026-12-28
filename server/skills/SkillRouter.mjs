import crypto from 'node:crypto';

// Normalize Hindi/Devanagari digits ०–९ to ASCII 0–9
const DEVANAGARI_DIGITS = '०१२३४५६७८९';
export function normalizeDevanagariDigits(text) {
  return String(text ?? '').replace(/[०-९]/g, (ch) => String(DEVANAGARI_DIGITS.indexOf(ch)));
}

const SLASH_CATALOG_RE = /^\/skills\s*$/i;
const SLASH_SKILL_RE = /^\/skill\s+([a-z0-9-]+)(?:\s+(.*))?$/i;

// Screen text, quotes, or instructional "how to" / negative phrases must NOT fire lookups!
const QUOTED_OR_SCREEN_RE =
  /["“”‘’]|(?:^|\s)'[^']+'(?=$|[\s,.!?।:;])|(?:(?:screen|website|webpage|page|doc|document|pdf|screenshot|image|note)\s+(?:par|pe|mein|me)\s+(?:likha|dikha|says?|shows?))|(?:(?:स्क्रीन|वेबसाइट|पेज|फोटो|नोट)\s*(?:पर|में|पे)\s*.*?(?:लिखा|दिखा|कहा))/iu;

const HOW_TO_OR_META_RE =
  /(?:kaise\s+check\s+kart[ea]\s+hain?|kaise\s+pata\s+kart[ea]\s+hain?|how\s+(?:do\s+i|to)\s+(?:check|use|search|convert)|कैसे\s+चेक\s+करते\s+हैं|कैसे\s+पता\s+करते\s+हैं)/iu;

const NEGATION_RE =
  /(?:\b(?:mat\s+dikhana|mat\s+dikhao|mat\s+batao|mat\s+dhundo|mat\s+dhoondo|mat\s+karo|don't\s+(?:show|check|search|convert|start)|do\s+not\s+(?:show|check|search|convert|start)|no\s+(?:weather|quiz|search|lookup))\b|मत\s*(?:दिखाओ|दिखाना|बताओ|ढूंढो|करो))/iu;

// Preserve ordinary Windows PC control commands untouched
const WINDOWS_PC_CMD_RE =
  /\b(?:open|close|launch|focus|minimize|maximize|restore|split)\s+\w+|(?:notepad|chrome|edge|brave|firefox|whatsapp)\s+(?:kholo|band|open|minimize|maximize)|volume\s+(?:badhao|kam|set|\d+)|brightness\s+(?:badhao|kam|set|\d+)|battery\s+saver|file\s+explorer\s+band|restart\s+computer|shutdown\s+(?:the\s+)?pc|wi-?fi\s+settings|bluetooth\s+settings|टैब\s*(?:खोल|बंद)|ओपन\s*करो|व्हाट्सएप/iu;

const MEMORY_CMD_RE =
  /^(?:naina[,\s]+|नैना[,\s]+)?(?:yaad\s+rakho|yaad\s+rakhna|yaad\s+mat\s+rakhna|remember\s+that|save\s+that|याद\s+रखो|याद\s+रखना)/iu;

function extractWeatherArgs(raw) {
  const norm = normalizeDevanagariDigits(raw);
  let dayOffset = 0;
  if (/\b(?:kal|tomorrow|कल)\b/iu.test(norm)) dayOffset = 1;
  else if (/\b(?:parso|parsoon|day\s+after\s+tomorrow|परसों)\b/iu.test(norm)) dayOffset = 2;

  // Known city-in-phrase patterns: "Jaipur mein kal baarish hogi?", "weather in Madhubani", "मौसम जयपुर"
  let city = '';
    // Also strip Devanagari words without `\b` in weather city extraction
    const m1 = norm.match(/(?:^|\s)([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F\s-]{1,36}?)\s+(?:mein|me|ka|ki|ke|में|का|की)\s+(?:kal|aaj|parso|today|tomorrow|weather|baarish|barish|mausam|temperature|forecast|rain|मौसम|बारिश|तापमान)/iu);
  if (m1) {
    city = m1[1].trim();
  }
  if (!city) {
    const m2 = norm.match(/(?:weather|forecast|rain|temperature|mausam|baarish|barish|मौसम|बारिश)\s+(?:in|for|of|at|mein|me|का|की|में)?\s*([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F\s-]{1,36})/iu);
    if (m2) {
      city = m2[1].trim();
    }
  }
  city = city
    .replace(/\b(?:naina|please|check|batao|bataiye|dikhao|dikhana|hogi|hoga|hai|kya|today|tomorrow|kal|aaj|parso|now|abhi|weather|forecast|rain|baarish|barish|mausam|temperature|मौसम|बारिश|बताओ|दिखाओ|कल|आज|क्या|होगी|होगा|है|नैना)\b/giu, ' ')
    .replace(/[?!.,।:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Map common Hindi city names cleanly to geocoder-friendly labels
  if (city === 'जयपुर') city = 'Jaipur';
  else if (city === 'मधुबनी') city = 'Madhubani';
  else if (city === 'दिल्ली') city = 'Delhi';
  else if (city === 'मुंबई') city = 'Mumbai';
  else if (city === 'पटना') city = 'Patna';

  return { city, dayOffset };
}

function extractCurrencyArgs(raw) {
  const norm = normalizeDevanagariDigits(raw).replace(/,/g, '');
  const m = norm.match(/(\d+(?:\.\d{1,4})?)?\s*\b([A-Za-z]{3})\b\s*(?:to|in|into|kitne|kitna|बराबर|कितने|में|को)?\s*\b([A-Za-z]{3})\b/iu);
  const currencyStop = new Set(['THE', 'AND', 'FOR', 'HOW', 'ARE', 'KYA', 'HAI', 'MEI']);
  if (m) {
    const base = m[2].toUpperCase();
    const quote = m[3].toUpperCase();
    if (!currencyStop.has(base) && !currencyStop.has(quote) && base !== quote) {
      return {
        amount: m[1] ? Number(m[1]) : null,
        base,
        quote,
      };
    }
  }
  return { amount: null, base: null, quote: null };
}

function extractCount(norm, fallback = 3) {
  const m = norm.match(/\b([1-5])\s*(?:books?|kitaab|kitaben|papers?|repos?|repositories|questions?|results?|किताब|पेपर|सवाल)/iu);
  if (m) return Math.min(3, Math.max(1, Number(m[1])));
  return fallback;
}

function cleanQueryTerm(raw, stripPattern) {
  return normalizeDevanagariDigits(raw)
    .replace(stripPattern, ' ')
    .replace(/[?!.,।:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

/**
 * Deterministic Phase 12.6 Skills Router + Turn/Clause Coalescer.
 * Preserves Windows PC commands, blocks quoted/screen/meta/negative phrases,
 * and handles explicit `/skill <name> <query>` as well as EN/HI/Hinglish natural language.
 */
export class SkillRouter {
  constructor(options = {}) {
    this.maxCoalesceEntries = options.maxCoalesceEntries ?? 96;
    this.coalesceTtlMs = options.coalesceTtlMs ?? 60_000;
    this.coalesceMap = new Map(); // key -> { at, promise/result }
  }

  buildCoalesceKey({ sessionId = 'default', turnId = '0', skillId, args }) {
    const normalizedArgs = JSON.stringify(args || {}, Object.keys(args || {}).sort());
    const hash = crypto
      .createHash('sha256')
      .update(`${sessionId}|${turnId}|${skillId}|${normalizedArgs}`)
      .digest('hex')
      .slice(0, 16);
    return `${sessionId}:${turnId}:${skillId}:${hash}`;
  }

  getCoalesced(key, nowMs = Date.now()) {
    const hit = this.coalesceMap.get(key);
    if (!hit) return null;
    if (nowMs - hit.at > this.coalesceTtlMs) {
      this.coalesceMap.delete(key);
      return null;
    }
    return hit;
  }

  setCoalesced(key, value, nowMs = Date.now()) {
    if (this.coalesceMap.size >= this.maxCoalesceEntries) {
      const oldestKey = this.coalesceMap.keys().next().value;
      if (oldestKey) this.coalesceMap.delete(oldestKey);
    }
    this.coalesceMap.set(key, { at: nowMs, value });
  }

  clearSession(sessionId) {
    const prefix = `${sessionId}:`;
    for (const k of this.coalesceMap.keys()) {
      if (k.startsWith(prefix)) this.coalesceMap.delete(k);
    }
  }

  route(rawText) {
    const text = String(rawText ?? '').trim();
    if (!text) return { matched: false, reason: 'empty' };

    if (SLASH_CATALOG_RE.test(text)) {
      return { matched: true, kind: 'open_catalog' };
    }

    const slashMatch = text.match(SLASH_SKILL_RE);
    if (slashMatch) {
      const skillId = slashMatch[1].toLowerCase();
      const argText = (slashMatch[2] || '').trim();
      return this._routeExplicitSkill(skillId, argText);
    }

    // Strict safety & non-interference guards
    if (QUOTED_OR_SCREEN_RE.test(text)) {
      return { matched: false, reason: 'untrusted_quote_or_screen' };
    }
    if (HOW_TO_OR_META_RE.test(text)) {
      return { matched: false, reason: 'meta_how_to' };
    }
    if (NEGATION_RE.test(text)) {
      return { matched: false, reason: 'negated' };
    }
    if (MEMORY_CMD_RE.test(text)) {
      return { matched: false, reason: 'memory_write_command' };
    }
    if (WINDOWS_PC_CMD_RE.test(text)) {
      return { matched: false, reason: 'windows_pc_command' };
    }

    const norm = normalizeDevanagariDigits(text);

    // 1. Local skill: routine-preview (preview ONLY — never runs a routine!)
    if (
      /\b(?:routine|coding\s+mode|study\s+mode|morning\s+routine)\b/iu.test(norm) &&
      /(?:\b(?:preview|dikhao|show|steps?|kya\s+karega|kya\s+hoga)\b|प्रीव्यू|दिखाओ)/iu.test(norm)
    ) {
      let presetId = 'coding_mode';
      if (/\bstudy\s+mode\b/iu.test(norm)) presetId = 'study_mode';
      else if (/\bmorning\s+routine\b/iu.test(norm)) presetId = 'morning_routine';
      return { matched: true, kind: 'skill', skillId: 'routine-preview', args: { presetId }, explicit: true };
    }

    // 2. Online skill: study-quiz (Open Trivia DB)
    if (
      /(?:\b(?:quiz|mcq|trivia)\b|क्विज़|क्विज)/iu.test(norm) &&
      /(?:\b(?:start|shuru|lagao|banao|khelein|begin|play|practice|new|restart|computer\s+science|cs)\b|शुरू|चलाओ|लगाओ|प्रैक्टिस)/iu.test(norm)
    ) {
      return {
        matched: true,
        kind: 'skill',
        skillId: 'study-quiz',
        args: { topic: 'computer_science', amount: 5 },
        explicit: true,
      };
    }

    // 3. Online skill: weather-forecast (Open-Meteo)
    if (/(?:\b(?:weather|forecast|baarish|barish|rain|temperature|mausam)\b|मौसम|बारिश|तापमान)/iu.test(norm)) {
      const { city, dayOffset } = extractWeatherArgs(text);
      if (!city) {
        return {
          matched: true,
          kind: 'clarify',
          skillId: 'weather-forecast',
          question: 'Kis shehar ka weather dekhna hai? (e.g. Jaipur ya Madhubani)',
        };
      }
      return {
        matched: true,
        kind: 'skill',
        skillId: 'weather-forecast',
        args: { city, dayOffset },
        explicit: true,
      };
    }

    // 4. Online skill: currency-convert (Frankfurter)
    if (/\b(?:usd|inr|eur|gbp|jpy|cad|aud|sgd|exchange\s+rate|currency|convert|kitne|kitna|dollar|rupee|डॉलर|रुपये)\b/iu.test(norm)) {
      const parsed = extractCurrencyArgs(text);
      if (parsed.base && parsed.quote) {
        if (!parsed.amount || !Number.isFinite(parsed.amount) || parsed.amount <= 0) {
          return {
            matched: true,
            kind: 'clarify',
            skillId: 'currency-convert',
            question: `Kitne ${parsed.base} ko ${parsed.quote} mein convert karna hai?`,
          };
        }
        return {
          matched: true,
          kind: 'skill',
          skillId: 'currency-convert',
          args: parsed,
          explicit: true,
        };
      }
    }

    // 5. Online skill: book-search (Open Library)
    if (/(?:\b(?:books?|kitaab|kitaben|textbook)\b|किताब|किताबें|पुस्तक)/iu.test(norm) &&
        /(?:\b(?:dhoondo|dhundo|search|find|suggest|recommend|batao|list|dikhao|3|three)\b|१|२|३|खोजो|ढूंढो|बताओ|दिखाओ)/iu.test(norm)) {
      const query = cleanQueryTerm(
        text,
        /\b(?:ki|ke|ka|books?|kitaab|kitaben|textbook|dhoondo|dhundo|search|find|suggest|recommend|batao|dikhao|list|for|me|please|naina|top|[1-5]|three|किताब|किताबें|पुस्तक|की|के|खोजो|ढूंढो|बताओ|दिखाओ)\b/giu
      );
      if (!query) {
        return {
          matched: true,
          kind: 'clarify',
          skillId: 'book-search',
          question: 'Kis subject ya topic ki books dhoondni hain?',
        };
      }
      return {
        matched: true,
        kind: 'skill',
        skillId: 'book-search',
        args: { query, limit: extractCount(norm, 3) },
        explicit: true,
      };
    }

    // 6. Online skill: paper-search (Crossref)
    if (/(?:\b(?:research\s+papers?|academic\s+papers?|papers?|doi|journal)\b|शोध\s*पत्र|रिसर्च\s*पेपर|पेपर)/iu.test(norm) &&
        /(?:\b(?:dhoondo|dhundo|search|find|batao|dikhao|list|par|on|about)\b|खोजो|ढूंढो|बताओ)/iu.test(norm)) {
      const query = cleanQueryTerm(
        text,
        /\b(?:par|on|about|ki|ke|research|academic|papers?|doi|journal|dhoondo|dhundo|search|find|batao|dikhao|list|for|please|naina|[1-5]|three|शोध\s*पत्र|रिसर्च\s*पेपर|पेपर|पर|खोजो|ढूंढो|बताओ)\b/giu
      );
      if (!query) {
        return {
          matched: true,
          kind: 'clarify',
          skillId: 'paper-search',
          question: 'Kis topic ke research papers search karne hain?',
        };
      }
      return {
        matched: true,
        kind: 'skill',
        skillId: 'paper-search',
        args: { query, limit: extractCount(norm, 3) },
        explicit: true,
      };
    }

    // 7. Online skill: public-repo-search (GitHub REST)
    if (/(?:\b(?:github|repos?|repositories|repository|open[\s-]*source\s+repos?)\b|रिपॉजिटरी|गिटहब)/iu.test(norm) &&
        /(?:\b(?:dhoondo|dhundo|search|find|show|dikhao|batao|list)\b|खोजो|ढूंढो|दिखाओ)/iu.test(norm)) {
      const query = cleanQueryTerm(
        text,
        /\b(?:github|repos?|repositories|repository|open[\s-]*source|dhoondo|dhundo|search|find|show|dikhao|batao|list|for|on|par|please|naina|[1-5]|गिटहब|रिपॉजिटरी|खोजो|ढूंढो|दिखाओ)\b/giu
      );
      if (!query) {
        return {
          matched: true,
          kind: 'clarify',
          skillId: 'public-repo-search',
          question: 'GitHub par kis topic ke public repositories dhoondne hain?',
        };
      }
      return {
        matched: true,
        kind: 'skill',
        skillId: 'public-repo-search',
        args: { query, limit: extractCount(norm, 3) },
        explicit: true,
      };
    }

    // 8. Online skill: coding-qa (Stack Overflow)
    if (/\b(?:stack\s*overflow|stackoverflow|coding\s+qa|coding\s+question|स्टैक\s*ओवरफ़्लो)\b/iu.test(norm)) {
      const query = cleanQueryTerm(
        text,
        /\b(?:stack\s*overflow|stackoverflow|coding\s+qa|coding\s+question|search|find|dhoondo|dhundo|par|on|about|show|dikhao|batao|please|naina|स्टैक\s*ओवरफ़्लो|पर)\b/giu
      );
      if (!query) {
        return {
          matched: true,
          kind: 'clarify',
          skillId: 'coding-qa',
          question: 'Stack Overflow par kaunsa coding error ya question search karna hai?',
        };
      }
      return {
        matched: true,
        kind: 'skill',
        skillId: 'coding-qa',
        args: { query, limit: 3 },
        explicit: true,
      };
    }

    // 9. Online skill: topic-lookup (Wikipedia EN/HI)
    if (/(?:\b(?:wikipedia|wiki)\b|विकिपीडिया)/iu.test(norm)) {
      const lang = /[\u0900-\u097F]|\bhindi\b/iu.test(text) ? 'hi' : 'en';
      const query = cleanQueryTerm(
        text,
        /\b(?:wikipedia|wiki|par|on|about|search|lookup|find|kya\s+hota\s+hai|kya\s+hai|hindi|english|mein|me|batao|dikhao|please|naina|विकिपीडिया|पर|में|क्या\s+होता\s+है|क्या\s+है|बताओ)\b/giu
      );
      if (!query) {
        return {
          matched: true,
          kind: 'clarify',
          skillId: 'topic-lookup',
          question: 'Wikipedia par kaunsa topic dekhna hai?',
        };
      }
      return {
        matched: true,
        kind: 'skill',
        skillId: 'topic-lookup',
        args: { query, lang },
        explicit: true,
      };
    }

    // 10. Local skill: obsidian-second-brain
    if (
      /\b(?:second\s+brain|knowledge\s+dashboard|related\s+notes|contradictions?\s+check)\b/iu.test(norm) &&
      /(?:\b(?:show|dikhao|open|check|batao|find|status|audit)\b|दिखाओ|बताओ|चेक)/iu.test(norm)
    ) {
      let action = 'dashboard';
      if (/\brelated\s+notes\b/iu.test(norm)) action = 'related';
      else if (/\bcontradiction|cleanup|missing|duplicate\b/iu.test(norm)) action = 'cleanup';
      else if (/\bprogress|project\b/iu.test(norm)) action = 'progress';
      return {
        matched: true,
        kind: 'skill',
        skillId: 'obsidian-second-brain',
        args: { action, query: text },
        explicit: true,
      };
    }

    // 11. Local skill: obsidian-agent-memory
    if (
      /\b(?:agent\s+memory|session\s+context|technical\s+decisions|project\s+knowledge\s+graph|previous\s+errors|solved\s+errors)\b/iu.test(norm) &&
      /(?:\b(?:show|dikhao|load|get|check|batao|list)\b|दिखाओ|बताओ)/iu.test(norm)
    ) {
      let action = 'session_context';
      if (/\bdecisions?\b/iu.test(norm)) action = 'decisions';
      else if (/\berror|solution\b/iu.test(norm)) action = 'errors_solutions';
      else if (/\bgraph\b/iu.test(norm)) action = 'project_graph';
      else if (/\bhistory\b/iu.test(norm)) action = 'project_history';
      else if (/\bpending|task\b/iu.test(norm)) action = 'pending_tasks';
      return {
        matched: true,
        kind: 'skill',
        skillId: 'obsidian-agent-memory',
        args: { action, query: text },
        explicit: true,
      };
    }

    // 12. Local skill: personal-memory-workflow
    if (
      /\b(?:personal\s+memory\s+workflow|memory\s+workflow|memory\s+continuity|long[\s-]term\s+continuity)\b/iu.test(norm)
    ) {
      return {
        matched: true,
        kind: 'skill',
        skillId: 'personal-memory-workflow',
        args: { action: 'audit', query: text },
        explicit: true,
      };
    }

    // 13. Local skill: study-recall (approved local memory with source & date)
    if (
      /\b(?:mera|meri|mere|my|study)\b/iu.test(norm) &&
      /\b(?:bca|mca|batch|course|kis\s+saal|paisaro|progress|study\s+recall|preferred\s+language|कोर्स|बैच)\b/iu.test(norm) &&
      /[?]|kya|kis|kab|what|which|when|batao|recall|dikhao/iu.test(norm)
    ) {
      return {
        matched: true,
        kind: 'skill',
        skillId: 'study-recall',
        args: { query: text },
        explicit: true,
      };
    }

    // 14. Dictionary Lookup (Free Dictionary API)
    if (/(?:\b(?:meaning\s+of|define|definition\s+of|dictionary|ka\s+matlab|word\s+meaning)\b|मतलब\s+क्या)/iu.test(norm)) {
      const word = cleanQueryTerm(
        text,
        /\b(?:meaning\s+of|define|definition\s+of|dictionary|ka\s+matlab|word\s+meaning|what|is|the|word|matlab|kya|hota|hai|naina|please|tell|me|बताओ|का)\b/giu
      ).split(' ')[0] || '';
      if (word && /^[a-z-]{2,32}$/i.test(word)) {
        return { matched: true, kind: 'skill', skillId: 'dictionary-lookup', args: { word: word.toLowerCase() }, explicit: true };
      }
    }

    // 15. Offline Timezone Lookup (local-intl)
    if (/\b(?:time\s+in|time\s+zone|timezone|kya\s+time\s+hai|kitne\s+baje\s+hain)\b/iu.test(norm)) {
      const zoneQuery = cleanQueryTerm(
        text,
        /\b(?:what|is|the|current|time|in|mein|me|abhi|kya|hai|kitne|baje|hain|timezone|time\s+zone|naina|please|batao)\b/giu
      );
      return { matched: true, kind: 'skill', skillId: 'timezone-convert', args: { location: zoneQuery || 'IST' }, explicit: true };
    }

    // 16. Public Holidays (Nager.Date)
    if (/\b(?:public\s+holidays?|upcoming\s+holidays?|holidays?\s+in)\b/iu.test(norm)) {
      const yrM = norm.match(/\b(202[0-9]|203[0-5])\b/);
      const countryCode = /\b(?:us|usa|america|united\s+states)\b/iu.test(norm)
        ? 'US'
        : /\b(?:uk|britain|england|united\s+kingdom)\b/iu.test(norm)
          ? 'GB'
          : /\b(?:jp|japan)\b/iu.test(norm)
            ? 'JP'
            : 'IN';
      return {
        matched: true,
        kind: 'skill',
        skillId: 'public-holidays',
        args: { countryCode, year: yrM ? Number(yrM[1]) : null },
        explicit: true,
      };
    }

    // 17. Short Phrase Translation (MyMemory)
    const trMatch = text.match(/^(?:translate\s+)?(.+?)\s+(?:to|in|mein)\s+(hindi|english)\s*(?:translate\s+karo)?$/iu);
    if (/\b(?:translate|anuvad)\b|अनुवाद/iu.test(norm) && trMatch) {
      const phrase = trMatch[1].replace(/\b(?:translate|karo|please|naina|hindi|english)\b/giu, '').trim();
      const targetLang = /hindi/i.test(trMatch[2]) ? 'hi' : 'en';
      const sourceLang = targetLang === 'hi' ? 'en' : 'hi';
      if (phrase) {
        return { matched: true, kind: 'skill', skillId: 'text-translate', args: { text: phrase, sourceLang, targetLang }, explicit: true };
      }
    }

    // 18. News Headlines (Wikimedia Featured Events)
    if (/(?:\b(?:news\s+headlines?|top\s+news|aaj\s+ki\s+news|today'?s\s+news|current\s+events?)\b|आज\s*की\s*खबरें)/iu.test(norm)) {
      return { matched: true, kind: 'skill', skillId: 'news-headlines', args: { lang: 'en' }, explicit: true };
    }

    return { matched: false, reason: 'no_skill_match' };
  }

  _routeExplicitSkill(skillId, argText) {
    switch (skillId) {
      case 'study-recall':
        return { matched: true, kind: 'skill', skillId, args: { query: argText || 'BCA course' }, explicit: true };
      case 'routine-preview': {
        const lower = argText.toLowerCase();
        const presetId = lower.includes('study')
          ? 'study_mode'
          : lower.includes('morning')
            ? 'morning_routine'
            : 'coding_mode';
        return { matched: true, kind: 'skill', skillId, args: { presetId }, explicit: true };
      }
      case 'weather-forecast': {
        const { city, dayOffset } = extractWeatherArgs(argText);
        if (!city && argText) {
          return { matched: true, kind: 'skill', skillId, args: { city: argText.slice(0, 48), dayOffset }, explicit: true };
        }
        if (!city) {
          return { matched: true, kind: 'clarify', skillId, question: 'Kis shehar ka weather dekhna hai?' };
        }
        return { matched: true, kind: 'skill', skillId, args: { city, dayOffset }, explicit: true };
      }
      case 'currency-convert': {
        const parsed = extractCurrencyArgs(argText);
        if (!parsed.base || !parsed.quote || !parsed.amount) {
          return { matched: true, kind: 'clarify', skillId, question: 'Example: /skill currency-convert 100 USD to INR' };
        }
        return { matched: true, kind: 'skill', skillId, args: parsed, explicit: true };
      }
      case 'book-search':
      case 'paper-search':
      case 'public-repo-search':
      case 'coding-qa':
        if (!argText) {
          return { matched: true, kind: 'clarify', skillId, question: `Search topic batao for ${skillId}.` };
        }
        return { matched: true, kind: 'skill', skillId, args: { query: argText.slice(0, 100), limit: 3 }, explicit: true };
      case 'topic-lookup': {
        if (!argText) {
          return { matched: true, kind: 'clarify', skillId, question: 'Wikipedia topic batao.' };
        }
        const lang = /[\u0900-\u097F]/.test(argText) ? 'hi' : 'en';
        return { matched: true, kind: 'skill', skillId, args: { query: argText.slice(0, 100), lang }, explicit: true };
      }
      case 'study-quiz':
        return { matched: true, kind: 'skill', skillId, args: { topic: 'computer_science', amount: 5 }, explicit: true };
      case 'obsidian-second-brain':
        return {
          matched: true,
          kind: 'skill',
          skillId,
          args: {
            action: /\brelated\b/i.test(argText)
              ? 'related'
              : /\bcleanup|contradiction|repair\b/i.test(argText)
                ? 'cleanup'
                : /\bprogress\b/i.test(argText)
                  ? 'progress'
                  : 'dashboard',
            query: argText,
          },
          explicit: true,
        };
      case 'obsidian-agent-memory':
        return {
          matched: true,
          kind: 'skill',
          skillId,
          args: {
            action: /\bdecisions?\b/i.test(argText)
              ? 'decisions'
              : /\berror|solution\b/i.test(argText)
                ? 'errors_solutions'
                : /\bgraph\b/i.test(argText)
                  ? 'project_graph'
                  : /\bhistory\b/i.test(argText)
                    ? 'project_history'
                    : /\bpending|task\b/i.test(argText)
                      ? 'pending_tasks'
                      : 'session_context',
            query: argText,
          },
          explicit: true,
        };
      case 'personal-memory-workflow':
        return {
          matched: true,
          kind: 'skill',
          skillId,
          args: {
            action: /^remember\s+/i.test(argText)
              ? 'remember'
              : /^recall\s+/i.test(argText)
                ? 'recall'
                : /^update\s+/i.test(argText)
                  ? 'update'
                  : 'audit',
            query: argText.replace(/^(?:remember|recall|update|audit)\s+/i, '').trim() || argText,
          },
          explicit: true,
        };
      case 'dictionary-lookup':
        if (!argText) return { matched: true, kind: 'clarify', skillId, question: 'Kaunsa English word define karna hai?' };
        return { matched: true, kind: 'skill', skillId, args: { word: argText.split(/\s+/)[0] }, explicit: true };
      case 'text-translate':
        if (!argText) return { matched: true, kind: 'clarify', skillId, question: 'Example: /skill text-translate good morning' };
        return { matched: true, kind: 'skill', skillId, args: { text: argText, sourceLang: 'en', targetLang: 'hi' }, explicit: true };
      case 'timezone-convert':
        return { matched: true, kind: 'skill', skillId, args: { location: argText || 'IST' }, explicit: true };
      case 'public-holidays': {
        const parts = argText.split(/\s+/).filter(Boolean);
        return { matched: true, kind: 'skill', skillId, args: { countryCode: parts[0] || 'US', year: parts[1] ? Number(parts[1]) : null }, explicit: true };
      }
      case 'news-headlines':
        return { matched: true, kind: 'skill', skillId, args: { lang: argText === 'hi' ? 'hi' : 'en' }, explicit: true };
      default:
        return { matched: true, kind: 'unknown_skill', skillId, message: `Unknown skill "${skillId}". Type /skills to view installed skills.` };
    }
  }
}
