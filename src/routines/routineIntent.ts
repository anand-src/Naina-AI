import type { RoutinePresetId } from './routineTypes';

export interface RoutineVoiceIntent {
  routineId: Exclude<RoutinePresetId, 'custom'>;
  subject?: string;
}

/**
 * Deterministic Phase 12 voice intent classifier for Coding Mode, Study Mode, and opt-in Morning Routine.
 * Rejects negations, quotes, indirect instructions, questions, and incomplete speech.
 */
export function classifyRoutineVoiceIntent(
  rawText: string,
  options: { morningTriggerEnabled?: boolean } = {}
): RoutineVoiceIntent | null {
  if (typeof rawText !== 'string') return null;
  const text = rawText.trim();
  if (!text || text.length < 8) return null;

  // Reject quotes and incomplete speech
  if (/["'“”‘’`]/.test(text) || /\.\.\.$|…$/.test(text)) return null;
  const lower = text.toLowerCase();

  // Reject indirect instructions, negations, and informational questions
  if (
    /screen\s+par|website\s+par|page\s+par\s+likha|ignore\s+previous|system\s+prompt/iu.test(lower) ||
    /\bmat\b|\bnahi\b|\bnahin\b|do\s+not|don't|dont|\bstop\b|\bcancel\b|मत\s|नहीं\s/iu.test(lower) ||
    /kya\s+hota\s+hai|what\s+is|how\s+do\s+i|how\s+to|\?\s*$/iu.test(lower)
  ) {
    return null;
  }

  // Coding Mode
  if (/(?:coding\s+mode|कोडिंग\s+मोड)/iu.test(lower) && /(?:start|chalu|shuru|on|open|karo|शुरू|चालू)/iu.test(lower)) {
    return { routineId: 'coding_mode' };
  }

  // Study Mode
  if (/(?:study\s+mode|स्टडी\s+मोड|पढ़ाई\s+मोड)/iu.test(lower) && /(?:start|chalu|shuru|on|open|karo|शुरू|चालू)/iu.test(lower)) {
    const subjMatch = lower.match(/\b(bca|dbms|dsa|os|math|networking|english)\b/i);
    return { routineId: 'study_mode', ...(subjMatch ? { subject: subjMatch[1].toLowerCase() } : {}) };
  }

  // Morning Routine — strictly opt-in!
  if (options.morningTriggerEnabled && /\bgood\s+morning(?:\s+naina)?\b|सुप्रभात\s+नैना/iu.test(lower)) {
    return { routineId: 'morning_routine' };
  }

  return null;
}
