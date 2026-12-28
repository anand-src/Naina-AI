import { detectSensitiveOrForbiddenMemory } from './MemorySafety.mjs';

export const MEMORY_CONFIDENCE = Object.freeze({
  OWNER_EXPLICIT: 1.0,
  STRUCTURED_EXPLICIT: 0.95,
  INFERRED_HIGH: 0.72,
  INFERRED_LOW: 0.52,
});

export const DIAGNOSTIC_KEY_RE =
  /^(?:connection_test|health_check|smoke_test|diagnostic(?:_.*)?|vault_test(?:_.*)?|test_connection|self_test)$/i;

export const DIAGNOSTIC_VALUE_RE =
  /(?:naina\s+brain\s+connection\s+test\s+verified|connection\s+test\s+verified|diagnostic\s+smoke\s+check)/iu;

/**
 * Excludes internal health-check, smoke-test, and diagnostic artifacts from ordinary
 * personal recall, project updates, and conversational context injection.
 */
export function isDiagnosticOrTestMemory(item) {
  if (!item) return false;
  const key = String(item.normalizedKey || '').trim();
  const val = String(item.displayValue || '').trim();
  const src = String(item.source || '').trim().toLowerCase();
  if (DIAGNOSTIC_KEY_RE.test(key)) return true;
  if (DIAGNOSTIC_VALUE_RE.test(val)) return true;
  if (src === 'connection_test' || src === 'diagnostic_test') return true;
  return false;
}

export function isUntrustedOrHypotheticalText(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return true;
  const indirect =
    /["“”‘’]|(?:^|\s)'[^']+'(?=$|[\s,.!?।:;])|(?:(?:screen|website|webpage|page|doc|document|code|pdf|screenshot|image|note)\s+(?:par|pe|mein|me)\s+(?:likha|dikha|bol\s+raha|kaha|reads?|says?|shows?))|(?:(?:screen|website|webpage|page|doc|document|code|pdf|screenshot|image|note)\s+(?:shows|reads|says|wrote|written|likha))|(?:(?:स्क्रीन|वेबसाइट|पेज|फोटो|कोड|नोट)\s*(?:पर|में|पे)\s*.*?(?:लिखा|दिखा|कहा))|(?:likha\s+hai(?:\s+ki)?)/iu;
  const hypothetical =
    /(?:^|[\s,.!?।:;])(?:agar\s+main\s+bolun|agar\s+main\s+kahun|what\s+(?:happens|will\s+you\s+do)\s+if\s+i\s+(?:say|ask)|if\s+i\s+(?:say|ask)|how\s+(?:does|do)\s+.*?(?:memory|remember)|yaad\s+rakhna\s+toh\s+kya\s+hoga|for\s+example|e\.g\.|roleplay|pretend\s+(?:that|i\s+am)|just\s+kidding|example\s*:|अगर\s+मैं\s+बोलूं|अगर\s+मैं\s+कहूं|क्या\s+होगा\s+अगर|उदाहरण\s+के\s+लिए)(?=$|[\s,.!?।:;])/iu;
  return indirect.test(text) || hypothetical.test(text);
}

export function evaluateSavePolicy(candidate, { privateSession = false, rememberEnabled = false, isExplicit = false } = {}) {
  if (privateSession) {
    return { allowed: false, code: 'private_session', error: 'Save blocked: Private session is active.' };
  }
  if (!rememberEnabled) {
    return { allowed: false, code: 'memory_disabled', error: 'Memory saving is disabled in settings.' };
  }
  if (!candidate || typeof candidate !== 'object') {
    return { allowed: false, code: 'invalid_candidate', error: 'Invalid memory payload.' };
  }
  if (isDiagnosticOrTestMemory(candidate)) {
    return { allowed: false, code: 'diagnostic_excluded', error: 'Diagnostic test notes are not stored as personal facts.' };
  }
  const secretCheck = detectSensitiveOrForbiddenMemory(candidate.displayValue || '');
  if (secretCheck.blocked) {
    return { allowed: false, code: secretCheck.reason, error: secretCheck.message };
  }
  // Never infer sensitive personal characteristics (health, religion, caste, political orientation, biometric)
  if (!isExplicit && /\b(?:religion|caste|political|vote|disease|diagnosis|illness|salary|income)\b/iu.test(String(candidate.displayValue || ''))) {
    return {
      allowed: false,
      code: 'sensitive_inference_blocked',
      error: 'Sensitive personal traits are never inferred automatically.',
    };
  }
  return {
    allowed: true,
    confidence: isExplicit ? MEMORY_CONFIDENCE.OWNER_EXPLICIT : MEMORY_CONFIDENCE.INFERRED_HIGH,
    verificationState: isExplicit ? 'verified' : 'inferred_suggested',
  };
}
