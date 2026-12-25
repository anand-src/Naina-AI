import type { ExpressionState } from './emotion';
import type { Gesture } from './gestureController';

export interface ReactionSuggestion {
  expression: ExpressionState;
  gesture?: Gesture;
  durationMs: number;
}

const GREETING_RE =
  /\b(?:hi\s+naina|hello\s+naina|hey\s+naina|namaste|namaskar|good\s+morning|good\s+evening|good\s+afternoon)\b|नमस्ते/iu;
const GOODBYE_RE =
  /\b(?:bye\s+naina|goodbye|bye|see\s+you|phir\s+milte|alvida|tata)\b/iu;
const WELLBEING_QUERY_RE =
  /\b(?:kaisi\s+ho|kaise\s+ho|how\s+are\s+you|kya\s+haal)\b/iu;
const THANK_YOU_RE =
  /\b(?:thank\s*you|thanks|shukriya|dhanyavaad|dhanyawad|bahut\s+badhiya|well\s+done)\b|धन्यवाद|शुक्रिया/iu;
const EXCITED_RE =
  /\b(?:exam\s+.*?(?:achha|accha|good|great)|passed|top|selected|awesome|amazing|super|fantastic|maza\s+aa\s+gaya|won|jeeta)\b/iu;
const HAPPY_RE =
  /\b(?:achha\s+lag|khush|happy|nice|great|lovely|good\s+news)\b|खुश/iu;
const CONCERNED_RE =
  /\b(?:mood\s+kharab|kharab|tension|pareshan|problem|issue|stressed|worried|bura\s+lag|help\s+chahiye|confused\s+hu|thak\s+gaya|tired)\b|परेशान/iu;
const SAD_RE = /\b(?:sad|dukhi|udaa?s|cry|rona|heartbroken)\b|दुखी|उदास/iu;
const THINKING_RE =
  /\b(?:soch\s+kar|ek\s+minute|socho|let\s+me\s+think|wait\s+a\s+sec|think\s+about|calculate|explain\s+why|kaise\s+karein)\b/iu;
const CONFUSED_RE =
  /\b(?:samajh\s+nahi|samjha\s+nahi|samjhi\s+nahi|kya\s+matlab|what\s+do\s+you\s+mean|huh\??|confused)\b/iu;
const SURPRISED_RE =
  /\b(?:whoa|wow|sach\s+mein|seriously|kya\s+baat\s+hai|really\??|unbelievable|oh\s+my)\b/iu;
const PLAYFUL_RE =
  /\b(?:haha+|hehe+|joke|mazaak|mazak|funny|masti|wink|cute)\b/iu;

/**
 * Pure local deterministic contextual classifier from conversation text.
 * Never makes paid network calls, never stores audio/history, and never triggers Windows tools.
 */
export function analyzeUtteranceForExpression(
  text: string,
  speaker: 'user' | 'naina'
): ReactionSuggestion | null {
  const clean = text.trim();
  if (!clean) return null;

  if (GOODBYE_RE.test(clean)) {
    return { expression: 'greeting', gesture: 'goodbye_wave', durationMs: 2_300 };
  }
  if (speaker === 'user' && GREETING_RE.test(clean)) {
    return { expression: 'greeting', gesture: 'wave', durationMs: 2_300 };
  }
  if (speaker === 'user' && WELLBEING_QUERY_RE.test(clean)) {
    return { expression: 'happy', gesture: 'nod', durationMs: 2_600 };
  }
  if (SAD_RE.test(clean)) {
    return { expression: 'sad', durationMs: 3_200 };
  }
  if (CONCERNED_RE.test(clean)) {
    return { expression: 'concerned', gesture: 'lean', durationMs: 3_200 };
  }
  if (EXCITED_RE.test(clean)) {
    return { expression: 'excited', gesture: 'nod', durationMs: 3_200 };
  }
  if (THANK_YOU_RE.test(clean)) {
    return { expression: 'happy', gesture: 'nod', durationMs: 2_400 };
  }
  if (THINKING_RE.test(clean)) {
    return { expression: 'thinking', gesture: 'tilt', durationMs: 2_800 };
  }
  if (CONFUSED_RE.test(clean)) {
    return { expression: 'confused', gesture: 'shake', durationMs: 2_400 };
  }
  if (SURPRISED_RE.test(clean)) {
    return { expression: 'surprised', durationMs: 1_500 };
  }
  if (PLAYFUL_RE.test(clean)) {
    return { expression: 'playful', gesture: 'wink', durationMs: 2_200 };
  }
  if (HAPPY_RE.test(clean)) {
    return { expression: 'happy', durationMs: 2_400 };
  }

  return null;
}

export function reactionForToolOutcome(
  toolState: string
): ReactionSuggestion | null {
  if (toolState === 'completed' || toolState === 'verified') {
    return { expression: 'success', gesture: 'nod', durationMs: 1_800 };
  }
  if (toolState === 'failed' || toolState === 'partial') {
    return { expression: 'concerned', gesture: 'shake', durationMs: 2_400 };
  }
  if (toolState === 'cancelled') {
    // Cancelled actions never trigger a celebratory success reaction.
    return { expression: 'concerned', durationMs: 1_800 };
  }
  if (toolState === 'waiting_approval' || toolState === 'needs_user_choice') {
    return { expression: 'concerned', gesture: 'tilt', durationMs: 2_000 };
  }
  return null;
}
