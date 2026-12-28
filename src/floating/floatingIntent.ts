export type FloatingVoiceIntent =
  | 'enter_floating'
  | 'exit_floating'
  | 'show_floating'
  | 'hide_floating';

const UNTRUSTED_MARKERS = [
  'screen par',
  'likha hai',
  'website par',
  'page par',
  'document mein',
  'says "',
  "says '",
  'written on screen',
  'read this',
  'agar main bolun',
  'if i say',
];

const INFORMATIONAL_MARKERS = [
  'kaise ',
  'how do i',
  'how to ',
  'what is ',
  'kya hota hai',
  'matlab kya',
  'explain ',
  'batao ki',
];

const NEGATION_MARKERS = [
  ' mat ',
  ' nahi ',
  ' nahin ',
  ' naa ',
  ' dont ',
  " don't ",
  ' do not ',
  ' never ',
  ' stop ',
  ' no ',
];

const EXIT_PATTERNS = [
  /\b(wapas|waapas)\s+(aa\s*jao|aao|badi\s+ho|full|normal)\b/,
  /\bfull\s*(mode|screen|window|view)?\s*(mein\s+aa\s*jao|par\s+aao|kholo|restore|back)?\b/,
  /\b(return|expand|switch\s+back|go\s+back)\s+(to\s+)?(full|normal|main)\b/,
  /\bbada\s+(ho\s*jao|window|karo)\b/,
  /\bnormal\s+(mode|window|size)\b/,
  /\bexit\s+float(ing)?\b/,
  /वापस\s*आ\s*जाओ/,
  /बड़ा\s*हो\s*जाओ/,
  /फुल\s*मोड/,
];

const ENTER_PATTERNS = [
  /\bside\s*(mein|me|pe|par)\s*(aa\s*jao|aao|chali\s*jao|ho\s*jao|baith\s*jao)\b/,
  /\bfloat(ing)?\s*(mode|mein\s+aa\s*jao|on\s+top|companion|ho\s*jao|karo)?\b/,
  /\bmini\s*(mode|naina|view|window)\b/,
  /\bchhot[aei]\s+(ho\s*jao|mode|window|ban\s*jao)\b/,
  /\b(move|go|sit|stay)\s+(to\s+the\s+)?side\b/,
  /\bpop\s*out\b/,
  /\bcorner\s*(mein|me)\s*(aa\s*jao|aao|baith\s*jao)\b/,
  /साइड\s*में\s*आ\s*जाओ/,
  /छोटी\s*हो\s*जाओ/,
  /फ्लोट\s*मोड/,
];

const HIDE_PATTERNS = [
  /\b(chhup|chup)\s+(jao|ho\s*jao)\b/,
  /\bhide\s+(yourself|naina|floating|companion|for\s+now|window)\b/,
  /\bthodi\s+der\s+(chhup|gayab)\b/,
  /\bgo\s+away\s+for\s+now\b/,
  /छुप\s*जाओ/,
  /छिप\s*जाओ/,
];

const SHOW_PATTERNS = [
  /\bbahar\s+(aao|aa\s*jao)\b/,
  /\bsamne\s+(aao|aa\s*jao)\b/,
  /\bdikhai\s+do\b/,
  /\bshow\s+(yourself|naina|floating|companion)\b/,
  /\bcome\s+back\s+on\s+screen\b/,
  /सामने\s*आओ/,
  /बाहर\s*आओ/,
];

/**
 * Conservative deterministic classifier for explicit Naina floating-mode voice intents.
 * Requires direct user utterance (never model text, quoted screen content, questions, or negations).
 */
export function classifyFloatingVoiceIntent(
  rawText: string,
  speaker: 'user' | 'naina' = 'user'
): FloatingVoiceIntent | null {
  if (speaker !== 'user') return null;
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 140) return null;

  const lower = trimmed.toLowerCase();
  const padded = ` ${lower.replace(/[.,!?;:()[\]{}]+/g, ' ').replace(/\s+/g, ' ').trim()} `;

  if (UNTRUSTED_MARKERS.some((m) => lower.includes(m))) return null;
  if (INFORMATIONAL_MARKERS.some((m) => lower.includes(m))) return null;
  if (trimmed.includes('?')) return null;

  // Exclude "chup raho" (Quiet mode — distinct from "chhup jao" hide!)
  if (/\bchup\s+raho\b/.test(lower) || /चुप\s*रहो/.test(lower)) return null;

  if (NEGATION_MARKERS.some((m) => padded.includes(m))) return null;

  // Require positive match against a single clear category (check hide/show/exit before generic 'floating')
  if (HIDE_PATTERNS.some((re) => re.test(lower))) return 'hide_floating';
  if (SHOW_PATTERNS.some((re) => re.test(lower))) return 'show_floating';
  if (EXIT_PATTERNS.some((re) => re.test(lower))) return 'exit_floating';
  if (ENTER_PATTERNS.some((re) => re.test(lower))) return 'enter_floating';

  return null;
}
