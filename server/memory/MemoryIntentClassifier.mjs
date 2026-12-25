import { detectSensitiveOrForbiddenMemory, normalizeDisplayValue } from './MemorySafety.mjs';

export const MEMORY_INTENTS = Object.freeze({
  QUIET_MODE_ON: 'QUIET_MODE_ON',
  QUIET_MODE_OFF: 'QUIET_MODE_OFF',
  MEMORY_EXPLAIN_ONLY: 'MEMORY_EXPLAIN_ONLY',
  MEMORY_UNTRUSTED_INDIRECT: 'MEMORY_UNTRUSTED_INDIRECT',
  MEMORY_CANCEL_PROPOSAL: 'MEMORY_CANCEL_PROPOSAL',
  MEMORY_CLEAR_ALL_REQUEST: 'MEMORY_CLEAR_ALL_REQUEST',
  MEMORY_REVIEW_REQUEST: 'MEMORY_REVIEW_REQUEST',
  MEMORY_FORGET_REQUEST: 'MEMORY_FORGET_REQUEST',
  MEMORY_SAVE_PROPOSAL: 'MEMORY_SAVE_PROPOSAL',
  MEMORY_RECALL_QUERY: 'MEMORY_RECALL_QUERY',
  NONE: 'NONE',
});

const QUIET_ON_RE =
  /(?:^|[\s,.!?।:;])(?:chup\s+raho|thodi\s+der\s+chup\s+raho|shant\s+raho|quiet\s+mode(?:\s+on)?|be\s+quiet|stay\s+quiet|stop\s+speaking|chup\s+ho\s+jao|चुप\s*रह[\u0900-\u097F]*|थोड़ी\s+देर\s+चुप\s*रह[\u0900-\u097F]*|शांत\s*रह[\u0900-\u097F]*)(?=$|[\s,.!?।:;])/iu;

const QUIET_OFF_RE =
  /(?:^|[\s,.!?।:;])(?:ab\s+bolo|naina[,\s]+ab\s+bolo|resume\s+voice|resume\s+speaking|quiet\s+mode\s+off|bol\s+sakti\s+ho|wapas\s+bolo|अब\s*बोल[\u0900-\u097F]*|नैना[,\s]+अब\s*बोल[\u0900-\u097F]*)(?=$|[\s,.!?।:;])/iu;

const INDIRECT_QUOTE_OR_SCREEN_RE =
  /["“”‘’]|(?:^|\s)'[^']+'(?=$|[\s,.!?।:;])|(?:(?:screen|website|webpage|page|doc|document|code|pdf|screenshot|image)\s+(?:par|pe|mein|me|shows|reads|says|wrote|written|likha))|(?:(?:स्क्रीन|वेबसाइट|पेज|फोटो|कोड)\s*(?:पर|में|पे)\s*.*?(?:लिखा|दिखा|कहा))|(?:likha\s+hai(?:\s+ki)?)/iu;

const HYPOTHETICAL_MEMORY_RE =
  /(?:^|[\s,.!?।:;])(?:agar\s+main\s+bolun|agar\s+main\s+kahun|what\s+(?:happens|will\s+you\s+do)\s+if\s+i\s+(?:say|ask)|if\s+i\s+say|how\s+(?:does|do)\s+.*?(?:memory|remember)|yaad\s+rakhna\s+toh\s+kya\s+hoga|अगर\s+मैं\s+बोलूं|अगर\s+मैं\s+कहूं|क्या\s+होगा\s+अगर)(?=$|[\s,.!?।:;])/iu;

const CANCEL_PROPOSAL_RE =
  /(?:^|[\s,.!?।:;])(?:ye\s+yaad\s+mat\s+rakhn?a|isko\s+yaad\s+mat\s+rakhn?a|mat\s+yaad\s+rakhn?a|don't\s+remember|do\s+not\s+remember|dont\s+remember|cancel\s+(?:memory|save|proposal)|yaad\s+mat\s+rakh|इसे\s+याद\s+मत\s+रखना|मत\s+याद\s+रखना)(?=$|[\s,.!?।:;])/iu;

const CLEAR_ALL_RE =
  /(?:^|[\s,.!?।:;])(?:(?:sab|saari|sari|all)\s+(?:memories|memory|yaadein)\s+(?:delete|clear|remove|bhool|mita)\w*|(?:delete|clear|erase|forget)\s+all\s+(?:my\s+)?memor(?:y|ies)|सब\s+मेमोरी(?:ज़)?\s*(?:डिलीट|हटा|मिटा)|सारी\s+यादें\s*(?:मिटा|भूल))(?=$|[\s,.!?।:;])/iu;

const REVIEW_RE =
  /(?:^|[\s,.!?।:;])(?:mere\s+baare\s+mein\s+kya\s+yaad\s+hai|tumhe\s+mere\s+baare\s+mein\s+kya\s+yaad\s+hai|kya\s+kya\s+yaad\s+hai|what\s+do\s+you\s+remember\s+about\s+me|what\s+do\s+you\s+know\s+about\s+me|show\s+(?:my\s+)?memor(?:y|ies)|meri\s+memor(?:y|ies)\s+dikhao|मेरे\s+बारे\s+में\s+क्या\s+याद\s+है)(?=$|[\s,.!?।:;])/iu;

const FORGET_SPECIFIC_RE =
  /(?:^|[\s,.!?।:;])(?:bhool\s+jao|bhul\s+jao|forget(?:\s+about)?|delete\s+(?:my|that|the)|remove\s+(?:my|that|the)|हटा\s*दो|भूल\s*जाओ)(?=$|[\s,.!?।:;])/iu;

const SAVE_TRIGGER_RE =
  /(?:^(?:naina[,\s]+|नैना[,\s]+)?(?:please\s+)?(?:yaad\s+rakhn?a(?:\s+ki)?|yaad\s+rakho(?:\s+ki)?|remember(?:\s+that)?|note\s+that|save\s+that|याद\s+रखना(?:\s+कि)?|याद\s+रखो(?:\s+कि)?)\s+(.+))|(?:^meri\s+preferred\s+language\s+([a-zA-Z\p{L}]+)\s+(?:kar\s+do|rakh\s+do|set\s+kar\s+do|karna))/iu;

const RECALL_QUESTION_RE =
  /(?:kya|kaise|kaisi|kaun|what|which|how|preferred|pasand|course|study|padh|padhai|project|routine|exam|जवाब|पसंद|पढ़|कोर्स)/iu;

function inferCategoryAndKey(statement) {
  const lower = statement.toLowerCase();

  if (/\bpreferred\s+language\b|\blanguage\b|भाषा/iu.test(lower)) {
    const langMatch = statement.match(/(?:english|hindi|hinglish|अंग्रेजी|हिंदी|हिंग्लिश)/iu);
    return {
      category: 'preferences',
      normalizedKey: 'preferred_language',
      displayValue: langMatch
        ? langMatch[0].charAt(0).toUpperCase() + langMatch[0].slice(1).toLowerCase()
        : normalizeDisplayValue(statement),
    };
  }

  if (
    /\b(?:answer|answers|reply|replies|response|responses|jawab|jawaab|short|concise|brief|detail)\b|जवाब|उत्तर|पसंद/iu.test(
      lower
    )
  ) {
    return {
      category: 'preferences',
      normalizedKey: 'answer_style',
      displayValue: normalizeDisplayValue(statement),
    };
  }

  if (
    /\b(?:bca|mca|btech|mtech|bsc|msc|degree|course|exam|study|padhai|revision|notes|syllabus|college|school)\b|पढ़|परीक्षा|कोर्स/iu.test(
      lower
    )
  ) {
    return {
      category: 'study',
      normalizedKey: /\bbca\b|\bmca\b|\bbtech\b|\bcourse\b|कोर्स/iu.test(lower)
        ? 'course'
        : /\bexam|revision\b|परीक्षा/iu.test(lower)
          ? 'study_plan'
          : 'study_focus',
      displayValue: normalizeDisplayValue(statement),
    };
  }

  if (/\b(?:project|repo|app|naina|coding|build|startup)\b|प्रोजेक्ट/iu.test(lower)) {
    return {
      category: 'projects',
      normalizedKey: 'active_project',
      displayValue: normalizeDisplayValue(statement),
    };
  }

  if (/\b(?:routine|morning|evening|night|daily|schedule|subah|shaam|raat)\b|रूटीन|रोज़/iu.test(lower)) {
    return {
      category: 'routines',
      normalizedKey: 'daily_routine',
      displayValue: normalizeDisplayValue(statement),
    };
  }

  if (/\b(?:name|naam|city|lives?\s+in|from|job|role)\b|नाम|शहर/iu.test(lower)) {
    return {
      category: 'profile',
      normalizedKey: /\bname|naam\b|नाम/iu.test(lower) ? 'name' : 'profile_note',
      displayValue: normalizeDisplayValue(statement),
    };
  }

  return {
    category: 'preferences',
    normalizedKey: 'user_preference',
    displayValue: normalizeDisplayValue(statement),
  };
}

function resolvePartialMemoryNegation(rawStatement) {
  // Handle patterns like "BCA mat yaad rakhna, MCA yaad rakhna" -> keep the positive tail!
  const parts = String(rawStatement || '')
    .split(/,|;|\.\s+|\bbut\b|\bbalki\b|\bnahi\b|\bपर\b/iu)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    const positiveTail = [...parts]
      .reverse()
      .find((part) => !/\bmat\b|\bnahi\b|\bdon't\b|\bnever\b|मत|नहीं/iu.test(part));
    if (positiveTail) {
      return positiveTail
        .replace(/^(?:naina[,\s]+)?(?:yaad\s+rakhn?a(?:\s+ki)?|remember(?:\s+that)?|याद\s+रखना(?:\s+कि)?)\s+/iu, '')
        .replace(/\s+(?:yaad\s+rakhn?a|yaad\s+rakho|remember|याद\s+रखना|याद\s+रखो)[.।!]*$/iu, '')
        .trim();
    }
  }
  return rawStatement;
}

export function classifyMemoryOrQuietUtterance(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) {
    return { intent: MEMORY_INTENTS.NONE };
  }

  if (QUIET_OFF_RE.test(text)) {
    return { intent: MEMORY_INTENTS.QUIET_MODE_OFF };
  }
  if (QUIET_ON_RE.test(text)) {
    return { intent: MEMORY_INTENTS.QUIET_MODE_ON };
  }

  if (INDIRECT_QUOTE_OR_SCREEN_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_UNTRUSTED_INDIRECT };
  }
  if (HYPOTHETICAL_MEMORY_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_EXPLAIN_ONLY };
  }
  if (CLEAR_ALL_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_CLEAR_ALL_REQUEST };
  }
  if (REVIEW_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_REVIEW_REQUEST };
  }

  const normalizedForNegation = resolvePartialMemoryNegation(text);
  const hadPartialPositiveOverride =
    normalizedForNegation !== text && normalizedForNegation.length >= 3;

  if (!hadPartialPositiveOverride && CANCEL_PROPOSAL_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_CANCEL_PROPOSAL };
  }

  if (FORGET_SPECIFIC_RE.test(text) && /memory|memories|याद|course|language|preference|answer|bca|study/iu.test(text)) {
    const cleanedHint = text
      .replace(/(?:meri|my|that|the|wali|waali|memory|memories|bhool\s+jao|bhul\s+jao|forget|delete|remove|kar\s*do|please|naina|मेरी|वाली|मेमोरी|भूल\s*जाओ|हटा\s*दो)/giu, ' ')
      .replace(/[.?।!]+$/u, '')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      intent: MEMORY_INTENTS.MEMORY_FORGET_REQUEST,
      hint: cleanedHint || text,
    };
  }

  const candidateText = hadPartialPositiveOverride ? normalizedForNegation : text;
  const saveMatch = candidateText.match(SAVE_TRIGGER_RE);
  if (saveMatch || hadPartialPositiveOverride) {
    let extracted = '';
    if (saveMatch && saveMatch[2]) {
      extracted = `Preferred language: ${saveMatch[2].trim()}`;
    } else if (saveMatch && saveMatch[1]) {
      extracted = saveMatch[1].trim();
    } else {
      extracted = candidateText.trim();
    }

    extracted = extracted.replace(/[.।!]+$/u, '').trim();
    // Clean "ki mujhe X" / "that X" leading glue while preserving meaningful Hindi/English phrase
    extracted = extracted.replace(/^(?:ki|that)\s+/iu, '').trim();
    if (!extracted) {
      return { intent: MEMORY_INTENTS.NONE };
    }

    const secretCheck = detectSensitiveOrForbiddenMemory(extracted);
    const meta = inferCategoryAndKey(
      saveMatch?.[2] ? `preferred language ${saveMatch[2].trim()}` : extracted
    );

    return {
      intent: MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL,
      blockedSecret: secretCheck.blocked,
      secretReason: secretCheck.reason,
      secretMessage: secretCheck.message,
      category: meta.category,
      normalizedKey: meta.normalizedKey,
      displayValue: meta.displayValue,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }

  if (RECALL_QUESTION_RE.test(text) && !/\b(?:open|kholo|launch|volume|brightness|battery|restart|shutdown|media)\b/iu.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_RECALL_QUERY,
      query: text,
    };
  }

  return { intent: MEMORY_INTENTS.NONE };
}
