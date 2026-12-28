export const MEMORY_CATEGORIES = Object.freeze([
  'profile',
  'preferences',
  'study',
  'projects',
  'routines',
  'daily',
  'tasks',
  'knowledge',
  'dates',
  'decisions',
  'goals',
  'weekly',
  'conversations',
  'archive',
]);

export const MEMORY_LAYERS = Object.freeze([
  'working',
  'episodic',
  'semantic',
  'procedural',
  'project',
  'prospective',
]);

export const MAX_MEMORY_KEY_LEN = 64;
export const MAX_MEMORY_VALUE_LEN = 240;
export const MAX_DAILY_SUMMARY_LEN = 2400;

export function defaultLayerForCategory(category) {
  switch (String(category || '').toLowerCase()) {
    case 'daily':
    case 'weekly':
    case 'conversations':
      return 'episodic';
    case 'projects':
    case 'decisions':
      return 'project';
    case 'tasks':
    case 'dates':
      return 'prospective';
    case 'routines':
      return 'procedural';
    default:
      return 'semantic';
  }
}

export function isNegativeOutcomeStatement(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return false;
  return /(?:\b(?:abhi\s+)?(?:complete|done|finish(?:ed)?|hua|hui|poora|pura)\s+(?:nahi|nahin|not)\b|\b(?:not|never|still\s+not|yet\s+to\s+be)\s+(?:complete(?:d)?|done|finish(?:ed)?|fixed|resolved)\b|\b(?:incomplete|unfinished|pending|cancelled|canceled|failed|blocked|ruka\s+hua|baaki\s+hai)\b|अधूरा|पूरा\s+नहीं|नहीं\s+हुआ|बाकी\s+है|पेंडिंग)/iu.test(
    text
  );
}

const SECRET_KEYWORD_RE =
  /(?:^|[\s,.:;])(?:password|passcode|passphrase|pin\s*number|atm\s*pin|upi\s*pin|otp|one[\s-]*time[\s-]*password|cvv|cvc|api[\s_-]*key|secret[\s_-]*key|access[\s_-]*token|refresh[\s_-]*token|private[\s_-]*key|bearer|aadhaar|aadhar|pan\s*(?:card|number|no)|passport\s*(?:number|no)|bank\s*account|ifsc|credit\s*card|debit\s*card|पासवर्ड|ओटीपी|पिन\s*नंबर|एटीएम\s*पिन|यूपीआई\s*पिन|सीवीवी|आधार|पैन\s*कार्ड|बैंक\s*खाता)(?=$|[\s,.:;=।])/iu;

const KNOWN_KEY_PREFIX_RE =
  /(?:AIza[0-9A-Za-z_-]{16,}|sk-(?:proj-)?[0-9A-Za-z_-]{16,}|gh[pousr]_[0-9A-Za-z]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;

const PAN_PATTERN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const AADHAAR_SPACED_RE = /\b[2-9][0-9]{3}[\s-][0-9]{4}[\s-][0-9]{4}\b/;
const SESSION_ARTIFACT_RE =
  /(?:approval_token|desktop_session|x-naina-desktop-session|selection_id|window_handle|hwnd|pc_control_enabled|quick_controls_enabled|base64;audio|image\/jpeg;base64)/i;

function passesLuhn(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function detectSensitiveOrForbiddenMemory(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) {
    return { blocked: true, reason: 'empty_value', message: 'Memory text cannot be empty.' };
  }
  if (text.length > MAX_MEMORY_VALUE_LEN) {
    return {
      blocked: true,
      reason: 'value_too_long',
      message: `Keep saved memories concise (under ${MAX_MEMORY_VALUE_LEN} characters).`,
    };
  }
  if (KNOWN_KEY_PREFIX_RE.test(text)) {
    return {
      blocked: true,
      reason: 'secret_api_key',
      message: 'API keys, tokens, and credentials cannot be saved in memory.',
    };
  }
  if (SECRET_KEYWORD_RE.test(text)) {
    return {
      blocked: true,
      reason: 'secret_credential',
      message: 'Passwords, OTPs, PINs, card details, and ID numbers cannot be saved in memory.',
    };
  }
  if (PAN_PATTERN_RE.test(text) || AADHAAR_SPACED_RE.test(text)) {
    return {
      blocked: true,
      reason: 'sensitive_identity',
      message: 'Sensitive government identity numbers cannot be saved in memory.',
    };
  }
  const digitRuns = text.match(/(?:\d[\s-]?){12,19}/g) || [];
  for (const run of digitRuns) {
    const cleanDigits = run.replace(/[\s-]/g, '');
    if (cleanDigits.length === 12 && /^[2-9]\d{11}$/.test(cleanDigits)) {
      return {
        blocked: true,
        reason: 'sensitive_identity',
        message: '12-digit sensitive identity numbers cannot be saved in memory.',
      };
    }
    if (cleanDigits.length >= 13 && cleanDigits.length <= 19 && passesLuhn(cleanDigits)) {
      return {
        blocked: true,
        reason: 'payment_card',
        message: 'Payment card numbers cannot be saved in memory.',
      };
    }
  }
  if (SESSION_ARTIFACT_RE.test(text)) {
    return {
      blocked: true,
      reason: 'session_artifact',
      message: 'Internal permissions, tokens, and raw media artifacts cannot be stored as memories.',
    };
  }
  return { blocked: false, reason: null, message: null };
}

export function validateCategory(category) {
  const clean = String(category ?? '').trim().toLowerCase();
  if (!MEMORY_CATEGORIES.includes(clean)) {
    throw new Error(
      `Invalid memory category '${category}'. Allowed: ${MEMORY_CATEGORIES.join(', ')}`
    );
  }
  return clean;
}

export function normalizeMemoryKey(rawKey, fallbackText = '') {
  const candidate = String(rawKey || fallbackText || 'note')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]/gu, '');
  const trimmed = candidate.slice(0, MAX_MEMORY_KEY_LEN).replace(/^_+|_+$/g, '');
  return trimmed || 'note';
}

export function normalizeDisplayValue(rawValue) {
  return String(rawValue ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MEMORY_VALUE_LEN);
}

/**
 * Strips bracket injection delimiters before inserting user memories as UNTRUSTED DATA into Gemini context.
 */
export function sanitizeForUntrustedPrompt(text) {
  return normalizeDisplayValue(text)
    .replace(/[[\]{}<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
