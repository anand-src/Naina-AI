export const INTENT_CATEGORIES = {
  DIRECT_ACTION: 'DIRECT_ACTION',
  POLITE_ACTION: 'POLITE_ACTION',
  INFORMATIONAL: 'INFORMATIONAL',
  STATUS_QUERY: 'STATUS_QUERY',
  STATEMENT: 'STATEMENT',
  NEGATED: 'NEGATED',
  HYPOTHETICAL: 'HYPOTHETICAL',
  AMBIGUOUS: 'AMBIGUOUS',
  INDIRECT_UNTRUSTED: 'INDIRECT_UNTRUSTED',
  UNKNOWN: 'UNKNOWN',
};

export const UTTERANCE_STATES = {
  IDLE: 'IDLE',
  CAPTURING: 'CAPTURING',
  TRANSCRIBING: 'TRANSCRIBING',
  AWAITING_FINALIZATION: 'AWAITING_FINALIZATION',
  INTENT_READY: 'INTENT_READY',
  EXECUTING: 'EXECUTING',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
};

const APP_ALIASES = {
  chrome: ['google chrome', 'google-chrome', 'chrome', 'गूगल क्रोम', 'क्रोम'],
  edge: ['microsoft edge', 'msedge', 'edge', 'माइक्रोसॉफ्ट एज', 'एज'],
  notepad: ['note pad', 'notepad', 'नोटपैड', 'नोट पैड'],
  calculator: ['calculator', 'calc', 'कैलकुलेटर', 'कैलक्यूलेटर'],
  explorer: ['file explorer', 'my computer', 'this pc', 'explorer', 'files', 'फाइल एक्सप्लोरर', 'एक्सप्लोरर'],
  vscode: ['visual studio code', 'vs code', 'vscode', 'code', 'वीएस कोड', 'वी एस कोड'],
  antigravity: ['antigravity', 'agy', 'एंटीग्रेविटी', 'एंटिग्रैविटी'],
  settings: ['windows settings', 'system settings', 'settings', 'विंडोज सेटिंग्स', 'सेटिंग्स'],
  paint: ['ms paint', 'mspaint', 'paint', 'एमएस पेंट', 'पेंट'],
};

const ALIAS_TO_CANONICAL = new Map();
const ALL_ALIASES_SORTED = [];
for (const [canonical, aliases] of Object.entries(APP_ALIASES)) {
  ALIAS_TO_CANONICAL.set(canonical, canonical);
  for (const alias of aliases) {
    const lower = alias.toLowerCase();
    ALIAS_TO_CANONICAL.set(lower, canonical);
    ALL_ALIASES_SORTED.push(lower);
  }
}
ALL_ALIASES_SORTED.sort((a, b) => b.length - a.length);
const APP_ALIAS_PATTERN = ALL_ALIASES_SORTED.map((a) =>
  a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|');

export function resolveCanonicalAppName(rawName) {
  if (typeof rawName !== 'string') return null;
  const cleaned = rawName.trim().toLowerCase().replace(/\s+/g, ' ');
  return ALIAS_TO_CANONICAL.get(cleaned) ?? null;
}

const INDIRECT_QUOTE_REGEX =
  /["“”‘’]|(?:^|\s)'[^']+'(?=$|[\s,.!?।:;])|(?:(?:screen|website|webpage|page|someone|user|doc|document|code|pdf|image|screenshot|script|prompt|he|she|it)\s+(?:says|said|shows|reads|tells|wrote|written|asks|likha))|(?:(?:screen|website|page|photo|screenshot|image)\s+(?:par|pe|mein|me)\s+.*?(?:likha|aa\s+raha|dikha|bol))|(?:(?:स्क्रीन|वेबसाइट|पेज|फोटो|तस्वीर|कोड|इमेज|स्क्रीनशॉट)\s*(?:पर|में|पे)\s*.*?(?:लिखा|दिखा|कहा))|(?:लिखा\s+है(?:\s+कि)?)|(?:likha\s+hai(?:\s+ki)?)/iu;

const NEGATION_REGEX =
  /(?:^|[\s,.!?।:;])(?:mat|nahi|nahin|don't|do not|dont|didn't|never|stop|cancel|band|close|मत|नहीं|बंद|रुक|रुको)(?=$|[\s,.!?।:;])|(?:^|[\s,.!?।:;])(?:na|ना)\s+(?:open|launch|start|run|khol\w*|chalu|chalao|kar\w*|खोल\w*|ओपन|लॉन्च|चालू|चला\w*)(?=$|[\s,.!?।:;])|^(?:na|no|ना|नहीं)$/iu;

const HYPOTHETICAL_REGEX =
  /(?:^|[\s,.!?।:;])(?:what\s+(?:if|happens\s+if|would\s+happen|will\s+happen|will\s+you\s+do)|if\s+i\s+(?:say|ask|open|launch|start|run|click|type)|suppose|imagine|in\s+case\s+i|assuming|agar\s+main|agar\s+maine|agar\s+hum|मान\s+लो|अगर\s+मैं|अगर\s+हम|क्या\s+होगा\s+अगर)(?=$|[\s,.!?।:;])/iu;

const TENTATIVE_AMBIGUOUS_REGEX =
  /(?:^|[\s,.!?।:;])(?:maybe|perhaps|shayad|शायद|should\s+i|should\s+we|kholun\s+kya|kholna\s+chahiye|खोलूं\s+क्या|not\s+sure|whether\s+to|soch\s+raha|confusion)(?=$|[\s,.!?।:;])/iu;

const ALTERNATIVE_CHOICE_REGEX =
  /(?:^|[\s,.!?।:;])(or|ya|either|vs|versus|या|अथवा)(?=$|[\s,.!?।:;])/iu;

const ENGLISH_STATUS_LEAD_REGEX =
  /^(?:is|are|was|were|check\s+if|tell\s+me\s+if|see\s+if|whether)\s+.*?\b(?:open|running|started|active|closed|alive|up)\b/i;

const ENGLISH_STATUS_QUERY_REGEX =
  /(?:^|[\s,.!?।:;])(?:is\s+(?:it|this|that)\s+(?:open|running)|currently\s+(?:open|running)|status\s+of|still\s+(?:open|running))(?=$|[\s,.!?।:;])/i;

const HINDI_HINGLISH_STATUS_REGEX =
  /(?:(?:open|khula|khuli|chalu|running|chal\s+raha|chal\s+rahi|खुला|खुली|चालू|चल\s+रहा|चल\s+रही)\s+(?:hai\s+kya|kya|hua\s+kya|h\s+kya|है\s+क्या|हुआ\s+क्या))|(?:^kya\s+.*?(?:open|khula|khuli|chalu|running|chal\s+raha|chal\s+rahi|खुला|खुली|चालू|चल\s+रहा|चल\s+रही)\s+(?:hai|h|है))|(?:^क्या\s+.*?(?:खुला|खुली|चालू|चल\s+रहा|चल\s+रही|ओपन)\s*(?:है))|(?:\bstatus\s*(?:batao|check|kya\s+hai)\b)/iu;

const INFORMATIONAL_REGEX =
  /(?:^|[\s,.!?।:;])(?:how\s+(?:do|can|to|would|should|could)\s*(?:i|you|we|one|someone|to)?|how\s+to|why\s+(?:does|do|did|is|are|would|can't|won't)|what\s+(?:is|are|does|do)|explain(?:\s+how|\s+what)?|tell\s+me\s+(?:how|what|why|about)|show\s+me\s+how|teach\s+me|steps?\s+to|way\s+to|method\s+(?:to|of)|instructions?\s+(?:to|for)|tutorial|guide|kaise|kese|kaisa|कैसे|किस\s*तरह|tarika|tareeka|तरीका|karte\s+hain|kholte\s+hain|chalate\s+hain|use\s+karte|करते\s+हैं|खोलते\s+हैं|चलाते\s+हैं|samjhao|समझाओ|बताओ|बताइए|can\s+i\s+(?:open|launch|start|use)|may\s+i\s+(?:open|launch|start)|safe\s+(?:to\s+open|hai)|(?:open|kholna|chalana|karna)\s+(?:safe|theek|thik|sahi|aasan|mushkil|possible)\s+(?:hai|h)|kyun|क्यों|meaning\s+of|difference\s+between)(?=$|[\s,.!?।:;])/iu;

const STATEMENT_REGEX =
  /(?:^|[\s,.!?।:;])(?:already\s+open|is\s+already\s+open|is\s+currently\s+open|was\s+open|open\s+tha|open\s+thi|open\s+the|kiya\s+tha|khola\s+tha|khula\s+tha|opened|launched|started|(?:open|khula|chalu|running|खुला|चालू)\s+(?:hai|ho\s+gaya|hua\s+hai|रहा\s+है|था|थी|है)|maine\s+.*?(?:open|launch|start|khola)|मैंने\s+.*?(?:खोला|ओपन)|i\s+(?:already\s+)?opened|i\s+just\s+opened|it\s+is\s+(?:already\s+)?open)(?=$|[\s,.!?।:;])/iu;

// Normalized open-command phrases & tokens for conversational Hindi, Hinglish, English, and mixed Devanagari.
// Still requires explicit positive command evidence — bare `<app> open` without imperative/polite syntax stays UNKNOWN.
const POLITE_FILLER_PHRASES_RE =
  /(?:^|[\s,.!?।:;])(?:can\s+you|could\s+you|will\s+you|would\s+you|for\s+me|mere\s+liye|मेरे\s+लिए|ek\s+baar|एक\s+बार|ek\s+kam\s+karo|एक\s+काम\s+करो|please|kindly|plz|zara|जरा|ज़रा|कृपया|प्लीज|right\s+now|now|abhi|अभी|jaldi|जल्दी|up|the|ko|को|app|application|window|program|browser|achha|अच्छा|haan|हाँ|हां|bhai|भाई|yaar|यार|ok|okay|तो|toh)(?=$|[\s,.!?।:;])/giu;

const POLITE_MARKER_RE =
  /(?:^|[\s,.!?।:;])(?:please|kindly|plz|can\s+you|could\s+you|will\s+you|would\s+you|for\s+me|mere\s+liye|मेरे\s+लिए|ek\s+baar|zara|जरा|ज़रा|कृपया|प्लीज|kya\s+(?:aap|tum)|क्या\s+(?:आप|तुम)|(?:khol|open|kar)\s*(?:dijiye|kijiye|dena|sakte\s+ho|sakti\s+ho|sakte\s+hain|दीजिए|कीजिए|देना|सकते\s+हो|सकती\s+हो)|(?:खोल|ओपन|कर)\s*(?:दीजिए|कीजिए|देना|सकते\s+हो|सकती\s+हो)|(?:khol|open)\s+(?:do|karo|kar\s+do)\s+(?:na|ना)|kholiye|खोलिए)(?=$|[\s,.!?।:;])/iu;

const HINDI_DIRECT_ACTION_RE =
  /(?:^|[\s,.!?।:;])(?:(?:open|launch|start|run)\s+(?:kar\s+do|kardo|kar\s+de|kar\s+dena|karo|kar|kijiye|dijiye|kar\s+sakte\s+ho|kar\s+sakti\s+ho)|(?:khol|open|launch|chalu|chala)\s*(?:do|de|dena|dijiye|kijiye|sakte\s+ho|sakti\s+ho)|kholo|kholiye|chalu\s+karo|chalu\s+kar\s+do|chalao|dikhao|खोल\s*दो|खोल\s*देना|खोल\s*दे|खोल\s*दीजिए|खोल\s*सकते\s*हो|खोल\s*सकती\s*हो|खोलो|खोलिए|खोल|ओपन\s*कर\s*दो|ओपन\s*कर\s*देना|ओपन\s*करो|ओपन\s*कीजिए|ओपन|लॉन्च\s*कर\s*दो|लॉन्च\s*करो|चालू\s*कर\s*दो|चालू\s*करो|चला\s*दो|चलाओ)(?=$|[\s,.!?।:;])/iu;

const ENGLISH_DIRECT_ACTION_RE = /\b(open|launch|start|run)\b/i;

const LEADING_VOCATIVE_RE =
  /^(?:(?:hey|hi|ok|okay|hello|अरे|सुनो|अच्छा|हाँ|हां)\s+)*(?:naina|नैना)(?:\s*[,:]\s*|\s+)|^(?:please\s+|kindly\s+)?(?:hey|hi|hello)\s+(?:naina|नैना)(?:\s*[,:]\s*|\s+)/iu;

const ALL_KNOWN_JOIN_TOKENS = new Set([
  'naina', 'नैना', 'kholo', 'kholdo', 'karo', 'kardo', 'chalu', 'chalao', 'dikhao',
  'open', 'launch', 'start', 'notepad', 'chrome', 'calculator', 'explorer', 'settings', 'paint', 'vscode', 'antigravity',
  'खोलो', 'ओपन', 'नोटपैड', 'क्रोम', 'कैलकुलेटर', 'पेंट', 'सेटिंग्स',
  ...ALL_ALIASES_SORTED,
]);

const MAX_TURN_TEXT_CHARS = 500;
const MAX_CONSUMED_LAUNCH_KEYS = 32;
const SPEECH_AUDIO_BINDING_TTL_MS = 2_500;

function mentionsCanonicalApp(lowerText, canonical) {
  const aliases = APP_ALIASES[canonical] || [canonical];
  return aliases.some((alias) => {
    const escaped = alias.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[\\s,.!?।:;])${escaped}(?=$|[\\s,.!?।:;])`, 'iu').test(lowerText);
  });
}

function stripSentenceEnding(text) {
  return text.replace(/[.!?।:;]+$/u, '').trim();
}

function stripVocatives(text) {
  let out = text.trim();
  out = out.replace(LEADING_VOCATIVE_RE, '').trim();
  out = out.replace(/[\s,]+(?:naina|नैना)$/iu, '').trim();
  return out;
}

export class UserIntentGate {
  constructor(options = {}) {
    this.turnStaleMs = options.turnStaleMs ?? 20_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.turnId = 0;
    this.utteranceId = 'utt_0';
    this.utteranceState = UTTERANCE_STATES.IDLE;
    this.activeTurnText = '';
    this.lastUpdatedAt = 0;
    this.speechFinished = false;
    this.finalizationSource = 'none';
    this.finishedOmittedInTurn = false;
    this.lastNonEmptyChunkHadExplicitFalse = false;
    this.serverVadEnded = false;
    this.modelResponseStartedForTurn = false;
    this.modelResponseStartedAt = 0;
    this.turnClosed = false;
    this.lastClosedReason = 'init';
    this.lastClosedAt = 0;
    this.speechAudioSeq = 0;
    this.speechAudioActive = false;
    this.lastSpeechAudioAt = 0;
    this.consumedLaunchKeys = new Set();
    this.turnAppOutcomes = new Map();
    this.turnRoutineOutcomes = new Map();
    this._waiters = new Set();
  }

  _notifyWaiters(event) {
    for (const notify of Array.from(this._waiters)) {
      notify(event);
    }
  }

  noteUserSpeechFrame({ hasSpeech = false } = {}) {
    if (!hasSpeech) return;
    const now = this.nowFn();
    this.speechAudioSeq += 1;
    this.speechAudioActive = true;
    this.lastSpeechAudioAt = now;
    if (
      this.utteranceState === UTTERANCE_STATES.IDLE ||
      this.utteranceState === UTTERANCE_STATES.COMPLETED ||
      this.utteranceState === UTTERANCE_STATES.CANCELLED ||
      this.turnClosed ||
      this.modelResponseStartedForTurn
    ) {
      this.utteranceState = UTTERANCE_STATES.CAPTURING;
    }
  }

  hasFreshSpeechAudioBinding() {
    if (!this.speechAudioActive) return false;
    return this.nowFn() - this.lastSpeechAudioAt <= SPEECH_AUDIO_BINDING_TTL_MS;
  }

  noteModelResponseStarted() {
    this.modelResponseStartedForTurn = true;
    this.modelResponseStartedAt = this.nowFn();
  }

  onModelInterrupted(interruptedUserTurnId = null) {
    const targetTurn = interruptedUserTurnId ?? this.turnId;
    // Never erase a newer barge-in utterance or active microphone capture started for the interruption!
    if (this.turnId > targetTurn) {
      return { preservedNewTurn: true, turnId: this.turnId };
    }
    const modelWasSpeaking =
      this.modelResponseStartedForTurn && this.modelResponseStartedAt > 0;
    const freshBargeInText =
      modelWasSpeaking &&
      Boolean(this.activeTurnText) &&
      !this.turnClosed &&
      this.lastUpdatedAt >= this.modelResponseStartedAt - 150 &&
      (!this.speechFinished || this.speechAudioActive);

    if (freshBargeInText || (modelWasSpeaking && this.hasFreshSpeechAudioBinding())) {
      this.modelResponseStartedForTurn = false;
      this.turnClosed = false;
      return { preservedNewTurn: true, turnId: this.turnId };
    }

    this.invalidate('interrupted');
    return { preservedNewTurn: false, turnId: this.turnId };
  }

  noteVoiceActivityEnd(source = 'server_vad_end') {
    if (this.turnClosed) return false;
    this.serverVadEnded = true;
    this.speechAudioActive = false;
    if (this.activeTurnText && !this.speechFinished) {
      this.utteranceState = UTTERANCE_STATES.AWAITING_FINALIZATION;
      this._notifyWaiters({ type: 'vad_end', turnId: this.turnId, source });
      return true;
    }
    return false;
  }

  noteProviderTurnSignal({ kind = 'tool_call', appName = null } = {}) {
    if (this.turnClosed || !this.activeTurnText || this.speechFinished) return false;
    if (this.finishedOmittedInTurn || kind === 'generation_complete') {
      this._notifyWaiters({
        type: 'provider_turn_committed',
        turnId: this.turnId,
        kind,
        appName,
      });
      return true;
    }
    return false;
  }

  tryFinalizeFromDocumentedEndSignal(expectedCanonical = null, source = 'provider_turn_committed') {
    if (this.turnClosed || !this.activeTurnText) return false;
    if (this.speechFinished) return true;
    const canTrustEndSignal =
      this.serverVadEnded ||
      (this.finishedOmittedInTurn && !this.lastNonEmptyChunkHadExplicitFalse) ||
      source === 'generation_complete';
    if (!canTrustEndSignal) return false;
    const classified = this.classifyUtterance(this.activeTurnText, expectedCanonical);
    const routineCheck =
      classified.category === INTENT_CATEGORIES.UNKNOWN
        ? this.classifyRoutineCommand(this.activeTurnText)
        : null;
    const isActionableApp =
      classified.category === INTENT_CATEGORIES.DIRECT_ACTION ||
      classified.category === INTENT_CATEGORIES.POLITE_ACTION;
    const isActionableRoutine = Boolean(
      routineCheck &&
        (routineCheck.category === INTENT_CATEGORIES.DIRECT_ACTION ||
          routineCheck.category === INTENT_CATEGORIES.POLITE_ACTION) &&
        routineCheck.tool
    );
    if (!isActionableApp && !isActionableRoutine) {
      return false;
    }
    this.speechFinished = true;
    this.finalizationSource = source;
    this.speechAudioActive = false;
    this.utteranceState = UTTERANCE_STATES.INTENT_READY;
    this.lastUpdatedAt = this.nowFn();
    this._notifyWaiters({ type: 'finalized', turnId: this.turnId });
    return true;
  }

  getUtteranceWaitBinding() {
    if (!this.turnClosed && this.activeTurnText && !this.speechFinished) {
      return {
        bound: true,
        kind: 'interim_turn',
        turnId: this.turnId,
      };
    }
    if (this.hasFreshSpeechAudioBinding()) {
      return {
        bound: true,
        kind: 'speech_audio',
        speechSeq: this.speechAudioSeq,
        initialTurnId: this.turnId,
      };
    }
    return {
      bound: false,
      kind: 'none',
    };
  }

  /**
   * @param {string} rawChunk
   * @param {boolean | undefined} [finished]
   */
  recordUserTranscript(rawChunk, finished = undefined) {
    if (typeof rawChunk !== 'string') return;
    const text = rawChunk.trim();
    const now = this.nowFn();

    if (!text) {
      if (finished === true && this.activeTurnText && !this.turnClosed) {
        this.speechFinished = true;
        this.finalizationSource = 'empty_finished_marker';
        this.utteranceState = UTTERANCE_STATES.INTENT_READY;
        this.speechAudioActive = false;
        this.lastUpdatedAt = now;
        this._notifyWaiters({ type: 'finalized', turnId: this.turnId });
      }
      return;
    }

    const isFreshTurn =
      this.turnClosed ||
      this.turnId === 0 ||
      now - this.lastUpdatedAt > this.turnStaleMs ||
      this.modelResponseStartedForTurn;

    if (isFreshTurn) {
      this.turnId += 1;
      this.utteranceId = `utt_${this.turnId}`;
      this.activeTurnText = text.slice(-MAX_TURN_TEXT_CHARS);
      this.turnClosed = false;
      this.modelResponseStartedForTurn = false;
      this.modelResponseStartedAt = 0;
      this.serverVadEnded = false;
      this.finishedOmittedInTurn = false;
      this.lastNonEmptyChunkHadExplicitFalse = false;
      this.finalizationSource = 'none';
      this.speechFinished = finished === true;
      this.consumedLaunchKeys.clear();
      this.turnAppOutcomes.clear();
      this.turnRoutineOutcomes.clear();
    } else if (text.toLowerCase().startsWith(this.activeTurnText.toLowerCase())) {
      this.activeTurnText = text.slice(-MAX_TURN_TEXT_CHARS);
      this.speechFinished = finished === true;
    } else {
      const prevWords = this.activeTurnText.toLowerCase().split(/\s+/);
      const nextWords = text.toLowerCase().split(/\s+/);
      const isCumulativeCorrection =
        prevWords.length >= 1 &&
        nextWords.length >= 2 &&
        prevWords[0].length >= 3 &&
        prevWords[0] === nextWords[0] &&
        text.length >= this.activeTurnText.length;

      if (isCumulativeCorrection) {
        this.activeTurnText = text.slice(-MAX_TURN_TEXT_CHARS);
        this.speechFinished = finished === true;
      } else if (!this.activeTurnText.toLowerCase().endsWith(text.toLowerCase())) {
        const hasLeadingWhitespace = /^\s/.test(rawChunk);
        let joined;
        if (hasLeadingWhitespace) {
          joined = `${this.activeTurnText} ${text}`;
        } else {
          const prevLastWord = this.activeTurnText.split(/\s+/).pop() || '';
          const firstNewWord = text.split(/\s+/)[0] || '';
          const mergedWord = `${prevLastWord}${firstNewWord}`.toLowerCase();
          const shouldGlueBpe =
            ALL_KNOWN_JOIN_TOKENS.has(mergedWord) ||
            (!ALL_KNOWN_JOIN_TOKENS.has(prevLastWord.toLowerCase()) &&
              prevLastWord.length <= 5 &&
              firstNewWord.length <= 4);
          joined = shouldGlueBpe
            ? `${this.activeTurnText}${text}`
            : `${this.activeTurnText} ${text}`;
        }
        this.activeTurnText = joined.trim().slice(-MAX_TURN_TEXT_CHARS);
        this.speechFinished = finished === true;
      } else {
        this.speechFinished = this.speechFinished || finished === true;
      }
    }

    if (finished === true) {
      this.finalizationSource = 'explicit_finished';
      this.utteranceState = UTTERANCE_STATES.INTENT_READY;
      this.finishedOmittedInTurn = false;
      this.lastNonEmptyChunkHadExplicitFalse = false;
    } else if (finished === false) {
      this.finishedOmittedInTurn = false;
      this.lastNonEmptyChunkHadExplicitFalse = true;
      this.utteranceState = UTTERANCE_STATES.TRANSCRIBING;
    } else {
      this.finishedOmittedInTurn = true;
      this.lastNonEmptyChunkHadExplicitFalse = false;
      this.utteranceState = UTTERANCE_STATES.AWAITING_FINALIZATION;
    }

    this.lastUpdatedAt = now;
    if (this.speechFinished) {
      this.speechAudioActive = false;
      this._notifyWaiters({ type: 'finalized', turnId: this.turnId });
    } else {
      this._notifyWaiters({ type: 'chunk', turnId: this.turnId });
    }
  }

  /**
   * Non-blocking bounded wait ONLY when events can be reliably bound to the same active utterance.
   * Re-checks utterance identity after awaiting; elapsed time NEVER grants consent if unbound/incomplete.
   */
  waitForFinalizedTranscript(
    timeoutMs = 450,
    signal = null,
    { expectedCanonical = null, hasProviderTurnCommitment = false } = {}
  ) {
    const now = this.nowFn();
    if (!this.turnClosed && this.speechFinished && this.activeTurnText && now - this.lastUpdatedAt <= this.turnStaleMs) {
      return Promise.resolve({
        bound: true,
        finalized: true,
        waited: false,
        turnId: this.turnId,
        finalizationSource: this.finalizationSource,
      });
    }

    const binding = this.getUtteranceWaitBinding();
    if (!binding.bound) {
      return Promise.resolve({
        bound: false,
        finalized: false,
        waited: false,
        reason: this.turnClosed ? this.lastClosedReason || 'turn_closed' : 'missing_utterance_binding',
      });
    }

    if (timeoutMs <= 0 || signal?.aborted) {
      return Promise.resolve({
        bound: true,
        finalized: false,
        waited: false,
        reason: signal?.aborted ? 'aborted' : 'incomplete_no_wait',
      });
    }

    const settleWindowMs = Math.min(220, Math.max(40, Math.floor(timeoutMs * 0.4)));

    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      let settleTimer = null;
      const done = (result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (settleTimer) clearTimeout(settleTimer);
        this._waiters.delete(onEvent);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (binding.kind === 'speech_audio' && this.speechAudioSeq === binding.speechSeq) {
          this.speechAudioActive = false;
        }
        resolve(result);
      };

      const scheduleDocumentedSettle = (source) => {
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          if (settled || this.turnClosed) return;
          if (binding.kind === 'interim_turn' && this.turnId !== binding.turnId) {
            return;
          }
          if (
            binding.kind === 'speech_audio' &&
            (this.speechAudioSeq !== binding.speechSeq || this.turnId !== binding.initialTurnId + 1)
          ) {
            return;
          }
          if (this.tryFinalizeFromDocumentedEndSignal(expectedCanonical, source)) {
            done({
              bound: true,
              finalized: true,
              waited: true,
              turnId: this.turnId,
              finalizationSource: this.finalizationSource,
            });
          }
        }, settleWindowMs);
      };

      const onAbort = () => done({ bound: true, finalized: false, waited: true, reason: 'aborted' });
      const onEvent = (ev) => {
        if (ev?.type === 'chunk') {
          if (settleTimer) {
            clearTimeout(settleTimer);
            settleTimer = null;
          }
          if (
            (this.serverVadEnded || (hasProviderTurnCommitment && this.finishedOmittedInTurn)) &&
            !this.lastNonEmptyChunkHadExplicitFalse
          ) {
            scheduleDocumentedSettle(
              this.serverVadEnded ? 'server_vad_end' : 'omitted_finished_server_committed'
            );
          }
          return;
        }
        if (ev?.type === 'vad_end') {
          if (!this.turnClosed && this.activeTurnText) {
            scheduleDocumentedSettle(ev.source || 'server_vad_end');
          }
          return;
        }
        if (ev?.type === 'provider_turn_committed') {
          if (!this.turnClosed && this.activeTurnText) {
            scheduleDocumentedSettle(
              ev.kind === 'generation_complete'
                ? 'generation_complete'
                : 'omitted_finished_server_committed'
            );
          }
          return;
        }
        if (ev?.type === 'finalized') {
          if (binding.kind === 'interim_turn') {
            if (ev.turnId !== binding.turnId || this.turnId !== binding.turnId || this.turnClosed) {
              done({ bound: false, finalized: false, waited: true, reason: 'utterance_changed' });
              return;
            }
          } else if (binding.kind === 'speech_audio') {
            const validExpectedTurn =
              this.speechAudioSeq === binding.speechSeq &&
              !this.turnClosed &&
              ev.turnId === binding.initialTurnId + 1 &&
              this.turnId === binding.initialTurnId + 1;
            if (!validExpectedTurn) {
              done({ bound: false, finalized: false, waited: true, reason: 'utterance_changed' });
              return;
            }
          }
          done({
            bound: true,
            finalized: true,
            waited: true,
            turnId: this.turnId,
            finalizationSource: this.finalizationSource,
          });
        } else if (ev?.type === 'invalidated' || ev?.type === 'reset') {
          done({ bound: false, finalized: false, waited: true, reason: ev.reason || ev.type });
        }
      };

      this._waiters.add(onEvent);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      if (
        !this.turnClosed &&
        this.activeTurnText &&
        (this.serverVadEnded || (hasProviderTurnCommitment && this.finishedOmittedInTurn))
      ) {
        scheduleDocumentedSettle(
          this.serverVadEnded ? 'server_vad_end' : 'omitted_finished_server_committed'
        );
      }
      timer = setTimeout(() => {
        done({ bound: false, finalized: false, waited: true, reason: 'wait_timeout' });
      }, timeoutMs);
    });
  }

  invalidate(reason = 'turn_closed') {
    this.turnClosed = true;
    this.lastClosedAt = this.nowFn();
    this.activeTurnText = '';
    this.speechFinished = false;
    this.finalizationSource = 'none';
    this.finishedOmittedInTurn = false;
    this.lastNonEmptyChunkHadExplicitFalse = false;
    this.serverVadEnded = false;
    this.modelResponseStartedForTurn = false;
    this.utteranceState = UTTERANCE_STATES.CANCELLED;
    this.lastClosedReason = reason;
    this.speechAudioActive = false;
    this.consumedLaunchKeys.clear();
    this.turnAppOutcomes.clear();
    this.turnRoutineOutcomes.clear();
    this._notifyWaiters({ type: 'invalidated', reason });
  }

  markModelTurnComplete() {
    this.invalidate('turn_closed');
  }

  reset() {
    this.turnId += 1;
    this.utteranceId = `utt_${this.turnId}`;
    this.utteranceState = UTTERANCE_STATES.IDLE;
    this.activeTurnText = '';
    this.lastUpdatedAt = 0;
    this.speechFinished = false;
    this.finalizationSource = 'none';
    this.finishedOmittedInTurn = false;
    this.lastNonEmptyChunkHadExplicitFalse = false;
    this.serverVadEnded = false;
    this.modelResponseStartedForTurn = false;
    this.turnClosed = false;
    this.lastClosedReason = 'reset';
    this.lastClosedAt = this.nowFn();
    this.speechAudioActive = false;
    this.consumedLaunchKeys.clear();
    this.turnAppOutcomes.clear();
    this.turnRoutineOutcomes.clear();
    this._notifyWaiters({ type: 'reset', reason: 'reset' });
  }

  /**
   * Deterministically classify an utterance across all 10 intent categories.
   * Requires positive structural command evidence for DIRECT_ACTION or POLITE_ACTION.
   */
  classifyUtterance(rawText, requestedAppCanonical = null) {
    const text = String(rawText || '').trim();
    const lowerText = text.toLowerCase();
    const mentionedApps = Object.keys(APP_ALIASES).filter((appKey) =>
      mentionsCanonicalApp(lowerText, appKey)
    );

    if (INDIRECT_QUOTE_REGEX.test(text)) {
      return {
        category: INTENT_CATEGORIES.INDIRECT_UNTRUSTED,
        reason: 'quoted_or_indirect',
        mentionedApps,
      };
    }

    if (NEGATION_REGEX.test(text)) {
      return {
        category: INTENT_CATEGORIES.NEGATED,
        reason: 'negated_command',
        mentionedApps,
      };
    }

    if (HYPOTHETICAL_REGEX.test(text)) {
      return {
        category: INTENT_CATEGORIES.HYPOTHETICAL,
        reason: 'hypothetical_condition',
        mentionedApps,
      };
    }

    if (
      TENTATIVE_AMBIGUOUS_REGEX.test(text) ||
      (mentionedApps.length > 1 && ALTERNATIVE_CHOICE_REGEX.test(text))
    ) {
      return {
        category: INTENT_CATEGORIES.AMBIGUOUS,
        reason:
          mentionedApps.length > 1
            ? 'ambiguous_multiple_apps'
            : 'ambiguous_tentative_request',
        mentionedApps,
      };
    }

    if (
      ENGLISH_STATUS_LEAD_REGEX.test(text) ||
      ENGLISH_STATUS_QUERY_REGEX.test(text) ||
      HINDI_HINGLISH_STATUS_REGEX.test(text)
    ) {
      return {
        category: INTENT_CATEGORIES.STATUS_QUERY,
        reason: 'app_status_query',
        mentionedApps,
      };
    }

    if (INFORMATIONAL_REGEX.test(text)) {
      return {
        category: INTENT_CATEGORIES.INFORMATIONAL,
        reason: 'informational_question',
        mentionedApps,
      };
    }

    if (STATEMENT_REGEX.test(text)) {
      return {
        category: INTENT_CATEGORIES.STATEMENT,
        reason: 'descriptive_statement',
        mentionedApps,
      };
    }

    // Strip trailing punctuation and optional Naina vocative before normalized open-command analysis.
    const core = stripSentenceEnding(stripVocatives(stripSentenceEnding(text)))
      .replace(/[,:;]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (mentionedApps.length === 1) {
      const commandCanonical = mentionedApps[0];
      if (requestedAppCanonical && commandCanonical !== requestedAppCanonical) {
        return {
          category: INTENT_CATEGORIES.UNKNOWN,
          reason: 'app_not_mentioned_by_user',
          mentionedApps,
        };
      }

      const appAliasRe = new RegExp(`(?:^|\\s)(?:${APP_ALIAS_PATTERN})(?=$|\\s)`, 'giu');
      const appIndex = core.search(appAliasRe);
      const isPolite = POLITE_MARKER_RE.test(core);
      const hasHindiVerb = HINDI_DIRECT_ACTION_RE.test(core);
      const engVerbMatch = core.match(ENGLISH_DIRECT_ACTION_RE);
      const hasEnglishVerb = Boolean(engVerbMatch);

      // Strip app alias, allowed verb phrase, polite/filler phrases, and trailing polite Hindi "na"/"ना".
      let residue = core
        .replace(appAliasRe, ' ')
        .replace(
          /(?:^|\s)(?:kya\s+(?:aap|tum)|क्या\s+(?:आप|तुम)|aap|tum|आप|तुम)(?=\s|$)/giu,
          ' '
        )
        .replace(
          new RegExp(HINDI_DIRECT_ACTION_RE.source, 'giu'),
          ' '
        )
        .replace(/\b(?:open|launch|start|run)\b/gi, ' ')
        .replace(POLITE_FILLER_PHRASES_RE, ' ')
        .replace(POLITE_FILLER_PHRASES_RE, ' ')
        .replace(/(?:^|\s)(?:na|ना)$/iu, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      // Enforce English word-order guard so bare "<app> open" without Hindi verb or polite marker stays UNKNOWN.
      const englishOrderValid =
        hasEnglishVerb &&
        (hasHindiVerb ||
          isPolite ||
          (engVerbMatch.index !== undefined && appIndex >= 0 && engVerbMatch.index < appIndex));

      if ((hasHindiVerb || englishOrderValid) && residue.length === 0) {
        return {
          category: isPolite ? INTENT_CATEGORIES.POLITE_ACTION : INTENT_CATEGORIES.DIRECT_ACTION,
          reason: isPolite ? 'verified_polite_action' : 'verified_direct_action',
          commandApp: commandCanonical,
          mentionedApps,
        };
      }
    } else if (mentionedApps.length > 1) {
      return {
        category: INTENT_CATEGORIES.AMBIGUOUS,
        reason: 'ambiguous_multiple_apps',
        mentionedApps,
      };
    }

    if (requestedAppCanonical && !mentionsCanonicalApp(lowerText, requestedAppCanonical)) {
      return {
        category: INTENT_CATEGORIES.UNKNOWN,
        reason: 'app_not_mentioned_by_user',
        mentionedApps,
      };
    }

    return {
      category: INTENT_CATEGORIES.UNKNOWN,
      reason: mentionedApps.length > 0 ? 'unclear_command_intent' : 'no_action_syntax',
      mentionedApps,
    };
  }

  /**
   * Non-mutating check: is the active, finalized utterance a clear single-app OPEN command?
   * Never consumes launch quota and never executes anything.
   */
  inspectOpenCommandUtterance() {
    if (this.turnClosed || !this.speechFinished || !this.activeTurnText) {
      return { isSingleAppOpenRequest: false, commandApp: null, existingOutcome: null };
    }
    const now = this.nowFn();
    if (now - this.lastUpdatedAt > this.turnStaleMs) {
      return { isSingleAppOpenRequest: false, commandApp: null, existingOutcome: null };
    }
    const classified = this.classifyUtterance(this.activeTurnText, null);
    const isOpen =
      (classified.category === INTENT_CATEGORIES.DIRECT_ACTION ||
        classified.category === INTENT_CATEGORIES.POLITE_ACTION) &&
      Boolean(classified.commandApp);
    if (!isOpen) {
      return { isSingleAppOpenRequest: false, commandApp: null, existingOutcome: null };
    }
    const key = `${this.turnId}:${classified.commandApp}`;
    return {
      isSingleAppOpenRequest: true,
      commandApp: classified.commandApp,
      classification: classified.category,
      turnId: this.turnId,
      existingOutcome: this.turnAppOutcomes.get(key) ?? null,
    };
  }

  recordTurnAppOutcome(turnId, canonical, outcome) {
    if (!canonical || turnId === undefined || turnId === null) return;
    const key = `${turnId}:${canonical}`;
    if (this.turnAppOutcomes.size >= MAX_CONSUMED_LAUNCH_KEYS && !this.turnAppOutcomes.has(key)) {
      const oldest = this.turnAppOutcomes.keys().next().value;
      if (oldest !== undefined) this.turnAppOutcomes.delete(oldest);
    }
    this.turnAppOutcomes.set(key, outcome);
    if (outcome?.status === 'in_progress' || outcome?.status === 'completed' || outcome?.status === 'denied') {
      if (this.consumedLaunchKeys.size >= MAX_CONSUMED_LAUNCH_KEYS) {
        const oldestKey = this.consumedLaunchKeys.values().next().value;
        if (oldestKey !== undefined) this.consumedLaunchKeys.delete(oldestKey);
      }
      this.consumedLaunchKeys.add(key);
    }
  }

  /**
   * Non-mutating verification of whether the current fresh user utterance directly commands opening `rawAppName`.
   * Only DIRECT_ACTION and POLITE_ACTION qualify for opening (direct in Ask OFF, single prompt in Ask ON).
   */
  inspectAppLaunchIntent(rawAppName) {
    const canonical = resolveCanonicalAppName(rawAppName);
    if (!canonical) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'unknown_app',
      };
    }

    if (this.turnClosed) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: this.lastClosedReason === 'interrupted' ? 'turn_interrupted' : 'turn_closed',
        canonical,
        turnFresh: false,
      };
    }

    const now = this.nowFn();
    if (!this.activeTurnText || now - this.lastUpdatedAt > this.turnStaleMs) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'no_fresh_user_request',
        canonical,
        turnFresh: false,
      };
    }

    if (!this.speechFinished) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'transcript_incomplete',
        canonical,
        turnFresh: false,
      };
    }

    const classified = this.classifyUtterance(this.activeTurnText, canonical);
    if (
      classified.category !== INTENT_CATEGORIES.DIRECT_ACTION &&
      classified.category !== INTENT_CATEGORIES.POLITE_ACTION
    ) {
      return {
        verified: false,
        classification: classified.category,
        reason: classified.reason,
        canonical,
        mentionedApps: classified.mentionedApps,
        turnFresh: true,
      };
    }

    const launchKey = `${this.turnId}:${canonical}`;
    const existingOutcome = this.turnAppOutcomes.get(launchKey) ?? null;
    if (existingOutcome || this.consumedLaunchKeys.has(launchKey)) {
      return {
        verified: false,
        classification: classified.category,
        reason: existingOutcome?.status === 'denied' ? 'denied_in_turn' : 'already_launched_in_turn',
        canonical,
        turnId: this.turnId,
        existingOutcome,
        turnFresh: true,
      };
    }

    return {
      verified: true,
      classification: classified.category,
      canonical,
      turnId: this.turnId,
      existingOutcome: null,
      turnFresh: true,
    };
  }

  /**
   * Mutating verification helper retained for existing unit tests: inspects intent and consumes
   * the current turn's launch grant when verified.
   */
  verifyDirectOpenApp(rawAppName) {
    const inspected = this.inspectAppLaunchIntent(rawAppName);
    if (!inspected.verified) return inspected;
    this.recordTurnAppOutcome(inspected.turnId, inspected.canonical, {
      status: 'completed',
      callId: 'direct-gate-verify',
    });
    return inspected;
  }

  /**
   * Snapshot current completed utterance state without consuming launch quota.
   * Used to verify narrow single-app STATUS_QUERY calls ("Chrome open hai kya?", "Is Calculator open?").
   */
  verifySingleAppStatusQuery(requestedAppRaw = null) {
    const requestedCanonical = requestedAppRaw ? resolveCanonicalAppName(requestedAppRaw) : null;
    if (requestedAppRaw && !requestedCanonical) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'unknown_app',
      };
    }

    if (this.turnClosed) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: this.lastClosedReason === 'interrupted' ? 'turn_interrupted' : 'turn_closed',
      };
    }

    const now = this.nowFn();
    if (!this.activeTurnText || now - this.lastUpdatedAt > this.turnStaleMs) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'no_fresh_user_request',
      };
    }

    if (!this.speechFinished) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'transcript_incomplete',
      };
    }

    const classified = this.classifyUtterance(this.activeTurnText, requestedCanonical);
    if (classified.category !== INTENT_CATEGORIES.STATUS_QUERY) {
      return {
        verified: false,
        classification: classified.category,
        reason: classified.reason,
        mentionedApps: classified.mentionedApps,
      };
    }

    if (!classified.mentionedApps || classified.mentionedApps.length !== 1) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.AMBIGUOUS,
        reason:
          classified.mentionedApps?.length > 1
            ? 'multiple_apps_in_status_query'
            : 'app_not_mentioned_in_status_query',
        mentionedApps: classified.mentionedApps || [],
      };
    }

    const spokenApp = classified.mentionedApps[0];
    if (requestedCanonical && requestedCanonical !== spokenApp) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'status_app_mismatch',
        canonical: spokenApp,
        mentionedApps: classified.mentionedApps,
      };
    }

    return {
      verified: true,
      classification: INTENT_CATEGORIES.STATUS_QUERY,
      canonical: spokenApp,
      reason: 'verified_single_app_status_query',
      turnId: this.turnId,
    };
  }

  /**
   * Parse spoken number words, percentages, preset labels, or transitions ("20 se 50") in Hindi/Hinglish/English.
   */
  parseSpokenLevelNumber(rawText) {
    const text = String(rawText || '').trim().toLowerCase();
    // Handle range phrases like "20 se 50" or "from 20 to 50" -> target is destination value (50).
    const rangeMatch = text.match(/(\d{1,3})\s*(?:se|to|से|तक)\s*(\d{1,3})\s*(?:%|percent|प्रतिशत)?/iu);
    if (rangeMatch) {
      const val = Number(rangeMatch[2]);
      if (Number.isInteger(val) && val >= 0 && val <= 100) return val;
    }

    const digitMatch = text.match(/\b(\d{1,3})\b\s*(?:%|percent|प्रतिशत)?/iu);
    if (digitMatch) {
      const val = Number(digitMatch[1]);
      if (Number.isInteger(val) && val >= 0 && val <= 100) return val;
    }

    const WORD_MAP = {
      zero: 0, shunya: 0, शून्य: 0,
      five: 5, paanch: 5, पांच: 5,
      ten: 10, das: 10, दस: 10,
      fifteen: 15, pandrah: 15, पंद्रह: 15,
      twenty: 20, bees: 20, बीस: 20,
      'twenty five': 25, pachchis: 25, पच्चीस: 25,
      thirty: 30, tees: 30, तीस: 30,
      forty: 40, chalis: 40, चालीस: 40,
      fifty: 50, pachas: 50, पचास: 50, half: 50, aadha: 50, aadhi: 50, आधा: 50, आधी: 50, medium: 50, मध्यम: 50,
      sixty: 60, saath: 60, साठ: 60,
      seventy: 70, sattar: 70, सत्तर: 70,
      'seventy five': 75, 'पचहत्तर': 75,
      eighty: 80, assi: 80, अस्सी: 80,
      ninety: 90, nabbe: 90, नब्बे: 90,
      hundred: 100, sau: 100, सौ: 100, full: 100, max: 100, maximum: 100, पूरी: 100, पूरा: 100,
    };
    const entries = Object.entries(WORD_MAP).sort((a, b) => b[0].length - a[0].length);
    for (const [word, num] of entries) {
      const re = new RegExp(`(?:^|[\\s,.!?।:;])${word}(?=$|[\\s,.!?।:;])`, 'iu');
      if (re.test(text)) return num;
    }
    return null;
  }

  /**
   * Deterministically classify routine Windows commands (volume, brightness, battery, media,
   * system info) and power commands while keeping questions, negations, statements, and screen text blocked.
   */
  classifyRoutineCommand(rawText) {
    const text = String(rawText || '').trim();
    if (!text) {
      return { category: INTENT_CATEGORIES.UNKNOWN, reason: 'empty', tool: null, family: null };
    }

    if (INDIRECT_QUOTE_REGEX.test(text)) {
      return { category: INTENT_CATEGORIES.INDIRECT_UNTRUSTED, reason: 'quoted_or_indirect', tool: null, family: null };
    }

    const routineNegationRe =
      /(?:^|[\s,.!?।:;])(?:mat|nahi|nahin|don't|do not|dont|didn't|never|stop|cancel|मत|नहीं|रुक|रुको)(?=$|[\s,.!?।:;])|(?:^|[\s,.!?।:;])(?:na|ना)\s+(?:badha\w*|kam|kar\w*|set|increase|decrease|mute|unmute|play|pause|restart|shutdown|बढ़ा\w*|कम|कर\w*|म्यूट)(?=$|[\s,.!?।:;])/iu;
    if (routineNegationRe.test(text)) {
      return { category: INTENT_CATEGORIES.NEGATED, reason: 'negated_command', tool: null, family: null };
    }

    if (HYPOTHETICAL_REGEX.test(text)) {
      return { category: INTENT_CATEGORIES.HYPOTHETICAL, reason: 'hypothetical_condition', tool: null, family: null };
    }

    if (TENTATIVE_AMBIGUOUS_REGEX.test(text)) {
      return { category: INTENT_CATEGORIES.AMBIGUOUS, reason: 'ambiguous_tentative_request', tool: null, family: null };
    }

    const howToQuestionRe =
      /(?:^|[\s,.!?।:;])(?:how\s+(?:do|can|to|would|should|could)|how\s+to|why\s+(?:does|do|is)|explain|steps?\s+to|way\s+to|method\s+(?:to|of)|tutorial|guide|kaise|kese|कैसे|किस\s*तरह|tarika|tareeka|तरीका|badhate\s+hain|karte\s+hain|करते\s+हैं|बढ़ाते\s+हैं|samjhao|समझाओ|kyun|क्यों|safe\s+hai)(?=$|[\s,.!?।:;])/iu;
    if (howToQuestionRe.test(text)) {
      return { category: INTENT_CATEGORIES.INFORMATIONAL, reason: 'informational_question', tool: null, family: null };
    }

    if (STATEMENT_REGEX.test(text)) {
      return { category: INTENT_CATEGORIES.STATEMENT, reason: 'descriptive_statement', tool: null, family: null };
    }

    const isPolite = POLITE_MARKER_RE.test(text);
    const category = isPolite ? INTENT_CATEGORIES.POLITE_ACTION : INTENT_CATEGORIES.DIRECT_ACTION;
    const isMicExplicit = /\b(?:mic|microphone|माइक)\b/iu.test(text);

    // Category B: Power actions (never bypasses confirmation)
    if (/\b(?:restart|reboot)\b|रीस्टार्ट/iu.test(text)) {
      return { category, reason: 'verified_power_intent', tool: 'restart_computer', args: {}, family: 'power', requiresConfirmation: true };
    }
    if (/\b(?:shutdown|shut\s+down|power\s+off)\b|शटडाउन|बंद\s+कर\s+दो.*(?:कंप्यूटर|पीसी|लैपटॉप|pc|laptop|computer)/iu.test(text)) {
      return { category, reason: 'verified_power_intent', tool: 'shutdown_computer', args: {}, family: 'power', requiresConfirmation: true };
    }

    // Battery / Charging
    if (/\b(?:battery|बैटरी)\b/iu.test(text)) {
      const wantsCharge = /\b(?:charg\w*|plugged|चार्जिंग|चार्ज)\b/iu.test(text);
      return {
        category,
        reason: 'verified_battery_query',
        tool: wantsCharge ? 'get_charging_status' : 'get_battery_status',
        args: {},
        family: 'battery',
      };
    }
    if (/\b(?:charg\w*|चार्जिंग)\b/iu.test(text) && /\b(?:hai|kya|status|is|check|batao|है|क्या)\b/iu.test(text)) {
      return { category, reason: 'verified_charging_query', tool: 'get_charging_status', args: {}, family: 'battery' };
    }

    // System info (time / date / CPU / RAM)
    if (
      /(?:^|[\s,.!?।:;])(?:time|date|tarikh|tareekh|waqt|samay|cpu|ram|system\s+(?:info|status|usage)|समय|तारीख|टाइम)(?=$|[\s,.!?।:;])/iu.test(
        text
      ) &&
      /\b(?:kya|kitna|kitni|what|current|abhi|tell|batao|show|check|क्या|कितना|बताओ)\b/iu.test(text)
    ) {
      return { category, reason: 'verified_sysinfo_query', tool: 'get_system_info', args: {}, family: 'sysinfo' };
    }

    // Brightness
    if (/(?:^|[\s,.!?।:;])(?:brightness|roshni|dim|brighter|ब्राइटनेस|रोशनी)(?=$|[\s,.!?।:;])|(?:screen|display)\s+(?:ki\s+)?light/iu.test(text)) {
      const isRead =
        /(?:^|[\s,.!?।:;])(?:kitni|kitna|what|current|abhi|check|batao|status|कितनी|कितना|बताओ)(?=$|[\s,.!?।:;])/iu.test(text) &&
        !/(?:^|[\s,.!?।:;])(?:badha\w*|kam|karo|kar|set|increase|decrease|full|low|half|aadha|aadhi|बढ़ा\w*|कम|कर\w*|सेट|आधी|पूरी)(?=$|[\s,.!?।:;])/iu.test(text);
      if (isRead) {
        return { category, reason: 'verified_brightness_read', tool: 'get_brightness', args: {}, family: 'brightness' };
      }
      const hasIncrease = /(?:^|[\s,.!?।:;])(?:badha\w*|increase|up|raise|zyada|tez|brighter|बढ़ा\w*|ज़्यादा|तेज़)(?=$|[\s,.!?।:;])/iu.test(text);
      const hasDecrease = /(?:^|[\s,.!?।:;])(?:kam|decrease|down|reduce|lower|dim|halka|कम|घटा\w*|धीमा)(?=$|[\s,.!?।:;])/iu.test(text);
      const num = this.parseSpokenLevelNumber(text);
      if (/(?:^|[\s,.!?।:;])(?:low|min|minimum)(?=$|[\s,.!?।:;])/iu.test(text) && num === null && !hasDecrease) {
        return { category, reason: 'verified_brightness_set', tool: 'set_brightness', args: { level: 20 }, family: 'brightness' };
      }
      if (/(?:^|[\s,.!?।:;])(?:medium)(?=$|[\s,.!?।:;])/iu.test(text) && num === null) {
        return { category, reason: 'verified_brightness_set', tool: 'set_brightness', args: { level: 50 }, family: 'brightness' };
      }
      if (hasIncrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        return {
          category,
          reason: 'verified_brightness_increase',
          tool: 'increase_brightness',
          args: { amount: num && num >= 1 && num <= 100 ? num : 10 },
          family: 'brightness',
        };
      }
      if (hasDecrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        return {
          category,
          reason: 'verified_brightness_decrease',
          tool: 'decrease_brightness',
          args: { amount: num && num >= 1 && num <= 100 ? num : 10 },
          family: 'brightness',
        };
      }
      if (num !== null) {
        return {
          category,
          reason: 'verified_brightness_set',
          tool: 'set_brightness',
          args: { level: num },
          family: 'brightness',
        };
      }
      if (hasDecrease) {
        return { category, reason: 'verified_brightness_decrease', tool: 'decrease_brightness', args: { amount: 10 }, family: 'brightness' };
      }
    }

    // Volume (speaker only; never match explicit microphone mute)
    if (
      !isMicExplicit &&
      /(?:^|[\s,.!?।:;])(?:volume|awaz|awaaz|sound|speaker|audio|mute|unmute|आवाज़|वॉल्यूम|साउंड)(?=$|[\s,.!?।:;])/iu.test(text)
    ) {
      if (
        /\b(?:unmute)\b|(?:wapas|vaapas|phir\s+se)\s+(?:chalu|on|start|chala\w*)|(?:sound|awaz|awaaz|volume|speaker|आवाज़|साउंड)\s+(?:on|chalu)\s+kar/iu.test(
          text
        )
      ) {
        return { category, reason: 'verified_volume_unmute', tool: 'unmute_volume', args: {}, family: 'volume' };
      }
      if (
        /\b(?:mute)\b|(?:sound|awaz|awaaz|volume|speaker|आवाज़|साउंड)\s+(?:band|off|chup)\s*(?:kar\w*)?/iu.test(text)
      ) {
        return { category, reason: 'verified_volume_mute', tool: 'mute_volume', args: {}, family: 'volume' };
      }
      const isRead =
        /(?:^|[\s,.!?।:;])(?:kitna|kitni|what|current|abhi|check|batao|status|कितना|कितनी|बताओ)(?=$|[\s,.!?।:;])/iu.test(text) &&
        !/(?:^|[\s,.!?।:;])(?:badha\w*|kam|karo|kar|set|increase|decrease|full|half|aadha|aadhi|बढ़ा\w*|कम|कर\w*|सेट|आधा|पूरी)(?=$|[\s,.!?।:;])/iu.test(text);
      if (isRead) {
        return { category, reason: 'verified_volume_read', tool: 'get_volume', args: {}, family: 'volume' };
      }
      const hasIncrease = /(?:^|[\s,.!?।:;])(?:badha\w*|increase|up|raise|louder|tez|बढ़ा\w*|ऊंचा|तेज़)(?=$|[\s,.!?।:;])/iu.test(text);
      const hasDecrease = /(?:^|[\s,.!?।:;])(?:kam|decrease|down|reduce|lower|softer|slow|कम|घटा\w*|धीमा)(?=$|[\s,.!?।:;])/iu.test(text);
      const num = this.parseSpokenLevelNumber(text);
      if (hasIncrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        return {
          category,
          reason: 'verified_volume_increase',
          tool: 'increase_volume',
          args: { amount: num && num >= 1 && num <= 100 ? num : 10 },
          family: 'volume',
        };
      }
      if (hasDecrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        return {
          category,
          reason: 'verified_volume_decrease',
          tool: 'decrease_volume',
          args: { amount: num && num >= 1 && num <= 100 ? num : 10 },
          family: 'volume',
        };
      }
      if (num !== null) {
        return {
          category,
          reason: 'verified_volume_set',
          tool: 'set_volume',
          args: { level: num },
          family: 'volume',
        };
      }
    }

    // Media controls
    if (/\b(?:gaana|song|music|video|media|track|playback)\b|गाना|म्यूजिक/iu.test(text)) {
      if (/\b(?:next|agla|skip)\b|अगला/iu.test(text)) {
        return { category, reason: 'verified_media_next', tool: 'media_next', args: {}, family: 'media' };
      }
      if (/\b(?:previous|prev|pichla|pichhla|back)\b|पिछला/iu.test(text)) {
        return { category, reason: 'verified_media_previous', tool: 'media_previous', args: {}, family: 'media' };
      }
      if (/\b(?:pause|roko|band)\b|रोको|पॉज़/iu.test(text)) {
        return { category, reason: 'verified_media_pause', tool: 'media_pause', args: {}, family: 'media' };
      }
      if (/\b(?:play|resume|chalu|chalao|start)\b|चलाओ|चालू|प्ले/iu.test(text)) {
        return { category, reason: 'verified_media_play', tool: 'media_play', args: {}, family: 'media' };
      }
      if (/\b(?:status|kya\s+chal\s+raha|playing)\b/iu.test(text)) {
        return { category, reason: 'verified_media_status', tool: 'get_media_status', args: {}, family: 'media' };
      }
    }

    return { category: INTENT_CATEGORIES.UNKNOWN, reason: 'no_routine_command_match', tool: null, family: null };
  }

  recordTurnRoutineOutcome(turnId, family, outcome) {
    if (!family || turnId === undefined || turnId === null) return;
    const key = `${turnId}:${family}`;
    if (this.turnRoutineOutcomes.size >= MAX_CONSUMED_LAUNCH_KEYS && !this.turnRoutineOutcomes.has(key)) {
      const oldest = this.turnRoutineOutcomes.keys().next().value;
      if (oldest !== undefined) this.turnRoutineOutcomes.delete(oldest);
    }
    this.turnRoutineOutcomes.set(key, outcome);
  }

  inspectRoutineIntent(requestedTool, rawArgs = {}) {
    if (this.turnClosed) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: this.lastClosedReason === 'interrupted' ? 'turn_interrupted' : 'turn_closed',
      };
    }

    const now = this.nowFn();
    if (!this.activeTurnText || now - this.lastUpdatedAt > this.turnStaleMs) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'no_fresh_user_request',
      };
    }

    if (!this.speechFinished) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'transcript_incomplete',
      };
    }

    if (requestedTool === 'focus_app') {
      const canonical = resolveCanonicalAppName(rawArgs?.app_name || '');
      const baseGuard = this.classifyUtterance(this.activeTurnText, canonical);
      if (
        baseGuard.category === INTENT_CATEGORIES.INFORMATIONAL ||
        baseGuard.category === INTENT_CATEGORIES.STATEMENT ||
        baseGuard.category === INTENT_CATEGORIES.HYPOTHETICAL ||
        baseGuard.category === INTENT_CATEGORIES.NEGATED ||
        baseGuard.category === INTENT_CATEGORIES.INDIRECT_UNTRUSTED
      ) {
        return {
          verified: false,
          classification: baseGuard.category,
          reason: baseGuard.reason,
        };
      }
      if (!canonical || !mentionsCanonicalApp(this.activeTurnText.toLowerCase(), canonical)) {
        return {
          verified: false,
          classification: INTENT_CATEGORIES.UNKNOWN,
          reason: 'app_not_mentioned_by_user',
        };
      }
      const focusVerb = /\b(?:focus|switch|bring|front|saamne|samne|dikhao|laao|lao|la)\b|सामने/iu.test(
        this.activeTurnText
      );
      if (!focusVerb && baseGuard.category === INTENT_CATEGORIES.UNKNOWN) {
        return {
          verified: false,
          classification: INTENT_CATEGORIES.UNKNOWN,
          reason: 'unclear_command_intent',
        };
      }
      const key = `${this.turnId}:focus:${canonical}`;
      const existingOutcome = this.turnRoutineOutcomes.get(key) ?? null;
      if (existingOutcome) {
        return {
          verified: false,
          classification: INTENT_CATEGORIES.DIRECT_ACTION,
          reason: 'already_executed_in_turn',
          existingOutcome,
        };
      }
      return {
        verified: true,
        classification: INTENT_CATEGORIES.DIRECT_ACTION,
        family: `focus:${canonical}`,
        turnId: this.turnId,
        tool: 'focus_app',
      };
    }

    const classified = this.classifyRoutineCommand(this.activeTurnText);
    if (
      classified.category !== INTENT_CATEGORIES.DIRECT_ACTION &&
      classified.category !== INTENT_CATEGORIES.POLITE_ACTION
    ) {
      return {
        verified: false,
        classification: classified.category,
        reason: classified.reason,
      };
    }

    const expectedFamilyForTool = (tool) => {
      if (tool.includes('volume')) return 'volume';
      if (tool.includes('brightness')) return 'brightness';
      if (tool.includes('battery') || tool.includes('charging')) return 'battery';
      if (tool.includes('media')) return 'media';
      if (tool === 'get_system_info') return 'sysinfo';
      if (tool === 'restart_computer' || tool === 'shutdown_computer') return 'power';
      return null;
    };

    const reqFamily = expectedFamilyForTool(requestedTool);
    if (!reqFamily || (classified.family && classified.family !== reqFamily)) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'routine_command_mismatch',
      };
    }

    const key = `${this.turnId}:${reqFamily}`;
    const existingOutcome = this.turnRoutineOutcomes.get(key) ?? null;
    if (existingOutcome) {
      return {
        verified: false,
        classification: classified.category,
        reason: existingOutcome.status === 'denied' ? 'denied_in_turn' : 'already_executed_in_turn',
        existingOutcome,
        turnId: this.turnId,
        family: reqFamily,
      };
    }

    return {
      verified: true,
      classification: classified.category,
      reason: classified.reason,
      family: reqFamily,
      turnId: this.turnId,
      suggestedTool: classified.tool,
      suggestedArgs: classified.args,
    };
  }

  inspectRecoverableRoutineCommand() {
    if (this.turnClosed || !this.speechFinished || !this.activeTurnText) {
      return { recoverable: false };
    }
    const now = this.nowFn();
    if (now - this.lastUpdatedAt > this.turnStaleMs) {
      return { recoverable: false };
    }
    const classified = this.classifyRoutineCommand(this.activeTurnText);
    if (
      (classified.category !== INTENT_CATEGORIES.DIRECT_ACTION &&
        classified.category !== INTENT_CATEGORIES.POLITE_ACTION) ||
      !classified.tool ||
      classified.requiresConfirmation
    ) {
      return { recoverable: false };
    }
    const key = `${this.turnId}:${classified.family}`;
    if (this.turnRoutineOutcomes.has(key)) {
      return { recoverable: false };
    }
    return {
      recoverable: true,
      turnId: this.turnId,
      tool: classified.tool,
      args: classified.args || {},
      family: classified.family,
      classification: classified.category,
    };
  }
}
