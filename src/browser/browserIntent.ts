export type BrowserVoiceAction =
  | { kind: 'summarize_active_tab'; language: 'hi' | 'hinglish' | 'en' }
  | { kind: 'compare_selected_tabs' }
  | { kind: 'research_exam_notice'; query: string };

/**
 * Strict deterministic Phase 11.1 voice intent parser for browser research.
 * Avoids cross-routing to file tools, rejects negations, quotes, indirect instructions, and general questions.
 */
export function classifyBrowserVoiceIntent(rawText: string): BrowserVoiceAction | null {
  if (typeof rawText !== 'string') return null;
  const text = rawText.trim();
  if (!text || text.length < 8) return null;

  // Reject quotes and incomplete trailing speech
  if (/["'“”‘’`]/.test(text) || /\.\.\.$|…$/.test(text)) return null;

  const lower = text.toLowerCase();

  // Reject indirect page/screen text and negations
  if (
    /screen\s+par|website\s+par|page\s+par\s+likha|ignore\s+previous|system\s+prompt/iu.test(lower) ||
    /\bmat\b|\bnahi\b|\bnahin\b|do\s+not|don't|dont|\bstop\b|\bcancel\b|मत\s|नहीं\s/iu.test(lower)
  ) {
    return null;
  }

  // Never cross-route PDF folder queries to browser research
  if (/\bbca\s+ki\s+pdf\b|\bduplicate\b|डुप्लिकेट|pichhle\s+\d+\s+din/iu.test(lower)) {
    return null;
  }

  // Compare two selected notices / pages (Hindi, Hinglish, English)
  if (
    /(?:dono|both|two|इन\s+दोनों).*(?:notice|notices|page|pages|tab|tabs|पेज|नोटिस)/iu.test(lower) &&
    /(?:compare|तुलना|fark|diff)/iu.test(lower)
  ) {
    return { kind: 'compare_selected_tabs' };
  }

  // Summarize selected page (Hindi, Hinglish, English)
  if (
    /(?:selected\s+page|is\s+page|this\s+page|active\s+tab|ye\s+notice|is\s+notice|इस\s+पेज)/iu.test(lower) &&
    /(?:samjhao|summary|summarize|explain|सारांश|समझाओ)/iu.test(lower)
  ) {
    const language: 'hi' | 'hinglish' | 'en' =
      /\bhindi\b|हिंदी|हिन्दी/iu.test(lower)
        ? 'hi'
        : /\benglish\b|इंग्लिश/iu.test(lower)
          ? 'en'
          : 'hinglish';
    return { kind: 'summarize_active_tab', language };
  }

  // University exam notice research
  if (
    /(?:university|college|विश्वविद्यालय)/iu.test(lower) &&
    /(?:exam\s+notice|exam|timetable|date\s*sheet|परीक्षा)/iu.test(lower) &&
    /(?:dhoondo|dhundo|find|check|search|latest|batao|खोजो|बताओ)/iu.test(lower)
  ) {
    return { kind: 'research_exam_notice', query: text };
  }

  return null;
}
