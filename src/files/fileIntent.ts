export type FileVoiceAction =
  | { kind: 'search_pdf'; query?: string }
  | { kind: 'recent_files'; daysBack: number }
  | { kind: 'find_duplicates' }
  | { kind: 'preview_organize_subjects'; previewOnly: true };

/**
 * Strict deterministic Phase 10.1 Hindi/Hinglish/English intent parser for authorized folder queries.
 * NEVER authorizes file mutations directly — organize requests always produce previewOnly: true.
 * Rejects general questions, quotes, screen/website instructions, negations, and incomplete speech.
 */
export function classifyFileVoiceIntent(rawText: string): FileVoiceAction | null {
  if (typeof rawText !== 'string') return null;
  const text = rawText.trim();
  if (!text || text.length < 6) return null;

  // Reject quoted text / transcripts of documents
  if (/["'“”‘’`]/.test(text)) return null;

  // Reject incomplete trailing ellipsis
  if (/\.\.\.$|…$/.test(text)) return null;

  const lower = text.toLowerCase();

  // Reject untrusted screen/website instructions & negations
  if (
    /screen\s+par|likha\s+hai|website\s+par|page\s+par|ignore\s+previous|system\s+prompt/iu.test(lower) ||
    /\bmat\b|\bnahi\b|\bnahin\b|\bna\s+karo\b|do\s+not|don't|dont|\bcancel\b|\bstop\b|मत\s|नहीं\s/iu.test(lower)
  ) {
    return null;
  }

  // Reject general informational / how-to questions
  if (
    /kya\s+hota\s+hai|kya\s+hai|what\s+is|how\s+do\s+i|how\s+to|explain\s+what|kaise\s+banta|kyu\s+hota|क्या\s+होता\s+है/iu.test(
      lower
    ) ||
    (/\?\s*$/.test(text) && !/(?:dikhao|show|find|list|dhundo|दिखाओ|खोजो)/iu.test(lower))
  ) {
    return null;
  }

  // Reject unrelated topics (weather, news, etc.) even if they mention "last 7 days"
  if (/\bweather\b|mausam|news|khabar|cricket|score|temperature|मौसम/iu.test(lower)) {
    return null;
  }

  const hasFileActionVerb =
    /\b(?:dikhao|dikhaiye|batao|dhundo|dhoondo|search|find|list|show|arrange|organize|organise|sort|karo|kijiye|preview)\b|दिखाओ|दिखाइए|ढूंढो|खोजो|व्यवस्थित/iu.test(
      lower
    );

  // Duplicate check (requires file/duplicate wording + action verb)
  if (/(?:\bduplicate\b|डुप्लिकेट)/iu.test(lower) && hasFileActionVerb) {
    return { kind: 'find_duplicates' };
  }

  // Subject-wise organize -> ALWAYS previewOnly: true (never executes mutation)
  if (
    /(?:subject[\s\-]?wise|organize|organise|arrange|व्यवस्थित)/iu.test(lower) &&
    /(?:pdf|pdfs|file|files|notes|फाइल|फ़ाइल|पीडीएफ|preview|karo|kijiye|करो)/iu.test(lower)
  ) {
    return { kind: 'preview_organize_subjects', previewOnly: true };
  }

  // Recent files within N days (must explicitly reference files/documents, not weather!)
  const recentMatch = lower.match(/(?:pichhle|pichle|last|past|पिछले)\s+(\d{1,2})\s*(?:din|days?|दिन)/iu);
  if (recentMatch && /\b(?:file|files|pdf|pdfs|docs?|documents?)\b|फाइल|फ़ाइल|पीडीएफ/iu.test(lower) && hasFileActionVerb) {
    const days = Math.max(1, Math.min(365, Number(recentMatch[1])));
    return { kind: 'recent_files', daysBack: days };
  }

  // PDF search inside selected folder
  if (/\bpdf(?:s)?\b|पीडीएफ/iu.test(lower) && hasFileActionVerb) {
    const bcaMatch = /\bbca\b|बीसीए/iu.test(lower);
    return { kind: 'search_pdf', ...(bcaMatch ? { query: 'bca' } : {}) };
  }

  return null;
}
