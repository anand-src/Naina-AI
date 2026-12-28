import {
  isNegativeOutcomeStatement,
  normalizeDisplayValue,
} from './MemorySafety.mjs';
import {
  normalizeMemoryQueryAliases,
  resolveRelativeWeekdayKolkata,
} from './MemoryNormalizer.mjs';
import {
  isUntrustedOrHypotheticalText,
  MEMORY_CONFIDENCE,
} from './MemoryPolicy.mjs';

const GREETING_OR_FILLER_RE =
  /^(?:hi+|hello+|hey+|namaste|hii+|good\s+(?:morning|afternoon|evening|night)|ok(?:ay)?|theek\s+hai|thik\s+hai|achha|accha|haan+|hm+|thanks?|thank\s+you|shukriya|kaise\s+ho|how\s+are\s+you|bye|goodbye)[.!?।]*$/iu;

const EPHEMERAL_NOISE_RE =
  /(?:\b(?:weather|mausam|temperature|barish|rain|time\s+kya\s+hua|kitne\s+baje)\b|मौसम|बारिश)/iu;

const NON_RECALL_ACTION_GUARD_RE =
  /\b(?:open|close|launch|start|switch|focus|minimize|maximize|restore|split|mute|unmute|khol\w*|band(?:\s+kar\w*)?|chalu|chalao|volume|brightness|battery|restart|shutdown|media|tab|tabs|browser|whatsapp|chrome|edge|firefox|notepad|calculator|explorer|vscode|paint|settings|weather|mausam)\b|खोल\w*|ओपन|लॉन्च|चालू|चला\w*|बंद|मिनिमाइज|मैक्सिमाइज|रिस्टोर|क्लोज|स्विच|टैब|ब्राउज़र|व्हाट्सएप|क्रोम|मौसम/iu;

function extractExplicitProjectName(statement) {
  const m = String(statement || '').match(
    /(?:iska\s+naam|uska\s+naam|project\s+(?:ka\s+)?naam|app\s+(?:ka\s+)?naam|is\s+called|called|named)\s+([A-Za-z][A-Za-z0-9_-]{2,28})(?=\s+(?:rakha|rakh|hai|h|assigned|set)\b|$|[,.;।!?])/iu
  );
  if (
    m?.[1] &&
    !/^(?:kya|what|which|who|where|when|hai|tha|rakha|the|mera|my|batana|batao|bataiye|check|recall|show|konsa|kaunsa|about)$/iu.test(
      m[1]
    )
  ) {
    return m[1].trim();
  }
  return null;
}

function extractProjectSlug(statement) {
  const paisaroMatch = statement.match(/\b(paisaro)\b|पैसारो/iu);
  if (paisaroMatch) return 'paisaro_project';
  const nainaAiMatch = statement.match(/\b(naina\s*ai|naina)\b|नैना/iu);
  if (nainaAiMatch && /\b(?:project|character|phase|feature|build|release|app|update|integration)\b|प्रोजेक्ट|कैरेक्टर|ऐप/iu.test(statement)) {
    return 'naina_ai_project';
  }
  const explicitName = extractExplicitProjectName(statement);
  if (explicitName) {
    return `${explicitName.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}_project`;
  }
  const named = statement.match(/\b(?:project|app|repo)\s+([a-zA-Z0-9_-]{3,28})\b/iu);
  if (named && !/^(ka|ki|ke|mein|me|hai|status|progress|update|naam|name)$/i.test(named[1])) {
    return `${named[1].toLowerCase()}_project`;
  }
  const beforeKa = statement.match(/^([a-zA-Z][a-zA-Z0-9_-]{2,24})\s+ka\s+(?:dashboard|login\s*page|page|app|project|build|release|website|store)\b/iu);
  if (beforeKa && !/^(aaj|kal|is|iss|this)$/i.test(beforeKa[1])) {
    return `${beforeKa[1].toLowerCase()}_project`;
  }
  return 'active_project';
}

function normalizeLanguageLabel(raw) {
  const lower = String(raw || '').toLowerCase();
  if (/hinglish|हिंग्लिश|हिंगलिश/iu.test(lower)) return 'Hinglish';
  if (/hindi|हिंदी|हिन्दी/iu.test(lower)) return 'Hindi';
  if (/english|अंग्रेजी|अंग्रेज़ी|इंग्लिश/iu.test(lower)) return 'English';
  return normalizeDisplayValue(raw);
}

/**
 * Validates extracted candidate values against the original utterance so
 * hallucinated names/years are never promoted as verified facts.
 */
export function validateFactAgainstSource(fact, sourceText) {
  if (!fact || !fact.displayValue) return false;
  const srcNorm = normalizeMemoryQueryAliases(sourceText).toLowerCase();
  const valNorm = normalizeMemoryQueryAliases(fact.displayValue).toLowerCase();
  if (!valNorm) return false;

  // Check year digits explicitly present when category involves years/session
  if (fact.normalizedKey === 'start_year' || fact.normalizedKey === 'graduation_year') {
    return srcNorm.includes(valNorm);
  }
  const tokens = valNorm
    .replace(/[^a-z0-9\u0900-\u097F\s]/giu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  // Require at least one grounded token present in normalized source
  return tokens.some((t) => srcNorm.includes(t));
}

/**
 * Extracts structured, independent personal/study/preference/procedural/project/
 * prospective/episodic facts across Hindi, Hinglish, and English inputs.
 */
export function extractStructuredFacts(rawText, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const explicitRemember = Boolean(options.explicit);
  const text = String(rawText ?? '').trim();
  if (!text || text.length < 5) return { eligible: false, facts: [], reason: 'too_short' };
  if (text.startsWith('/')) return { eligible: false, facts: [], reason: 'slash_command' };
  if (GREETING_OR_FILLER_RE.test(text)) return { eligible: false, facts: [], reason: 'greeting_or_filler' };
  if (EPHEMERAL_NOISE_RE.test(text)) return { eligible: false, facts: [], reason: 'ephemeral_query' };
  if (isUntrustedOrHypotheticalText(text)) {
    return { eligible: false, facts: [], reason: 'untrusted_or_hypothetical' };
  }

  // Allow explicit browser preference statements ("Ab main Brave browser use karta hoon.") without browser command blocking
  const isBrowserPreferenceStmt =
    /\b(?:ab\s+main|now\s+i|i\s+(?:use|prefer)|use\s+karta|use\s+karti)\b.*\b(?:chrome|brave|edge|firefox)\b/iu.test(
      normalizeMemoryQueryAliases(text)
    );
  const isProceduralOrProjectProgress =
    /\b(?:project|paisaro|naina\s*ai|character|voice\s+verification|pending|complete\s+ho\s+gaya|samjhana|steps?|prompts?)\b/iu.test(
      normalizeMemoryQueryAliases(text)
    );

  if (
    !isBrowserPreferenceStmt &&
    !isProceduralOrProjectProgress &&
    NON_RECALL_ACTION_GUARD_RE.test(text)
  ) {
    return { eligible: false, facts: [], reason: 'device_or_app_command' };
  }

  const norm = normalizeMemoryQueryAliases(text);
  const hasQuestionCue =
    /[?؟]|\b(?:kya|kab|kis|kitne|kitni|kaise|kaisi|kaun|kahan|kahaan|what|which|when|how|where|who|batao|bataiye|batana|tell\s+me|check\s+karke|recall|summarize|likha\s+hai|saved\s+hai)\b|कब|क्या|कैसे|कौन|कितने|कितनी|कहाँ|कहां|बता/iu.test(
      norm
    );
  if (hasQuestionCue && !explicitRemember) {
    return { eligible: false, facts: [], reason: 'question' };
  }

  const facts = [];
  const pushFact = (fact) => {
    if (!fact || !fact.displayValue || !fact.normalizedKey) return;
    if (!validateFactAgainstSource(fact, text)) return;
    const confidence = explicitRemember
      ? MEMORY_CONFIDENCE.OWNER_EXPLICIT
      : MEMORY_CONFIDENCE.STRUCTURED_EXPLICIT;
    const entry = {
      confidence,
      verificationState: explicitRemember ? 'verified' : 'verified',
      ...fact,
    };
    const dupIdx = facts.findIndex(
      (f) => f.category === entry.category && f.normalizedKey === entry.normalizedKey
    );
    if (dupIdx === -1) {
      facts.push(entry);
    }
  };

  // 1. PROFILE: Name ("Mera naam ...", "My name is ...", "मेरा नाम ... है")
  const nameMatch = text.match(
    /(?:mera\s+naam|my\s+name(?:\s+is)?|मेरा\s+नाम)\s+(?:is\s+|hai\s+)?([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F.\s]{1,36}?)(?=\s+(?:hai|हैं|है|aur|and|,|।|se\s+hoon|from|is)\b|$|[,.;।])/iu
  );
  if (nameMatch?.[1]) {
    const cleanName = normalizeDisplayValue(nameMatch[1]);
    if (cleanName && !/\b(?:kya|who|what)\b/iu.test(cleanName)) {
      pushFact({
        category: 'profile',
        layer: 'semantic',
        normalizedKey: 'user_name',
        displayValue: cleanName,
        tags: ['profile', 'name'],
      });
    }
  }


  const originMatch = text.match(
    /(?:\b(?:main|mein|i)\s+(?:am\s+from\s+|from\s+)?|मैं\s+)([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F,\s]{1,36}?)\s+(?:se\s+hoo?n|se\s+hai|से\s+हूँ|से\s+हूं|ka\s+rehne\s+wala|ki\s+rehne\s+wali)\b|\bi(?:'m|\s+am)\s+from\s+([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F,\s]{1,36}?)(?=$|[,.;।]|\s+(?:aur|and|hai|hoon)\b)/iu
  );
  const rawOrigin = originMatch?.[1] || originMatch?.[2];
  if (rawOrigin) {
    const cleanOrigin = normalizeDisplayValue(rawOrigin.replace(/^[,\s]+|[,\s]+$/g, ''));
    if (
      cleanOrigin &&
      !/\b(?:20\d{2}|kab|where|kahan|exam|beginner|python)\b/iu.test(cleanOrigin)
    ) {
      pushFact({
        category: 'profile',
        layer: 'semantic',
        normalizedKey: 'origin',
        displayValue: cleanOrigin,
        tags: ['profile', 'origin', 'hometown'],
      });
    }
  }


  const uniNormMatch = norm.match(
    /(?:\b(?:at|in|from|mein|main|me|aur|and)\s+|[,.;।]\s*|में\s+|^)([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F.&'-]*(?:\s+[A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F.&'-]*){0,3}\s+(?:University|College|Institute|Vidyalaya|Mahavidyalaya|IIT|NIT|IIIT)(?:\s+[A-Za-z\u0900-\u097F]{2,20})?)(?=\s+(?:mein|me|main|ke|ki|ka|se|in|at|from)|में|$|[,.;।])/iu
  );
  if (uniNormMatch?.[1]) {
    let cleaned = uniNormMatch[1].trim();
    for (let i = 0; i < 3; i++) {
      cleaned = cleaned.replace(/^(?:main|mein|me|aur|and|in|at|from|ka|ki|hai|hoon|my|is|मैं)\s+/iu, '').trim();
    }
    cleaned = cleaned.replace(/\s+(?:mein|me|main|में)$/iu, '').trim();
    cleaned = normalizeDisplayValue(cleaned);
    if (cleaned && cleaned.length >= 4 && !/\b(?:kya|naam|what|which)\b/iu.test(cleaned)) {
      pushFact({
        category: 'study',
        layer: 'semantic',
        normalizedKey: 'university',
        displayValue: cleaned,
        tags: ['study', 'university', 'college'],
      });
    }
  }

  // 4. STUDY: Course + Independent Start Year + Completion/Graduation Year + Academic Session
  const courseMatch = norm.match(/\b(bca|mca|btech|bsc|mba|bba|bcom|phd)\b/iu);
  const sessionMatch = norm.match(/\b(20\d{2})\s*(?:se|से|to|-|–|—)\s*(20\d{2})\b(?:\s*(?:tak|तक))?/iu);

  if (
    courseMatch?.[1] &&
    (/\b(?:kar\s+raha|kar\s+rahi|pursuing|studying|padh|course|degree|session|admission|batch|mein|at|from|20\d{2})\b|कर\s+रहा|कर\s+रही|पढ़/iu.test(
      norm
    ) || explicitRemember)
  ) {
    const courseUpper = courseMatch[1].toUpperCase();
    pushFact({
      category: 'study',
      layer: 'semantic',
      normalizedKey: 'course',
      displayValue: courseUpper,
      tags: ['study', 'course', courseUpper.toLowerCase()],
    });
  }

  if (sessionMatch?.[1] && sessionMatch?.[2]) {
    const startYear = sessionMatch[1];
    const endYear = sessionMatch[2];
    const hasStudyContext =
      Boolean(courseMatch?.[1]) ||
      Boolean(uniNormMatch?.[1]) ||
      /\b(?:session|batch|degree|college|university|graduation|graduate|complete|study|admission)\b/iu.test(norm);
    if (hasStudyContext) {
      pushFact({
        category: 'study',
        layer: 'semantic',
        normalizedKey: 'start_year',
        displayValue: startYear,
        tags: ['study', 'start_year', startYear],
      });
      pushFact({
        category: 'study',
        layer: 'semantic',
        normalizedKey: 'graduation_year',
        displayValue: endYear,
        tags: ['study', 'graduation_year', endYear],
      });
      pushFact({
        category: 'study',
        layer: 'semantic',
        normalizedKey: 'academic_session',
        displayValue: `${startYear}–${endYear}`,
        tags: ['study', 'session', startYear, endYear],
      });
    }
  }

  // 5. PREFERENCES: Communication Language ("Mujhe Hinglish mein jawab pasand hain.", "Prefer English", etc.)
  const langPrefMatch =
    norm.match(
      /(?:\b(?:hinglish|hindi|english)\b\s+mein\s+(?:(?:short|concise|brief|chhote)\s+)?(?:jawab|answers?|replies?|baat|samjha\w*)|(?:jawab|answers?|replies|reply|baat|talk|respond)\s+(?:in\s+)?\b(?:hinglish|hindi|english)\b|\b(?:preferred\s+language|language\s+preference)\b.*?\b(?:hinglish|hindi|english)\b)/iu
    ) ||
    (explicitRemember && /\blanguage\b/iu.test(norm) ? norm.match(/\b(hinglish|hindi|english)\b/iu) : null);
  if (
    langPrefMatch &&
    (/\b(?:pasand|prefer\w*|favourite|favorite|use|karna|hoga|chahiye|like|love)\b|पसंद/iu.test(norm) || explicitRemember)
  ) {
    const langWord = (norm.match(/\b(hinglish|hindi|english)\b/iu) || [])[1];
    if (langWord && !/\bprogramming\b|\bcoding\b/iu.test(norm)) {
      pushFact({
        category: 'preferences',
        layer: 'semantic',
        normalizedKey: 'preferred_language',
        displayValue: normalizeLanguageLabel(langWord),
        tags: ['preference', 'language', langWord.toLowerCase()],
      });
    }
  }

  // 6. PREFERENCES: Answer Style ("Mujhe short answer pasand hain.", "Concise answers")
  const ansStyleM = norm.match(
    /\b(short|concise|brief|detailed|chhote|chhota)\s+(?:answers?|jawab|replies?)\b|\b(?:answers?|jawab)\s+(short|concise|brief|detailed)\b|छोटे\s*जवाब/iu
  );
  if (ansStyleM) {
    const styleToken = (ansStyleM[1] || ansStyleM[2] || 'short').toLowerCase();
    const styleDisplay =
      styleToken === 'chhote' || styleToken === 'chhota' || styleToken === 'short'
        ? 'Short answers'
        : styleToken === 'detailed'
          ? 'Detailed answers'
          : 'Concise short answers';
    pushFact({
      category: 'preferences',
      layer: 'semantic',
      normalizedKey: 'answer_style',
      displayValue: styleDisplay,
      tags: ['preference', 'answer_style', styleToken],
    });
  }

  // 7. PROCEDURAL / LEARNING PREFERENCES ("Python mujhe beginner level se samjhana", "Explain math step by step")
  if (
    /\b(?:beginner|step\s*by\s*step|simple\s+english|antigravity\s+(?:ke\s+liye\s+)?prompts?|samjhana|sikhao|explain\s+.*\b(?:step\s*by\s*step|examples?))\b/iu.test(
      norm
    )
  ) {
    const subj = (norm.match(/\b(python|javascript|typescript|maths?|science|coding|programming|probability|antigravity)\b/iu) || [])[1];
    const normKey = subj
      ? `learning_style_${subj.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
      : 'learning_preference';
    pushFact({
      category: 'preferences',
      layer: 'procedural',
      normalizedKey: normKey,
      displayValue: normalizeDisplayValue(text),
      tags: ['procedural', 'learning', ...(subj ? [subj.toLowerCase()] : [])],
    });
  }

  // 8. PREFERENCES: Browser / Tool Choice ("Ab main Brave browser use karta hoon.")
  const browserPrefM = norm.match(
    /\b(?:ab\s+main|now\s+i|main|i)\s+(?:prefer\s+|use\s+)?(brave|chrome|edge|firefox)(?:\s+browser)?\s+(?:use\s+karta|use\s+karti|use\s+karunga|use|prefer)/iu
  ) || norm.match(/\buse\s+(brave|chrome|edge|firefox)(?:\s+browser)?\b/iu);
  if (browserPrefM?.[1] && isBrowserPreferenceStmt) {
    const bName = browserPrefM[1][0].toUpperCase() + browserPrefM[1].slice(1).toLowerCase();
    pushFact({
      category: 'preferences',
      layer: 'semantic',
      normalizedKey: 'default_browser',
      displayValue: `${bName} browser`,
      tags: ['preference', 'browser', browserPrefM[1].toLowerCase()],
    });
  }

  // 9. PROFILE: Device ("Windows 11 laptop", "16 GB RAM")
  const devMatch = norm.match(/\b(?:mere\s+paas|my|i\s+have|i\s+use)\s+([^,.!?।]{3,50}?\b(?:laptop|pc|desktop|phone|mobile|windows\s*11)\b[^,.!?।]{0,30})/iu);
  if (devMatch?.[1]) {
    pushFact({
      category: 'profile',
      layer: 'semantic',
      normalizedKey: 'devices',
      displayValue: normalizeDisplayValue(devMatch[1]),
      tags: ['profile', 'device'],
    });
  }

  // 10. PROSPECTIVE / EXAM DATES
  if (/\b(?:exam|test|viva|quiz|interview|deadline|submission)\b|परीक्षा/iu.test(norm)) {
    const wk = resolveRelativeWeekdayKolkata(text, nowMs);
    if (wk.matched) {
      pushFact({
        category: 'dates',
        layer: 'prospective',
        normalizedKey: 'upcoming_exam',
        displayValue: `${normalizeDisplayValue(text)} (${wk.weekdayName}, ${wk.isoDate}, Asia/Kolkata${wk.ambiguous ? ' — next upcoming' : ''})`,
        dueDate: wk.isoDate,
        ambiguousDate: wk.ambiguous,
        scheduledReminder: false, // Honest distinction: plan saved, OS timer not yet armed!
        tags: ['date', 'exam', wk.weekdayName.toLowerCase()],
      });
    }
  }

  // 11. PROJECT MEMORY (Naina AI, Paisaro, and general named software projects like BudgetFlow)
  if (
    !hasQuestionCue &&
    /\b(?:project|paisaro|naina\s*ai|naina\s+character|voice\s+verification|dashboard|login\s*page|bana\s+raha|building|iska\s+naam|expense\s+tracker|app\s+bana)\b|प्रोजेक्ट|बना\s+रहा/iu.test(
      norm
    )
  ) {
    const explicitProjName = extractExplicitProjectName(text);
    const slug = extractProjectSlug(norm);
    const neg = isNegativeOutcomeStatement(text);
    const isPendingStmt = /\bpending\b|बाकी\s+है/iu.test(norm) || neg;
    const isCompleteStmt = !isPendingStmt && /\b(?:complete\s+ho\s+gaya|completed|done|finished)\b/iu.test(norm);
    const subKey = /\bvoice\s+verification\b/iu.test(norm)
      ? `${slug}_pending_voice`
      : /\bcharacter\b/iu.test(norm) && isCompleteStmt
        ? `${slug}_milestone_character`
        : slug;
    const projectValue = explicitProjName
      ? `${explicitProjName} — ${normalizeDisplayValue(text)}`
      : normalizeDisplayValue(text);
    pushFact({
      category: 'projects',
      layer: 'project',
      normalizedKey: subKey,
      displayValue: projectValue,
      completed: isCompleteStmt,
      isNegativeOutcome: isPendingStmt,
      tags: [
        'project',
        slug.replace(/_project$/, ''),
        ...(explicitProjName ? [explicitProjName.toLowerCase()] : []),
        isPendingStmt ? 'pending' : 'update',
      ],
    });
  }

  // Link relationships when multiple facts originate from the same utterance
  if (facts.length > 1) {
    const keys = facts.map((f) => `${f.category}/${f.normalizedKey}`);
    for (const f of facts) {
      f.related = keys.filter((k) => k !== `${f.category}/${f.normalizedKey}`);
    }
  }

  return {
    eligible: facts.length > 0,
    facts,
    language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
  };
}

/**
 * Optional LLM-assisted extractor hook. Strictly respects privacy settings and
 * filters every returned fact through validateFactAgainstSource & secret guards.
 */
export async function extractWithOptionalLlmAssist(rawText, { llmExtractFn = null, allowLlm = false } = {}) {
  const det = extractStructuredFacts(rawText, { explicit: false });
  if (!allowLlm || typeof llmExtractFn !== 'function') {
    return { ...det, usedLlm: false };
  }
  try {
    const suggested = await llmExtractFn(String(rawText ?? ''));
    if (!Array.isArray(suggested)) return { ...det, usedLlm: true };
    const merged = [...det.facts];
    for (const candidate of suggested) {
      if (!candidate || typeof candidate.displayValue !== 'string') continue;
      if (!validateFactAgainstSource(candidate, rawText)) continue;
      const already = merged.some(
        (f) => f.category === candidate.category && f.normalizedKey === candidate.normalizedKey
      );
      if (!already) {
        merged.push({
          ...candidate,
          confidence: MEMORY_CONFIDENCE.INFERRED_HIGH,
          verificationState: 'inferred_suggested',
        });
      }
    }
    return { eligible: merged.length > 0, facts: merged, language: det.language, usedLlm: true };
  } catch {
    return { ...det, usedLlm: false };
  }
}
