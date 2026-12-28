import {
  detectSensitiveOrForbiddenMemory,
  isNegativeOutcomeStatement,
  normalizeDisplayValue,
} from './MemorySafety.mjs';
import {
  normalizeMemoryQueryAliases,
  resolveRelativeWeekdayKolkata,
} from './MemoryNormalizer.mjs';
import { extractStructuredFacts } from './MemoryExtractor.mjs';

export { normalizeMemoryQueryAliases, resolveRelativeWeekdayKolkata };

export const MEMORY_INTENTS = Object.freeze({
  QUIET_MODE_ON: 'QUIET_MODE_ON',
  QUIET_MODE_OFF: 'QUIET_MODE_OFF',
  MEMORY_EXPLAIN_ONLY: 'MEMORY_EXPLAIN_ONLY',
  MEMORY_UNTRUSTED_INDIRECT: 'MEMORY_UNTRUSTED_INDIRECT',
  MEMORY_CANCEL_PROPOSAL: 'MEMORY_CANCEL_PROPOSAL',
  MEMORY_UNDO_LAST: 'MEMORY_UNDO_LAST',
  MEMORY_CLEAR_ALL_REQUEST: 'MEMORY_CLEAR_ALL_REQUEST',
  MEMORY_REVIEW_REQUEST: 'MEMORY_REVIEW_REQUEST',
  MEMORY_STATUS_QUERY: 'MEMORY_STATUS_QUERY',
  MEMORY_VAULT_SUMMARY_QUERY: 'MEMORY_VAULT_SUMMARY_QUERY',
  MEMORY_VERIFY_LAST_SAVE: 'MEMORY_VERIFY_LAST_SAVE',
  MEMORY_EXPORT_TO_VAULT: 'MEMORY_EXPORT_TO_VAULT',
  MEMORY_FORGET_REQUEST: 'MEMORY_FORGET_REQUEST',
  MEMORY_ARCHIVE_REQUEST: 'MEMORY_ARCHIVE_REQUEST',
  MEMORY_CORRECTION_REQUEST: 'MEMORY_CORRECTION_REQUEST',
  MEMORY_SAVE_PROPOSAL: 'MEMORY_SAVE_PROPOSAL',
  MEMORY_SUGGESTION_CANDIDATE: 'MEMORY_SUGGESTION_CANDIDATE',
  MEMORY_PROJECT_COMMAND: 'MEMORY_PROJECT_COMMAND',
  MEMORY_WEEKLY_SUMMARY_QUERY: 'MEMORY_WEEKLY_SUMMARY_QUERY',
  MEMORY_RECALL_QUERY: 'MEMORY_RECALL_QUERY',
  MEMORY_FOLLOWUP_CANDIDATE: 'MEMORY_FOLLOWUP_CANDIDATE',
  MEMORY_TOPIC_RESET: 'MEMORY_TOPIC_RESET',
  NONE: 'NONE',
});

// Removed duplicate inline normalizeMemoryQueryAliases — imported from MemoryNormalizer.mjs

const QUIET_ON_RE =
  /(?:^|[\s,.!?।:;])(?:chup\s+raho|thodi\s+der\s+chup\s+raho|shant\s+raho|quiet\s+mode(?:\s+on)?|be\s+quiet|stay\s+quiet|stop\s+speaking|chup\s+ho\s+jao|चुप\s*रह[\u0900-\u097F]*|थोड़ी\s+देर\s+चुप\s*रह[\u0900-\u097F]*|शांत\s*रह[\u0900-\u097F]*)(?=$|[\s,.!?।:;])/iu;

const QUIET_OFF_RE =
  /(?:^|[\s,.!?।:;])(?:ab\s+bolo|naina[,\s]+ab\s+bolo|resume\s+voice|resume\s+speaking|quiet\s+mode\s+off|bol\s+sakti\s+ho|wapas\s+bolo|अब\s*बोल[\u0900-\u097F]*|नैना[,\s]+अब\s*बोल[\u0900-\u097F]*)(?=$|[\s,.!?।:;])/iu;

const INDIRECT_QUOTE_OR_SCREEN_RE =
  /["“”‘’]|(?:^|\s)'[^']+'(?=$|[\s,.!?।:;])|(?:(?:screen|website|webpage|page|doc|document|code|pdf|screenshot|image|note)\s+(?:par|pe|mein|me)\s+(?:likha|dikha|bol\s+raha|kaha|reads?|says?|shows?))|(?:(?:screen|website|webpage|page|doc|document|code|pdf|screenshot|image|note)\s+(?:shows|reads|says|wrote|written|likha))|(?:(?:स्क्रीन|वेबसाइट|पेज|फोटो|कोड|नोट)\s*(?:पर|में|पे)\s*.*?(?:लिखा|दिखा|कहा))|(?:(?:screen|page|par|pe|here|there|quoted)\s+likha\s+hai(?:\s+ki))/iu;

const HYPOTHETICAL_OR_ROLEPLAY_RE =
  /(?:^|[\s,.!?।:;])(?:agar\s+main\s+bolun|agar\s+main\s+kahun|what\s+(?:happens|will\s+you\s+do)\s+if\s+i\s+(?:say|ask)|if\s+i\s+say|how\s+(?:does|do)\s+.*?(?:memory|remember)|yaad\s+rakhna\s+toh\s+kya\s+hoga|for\s+example|e\.g\.|roleplay|pretend\s+(?:that|i\s+am)|just\s+kidding|example\s*:|अगर\s+मैं\s+बोलूं|अगर\s+मैं\s+कहूं|क्या\s+होगा\s+अगर|उदाहरण\s+के\s+लिए)(?=$|[\s,.!?।:;])/iu;

const CANCEL_PROPOSAL_RE =
  /(?:^|[\s,.!?।:;])(?:ye\s+yaad\s+mat\s+rakhn?a|isko\s+yaad\s+mat\s+rakhn?a|mat\s+yaad\s+rakhn?a|yaad\s+mat\s+rakhn?a|yaad\s+mat\s+rakh|don't\s+remember|do\s+not\s+remember|dont\s+remember|cancel\s+(?:memory|save|proposal)|इसे\s+याद\s+मत\s+रखना|याद\s+मत\s+रखना|मत\s+याद\s+रखना)(?=$|[\s,.!?।:;])/iu;

const UNDO_RE =
  /^(?:naina[,\s]+)?(?:undo(?:\s+(?:that|last(?:\s+save|\s+memory)?))?|last\s+save\s+hata\s*do|wapas\s+kar\s*do|इसे\s+हटाओ|अनडू(?:\s+करो)?)[.।!]*$/iu;

const CLEAR_ALL_RE =
  /(?:^|[\s,.!?।:;])(?:(?:sab|saari|sari|all)\s+(?:memories|memory|yaadein)\s+(?:delete|clear|remove|bhool|mita)\w*|(?:delete|clear|erase|forget)\s+all\s+(?:my\s+)?memor(?:y|ies)|सब\s+मेमोरी(?:ज़)?\s*(?:डिलीट|हटा|मिटा)|सारी\s+यादें\s*(?:मिटा|भूल))(?=$|[\s,.!?।:;])/iu;

const REVIEW_RE =
  /(?:^|[\s,.!?।:;])(?:mere\s+baare\s+mein\s+kya\s+(?:yaad\s+hai|jaant[ie]\s+ho|pata\s+hai)|tum(?:he|hein)?\s+mere\s+baare\s+mein\s+kya\s+(?:yaad\s+hai|jaant[ie]\s+ho|pata\s+hai)|kya\s+kya\s+yaad\s+hai|what\s+do\s+you\s+remember\s+about\s+me|what\s+do\s+you\s+know\s+about\s+me|show\s+(?:all\s+)?(?:my\s+)?(?:saved\s+)?(?:personal\s+)?memor(?:y|ies)|meri\s+memor(?:y|ies)\s+dikhao|मेरे\s+बारे\s+में\s+क्या\s+(?:याद|पता|जानती))(?=$|[\s,.!?।:;])/iu;

const OBSIDIAN_HOMOPHONE_ONLY_RE = /(?:ऑक्सीजन|oxygen)/iu;
const EXPLICIT_OBSIDIAN_WORD_RE = /(?:obsidian|ओब्सीडियन|ऑब्सीडियन)/iu;

const TOPIC_RESET_RE =
  /(?:^|[\s,.!?।:;])(?:yeh\s+sab\s+chhodo|ye\s+sab\s+chhodo|is\s+baat\s+ko\s+chhodo|chhodo\s+(?:ise|isko|yeh\s+sab|ye\s+sab)|leave\s+that|forget\s+(?:about\s+)?that|never\s*mind|यह\s+सब\s+छोड़ो|ये\s+सब\s+छोड़ो|छोड़ो\s+इसे)(?=$|[\s,.!?।:;])/iu;

const NON_RECALL_ACTION_GUARD_RE =
  /\b(?:open|close|launch|start|switch|focus|minimize|maximize|restore|split|mute|unmute|khol\w*|band(?:\s+kar\w*)?|chalu|chalao|volume|brightness|battery|restart|shutdown|media|tab|tabs|browser|whatsapp|chrome|edge|brave|firefox|notepad|calculator|explorer|vscode|paint|settings|weather|mausam)\b|खोल\w*|ओपन|लॉन्च|चालू|चला\w*|बंद|मिनिमाइज|मैक्सिमाइज|रिस्टोर|क्लोज|स्विच|टैब|ब्राउज़र|व्हाट्सएप|क्रोम|मौसम/iu;

const MEMORY_VERIFY_LAST_SAVE_RE =
  /(?:(?:file|note|memory|memoty|memories|save|naina\s+brain)\s+(?:is\s+|are\s+)?(?:not\s+(?:showing|there|saved|visible|created)|missing|nahi\s+(?:dikh|aa|mila|mili|bani|bana|save))|(?:not\s+showing\s+(?:saved\s+)?(?:memoty|memory|note|file))|(?:(?:kahan|kidhar|where)\s+(?:gayi|gaya)\s+(?:meri|my)?\s*(?:file|note|memory|memoty))|(?:check|verify)\s+(?:if|whether)?\s*(?:my|last|that)?\s*(?:memory|note|file)\s+(?:was\s+|is\s+)?saved|(?:kya|was)\s+(?:meri|my)?\s*(?:memory|note|file)\s+(?:save\s+hui|saved))/iu;

const MEMORY_VAULT_SUMMARY_RE =
  /(?:(?:isme|ismein|vault\s+mein|memory\s+mein|is\s+vault\s+mein|naina\s+brain\s+mein)\s+(?:abhi\s+)?(?:kya[\s-]+kya|kitna|kaun[\s-]+kaun\s*sa)\s+(?:save|saved|stored)\s+(?:hai|hain|hua))|(?:kya[\s-]+kya\s+(?:saved?|stored)\s+hai)|(?:what\s+(?:is|all\s+is|'s)\s+(?:currently\s+)?(?:saved|stored)\s+in\s+(?:this|my|the|your)?\s*(?:vault|memory|naina\s+brain))|(?:(?:इसमें|वॉल्ट\s*में|मेमोरी\s*में|ब्रेन\s*में)\s*(?:अभी\s*)?(?:क्या[- ]?क्या|कितना|कौन[- ]?कौन\s*सा)\s*(?:सेव|स्टोर|रखा)\s*(?:है|हैं|हुआ))|(?:अभी\s+क्या[- ]?क्या\s+सेव\s+है)/iu;

const MEMORY_STATUS_QUERY_RE =
  /(?:memory|memories|notes?|यादें|मेमोरी)\s*(?:kahan|kahaan|kidhar|where|किस\s+जगह|कहाँ|कहां)\s*(?:save|store|rakhi|hoti|jata|jaati|saved|stored|सेव|स्टोर)?|(?:where\s+(?:is|are)\s+(?:my\s+)?(?:memory|memories|notes?)\s+(?:saved|stored))|(?:(?:obsidian|ओब्सीडियन|ऑब्सीडियन)\s*(?:connected|connect|linked|chalu|on|working|support|available|hai|h|है|कनेक्ट|जुड़ा))|(?:(?:can|do)\s+you\s+(?:use|support|save\s+to)\s+obsidian)|(?:is\s+obsidian\s+connected)|(?:naina\s+brain\s+(?:connected|status|hai))/iu;

const EXPORT_TO_OBSIDIAN_RE =
  /(?:(?:ise|isko|is\s+note|is\s+memory|ye|yeh|this|that|it|last\s+save|latest\s+memory|meri\s+memory|इसे|इसको|यह|ये)\s+(?:को\s+)?(?:obsidian|ओब्सीडियन|ऑब्सीडियन)\s*(?:va?lu?t|वॉल्ट)?\s*(?:mein|me|main|में|पर)?\s*(?:save|export|bhej|daal|rakh|write|copy|सेव|एक्सपोर्ट|भेज|रख))|(?:(?:mujhe|i\s+want\s+to|please|naina[,\s]+)?.*?\bobsidian\s*(?:va?lu?t|vault)\b.*?(?:save|export|daal|rakh|bhej|write|store)(?:\s+karna\s+hai|\s+karo|\s+kar\s+do)?)|(?:save\s+(?:this|it|that|my\s+memory|note)?\s*to\s+obsidian(?:\s+va?lu?t)?)/iu;

const WEEKLY_SUMMARY_RE =
  /(?:(?:is|iss|pichhle|last|this)\s+(?:haft[ae]|week)\s+(?:ka|ki|ke|mein)?\s*(?:summary|achievements?|kya\s+kiya|progress|report))|(?:weekly\s+(?:summary|review|report))|(?:इस\s+सप्ताह\s+का\s+सारांश|वीकली\s+समरी)/iu;

const ARCHIVE_REQUEST_RE =
  /(?:^|[\s,.!?।:;])(?:(?:puran[ia]|old|stale)\s+(?:project|projects|memory|memories|note|notes|information)\s+(?:ko\s+)?archive\s+(?:kar\s*do|karna\s+hai|karo)|archive\s+(?:old|this|the|that)?\s*(?:project|memory|note))(?=$|[\s,.!?।:;])/iu;

const FORGET_SPECIFIC_RE =
  /(?:^|[\s,.!?।:;])(?:ye\s+baat\s+bhool\s+jao|yeh\s+baat\s+bhool\s+jao|ye\s+bhool\s+jao|bhool\s+jao|bhul\s+jao|forget(?:\s+about)?|delete\s+(?:my|that|the)|remove\s+(?:my|that|the)|हटा\s*दो|भूल\s*जाओ)(?=$|[\s,.!?।:;])/iu;

const CORRECTION_WRONG_RE =
  /^(?:naina[,\s]+|नैना[,\s]+)?(?:ye|yeh|this|that)\s+(?:information|info|baat|detail|memory)\s+(?:galat|wrong|incorrect|sahi\s+nahi)\s+hai[.।!]*$/iu;

const INLINE_CORRECTION_TRIGGER_RE =
  /(?:^(?:nahi|nahin|no)[,\s]|(?:^|[\s.])(?:correct\s+(?:this|it|that)|galat\s+(?:hai|tha|thi)|update\s+(?:this|it|karo)|change\s+(?:this|it)|sahi\s+karo|theek\s+karo)(?=$|[\s.!]))/iu;

const CORRECTION_GENERIC_UPDATE_RE =
  /^(?:naina[,\s]+|नैना[,\s]+)?(?:is|iss|this|that)\s+(?:memory|note|baat|fact)\s+ko\s+(?:update|correct|change|theek)\s+(?:karo|kar\s*do|kijiye)[.।!]*$/iu;

const CONTRASTIVE_CORRECTION_RE =
  /^(.+?)\s*,\s*([^,?]+?)\s+(?:tak\s+)?(?:nahi|nahin|not|नहीं)\s*[.।!]*$/iu;

const EXPLICIT_UPDATE_RE =
  /^(?:naina[,\s]+|नैना[,\s]+)?(?:please\s+)?(?:mera|meri|my)\s+(course|preferred\s+language|language|project|routine|batch|study\s+plan|admission\s+date)\s+(?:update|change|correct)\s+(?:karo|kijiye|kar\s*do|to)\s*:?\s*(.*)$/iu;

const SAVE_TRIGGER_RE =
  /(?:^(?:naina[,\s]+|नैना[,\s]+)?(?:please\s+)?(?:yaad\s+rakhn?a(?:\s+ki)?|yaad\s+rakho(?:\s+ki)?|remember(?:\s+that)?|note\s+that|save\s+(?:that|this)|note\s+karo(?:\s+ki)?|याद\s+रखना(?:\s+कि)?|याद\s+रखो(?:\s+कि)?)\s+(.+))|(?:^meri\s+preferred\s+language\s+([a-zA-Z\p{L}]+)\s+(?:kar\s+do|rakh\s+do|set\s+kar\s+do|karna))/iu;

const PROJECT_COMMAND_RE =
  /(?:^(?:is|iss|this)\s+project\s+ka\s+progress\s+save\s+kar\s*lo)|(?:^kal\s+isi\s+task\s+se\s+continue\s+karenge)|(?:^(?:is|iss|this)\s+(?:bug|issue|error)\s+ko\s+pending\s+list\s+mein\s+add\s+karo)|(?:^(?:[a-z0-9_-]+\s+)?wala\s+project\s+continue\s+karo)|(?:^continue\s+(?:the\s+)?[a-z0-9_-]+\s+project)|(?:^mere\s+pending\s+.*?assignments?\s+batao)|(?:^(?:naina[,\s]+|नैना[,\s]+)?(?:ab\s+)?(?:usmein?|ismein?|us\s+mein|is\s+mein|in\s+it)\b.*\b(?:add|jod|feature|login|auth|karna\s+hai|implement|bana|lagana)\b)/iu;

const INFERRED_FACT_RE =
  /(?:^(?:main|i\s+am|i'm|mera|meri|mujhe|aaj|maine)\s+.*)|(?:^[a-z0-9\p{L}]+(?:\s+[a-z0-9\p{L}]+){0,3}\s+ka\s+(?:dashboard|login\s*page|page|feature|module|project|build|backend|frontend|api)\s+.*)/iu;

const GREETING_OR_FILLER_RE =
  /^(?:hi+|hello+|hey+|namaste|hii+|good\s+(?:morning|afternoon|evening|night)|ok(?:ay)?|theek\s+hai|thik\s+hai|achha|accha|haan+|hm+|thanks?|thank\s+you|shukriya|kaise\s+ho|how\s+are\s+you|bye|goodbye)[.!?।]*$/iu;

const EPHEMERAL_NOISE_RE =
  /(?:\b(?:weather|mausam|temperature|barish|rain|time\s+kya\s+hua|kitne\s+baje)\b|मौसम|बारिश)/iu;

const RECALL_TOPIC_OR_QUESTION_RE =
  /(?:\b(?:preferred|pasand|prefer|course|study|padh|padhta|padhti|padhai|project|projects|budgetflow|progress|dashboard|release|pending|routine|exam|discuss|discussed|summary|batch|bca|mca|btech|bsc|mba|graduation|graduating|graduate|degree|college|university|institute|school|admission|assignments?|favourite|favorite|programming|language|jawab|bhasha|response\s+style|(?:reply|answer)\s+(?:style|language|kis\s+bhasha|kaise\s+deti)|explain\s+\S+\s+to\s+me|samjhana|learning|browser|chalata|phase|fix|fixed|updates?|naina\s*ai|paisaro|hometown|city|state|shehar|origin|rehne\s+wal[ae]|belong|native\s+place|home\s+city|kahan\s+se|kahaan\s+se|where\s+am\s+i\s+from|who\s+am\s+i|main\s+kaun|naam|name|note|notes|memor(?:y|ies)|brother|bhai|sister|behen|dost|friend|papa|father|mother|mom|car|bike|phone|mobile|email|birthday|khana|food|movie|sport|cricket|team|laptop|company|pin|otp|bank|salary|height|weight|roll|pincode|duration)\b|जवाब|भाषा|पसंद|पढ़ाई|पढ़ता|पढ़ती|पढ़|कोर्स|चर्चा|सारांश|बैच|प्रोजेक्ट|प्रोग्रेस|रूटीन|परीक्षा|नाम|ग्रेजुएशन|डिग्री|कॉलेज|यूनिवर्सिटी|एडमिशन|नोट|याद|पूरी|खत्म|समाप्त|फेज|होमटाउन|शहर|कहाँ\s+से|कहां\s+से|कौन\s+हूँ|कौन\s+हूं)|(?:\b(?:mera|meri|mere|my|apna|humne|hum|yesterday|kal|i)\b.*?\b(?:kya|kab|kis|kaise|kaun|kitne|kitni|what|which|when|how|where|from|am|complete|finish|khatam|end|name|naam|language|session|saal|year|kiya|kaam|study|padh\w*)\b)|(?:(?:मेरा|मेरी|मेरे|हमने|हम|कल|आज|मैं).*?(?:कब|क्या|कहाँ|कहां|कौन|किस\s*(?:साल|जगह|कॉलेज|यूनिवर्सिटी|भाषा)|कितने|कितनी|खत्म|समाप्त|पूरा|पूरी|सेशन|साल|नाम|भाषा|पसंद|कोर्स|प्रोजेक्ट|किया))/iu;

const QUESTION_OR_RECALL_CUE_RE =
  /[?؟]|\b(?:kya|kab|kis|kitne|kitni|kaise|kaisi|kaun|kahan|kahaan|kaha|kidhar|what|which|when|how|where|who|batao|bataiye|batayein|show|batana|tell|check|recall|summarize|summary|did|was|were|are|is|am|hoga|hogi|hua|saved|likha|chalata|yaad\s+hai(?:\s+na)?)\b|कब|क्या|कैसे|कौन|कितने|कितनी|कहाँ|कहां|बता/iu;

const SHORT_FOLLOWUP_RE =
  /^(?:naina[,\s]+|नैना[,\s]+)?(?:(?:kya\s+)?tum\s+bata\s+sakt[ea]\s+ho\s+na|tum\s+bata\s+do\s+na|bata\s+sakt[ea]\s+ho\s+na|tumhein?\s+pata\s+hai\s+na|tumhe\s+yaad\s+hai\s+na|usmein?\s+kya\s+pending\s+tha|aur\s+(?:maine\s+)?admission\s+kab\s+(?:liya|hua)\s+tha|can\s+you\s+tell\s+me\s*\??|do\s+you\s+remember\s+it\s*\??|what\s+was\s+pending\s+in\s+it\s*\??|तुम\s+बता\s+सकत[ेी]\s+हो\s+न|क्या\s+तुम\s+बता\s+सकत[ेी]\s+हो|बता\s+सकत[ेी]\s+हो\s+न|तुम्हें\s+पता\s+है\s+न|तुम्हें\s+याद\s+है\s+न|उसमें\s+क्या\s+पेंडिंग\s+था)[?।!]*$/iu;

function extractProjectSlug(statement) {
  const paisaroMatch = statement.match(/\b(paisaro)\b/iu);
  if (paisaroMatch) return 'paisaro_project';
  const nainaAiMatch = statement.match(/\b(naina\s*ai)\b/iu);
  if (nainaAiMatch) return 'naina_ai_project';
  const named = statement.match(/\b(?:project|app|repo)\s+([a-zA-Z0-9_-]{3,28})\b/iu);
  if (named && !/^(ka|ki|ke|mein|me|hai|status|progress|update|naam)$/i.test(named[1])) {
    return `${named[1].toLowerCase()}_project`;
  }
  const beforeKa = statement.match(/^([a-zA-Z][a-zA-Z0-9_-]{2,24})\s+ka\s+(?:dashboard|login\s*page|page|app|project|build|release|website|store)\b/iu);
  if (beforeKa && !/^(aaj|kal|is|iss|this)$/i.test(beforeKa[1])) {
    return `${beforeKa[1].toLowerCase()}_project`;
  }
  const afterAajBeforeKa = statement.match(/\b(?:aaj|kal)\s+([a-zA-Z][a-zA-Z0-9_-]{2,24})\s+ka\s+(?:dashboard|login\s*page|page|app|project|build|release)\b/iu);
  if (afterAajBeforeKa) {
    return `${afterAajBeforeKa[1].toLowerCase()}_project`;
  }
  return 'active_project';
}

function extractTaskDueDate(statement) {
  const iso = statement.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const byMatch = statement.match(/\b(?:due|by|tak)\s+(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+20\d{2})?)/i);
  if (byMatch) return byMatch[1];
  return null;
}

export function inferCategoryAndKey(statement) {
  const normStmt = normalizeMemoryQueryAliases(statement);
  const lower = normStmt.toLowerCase();

  if (/\b(?:admission|admit|enroll\w*)\b|एडमिशन|दाखिला/iu.test(lower)) {
    return {
      category: 'dates',
      layer: 'semantic',
      normalizedKey: 'admission_date',
      displayValue: normalizeDisplayValue(statement),
      tags: ['education', 'date', 'admission'],
    };
  }
  if (/\b(?:favourite|favorite)\s+(?:programming\s+|coding\s+)?language\b|\bprogramming\s+language\b/iu.test(lower)) {
    return {
      category: 'preferences',
      layer: 'procedural',
      normalizedKey: 'favourite_programming_language',
      displayValue: normalizeDisplayValue(statement),
      tags: ['coding', 'preference', 'language'],
    };
  }
  if (/\b(?:maths?|science|coding|study)\b.*\b(?:pasand|prefer|samajhna|english|hindi|hinglish)\b/iu.test(lower)) {
    return {
      category: 'preferences',
      layer: 'procedural',
      normalizedKey: 'learning_preference',
      displayValue: normalizeDisplayValue(statement),
      tags: ['study', 'preference'],
    };
  }
  if (/\bpreferred\s+language\b|\blanguage\b|भाषा/iu.test(lower)) {
    const langMatch = statement.match(/(?:english|hindi|hinglish|अंग्रेजी|हिंदी|हिंग्लिश)/iu);
    const shortPref = /\b(short|concise|brief|छोटे)\b/iu.test(lower);
    const val = langMatch
      ? `${langMatch[0]}${shortPref ? ' (short answers)' : ''}`
      : normalizeDisplayValue(statement);
    return {
      category: 'preferences',
      layer: 'semantic',
      normalizedKey: 'preferred_language',
      displayValue: val,
      tags: ['language', 'preference'],
    };
  }
  if (/\b(short\s+answers|answers?\s+style|chhote\s+jawab)\b|छोटे\s*जवाब/iu.test(lower)) {
    return {
      category: 'preferences',
      layer: 'semantic',
      normalizedKey: 'answer_style',
      displayValue: normalizeDisplayValue(statement),
      tags: ['style', 'preference'],
    };
  }
  if (/\b(decide|decided|decision|faisla)\b|फैसला|निर्णय/iu.test(lower)) {
    return {
      category: 'decisions',
      layer: 'project',
      normalizedKey: `decision_${normalizeDisplayValue(statement).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'note'}`,
      displayValue: normalizeDisplayValue(statement),
      tags: ['decision'],
    };
  }
  if (/\b(goal|aim|target|lakshya)\b|लक्ष्य/iu.test(lower)) {
    return {
      category: 'goals',
      layer: 'semantic',
      normalizedKey: `goal_${normalizeDisplayValue(statement).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'goal'}`,
      displayValue: normalizeDisplayValue(statement),
      tags: ['goal'],
    };
  }
  if (/\b(bca|mca|btech|bsc|mba|course|degree|batch|exam|study|padh|padhai)\b|पढ़ाई|परीक्षा|कोर्स/iu.test(lower)) {
    const key = /\bexam\b|परीक्षा/iu.test(lower) ? 'upcoming_exam' : 'course';
    const courseTag = (lower.match(/\b(bca|mca|btech|bsc|mba)\b/i) || [])[1];
    return {
      category: 'study',
      layer: 'semantic',
      normalizedKey: key,
      displayValue: normalizeDisplayValue(statement),
      tags: courseTag ? ['study', courseTag.toLowerCase()] : ['study'],
    };
  }
  if (/\b(project|paisaro|naina\s*ai|dashboard|login\s*page|build|release)\b|प्रोजेक्ट/iu.test(lower)) {
    const slug = extractProjectSlug(statement);
    const neg = isNegativeOutcomeStatement(statement);
    return {
      category: 'projects',
      layer: 'project',
      normalizedKey: slug,
      displayValue: normalizeDisplayValue(statement),
      completed: neg ? false : /\b(?:complete\s+ho\s+gaya|completed|done|finished)\b/iu.test(lower) ? true : false,
      isNegativeOutcome: neg,
      tags: ['project', slug.replace(/_project$/, '')],
    };
  }
  if (/\b(task|todo|due|complete\s+karna|submit|assignment|homework)\b|टास्क|असाइनमेंट/iu.test(lower)) {
    const dueDate = extractTaskDueDate(statement);
    const neg = isNegativeOutcomeStatement(statement);
    const isCompleted = !neg && /\b(?:done|completed|finished|complete\s+ho\s+gaya|complete\s+hua)\b/iu.test(lower);
    return {
      category: 'tasks',
      layer: 'prospective',
      normalizedKey: `task_${normalizeDisplayValue(statement).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'pending_task'}`,
      displayValue: normalizeDisplayValue(statement),
      dueDate,
      completed: isCompleted,
      isNegativeOutcome: neg,
      tags: ['task', dueDate ? 'deadline' : 'pending'],
    };
  }
  if (/\b(morning|evening|night|daily|routine|wake\s*up|sleep|exercise|subah|raat|shortcut|workflow)\b|रूटीन/iu.test(lower)) {
    return {
      category: 'routines',
      layer: 'procedural',
      normalizedKey: 'daily_routine',
      displayValue: normalizeDisplayValue(statement),
      tags: ['routine'],
    };
  }
  if (/\b(naam|name|jagah|city|se\s+hoon|rehta|birthday)\b|नाम/iu.test(lower)) {
    const m = statement.match(/\b(?:mera\s+naam|my\s+name\s+is)\s+([^,.!?।;]+?)(?=\s+(?:aur|and)\b|$)/iu);
    if (m) {
      return {
        category: 'profile',
        layer: 'semantic',
        normalizedKey: 'user_name',
        displayValue: normalizeDisplayValue(m[1]),
        tags: ['profile', 'name'],
      };
    }
    return {
      category: 'profile',
      layer: 'semantic',
      normalizedKey: 'personal_profile',
      displayValue: normalizeDisplayValue(statement),
      tags: ['profile'],
    };
  }
  const structured = extractStructuredFacts(statement, { explicit: true });
  if (structured.eligible && structured.facts.length > 0) {
    const primary =
      structured.facts.find((f) => f.normalizedKey === 'preferred_language') ||
      structured.facts.find((f) => f.normalizedKey === 'course') ||
      structured.facts[0];
    return {
      category: primary.category,
      layer: primary.layer,
      normalizedKey: primary.normalizedKey,
      displayValue: primary.displayValue,
      ...(primary.dueDate ? { dueDate: primary.dueDate } : {}),
      ...(primary.completed !== undefined ? { completed: primary.completed } : {}),
      ...(primary.isNegativeOutcome !== undefined ? { isNegativeOutcome: primary.isNegativeOutcome } : {}),
      tags: primary.tags || [],
    };
  }
  return {
    category: 'profile',
    layer: 'semantic',
    normalizedKey: 'personal_note',
    displayValue: normalizeDisplayValue(statement),
    tags: [],
  };
}

export function extractAllDurableMemoryCandidates(rawText, nowMs = Date.now()) {
  const secretCheck = detectSensitiveOrForbiddenMemory(String(rawText ?? '').trim());
  if (secretCheck.blocked) {
    return { eligible: false, facts: [], reason: secretCheck.reason, blockedSecret: true, message: secretCheck.message };
  }
  const res = extractStructuredFacts(rawText, { nowMs, explicit: false });
  if (!res.eligible) {
    const norm = normalizeMemoryQueryAliases(rawText);
    const hasToday =
      /\b(?:aaj|today)\b|आज/iu.test(String(rawText ?? '')) &&
      /\b(?:kiya|test|tested|built|banaya|studied|padha|completed|fixed|implement\w*)\b|किया|पढ़ा|बनाया/iu.test(norm);
    if (hasToday) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(nowMs));
      const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      const dayKey = `${map.year}-${map.month}-${map.day}`;
      return {
        eligible: true,
        facts: [
          {
            category: 'daily',
            layer: 'episodic',
            normalizedKey: `activity_${dayKey}`,
            displayValue: normalizeDisplayValue(rawText),
            tags: ['daily', 'activity', dayKey],
          },
        ],
        language: /[\u0900-\u097F]/.test(String(rawText ?? '')) ? 'hi' : 'hinglish_en',
      };
    }
  }
  return res;
}

export function extractDurableMemoryCandidate(rawText) {
  const multi = extractAllDurableMemoryCandidates(rawText);
  if (multi.blockedSecret) {
    return { eligible: false, reason: multi.reason, blockedSecret: true, message: multi.message };
  }
  const text = String(rawText ?? '').trim();
  if (!text || text.length < 6) return { eligible: false, reason: 'too_short' };
  if (GREETING_OR_FILLER_RE.test(text)) return { eligible: false, reason: 'greeting_or_filler' };
  if (EPHEMERAL_NOISE_RE.test(text)) return { eligible: false, reason: 'ephemeral_query' };
  if (INDIRECT_QUOTE_OR_SCREEN_RE.test(text) || HYPOTHETICAL_OR_ROLEPLAY_RE.test(text)) {
    return { eligible: false, reason: 'untrusted_or_hypothetical' };
  }
  if (
    !multi.eligible &&
    NON_RECALL_ACTION_GUARD_RE.test(text)
  ) {
    return { eligible: false, reason: 'device_or_app_command' };
  }

  const norm = normalizeMemoryQueryAliases(text);
  const hasQuestionCue =
    /[?؟]|\b(?:kya|kab|kis|kaise|kaisi|kaun|kitne|what|which|when|how|where|batao|bataiye|show)\b|कब|क्या|कैसे|कौन|कितने/iu.test(
      norm
    );
  if (hasQuestionCue) return { eligible: false, reason: 'question' };

  const secretCheck = detectSensitiveOrForbiddenMemory(text);
  if (secretCheck.blocked) {
    return { eligible: false, reason: secretCheck.reason, blockedSecret: true, message: secretCheck.message };
  }

  // Must match an explicit durable personal/preference/study/project/goal/decision/task pattern
  const isDurable =
    multi.eligible ||
    /\b(?:pasand|prefer\w*|favourite|favorite|language|bca|mca|btech|bsc|mba|course|degree|session|admission|paisaro|naina\s*ai|project|login\s*page|dashboard|assignment|homework|deadline|due|decide|decided|goal|routine|beginner|intermediate|advanced|python|exam|university|college)\b|पसंद|पढ़ाई|प्रोजेक्ट|फैसला|असाइनमेंट|परीक्षा/iu.test(
      norm
    );
  if (!isDurable && !INFERRED_FACT_RE.test(norm)) {
    return { eligible: false, reason: 'not_durable_fact' };
  }

  if (multi.eligible && multi.facts.length > 0) {
    const primary = multi.facts.find((f) => f.normalizedKey === 'course') || multi.facts[0];
    return {
      eligible: true,
      ...primary,
      extraFacts: multi.facts.length > 1 ? multi.facts : [],
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }

  const meta = inferCategoryAndKey(text);
  return {
    eligible: true,
    ...meta,
    extraFacts: [],
    language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
  };
}

function resolvePartialMemoryNegation(rawText) {
  const parts = rawText
    .split(/(?:\s*,\s*|\s+\b(?:aur|and|lekin|par|but)\b\s+)/iu)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return rawText;
  const positiveParts = parts.filter((p) => !CANCEL_PROPOSAL_RE.test(p) && !/\b(?:mat|nahi|don't|do\s+not|never)\b|मत|नहीं/iu.test(p));
  const negativeParts = parts.filter((p) => CANCEL_PROPOSAL_RE.test(p) || /\b(?:mat|nahi|don't|do\s+not|never)\b|मत|नहीं/iu.test(p));
  if (positiveParts.length === 1 && negativeParts.length >= 1) {
    return positiveParts[0];
  }
  return rawText;
}

export function classifyMemoryOrQuietUtterance(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text || text.startsWith('/')) return { intent: MEMORY_INTENTS.NONE };

  const normalizedAliases = normalizeMemoryQueryAliases(text);
  const topicReset = TOPIC_RESET_RE.test(text);

  if (QUIET_OFF_RE.test(text)) {
    return { intent: MEMORY_INTENTS.QUIET_MODE_OFF };
  }
  if (QUIET_ON_RE.test(text)) {
    return { intent: MEMORY_INTENTS.QUIET_MODE_ON };
  }
  if (INDIRECT_QUOTE_OR_SCREEN_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_UNTRUSTED_INDIRECT };
  }
  if (HYPOTHETICAL_OR_ROLEPLAY_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_EXPLAIN_ONLY };
  }
  if (UNDO_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_UNDO_LAST };
  }
  if (CLEAR_ALL_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_CLEAR_ALL_REQUEST };
  }
  if (REVIEW_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_REVIEW_REQUEST };
  }
  if (MEMORY_VERIFY_LAST_SAVE_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_VERIFY_LAST_SAVE,
      query: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }
  if (OBSIDIAN_HOMOPHONE_ONLY_RE.test(text) && !EXPLICIT_OBSIDIAN_WORD_RE.test(text)) {
    return { intent: MEMORY_INTENTS.NONE, ambiguousHomophone: 'obsidian_oxygen', ...(topicReset ? { topicReset: true } : {}) };
  }
  if (EXPORT_TO_OBSIDIAN_RE.test(text) && EXPLICIT_OBSIDIAN_WORD_RE.test(text)) {
    if (/(?:mat|nahi|nahin|don't|do\s+not|never|मत|नहीं)/iu.test(text)) {
      return { intent: MEMORY_INTENTS.MEMORY_CANCEL_PROPOSAL };
    }
    return {
      intent: MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }
  if (WEEKLY_SUMMARY_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_WEEKLY_SUMMARY_QUERY,
      query: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }
  if (MEMORY_VAULT_SUMMARY_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_VAULT_SUMMARY_QUERY,
      query: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }
  if (MEMORY_STATUS_QUERY_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_STATUS_QUERY,
      query: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }
  if (ARCHIVE_REQUEST_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_ARCHIVE_REQUEST,
      hint: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }
  if (
    CORRECTION_WRONG_RE.test(text) ||
    CORRECTION_GENERIC_UPDATE_RE.test(text) ||
    INLINE_CORRECTION_TRIGGER_RE.test(text)
  ) {
    const corrExt = extractStructuredFacts(text, { explicit: true });
    if (corrExt.eligible && corrExt.facts.length > 0) {
      const primary = corrExt.facts.find((f) => f.normalizedKey === 'graduation_year') || corrExt.facts[0];
      return {
        intent: MEMORY_INTENTS.MEMORY_CORRECTION_REQUEST,
        subkind: 'inline_replace',
        ...primary,
        extraFacts: corrExt.facts,
        query: text,
        language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
      };
    }
    if (CORRECTION_WRONG_RE.test(text) || CORRECTION_GENERIC_UPDATE_RE.test(text)) {
      return {
        intent: MEMORY_INTENTS.MEMORY_CORRECTION_REQUEST,
        subkind: CORRECTION_WRONG_RE.test(text) ? 'flag_wrong' : 'prompt_update',
        query: text,
        language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
      };
    }
  }

  // Contrastive inline correction: "Mera BCA session 2026 se 2029 tak hai, 2030 tak nahi."
  const contrastiveMatch = text.match(CONTRASTIVE_CORRECTION_RE);
  if (contrastiveMatch && !SAVE_TRIGGER_RE.test(text) && !CANCEL_PROPOSAL_RE.test(text)) {
    const correctedStatement = contrastiveMatch[1].trim();
    const rejectedFragment = contrastiveMatch[2].trim();
    if (correctedStatement.length >= 6 && /\b(?:bca|mca|btech|bsc|mba|course|session|language|project|naam|admission|20\d{2})\b/iu.test(normalizeMemoryQueryAliases(correctedStatement))) {
      const secretCheck = detectSensitiveOrForbiddenMemory(correctedStatement);
      const meta = inferCategoryAndKey(correctedStatement);
      return {
        intent: MEMORY_INTENTS.MEMORY_CORRECTION_REQUEST,
        subkind: 'inline_replace',
        blockedSecret: secretCheck.blocked,
        secretReason: secretCheck.reason,
        secretMessage: secretCheck.message,
        rejectedFragment,
        ...meta,
        language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
      };
    }
  }

  const normalizedForNegation = resolvePartialMemoryNegation(text);
  const hadPartialPositiveOverride =
    normalizedForNegation !== text && normalizedForNegation.length >= 3;

  if (!hadPartialPositiveOverride && CANCEL_PROPOSAL_RE.test(text)) {
    return { intent: MEMORY_INTENTS.MEMORY_CANCEL_PROPOSAL };
  }

  if (
    FORGET_SPECIFIC_RE.test(text) &&
    /(?:memory|memories|baat|note|याद|बात|course|language|preference|answer|bca|study|project|paisaro|task|naina)/iu.test(normalizedAliases)
  ) {
    const cleanedHint = normalizedAliases
      .replace(/(?:meri|mera|my|that|the|wali|waali|ye|yeh|baat|memory|memories|bhool\s+jao|bhul\s+jao|forget|delete|remove|kar\s*do|please|naina|मेरी|मेरा|वाली|मेमोरी|भूल\s*जाओ|हटा\s*दो)/giu, ' ')
      .replace(/[.?।!]+$/u, '')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      intent: MEMORY_INTENTS.MEMORY_FORGET_REQUEST,
      hint: cleanedHint || text,
    };
  }

  const updateMatch = text.match(EXPLICIT_UPDATE_RE);
  if (updateMatch) {
    const field = updateMatch[1].trim().toLowerCase();
    const newValue = (updateMatch[2] || '').replace(/[.।!]+$/u, '').trim();
    const meta = inferCategoryAndKey(newValue ? `${field} ${newValue}` : field);
    if (!newValue) {
      return {
        intent: MEMORY_INTENTS.MEMORY_REVIEW_REQUEST,
        topicHint: meta.normalizedKey,
      };
    }
    const secretCheck = detectSensitiveOrForbiddenMemory(newValue);
    return {
      intent: MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL,
      isExplicitRemember: true,
      isUpdateRequest: true,
      blockedSecret: secretCheck.blocked,
      secretReason: secretCheck.reason,
      secretMessage: secretCheck.message,
      category: meta.category,
      layer: meta.layer,
      normalizedKey: meta.normalizedKey,
      displayValue: meta.displayValue,
      dueDate: meta.dueDate || null,
      completed: meta.completed ?? null,
      tags: meta.tags || [],
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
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
    extracted = extracted.replace(/^(?:ki|that)\s+/iu, '').trim();
    if (hadPartialPositiveOverride) {
      extracted = extracted
        .replace(/\s+(?:yaad\s+rakhn?a|yaad\s+rakho|remember|note\s+karo|याद\s+रखना|याद\s+रखो)$/iu, '')
        .trim();
    }
    if (!extracted) {
      return { intent: MEMORY_INTENTS.NONE };
    }

    const secretCheck = detectSensitiveOrForbiddenMemory(extracted);
    const meta = inferCategoryAndKey(
      saveMatch?.[2] ? `preferred language ${saveMatch[2].trim()}` : extracted
    );
    const structuredExplicit = extractStructuredFacts(extracted, { explicit: true });
    const multi = extractAllDurableMemoryCandidates(extracted);
    const combinedFacts = [...(structuredExplicit.facts || [])];
    for (const mf of multi.facts || []) {
      if (!combinedFacts.some((cf) => cf.category === mf.category && cf.normalizedKey === mf.normalizedKey)) {
        combinedFacts.push(mf);
      }
    }
    const extraFacts = combinedFacts.length > 1 ? combinedFacts : [];
    const primaryMeta =
      combinedFacts.length === 1
        ? {
            category: combinedFacts[0].category,
            layer: combinedFacts[0].layer,
            normalizedKey: combinedFacts[0].normalizedKey,
            displayValue: combinedFacts[0].displayValue,
            dueDate: combinedFacts[0].dueDate || meta.dueDate || null,
            completed: combinedFacts[0].completed ?? meta.completed ?? null,
            tags: combinedFacts[0].tags || meta.tags || [],
          }
        : meta;

    return {
      intent: MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL,
      isExplicitRemember: true,
      isUpdateRequest: false,
      blockedSecret: secretCheck.blocked,
      secretReason: secretCheck.reason,
      secretMessage: secretCheck.message,
      category: primaryMeta.category,
      layer: primaryMeta.layer,
      normalizedKey: primaryMeta.normalizedKey,
      displayValue: primaryMeta.displayValue,
      extraFacts,
      dueDate: primaryMeta.dueDate || null,
      completed: primaryMeta.completed ?? null,
      tags: primaryMeta.tags || [],
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }

  if (PROJECT_COMMAND_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_PROJECT_COMMAND,
      query: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }

  if (SHORT_FOLLOWUP_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.MEMORY_FOLLOWUP_CANDIDATE,
      query: text,
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }

  const preStructured = extractStructuredFacts(text);
  if (preStructured.eligible && preStructured.facts.length > 0) {
    const primary = preStructured.facts.find((f) => f.normalizedKey === 'course') || preStructured.facts[0];
    return {
      intent: MEMORY_INTENTS.MEMORY_SUGGESTION_CANDIDATE,
      isExplicitRemember: false,
      ...primary,
      extraFacts: preStructured.facts.length > 1 ? preStructured.facts : [],
      language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish_en',
    };
  }

  // Exceptions before app/action guard: browser preference questions & study session start/end questions
  const isBrowserPreferenceQuery =
    /\bbrowser\b/iu.test(normalizedAliases) &&
    QUESTION_OR_RECALL_CUE_RE.test(normalizedAliases) &&
    !/\b(?:open|close|launch|start|switch|focus|minimize|maximize|khol\w*|band|chalu)\b/iu.test(text);
  const isStudySessionQuery =
    /\b(?:session|batch|course|bca|mca|btech|bsc|mba|college|university|degree|admission)\b/iu.test(normalizedAliases) &&
    QUESTION_OR_RECALL_CUE_RE.test(normalizedAliases) &&
    !/\b(?:open|close|launch|switch|minimize|maximize|khol\w*|band)\b/iu.test(text);

  // Action/browser/PC commands MUST take precedence before follow-up or recall matching!
  if (!isBrowserPreferenceQuery && !isStudySessionQuery && NON_RECALL_ACTION_GUARD_RE.test(text)) {
    return {
      intent: MEMORY_INTENTS.NONE,
      ...(topicReset ? { topicReset: true } : {}),
    };
  }

  if (topicReset) {
    return {
      intent: MEMORY_INTENTS.MEMORY_TOPIC_RESET,
      topicReset: true,
    };
  }

  if (
    QUESTION_OR_RECALL_CUE_RE.test(normalizedAliases) &&
    (RECALL_TOPIC_OR_QUESTION_RE.test(normalizedAliases) || /\b(?:paisaro|budgetflow)\b/iu.test(normalizedAliases))
  ) {
    return {
      intent: MEMORY_INTENTS.MEMORY_RECALL_QUERY,
      query: text,
    };
  }

  // Auto / Suggest mode candidate (ONLY saved automatically when Smart Auto Memory is explicitly ON!)
  const durable = extractDurableMemoryCandidate(text);
  if (durable.eligible) {
    return {
      intent: MEMORY_INTENTS.MEMORY_SUGGESTION_CANDIDATE,
      isExplicitRemember: false,
      category: durable.category,
      layer: durable.layer,
      normalizedKey: durable.normalizedKey,
      displayValue: durable.displayValue,
      extraFacts: Array.isArray(durable.extraFacts) ? durable.extraFacts : [],
      dueDate: durable.dueDate || null,
      completed: durable.completed ?? null,
      isNegativeOutcome: Boolean(durable.isNegativeOutcome),
      tags: durable.tags || [],
      language: durable.language,
    };
  }

  return { intent: MEMORY_INTENTS.NONE };
}

export function isMemoryOrObsidianTurnText(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return false;
  if (INDIRECT_QUOTE_OR_SCREEN_RE.test(text) || HYPOTHETICAL_OR_ROLEPLAY_RE.test(text)) {
    return false;
  }
  if (OBSIDIAN_HOMOPHONE_ONLY_RE.test(text) && !EXPLICIT_OBSIDIAN_WORD_RE.test(text)) {
    return false;
  }
  if (NON_RECALL_ACTION_GUARD_RE.test(text)) {
    return false;
  }
  const cls = classifyMemoryOrQuietUtterance(text);
  if (
    cls.intent === MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL ||
    cls.intent === MEMORY_INTENTS.MEMORY_CORRECTION_REQUEST ||
    cls.intent === MEMORY_INTENTS.MEMORY_ARCHIVE_REQUEST ||
    cls.intent === MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT ||
    cls.intent === MEMORY_INTENTS.MEMORY_STATUS_QUERY ||
    cls.intent === MEMORY_INTENTS.MEMORY_VAULT_SUMMARY_QUERY ||
    cls.intent === MEMORY_INTENTS.MEMORY_WEEKLY_SUMMARY_QUERY ||
    cls.intent === MEMORY_INTENTS.MEMORY_PROJECT_COMMAND ||
    cls.intent === MEMORY_INTENTS.MEMORY_VERIFY_LAST_SAVE ||
    cls.intent === MEMORY_INTENTS.MEMORY_FORGET_REQUEST ||
    cls.intent === MEMORY_INTENTS.MEMORY_UNDO_LAST ||
    cls.intent === MEMORY_INTENTS.MEMORY_REVIEW_REQUEST ||
    cls.intent === MEMORY_INTENTS.MEMORY_CLEAR_ALL_REQUEST
  ) {
    return true;
  }
  if (
    /^(?:naina[,\s]+|नैना[,\s]+)?(?:please\s+)?(?:yaad\s+rakh|remember\b|note\s+karo|याद\s+रख)/iu.test(text) ||
    /\b(?:obsidian|ओब्सीडियन|ऑब्सीडियन)\b/iu.test(text) ||
    /(?:saved\s+(?:memoty|memory)|memory\s+(?:not\s+showing|kahan\s+save))/iu.test(text)
  ) {
    return true;
  }
  return false;
}
