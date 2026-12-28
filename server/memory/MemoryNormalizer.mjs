/**
 * Multilingual Hindi / Hinglish / English text normalization helpers for
 * Phase 14.13 memory extraction, intent resolution, and hybrid retrieval.
 */

const DEVANAGARI_DIGIT_MAP = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function normalizeDigits(text) {
  return String(text ?? '').replace(/[०-९]/gu, (ch) => DEVANAGARI_DIGIT_MAP[ch] ?? ch);
}

export function normalizeMemoryQueryAliases(rawText) {
  return normalizeDigits(rawText)
    .replace(/बि\s*सी\s*ए|बी\.?\s*सी\.?\s*ए\.?|बीसीए|बी\s+सी\s+ए/giu, ' bca ')
    .replace(/b\.?\s*c\.?\s*a\.?/giu, ' bca ')
    .replace(/एम\.?\s*सी\.?\s*ए\.?|एमसीए/giu, ' mca ')
    .replace(/m\.?\s*c\.?\s*a\.?/giu, ' mca ')
    .replace(/बी\.?\s*टेक|बीटेक/giu, ' btech ')
    .replace(/बी\.?\s*एस\.?\s*सी\.?|बीएससी/giu, ' bsc ')
    .replace(/एम\.?\s*बी\.?\s*ए\.?|एमबीए/giu, ' mba ')
    .replace(/पी\.?\s*एच\.?\s*डी\.?|पीएचडी/giu, ' phd ')
    .replace(/पायथन|पाइथन/gu, ' python ')
    .replace(/पैसारो/gu, ' paisaro ')
    .replace(/नैना\s*(?:एआई|ai)/giu, ' naina ai ')
    .replace(/हिंग्लिश|हिंगलिश|\b(?:hinglsh|henglish)\b/giu, ' hinglish ')
    .replace(/हिंदी|हिन्दी/gu, ' hindi ')
    .replace(/अंग्रेजी|अंग्रेज़ी|इंग्लिश/gu, ' english ')
    .replace(/यूनिवर्सिटी|विश्वविद्यालय|\b(?:univercity|unversity|univarsity|univrsty|yuniversiti|universty)\b/giu, ' university ')
    .replace(/कॉलेज|महाविद्यालय|\b(?:collage|kolej|clg|colg)\b/giu, ' college ')
    .replace(/ग्रेजुएशन|स्नातक|\b(?:graduaton|gradution|grejuation|graduashan)\b/giu, ' graduation ')
    .replace(/डिग्री/gu, ' degree ')
    .replace(/सेशन|सत्र|\b(?:seson|sesson|seshan)\b/giu, ' session ')
    .replace(/प्रोजेक्ट|\b(?:projct|proejct|prject)\b/giu, ' project ')
    .replace(/ब्राउज़र|ब्राउजर/gu, ' browser ')
    .replace(/ब्रेव/gu, ' brave ')
    .replace(/क्रोम/gu, ' chrome ')
    .replace(/होमटाउन/gu, ' hometown ')
    .replace(/\b(?:cors|corse|kors|koars|coars)\b/giu, ' course ')
    .replace(/\b(?:admisson|admision|admsn)\b/giu, ' admission ')
    .replace(/\b(?:langauge|langugae|languge|bhasha|bhasa|bhaasha)\b/giu, ' language ')
    .replace(/\b(?:homtown|hometwn|homtwon|homwtown)\b/giu, ' hometown ')
    .replace(/\b(?:compelte|complet)\b/giu, ' complete ')
    .replace(/\b(?:khatm|khatham|khtm)\b/giu, ' khatam ')
    .replace(/\b(?:kaha)\b/giu, ' kahan ')
    .replace(/\b(?:hun)\b/giu, ' hoon ')
    .replace(/\b(?:konsa|kaunsa)\b/giu, ' kaun sa ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMemorySentence(rawText) {
  return normalizeMemoryQueryAliases(rawText)
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getLocalDayKey(ms = Date.now()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getLocalTimezoneLabel() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}

export function resolveRelativeWeekdayKolkata(text, nowMs = Date.now()) {
  const s = String(text ?? '');
  const patterns = [
    { dow: 0, label: 'Sunday', re: /\b(?:sunday|ravivar|ravivaar)\b|रविवार|इतवार/iu },
    { dow: 1, label: 'Monday', re: /\b(?:monday|somwar|somvaar)\b|सोमवार/iu },
    { dow: 2, label: 'Tuesday', re: /\b(?:tuesday|mangalwar|mangalvaar)\b|मंगलवार/iu },
    { dow: 3, label: 'Wednesday', re: /\b(?:wednesday|budhwar|budhvaar)\b|बुधवार/iu },
    { dow: 4, label: 'Thursday', re: /\b(?:thursday|guruwar|guruvaar|veerwar)\b|गुरुवार|बृहस्पतिवार/iu },
    { dow: 5, label: 'Friday', re: /\b(?:friday|shukrawar|shukravaar)\b|शुक्रवार/iu },
    { dow: 6, label: 'Saturday', re: /\b(?:saturday|shaniwar|shanivaar)\b|शनिवार/iu },
  ];
  const hit = patterns.find((p) => p.re.test(s));
  if (!hit) return { matched: false };

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(new Date(nowMs));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const curDow = dowMap[map.weekday] ?? new Date(nowMs).getDay();
  const isTodayExplicit = /\b(?:aaj|today)\b|आज/iu.test(s);
  const diff = (hit.dow - curDow + 7) % 7;
  const daysAhead = diff === 0 && !isTodayExplicit ? 7 : diff;

  const baseUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day));
  const target = new Date(baseUtc + daysAhead * 86_400_000);
  const isoDate = target.toISOString().slice(0, 10);
  const explicitQualifier = /\b(?:is|this|next|agla|agle|coming)\b|इस|अगले|आने\s+वाले/iu.test(s);

  return {
    matched: true,
    weekdayName: hit.label,
    isoDate,
    ambiguous: !explicitQualifier,
    tz: 'Asia/Kolkata',
  };
}
