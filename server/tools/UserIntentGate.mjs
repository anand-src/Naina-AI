import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../memory/MemoryIntentClassifier.mjs';

export function parseAssistantSpeechVolumeIntent(rawText) {
  const text = String(rawText || '').trim();
  if (!text || INDIRECT_QUOTE_REGEX.test(text) || HYPOTHETICAL_REGEX.test(text) ||
      NEGATION_REGEX.test(text) || REPORTED_COMMAND_RE.test(text)) return null;
  // Never steal explicit Windows / system / speaker volume commands.
  if (
    /\b(?:system|windows|pc|computer|laptop|master|speaker|speakers|headphone|headphones)\s+(?:volume|sound|audio)\b/iu.test(
      text
    )
  ) {
    return null;
  }
  const louder =
    /\b(?:speak\s+louder|talk\s+louder|louder\s+please|thoda\s+(?:tez|zor\s+se|zyada)\s+bol\w*|tez\s+bol\w*|zor\s+se\s+bol\w*|apni\s+(?:awaz|awaaz|voice)\s+(?:badha\w*|tez|zyada)|(?:naina|your)\s+(?:voice|volume)\s+(?:up|louder|higher)|increase\s+your\s+volume)\b|(?:तेज़|ज़ोर\s+से)\s+बोलो|अपनी\s+आवाज़\s+(?:बढ़ा|तेज़)/iu.test(
      text
    );
  const softer =
    /\b(?:speak\s+(?:softer|quieter|slowly)|talk\s+(?:softer|quieter)|softer\s+please|thoda\s+(?:dheere|halke|kam)\s+bol\w*|dheere\s+bol\w*|halke\s+bol\w*|apni\s+(?:awaz|awaaz|voice)\s+(?:kam|dheemi|dheere)|(?:naina|your)\s+(?:voice|volume)\s+(?:down|softer|lower|quieter)|(?:decrease|lower)\s+your\s+volume)\b|(?:धीरे|हल्के)\s+बोलो|अपनी\s+आवाज़\s+(?:कम|धीमी)/iu.test(
      text
    );
  if (louder && softer) return null;
  if (louder) return { action: 'louder', delta: 0.25 };
  if (softer) return { action: 'softer', delta: -0.25 };
  return null;
}

export const INTENT_CATEGORIES = {
  DIRECT_ACTION: 'DIRECT_ACTION',
  POLITE_ACTION: 'POLITE_ACTION',
  CLOSE_ACTION: 'CLOSE_ACTION',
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
  brave: ['brave browser', 'brave', 'ब्रेव'],
  firefox: ['mozilla firefox', 'firefox', 'फायरफॉक्स'],
  whatsapp: ['whats app', 'whatsapp', 'watsapp', 'व्हाट्सएप'],
  'whatsapp beta': ['whatsapp preview', 'whatsapp beta', 'व्हाट्सएप बीटा'],
  notepad: ['note pad', 'notepad', 'नोटपैड', 'नोट पैड'],
  calculator: ['calculator', 'calc', 'कैलकुलेटर', 'कैलक्यूलेटर'],
  explorer: ['file explorer', 'file explore', 'my computer', 'this pc', 'explorer', 'files', 'फाइल एक्सप्लोरर', 'एक्सप्लोरर'],
  vscode: ['visual studio code', 'vs code', 'vscode', 'code', 'वीएस कोड', 'वी एस कोड'],
  antigravity: ['antigravity', 'agy', 'एंटीग्रेविटी', 'एंटिग्रैविटी'],
  settings: ['windows settings', 'system settings', 'settings', 'विंडोज सेटिंग्स', 'सेटिंग्स'],
  paint: ['ms paint', 'mspaint', 'paint', 'एमएस पेंट', 'पेंट'],
};

const SITE_SHORTCUT_URLS = {
  google: 'https://www.google.com/',
  youtube: 'https://www.youtube.com/',
  gmail: 'https://mail.google.com/',
  'google drive': 'https://drive.google.com/',
  drive: 'https://drive.google.com/',
  'google docs': 'https://docs.google.com/',
  'google sheets': 'https://sheets.google.com/',
  'google calendar': 'https://calendar.google.com/',
  'whatsapp web': 'https://web.whatsapp.com/',
  whatsapp: 'https://web.whatsapp.com/',
  'telegram web': 'https://web.telegram.org/',
  github: 'https://github.com',
  linkedin: 'https://www.linkedin.com/',
  chatgpt: 'https://chatgpt.com/',
  gemini: 'https://gemini.google.com/',
  claude: 'https://claude.ai/',
  perplexity: 'https://www.perplexity.ai/',
  wikipedia: 'https://www.wikipedia.org/',
  'stack overflow': 'https://stackoverflow.com/',
  stackoverflow: 'https://stackoverflow.com/',
  reddit: 'https://www.reddit.com/',
  'amazon india': 'https://www.amazon.in/',
  amazon: 'https://www.amazon.in/',
  flipkart: 'https://www.flipkart.com/',
  netflix: 'https://www.netflix.com/',
  spotify: 'https://open.spotify.com/',
  canva: 'https://www.canva.com/',
  notion: 'https://www.notion.so/',
  coursera: 'https://www.coursera.org/',
  udemy: 'https://www.udemy.com/',
  geeksforgeeks: 'https://www.geeksforgeeks.org/',
  gfg: 'https://www.geeksforgeeks.org/',
  w3schools: 'https://www.w3schools.com/',
  hackerrank: 'https://www.hackerrank.com/',
  leetcode: 'https://leetcode.com/',
};

const ALIAS_TO_CANONICAL = new Map();
const ALL_ALIASES_SORTED = [];
for (const [canonical, aliases] of Object.entries(APP_ALIASES)) {
  ALIAS_TO_CANONICAL.set(canonical, canonical);
  for (const alias of aliases) {
    const lower = alias.toLowerCase();
    ALIAS_TO_CANONICAL.set(lower, canonical);
    if (!ALL_ALIASES_SORTED.includes(lower)) ALL_ALIASES_SORTED.push(lower);
  }
}
ALL_ALIASES_SORTED.sort((a, b) => b.length - a.length);
const APP_ALIAS_PATTERN = ALL_ALIASES_SORTED.map((a) =>
  a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|');

const DYNAMIC_ALIAS_TO_APP = new Map();
const DYNAMIC_APP_ALIASES = new Map();

export function resolveCanonicalAppName(rawName) {
  if (typeof rawName !== 'string') return null;
  const cleaned = rawName.trim().toLowerCase().replace(/\s+/g, ' ');
  return ALIAS_TO_CANONICAL.get(cleaned) ?? DYNAMIC_ALIAS_TO_APP.get(cleaned) ?? null;
}

const SETTINGS_PAGE_ALIASES = {
  wifi: ['wi-fi', 'wifi', 'wi fi', 'वाई-फाई', 'वाईफाई', 'वाइफाइ'],
  bluetooth: ['bluetooth', 'blue tooth', 'ब्लूटूथ'],
  airplane: ['airplane mode', 'airplane', 'flight mode', 'एयरप्लेन मोड', 'एयरप्लेन'],
  nightlight: ['night light', 'nightlight', 'नाइट लाइट'],
  display: ['display', 'screen settings', 'monitor settings', 'डिस्प्ले'],
  sound: ['sound', 'audio settings', 'speaker settings', 'साउंड', 'ऑडियो'],
  batterysaver: ['battery saver', 'energy saver', 'power saver', 'batterysaver', 'बैटरी सेवर', 'एनर्जी सेवर'],
  colors: ['colors', 'colours', 'personalization', 'theme settings', 'कलर', 'थीम'],
  windowsupdate: ['windows update', 'update settings', 'विंडोज अपडेट'],
  startupapps: ['startup apps', 'startup', 'स्टार्टअप ऐप्स', 'स्टार्टअप'],
};

const SETTINGS_WORD_RE =
  /(?:^|[\s,.!?।:;])(?:settings?|setting|सेटिंग्स?|सेटिंग)(?=$|[\s,.!?।:;])/iu;

const BATTERY_SAVER_PHRASE_RE =
  /(?:battery\s*saver|energy\s*saver|power\s*saver|batterysaver|बैटरी\s*सेवर|एनर्जी\s*सेवर)/iu;

const CLOSE_VERB_RE =
  /(?:^|[\s,.!?।:;])(?:close|quit|exit|shut\s+down|shut|band\s+kar\s*do|band\s+kardo|band\s+kar\s*de|band\s+kar\s*dena|band\s+karo|band\s+kijiye|band\s+dijiye|band\s+karna|band\s+kar|band|hata\s+do|hatao|बंद\s*कर\s*दो|बंद\s*कर\s*देना|बंद\s*कर\s*दे|बंद\s*करो|बंद\s*कीजिए|बंद\s*करना|बंद\s*कर|बंद)(?=$|[\s,.!?।:;])/iu;

const STRICT_NEGATION_RE =
  /(?:^|[\s,.!?।:;])(?:mat|nahi|nahin|don't|do not|dont|didn't|never|stop|cancel|मत|नहीं|रुक|रुको)(?=$|[\s,.!?।:;])|(?:^|[\s,.!?।:;])(?:na|ना)\s+(?:open|launch|start|run|close|quit|khol\w*|band|chalu|chalao|kar\w*|खोल\w*|ओपन|लॉन्च|चालू|चला\w*|बंद)(?=$|[\s,.!?।:;])|^(?:na|no|ना|नहीं)$/iu;

const OPEN_VERB_SIMPLE_RE =
  /(?:^|[\s,.!?।:;])(?:open|launch|start|khol\w*|chalu|chalao|dikhao|खोल\w*|ओपन|लॉन्च|चालू|चला\w*)(?=$|[\s,.!?।:;])/iu;

export function resolveSettingsPageKey(rawText) {
  const lower = String(rawText || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!lower) return null;
  const compact = lower.replace(/[-_\s]/g, '');
  if (Object.prototype.hasOwnProperty.call(SETTINGS_PAGE_ALIASES, compact)) {
    return compact;
  }
  const ordered = [];
  for (const [key, aliases] of Object.entries(SETTINGS_PAGE_ALIASES)) {
    for (const a of aliases) ordered.push([key, a]);
  }
  ordered.sort((a, b) => b[1].length - a[1].length);
  for (const [key, alias] of ordered) {
    const escaped = alias.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[\\s,.!?।:;])${escaped}(?=$|[\\s,.!?।:;])`, 'iu').test(lower)) {
      return key;
    }
  }
  return null;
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
  /(?:^|[\s,.!?।:;])(?:yeh\s+sab\s+chhodo|ye\s+sab\s+chhodo|is\s+baat\s+ko\s+chhodo|chalo|यह\s+सब\s+छोड़ो|ये\s+सब\s+छोड़ो|चलो|can\s+you|could\s+you|will\s+you|would\s+you|for\s+me|mere\s+liye|मेरे\s+लिए|mera|meri|mere|मेरा|मेरी|मेरे|ek\s+baar|एक\s+बार|ek\s+kam\s+karo|एक\s+काम\s+करो|please|kindly|plz|zara|जरा|ज़रा|कृपया|प्लीज|right\s+now|now|abhi|ab|अभी|अब|jaldi|जल्दी|up|the|ko|pe|par|mein|me|laptop|computer|pc|system|को|पर|पे|में|app|application|window|program|browser|achha|अच्छा|haan|हाँ|हां|bhai|भाई|yaar|यार|ok|okay|तो|toh)(?=$|[\s,.!?।:;])/giu;

const POLITE_MARKER_RE =
  /(?:^|[\s,.!?।:;])(?:please|kindly|plz|can\s+you|could\s+you|will\s+you|would\s+you|for\s+me|mere\s+liye|मेरे\s+लिए|ek\s+baar|zara|जरा|ज़रा|कृपया|प्लीज|kya\s+(?:aap|tum)|क्या\s+(?:आप|तुम)|(?:khol|open|launch|start|kar)\s*(?:dijiye|kijiye|dena|sakte\s+ho|sakti\s+ho|sakte\s+hain|दीजिए|कीजिए|देना|सकते\s+हो|सकती\s+हो)|(?:खोल|ओपन|लॉन्च|कर)\s*(?:दीजिए|कीजिए|देना|सकते\s+हो|सकती\s+हो)|(?:khol|open|chalu\s+kar|band\s+kar)\s+(?:do|dena|karo|kar\s+do)\s+(?:na|ना)|kholiye|खोलिए)(?=$|[\s,.!?।:;])/iu;

const HINDI_DIRECT_ACTION_RE =
  /(?:^|[\s,.!?।:;])(?:(?:open|launch|start|run)\s+(?:kar\s+do|kardo|kar\s+de|kar\s+dena|karo|kar|kijiye|dijiye|kar\s+sakte\s+ho|kar\s+sakti\s+ho)|(?:khol|open|launch|chalu|chala)\s*(?:do|de|dena|dijiye|kijiye|sakte\s+ho|sakti\s+ho)|kholo|kholiye|chalu\s+karo|chalu\s+kar\s+do|chalao|dikhao|खोल\s*दो|खोल\s*देना|खोल\s*दे|खोल\s*दीजिए|खोल\s*सकते\s*हो|खोल\s*सकती\s*हो|खोलो|खोलिए|खोल|ओपन\s*कर\s*दो|ओपन\s*कर\s*देना|ओपन\s*करो|ओपन\s*कीजिए|ओपन|लॉन्च\s*कर\s*दो|लॉन्च\s*करो|चालू\s*कर\s*दो|चालू\s*करो|चला\s*दो|चलाओ)(?=$|[\s,.!?।:;])/iu;

const ENGLISH_DIRECT_ACTION_RE = /\b(open|launch|start|run)\b/i;

const LEADING_VOCATIVE_RE =
  /^(?:(?:hey|hi|ok|okay|hello|अरे|सुनो|अच्छा|हाँ|हां)\s+)*(?:naina|नैना)(?:\s*[,:]\s*|\s+)|^(?:please\s+|kindly\s+)?(?:hey|hi|hello)\s+(?:naina|नैना)(?:\s*[,:]\s*|\s+)/iu;

const ALL_KNOWN_JOIN_TOKENS = new Set([
  'naina', 'नैना', 'kholo', 'kholdo', 'karo', 'kardo', 'chalu', 'chalao', 'dikhao', 'band', 'banao',
  'open', 'launch', 'start', 'notepad', 'chrome', 'calculator', 'explorer', 'settings', 'paint', 'vscode', 'antigravity',
  'whatsapp', 'youtube', 'edge', 'brave', 'firefox', 'volume', 'brightness',
  'खोलो', 'ओपन', 'नोटपैड', 'क्रोम', 'कैलकुलेटर', 'पेंट', 'सेटिंग्स', 'व्हाट्सएप', 'यूट्यूब',
  ...ALL_ALIASES_SORTED,
]);

export function normalizeSpokenSttArtifacts(rawText) {
  return String(rawText ?? '')
    // Normalize only complete, single-target requests. Keep quotes, questions and negations intact.
    .replace(/^(?:(?:naina|\u0928\u0948\u0928\u093e)[, ]+)?(?:(?:mujhe|\u092e\u0941\u091d\u0947)\s+)?([^\s?!.]+(?:\s+explorer)?)(?:\s+(?:ko|\u0915\u094b))?\s+(?:(open|close|\u0913\u092a\u0928|\u0915\u094d\u0932\u094b\u091c|\u092c\u0902\u0926|band)\s+(?:karna|\u0915\u0930\u0928\u093e)|(kholna|\u0916\u094b\u0932\u0928\u093e))\s+(?:hai|h|\u0939\u0948)[.!\u0964]?$/iu,
      (original, app, verb) => getKnownAppKeys(app.toLowerCase()).length === 1
        ? app + (/^(close|band|\u092c\u0902\u0926|\u0915\u094d\u0932\u094b\u091c)$/iu.test(verb) ? ' close karo' : ' open karo')
        : original)
    .replace(/\bwhat['’]?s\s+app\b|\bwatsapp\b/giu, 'whatsapp')
    .replace(/\b(?:goggle|crome)\s*chrome\b|\bcrome\b/giu, 'chrome')
    .replace(/\byou\s+tube\b/giu, 'youtube')
    .replace(/\bv\s*\.?\s*s\s*\.?\s*code\b/giu, 'vscode')
    .replace(/व्हाट्स\s*ऐप|व्हाट्स\s*एप/gu, 'व्हाट्सएप')
    .replace(/गूगल\s*क्रोम/gu, 'chrome')
    .replace(/यू\s*ट्यूब/gu, 'youtube')
    .trim();
}

const MAX_TURN_TEXT_CHARS = 500;
const REPORTED_COMMAND_RE =
  /\b(?:repeat after me|follow my example|for example|translate|quote|what does|ka matlab|means|i heard|you said|someone said)\b|[“”"]|उदाहरण|मतलब|दोहराओ|अनुवाद/iu;
const UNFINISHED_VOICE_RE =
  /(?:^|\s)(?:aur|and|ya|or|phir|then|lekin|but|mat|nahi|nahin|not|dont|don['’]t|और|या|फिर|लेकिन|मत|नहीं)[\s.?!।]*$/iu;

export function isAssistantEchoText(transcript, recentAssistantTexts = [], nowMs = Date.now()) {
  const norm = String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;
  const userTokens = norm.split(' ').filter((t) => t.length >= 2);
  if (userTokens.length === 0) return false;

  for (const item of recentAssistantTexts) {
    const text = typeof item === 'string' ? item : item?.text;
    const at = typeof item === 'string' ? nowMs : Number(item?.at || 0);
    if (!text || (at > 0 && nowMs - at > 7000)) continue;
    const aNorm = String(text)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!aNorm) continue;
    if (aNorm.includes(norm) && userTokens.length >= 2) return true;
    const aTokens = new Set(aNorm.split(' ').filter((t) => t.length >= 2));
    if (aTokens.size === 0) continue;
    let overlap = 0;
    for (const tok of userTokens) {
      if (aTokens.has(tok)) overlap += 1;
    }
    const overlapRatio = overlap / userTokens.length;
    if (userTokens.length >= 3 && overlapRatio >= 0.7) return true;
  }
  return false;
}

export function normalizeOfflineVoiceCommand(text) {
  return normalizeSpokenSttArtifacts(text)
    .replace(/वॉल्यूम|वोल्यूम/gu, 'volume')
    .replace(/ब्राइटनेस/gu, 'brightness')
    .replace(/बढ़ाओ|बढ़ाओ|बढाओ/gu, 'badhao')
    .replace(/कम\s+करो/gu, 'kam karo')
    .replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x0966));
}
const MAX_CONSUMED_LAUNCH_KEYS = 32;
const SPEECH_AUDIO_BINDING_TTL_MS = 2_500;

function mentionsCanonicalApp(lowerText, canonical) {
  const aliases = APP_ALIASES[canonical] || DYNAMIC_APP_ALIASES.get(canonical) || [canonical];
  return aliases.some((alias) => {
    const escaped = alias.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[\\s,.!?।:;])${escaped}(?=$|[\\s,.!?।:;])`, 'iu').test(lowerText);
  });
}

function getKnownAppKeys(lowerText) {
  const keys = Object.keys(APP_ALIASES).filter((appKey) => mentionsCanonicalApp(lowerText, appKey));
  for (const dynKey of DYNAMIC_APP_ALIASES.keys()) {
    if (!APP_ALIASES[dynKey] && mentionsCanonicalApp(lowerText, dynKey)) {
      keys.push(dynKey);
    }
  }
  if (keys.includes('whatsapp beta') && /\bwhatsapp\s+(?:beta|preview)\b|व्हाट्सएप\s*बीटा/iu.test(lowerText)) {
    return keys.filter((k) => k !== 'whatsapp');
  }
  return keys;
}

function getEffectiveAliasPattern() {
  const all = [...ALL_ALIASES_SORTED];
  for (const alias of DYNAMIC_ALIAS_TO_APP.keys()) {
    if (!all.includes(alias)) all.push(alias);
  }
  all.sort((a, b) => b.length - a.length);
  return all.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
}

function matchNamedBrowserWebsite(rawText) {
  const text = String(rawText || '').trim();
  if (!text || CLOSE_VERB_RE.test(text) || STRICT_NEGATION_RE.test(text)) return null;
  if (!OPEN_VERB_SIMPLE_RE.test(text) && !HINDI_DIRECT_ACTION_RE.test(text)) return null;
  const browserM = text.match(
    /(?:^|[\s,.!?।:;])(default\s+browser|डिफॉल्ट\s+ब्राउज़र|google\s+chrome|chrome|क्रोम|microsoft\s+edge|edge|एज|brave(?:\s+browser)?|ब्रेव|mozilla\s+firefox|firefox|फायरफॉक्स)\s+(?:mein|me|main|par|pe|में|पर)\s+([^\s,.!?।:;]+(?:\.[a-z]{2,})?|whatsapp|youtube|google|github|gmail|wikipedia|व्हाट्सएप)/iu
  );
  if (!browserM) return null;
  const browser = /^(?:default|डिफॉल्ट)/iu.test(browserM[1]) ? 'default' : resolveCanonicalAppName(browserM[1]);
  if (!browser || !['default', 'chrome', 'edge', 'brave', 'firefox'].includes(browser)) return null;
  const rawSite = browserM[2].trim().toLowerCase();
  const normalizedSite = rawSite === 'व्हाट्सएप' ? 'whatsapp' : rawSite;
  const url =
    SITE_SHORTCUT_URLS[normalizedSite] ||
    (/^https?:\/\//i.test(normalizedSite)
      ? normalizedSite
      : /^[a-z0-9-]+(?:\.[a-z]{2,})+$/i.test(normalizedSite)
        ? `https://${normalizedSite}`
        : null);
  if (!url) return null;
  return { browser, url };
}

function matchBrowserTabCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  if (/(?:dono\s+ko\s+(?:open|khol)|दोनों\s+को\s+(?:ओपन|खोल))/iu.test(text)) {
    return { action: 'clarify_both' };
  }
  if (/(?:dono\s+tabs?\s+(?:ek\s+saath|side\s+by\s+side)|दोनों\s+टैब\s+एक\s+साथ)/iu.test(text)) {
    return { action: 'clarify_both' };
  }
  const hasTabWord = /\btabs?\b|टैब/iu.test(text);
  if (!hasTabWord) return null;
  if (/(?:duplicate\s+tabs?|duplicates?\s+(?:check|detect|dikhao)|डुप्लिकेट\s+टैब)/iu.test(text)) {
    return { action: 'detect_duplicate_tabs' };
  }
  if (/(?:reopen|wapas\s+khol|band\s+tab\s+wapas|बंद\s+टैब\s+वापस)/iu.test(text)) {
    return { action: 'reopen_closed_tab' };
  }
  if (CLOSE_VERB_RE.test(text)) {
    return { action: 'close_tab' };
  }
  if (/(?:\bnext\b|\bagla\b|अगला)/iu.test(text)) {
    return { action: 'next_tab' };
  }
  if (/(?:\bprev(?:ious)?\b|\bpichh?l[ae]\b|पिछल[ाे])/iu.test(text)) {
    return { action: 'prev_tab' };
  }
  const idxMatch =
    text.match(/\btab\s*(?:#|number\s*)?([1-9])\b/i) ||
    text.match(/\b([1-9])(?:st|nd|rd|th)?\s*tab\b/i) ||
    text.match(/\b(?:switch|jao|dikhao|select)\b.*\b([1-9])\b.*\btab\b/i);
  if (idxMatch && /(?:switch|jao|dikhao|select|par|to|जाओ|दिखाओ|स्विच)/iu.test(text)) {
    return { action: 'select_tab', tab_index: Number(idxMatch[1]) };
  }
  const titleMatch = text.match(/(?:select|switch\s+to|focus|open)\s+(?:the\s+)?(.+?)\s+tab\b/i);
  if (
    titleMatch &&
    !/^(?:new|next|prev(?:ious)?|current|another|other|duplicate|closed|[1-9](?:st|nd|rd|th)?)$/i.test(titleMatch[1].trim())
  ) {
    return { action: 'select_tab_by_title', target_title: titleMatch[1].trim().slice(0, 80) };
  }
  if (
    OPEN_VERB_SIMPLE_RE.test(text) ||
    HINDI_DIRECT_ACTION_RE.test(text) ||
    /\b(?:new|naya|dusra|doosra)\b|नया|दूसरा/iu.test(text)
  ) {
    return { action: 'new_tab' };
  }
  return null;
}

function matchBrowserPageCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text || STRICT_NEGATION_RE.test(text)) return null;
  const lower = text.toLowerCase();
  if (/\b(?:refresh|reload)\b|रीफ्रेश/iu.test(lower) && /\b(?:page|tab|browser|isko|is\s+page)\b|पेज/iu.test(lower)) {
    return { action: 'refresh' };
  }
  if (/\b(?:go\s+back|navigate\s+back|pichhle\s+page|page\s+back)\b/iu.test(lower)) {
    return { action: 'back' };
  }
  if (/\b(?:go\s+forward|navigate\s+forward|aage\s+(?:ka\s+)?page)\b/iu.test(lower)) {
    return { action: 'forward' };
  }
  if (/(?:page\s+ke\s+(?:last|end|neeche|bottom)|scroll\s+to\s+(?:bottom|end)|neeche\s+end)/iu.test(lower)) {
    return { action: 'scroll_bottom' };
  }
  if (/(?:page\s+ke\s+(?:top|start|shuru|beginning)|scroll\s+to\s+(?:top|beginning))/iu.test(lower)) {
    return { action: 'scroll_top' };
  }
  if (/\bscroll\b|स्क्रॉल/iu.test(lower) || /\b(?:neeche|upar)\s+(?:scroll|karo)\b/iu.test(lower)) {
    if (/\b(?:up|upar|ऊपर)\b/iu.test(lower)) return { action: 'scroll_up' };
    if (/\b(?:down|neeche|नीचे)\b/iu.test(lower)) return { action: 'scroll_down' };
  }
  if (/\bzoom\s+(?:in|badhao|karo|zyada)\b|ज़ूम\s*(?:इन|बढ़ाओ)/iu.test(lower)) {
    return { action: 'zoom_in' };
  }
  if (/\bzoom\s+(?:out|kam|chhota)\b|ज़ूम\s*(?:आउट|कम)/iu.test(lower)) {
    return { action: 'zoom_out' };
  }
  if (/\b(?:reset\s+zoom|zoom\s+reset|normal\s+zoom)\b/iu.test(lower)) {
    return { action: 'zoom_reset' };
  }
  if (
    (/\bfull\s*screen\b|फुलस्क्रीन/iu.test(lower) &&
      !/\b(?:youtube|video|file\s*explor\w*|explorer|notepad|calculator|whatsapp|vscode|paint|settings)\b|फाइल\s*एक्सप्लोरर/iu.test(lower))
  ) {
    return { action: 'fullscreen' };
  }
  const findM = text.match(/(?:find|search)\s+(?:text\s+)?["']?([^"']{2,60})["']?\s+(?:on|in)\s+(?:this\s+)?page/i);
  if (findM) {
    return { action: 'find_text', query: findM[1].trim() };
  }
  return null;
}

function matchBrowserWindowCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text || STRICT_NEGATION_RE.test(text)) return null;
  const sideM = text.match(
    /(?:^|[\s,.!?।:;])(chrome|edge|brave|firefox)\s+(?:aur|and|with)\s+(chrome|edge|brave|firefox|vs\s*code|vscode|notepad)\s+side\s*by\s*side/iu
  );
  if (sideM) {
    return {
      action: 'side_by_side',
      browser: resolveCanonicalAppName(sideM[1]) || sideM[1].toLowerCase(),
      other_app: resolveCanonicalAppName(sideM[2]) || sideM[2].toLowerCase().replace(/\s+/g, ''),
    };
  }
  const sideMRev = text.match(
    /(?:^|[\s,.!?।:;])(vs\s*code|vscode|notepad)\s+(?:aur|and|with)\s+(chrome|edge|brave|firefox)\s+side\s*by\s*side/iu
  );
  if (sideMRev) {
    return {
      action: 'side_by_side',
      browser: resolveCanonicalAppName(sideMRev[2]) || sideMRev[2].toLowerCase(),
      other_app: resolveCanonicalAppName(sideMRev[1]) || sideMRev[1].toLowerCase().replace(/\s+/g, ''),
    };
  }
  return null;
}

function matchYouTubeCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text || STRICT_NEGATION_RE.test(text)) return null;
  const lower = text.toLowerCase();

  const ytSearchM = text.match(
    /(?:youtube|यूट्यूब)\s+(?:par|pe|mein|on)\s+(.+?)\s+(?:chalao|play\s+karo|search\s+karo|dhoondo|dikhao|lagao|चलाओ|सर्च\s*करो)/iu
  );
  if (ytSearchM && ytSearchM[1].trim().length >= 2) {
    return { action: 'search', query: ytSearchM[1].trim() };
  }

  const ordMap = { pehla: 1, first: 1, doosra: 2, dusra: 2, second: 2, teesra: 3, tisra: 3, third: 3, पहला: 1, दूसरा: 2, तीसरा: 3 };
  const vidSelM = lower.match(/\b(pehla|first|doosra|dusra|second|teesra|tisra|third|पहला|दूसरा|तीसरा)\s+video\s+(?:play|chalao|open|kholo)/iu);
  if (vidSelM) {
    return { action: 'select_result', index: ordMap[vidSelM[1]] || 2 };
  }

  if (/\b(?:video|वीडियो)\b/iu.test(lower)) {
    const fwdM = lower.match(/(\d+)\s*(?:sec|seconds?|सेकंड)\s*(?:aage|forward|skip)/iu);
    if (fwdM) return { action: 'seek_forward', seconds: Math.min(300, Math.max(1, Number(fwdM[1]))) };
    const backM = lower.match(/(\d+)\s*(?:sec|seconds?|सेकंड)\s*(?:peeche|piche|back|backward)/iu);
    if (backM) return { action: 'seek_backward', seconds: Math.min(300, Math.max(1, Number(backM[1]))) };
    const spdM = lower.match(/([0-9]+(?:\.[0-9]+)?)\s*x\s*speed/iu);
    if (spdM) return { action: 'set_speed', speed: Number(spdM[1]) };
    if (/\bsummary\b|\bsummarize\b|\bsamjhao\b|सारांश/iu.test(lower)) return { action: 'summarize_transcript' };
  }
  if (/\bcaptions?\s+(?:on|enable|chalu)\b/iu.test(lower)) return { action: 'captions_on' };
  if (/\bcaptions?\s+(?:off|disable|band)\b/iu.test(lower)) return { action: 'captions_off' };
  return null;
}

function matchWebsiteShortcutOpen(rawText) {
  const text = String(rawText || '').trim();
  if (!text || CLOSE_VERB_RE.test(text) || STRICT_NEGATION_RE.test(text)) return null;
  if (!OPEN_VERB_SIMPLE_RE.test(text) && !HINDI_DIRECT_ACTION_RE.test(text) && !/\bdekho\b/iu.test(text)) return null;
  if (/\btabs?\b|टैब/iu.test(text)) return null;
  const lower = text.toLowerCase();
  // Do NOT hijack bare "whatsapp kholo" (desktop WhatsApp app) — require explicit "whatsapp web"
  const keys = Object.keys(SITE_SHORTCUT_URLS).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (key === 'whatsapp' && !/\bwhatsapp\s+web\b|\bweb\s+whatsapp\b/i.test(lower)) continue;
    if (key === 'youtube' && /\byoutube\s+(?:par|pe|mein)\b/i.test(lower)) continue;
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[\\s,.!?।:;])${esc}(?=$|[\\s,.!?।:;])`, 'iu').test(lower)) {
      return { url: SITE_SHORTCUT_URLS[key], siteKey: key };
    }
  }
  return null;
}

function matchWebSearchOrUnderstandCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!text || STRICT_NEGATION_RE.test(text)) return null;
  const lower = text.toLowerCase();

  // Form inspection
  if (/\bform\b/iu.test(lower) && /\b(?:bharna|empty|missing|fields?|kya-kya)\b/iu.test(lower)) {
    return { tool: 'inspect_web_form', args: {} };
  }

  // Page understanding / summary / dates / table / visible errors
  if (
    /(?:\bis\s+(?:website|page|article|table|error)\b|\bthis\s+(?:website|page|article|table|error)\b|\bassignment\s+ki\s+last\s+date\b)/iu.test(
      lower
    ) &&
    /(?:kya\s+likha|hindi\s+mein\s+samjhao|important\s+points|last\s+date|explain|solve|summary|batao)/iu.test(
      lower
    )
  ) {
    const lang = /\bhindi\b|हिंदी/iu.test(lower) ? 'hi' : /\benglish\b/iu.test(lower) ? 'en' : 'hinglish';
    return { tool: 'understand_webpage', args: { question: text, language: lang } };
  }

  // Research / Web Search
  if (
    /\b(?:search\s+karo|research\s+karo|web\s+search)\b/iu.test(lower) &&
    !/\b(?:youtube|files?|pdf|folder)\b/iu.test(lower)
  ) {
    const cat = /\bdifference\b|\bcompare\b/iu.test(lower)
      ? 'comparison'
      : /\bgithub\b|\brepo\b/iu.test(lower)
        ? 'github'
        : /\bpaper\b|\bacademic\b/iu.test(lower)
          ? 'academic'
          : /\bcourse\b|\btutorial\b|\bseekhna\b|\bbeginner\b/iu.test(lower)
            ? 'educational'
            : 'general';
    return { tool: 'web_search', args: { query: text, category: cat } };
  }
  return null;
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
    this.modelTurnCompletedWhilePartial = false;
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

  setInstalledAppsCatalog(apps = []) {
    DYNAMIC_ALIAS_TO_APP.clear();
    DYNAMIC_APP_ALIASES.clear();
    if (!Array.isArray(apps)) return;
    for (const app of apps) {
      if (!app || typeof app.name !== 'string') continue;
      const lowerName = app.name.trim().toLowerCase();
      // Skip registering a separate dynamic bucket if this app's primary name is already handled by static APP_ALIASES
      if (ALIAS_TO_CANONICAL.has(lowerName)) continue;
      const canonicalKey = String(app.id || app.name).trim().toLowerCase();
      const list = new Set([lowerName]);
      if (Array.isArray(app.aliases)) {
        for (const a of app.aliases) {
          if (typeof a === 'string' && a.trim()) {
            const al = a.trim().toLowerCase();
            if (!ALIAS_TO_CANONICAL.has(al)) {
              list.add(al);
            }
          }
        }
      }
      const existing = DYNAMIC_APP_ALIASES.get(canonicalKey) || [];
      DYNAMIC_APP_ALIASES.set(canonicalKey, Array.from(new Set([...existing, ...list])));
      for (const alias of list) {
        DYNAMIC_ALIAS_TO_APP.set(alias, canonicalKey);
      }
    }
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

  noteModelTurnCompleteSignal() {
    if (!this.turnClosed && this.activeTurnText && !this.speechFinished) {
      this.modelTurnCompletedWhilePartial = true;
    }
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
    // Bind the end marker to this exact transcript, including when the tool arrives later.
    if (kind === 'generation_complete') this.generationEndedFor = {id:this.turnId,text:this.activeTurnText};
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
    const memClassified = classifyMemoryOrQuietUtterance(this.activeTurnText);
    const isActionableMemory =
      memClassified.intent === MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_RECALL_QUERY ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_UNDO_LAST ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_FORGET_REQUEST ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_REVIEW_REQUEST ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_CLEAR_ALL_REQUEST ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_STATUS_QUERY ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_VERIFY_LAST_SAVE ||
      memClassified.intent === MEMORY_INTENTS.MEMORY_EXPORT_TO_VAULT ||
      memClassified.intent === MEMORY_INTENTS.QUIET_MODE_OFF;

    const normalizedTurnText = normalizeSpokenSttArtifacts(this.activeTurnText);
    const canTrustEndSignal =
      this.serverVadEnded ||
      (this.finishedOmittedInTurn && !this.lastNonEmptyChunkHadExplicitFalse) ||
      source === 'generation_complete' ||
      source === 'turn_complete' ||
      source === 'provider_turn_committed';
    if (!canTrustEndSignal && !isActionableMemory) return false;
    if (!canTrustEndSignal && isActionableMemory && source !== 'generation_complete' && source !== 'turn_complete') {
      return false;
    }

    const classified = this.classifyUtterance(normalizedTurnText, expectedCanonical);
    const routineCheck =
      classified.category === INTENT_CATEGORIES.UNKNOWN
        ? this.classifyRoutineCommand(normalizedTurnText)
        : null;
    const isActionableApp =
      classified.category === INTENT_CATEGORIES.DIRECT_ACTION ||
      classified.category === INTENT_CATEGORIES.POLITE_ACTION ||
      classified.category === INTENT_CATEGORIES.CLOSE_ACTION;
    const isActionableRoutine = Boolean(
      routineCheck &&
        (routineCheck.category === INTENT_CATEGORIES.DIRECT_ACTION ||
          routineCheck.category === INTENT_CATEGORIES.POLITE_ACTION ||
          routineCheck.category === INTENT_CATEGORIES.CLOSE_ACTION) &&
        routineCheck.tool
    );
    if (!isActionableApp && !isActionableRoutine && !isActionableMemory) {
      return false;
    }
    if (normalizedTurnText && normalizedTurnText !== this.activeTurnText) {
      this.activeTurnText = normalizedTurnText.slice(-MAX_TURN_TEXT_CHARS);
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

  recordTypedCommand(rawCommand) {
    return this.recordFinalizedCommand(rawCommand, 'typed_command');
  }

  recordFinalizedCommand(rawCommand, source = 'offline_voice') {
    const text = source === 'offline_voice' ? normalizeOfflineVoiceCommand(rawCommand) :
      normalizeSpokenSttArtifacts(String(rawCommand ?? '').trim());
    if (!text || text.length > MAX_TURN_TEXT_CHARS) return 0;
    if (source === 'offline_voice') {
      if (REPORTED_COMMAND_RE.test(text) || UNFINISHED_VOICE_RE.test(text) || STRICT_NEGATION_RE.test(text)) return 0;
      const plan = this.planRoutineClauses(text);
      if (
        !plan.actionableClauses.length ||
        plan.negatedClauses.length > 0 ||
        plan.clauses.length !== plan.actionableClauses.length ||
        plan.actionableClauses.some((clause) => clause.requiresConfirmation)
      ) {
        return 0;
      }
    }
    const now = this.nowFn();
    this.invalidate(source);
    this.turnId += 1;
    this.utteranceId = `${source === 'typed_command' ? 'typed' : 'local_voice'}_${this.turnId}`;
    this.activeTurnText = text;
    this.turnClosed = false;
    this.speechFinished = true;
    this.finalizationSource = source;
    this.utteranceState = UTTERANCE_STATES.INTENT_READY;
    this.finishedOmittedInTurn = false;
    this.lastNonEmptyChunkHadExplicitFalse = false;
    this.serverVadEnded = true;
    this.modelResponseStartedForTurn = false;
    this.modelResponseStartedAt = 0;
    this.modelTurnCompletedWhilePartial = false;
    this.speechAudioActive = false;
    this.consumedLaunchKeys.clear();
    this.turnAppOutcomes.clear();
    this.turnRoutineOutcomes.clear();
    this.lastUpdatedAt = now;
    this._notifyWaiters({ type: 'finalized', turnId: this.turnId });
    return this.turnId;
  }

  /**
   * @param {string} rawChunk
   * @param {boolean | undefined} [finished]
   */
  recordUserTranscript(rawChunk, finished = undefined) {
    if (typeof rawChunk !== 'string') return;
    const text = normalizeSpokenSttArtifacts(rawChunk.trim());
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

    this.generationEndedFor = null;
    const cumulativeFinal = !this.speechFinished && !this.turnClosed && finished === true &&
      !!this.activeTurnText && text.toLowerCase().startsWith(this.activeTurnText.toLowerCase()) &&
      now - this.lastUpdatedAt < 2800;
    const isDistinctNewAfterPartialComplete =
      this.modelTurnCompletedWhilePartial &&
      Boolean(this.activeTurnText) &&
      !text.toLowerCase().startsWith(this.activeTurnText.toLowerCase()) &&
      finished === true;

    const hasLeadingWhitespace = /^\s/.test(rawChunk);
    const isActiveMemoryContinuation =
      !this.turnClosed &&
      !this.speechFinished &&
      this.finishedOmittedInTurn &&
      Boolean(this.activeTurnText) &&
      now - this.lastUpdatedAt <= 3500 &&
      (hasLeadingWhitespace ||
        /^(?:mera|meri|mere|aur|and|also|session|batch|main|i\s+am|mein|मेरा|मेरी|और)\b/iu.test(text)) &&
      (() => {
        const curMem = classifyMemoryOrQuietUtterance(this.activeTurnText);
        return (
          curMem.intent === MEMORY_INTENTS.MEMORY_SAVE_PROPOSAL ||
          curMem.intent === MEMORY_INTENTS.MEMORY_SUGGESTION_CANDIDATE
        );
      })();

    const isFreshTurn =
      this.turnClosed ||
      this.turnId === 0 ||
      now - this.lastUpdatedAt > this.turnStaleMs ||
      (this.modelResponseStartedForTurn && !isActiveMemoryContinuation && !cumulativeFinal) ||
      isDistinctNewAfterPartialComplete;

    if (isFreshTurn) {
      this.turnId += 1;
      this.utteranceId = `utt_${this.turnId}`;
      this.activeTurnText = text.slice(-MAX_TURN_TEXT_CHARS);
      this.turnClosed = false;
      this.modelResponseStartedForTurn = false;
      this.modelResponseStartedAt = 0;
      this.modelTurnCompletedWhilePartial = false;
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

      if (isCumulativeCorrection || cumulativeFinal) {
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
      if (!this.turnClosed && this.generationEndedFor?.id===this.turnId &&
          this.generationEndedFor.text===this.activeTurnText && hasProviderTurnCommitment) {
        scheduleDocumentedSettle('generation_complete');
      } else if (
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
    this.modelTurnCompletedWhilePartial = false;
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
    this.modelTurnCompletedWhilePartial = false;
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
    const text = normalizeSpokenSttArtifacts(String(rawText || '').trim());
    const lowerText = text.toLowerCase();
    const mentionedApps = getKnownAppKeys(lowerText);

    const browserWebsite = matchNamedBrowserWebsite(text);
    if (browserWebsite) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: 'verified_named_browser_url',
        commandTool: 'open_website',
        commandArgs: browserWebsite,
        mentionedApps,
      };
    }

    const browserTab = matchBrowserTabCommand(text);
    if (browserTab) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: 'verified_browser_tab_action',
        commandTool: 'browser_tab_action',
        commandArgs: browserTab,
        mentionedApps,
      };
    }

    const browserPage = matchBrowserPageCommand(text);
    if (browserPage) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: 'verified_browser_page_action',
        commandTool: 'browser_page_action',
        commandArgs: browserPage,
        mentionedApps,
      };
    }

    const browserWin = matchBrowserWindowCommand(text);
    if (browserWin) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: 'verified_browser_window_action',
        commandTool: 'browser_window_action',
        commandArgs: browserWin,
        mentionedApps,
      };
    }

    const ytCmd = matchYouTubeCommand(text);
    if (ytCmd) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: 'verified_youtube_control',
        commandTool: 'youtube_control',
        commandArgs: ytCmd,
        mentionedApps,
      };
    }

    const siteOpen = matchWebsiteShortcutOpen(text);
    if (siteOpen) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: 'verified_website_shortcut',
        commandTool: 'open_website',
        commandArgs: { url: siteOpen.url },
        mentionedApps,
      };
    }

    const webResearch = matchWebSearchOrUnderstandCommand(text);
    if (webResearch) {
      return {
        category: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: `verified_${webResearch.tool}`,
        commandTool: webResearch.tool,
        commandArgs: webResearch.args,
        mentionedApps,
      };
    }

    if (INDIRECT_QUOTE_REGEX.test(text)) {
      return {
        category: INTENT_CATEGORIES.INDIRECT_UNTRUSTED,
        reason: 'quoted_or_indirect',
        mentionedApps,
      };
    }

    if (STRICT_NEGATION_RE.test(text)) {
      return {
        category: INTENT_CATEGORIES.NEGATED,
        reason: 'negated_command',
        mentionedApps,
      };
    }

    if (CLOSE_VERB_RE.test(text) && !OPEN_VERB_SIMPLE_RE.test(text)) {
      return {
        category: INTENT_CATEGORIES.CLOSE_ACTION,
        reason: 'close_command_not_open',
        mentionedApps,
      };
    }

    // Specific Windows Settings pages (e.g. "Wi-Fi settings kholo") are NOT open_app("settings").
    const specificSettingsPage = resolveSettingsPageKey(text);
    if (specificSettingsPage && (SETTINGS_WORD_RE.test(text) || BATTERY_SAVER_PHRASE_RE.test(text))) {
      return {
        category: INTENT_CATEGORIES.UNKNOWN,
        reason: 'settings_or_device_command',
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

      const aliasPat = getEffectiveAliasPattern();
      const appAliasRe = new RegExp(`(?:^|\\s)(?:${aliasPat})(?=$|\\s)`, 'giu');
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
    if (CLOSE_VERB_RE.test(this.activeTurnText)) {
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
    let effectiveCategory = classified.category;
    let effectiveReason = classified.reason;
    if (
      effectiveCategory !== INTENT_CATEGORIES.DIRECT_ACTION &&
      effectiveCategory !== INTENT_CATEGORIES.POLITE_ACTION &&
      !STRICT_NEGATION_RE.test(this.activeTurnText) &&
      effectiveCategory !== INTENT_CATEGORIES.INDIRECT_UNTRUSTED &&
      effectiveCategory !== INTENT_CATEGORIES.HYPOTHETICAL &&
      effectiveCategory !== INTENT_CATEGORIES.INFORMATIONAL &&
      effectiveCategory !== INTENT_CATEGORIES.STATEMENT &&
      effectiveCategory !== INTENT_CATEGORIES.STATUS_QUERY &&
      CLOSE_VERB_RE.test(this.activeTurnText) &&
      OPEN_VERB_SIMPLE_RE.test(this.activeTurnText)
    ) {
      // Explicit compound sequence (e.g. "File Explorer band karo phir kholo" or "Chrome close then open Notepad"):
      // verify that an ordered actionable open_app clause explicitly targets `canonical`.
      const compound = this.planRoutineClauses(this.activeTurnText);
      const openClause = compound.actionableClauses.find(
        (c) =>
          c.tool === 'open_app' &&
          resolveCanonicalAppName(c.args?.app_name || '') === canonical
      );
      if (openClause) {
        effectiveCategory = INTENT_CATEGORIES.DIRECT_ACTION;
        effectiveReason = openClause.reason;
      }
    }
    if (
      effectiveCategory !== INTENT_CATEGORIES.DIRECT_ACTION &&
      effectiveCategory !== INTENT_CATEGORIES.POLITE_ACTION
    ) {
      return {
        verified: false,
        classification: effectiveCategory,
        reason: effectiveReason,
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
      classification: effectiveCategory,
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

    const digitMatch = text.match(/(\d{1,3})\s*(?:%|percent|प्रतिशत)?/iu);
    if (digitMatch) {
      const val = Number(digitMatch[1]);
      if (Number.isInteger(val) && val >= 0 && val <= 100) return val;
    }

    const WORD_MAP = {
      zero: 0, shunya: 0, शून्य: 0,
      five: 5, paanch: 5, पांच: 5, पाँच: 5,
      ten: 10, das: 10, दस: 10,
      fifteen: 15, pandrah: 15, पंद्रह: 15,
      twenty: 20, bees: 20, बीस: 20,
      'twenty five': 25, pachchis: 25, पच्चीस: 25,
      thirty: 30, tees: 30, तीस: 30,
      forty: 40, chalis: 40, चालीस: 40,
      fortyfive: 45, 'forty five': 45, paintalis: 45, पैंतालीस: 45,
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
   * Phase 9 bounded typed clause planner.
   * Splits Hindi/Hinglish/English compound sentences in spoken order, inherits shared trailing verbs,
   * handles per-clause negation ("Volume 30 karo lekin brightness mat badalna"), flags ambiguous
   * choices ("Volume 40 ya 60 kar do"), and distinguishes "set to 10" from "increase by 10".
   */
  planRoutineClauses(rawText) {
    const full = String(rawText || '').trim();
    if (!full) {
      return {
        category: INTENT_CATEGORIES.UNKNOWN,
        reason: 'empty',
        clauses: [],
        actionableClauses: [],
        ambiguousClauses: [],
        negatedClauses: [],
      };
    }

    if (INDIRECT_QUOTE_REGEX.test(full) || REPORTED_COMMAND_RE.test(full)) {
      return {
        category: INTENT_CATEGORIES.INDIRECT_UNTRUSTED,
        reason: 'quoted_or_indirect',
        clauses: [],
        actionableClauses: [],
        ambiguousClauses: [],
        negatedClauses: [],
      };
    }

    if (HYPOTHETICAL_REGEX.test(full)) {
      return {
        category: INTENT_CATEGORIES.HYPOTHETICAL,
        reason: 'hypothetical_condition',
        clauses: [],
        actionableClauses: [],
        ambiguousClauses: [],
        negatedClauses: [],
      };
    }

    const howToQuestionRe =
      /(?:^|[\s,.!?।:;])(?:how\s+(?:do|can|to|would|should|could)|how\s+to|why\s+(?:does|do|is)|explain|steps?\s+to|way\s+to|method\s+(?:to|of)|tutorial|guide|kaise|kese|कैसे|किस\s*तरह|tarika|tareeka|तरीका|badhate\s+hain|karte\s+hain|करते\s+हैं|बढ़ाते\s+हैं|samjhao|समझाओ|kyun|क्यों|safe\s+hai)(?=$|[\s,.!?।:;])/iu;
    if (howToQuestionRe.test(full)) {
      return {
        category: INTENT_CATEGORIES.INFORMATIONAL,
        reason: 'informational_question',
        clauses: [],
        actionableClauses: [],
        ambiguousClauses: [],
        negatedClauses: [],
      };
    }

    if (STATEMENT_REGEX.test(full)) {
      return {
        category: INTENT_CATEGORIES.STATEMENT,
        reason: 'descriptive_statement',
        clauses: [],
        actionableClauses: [],
        ambiguousClauses: [],
        negatedClauses: [],
      };
    }

    // Check split-screen compound pattern BEFORE splitting on 'aur'/'and'
    const strippedFull = stripVocatives(full);
    const splitMatch =
      strippedFull.match(
        new RegExp(
          `(${APP_ALIAS_PATTERN})\\s+(?:ko\\s+)?(?:left|baayen|बाएं)\\s*(?:side\\s*)?(?:aur|and|,|और)?\\s*(${APP_ALIAS_PATTERN})\\s+(?:ko\\s+)?(?:right|daayen|दाएं)`,
          'iu'
        )
      ) ||
      strippedFull.match(
        new RegExp(
          `(${APP_ALIAS_PATTERN})\\s*(?:,|aur|and|और)\\s*(${APP_ALIAS_PATTERN})(?:\\s+ko)?\\s+side\\s*[-\\s]*by\\s*[-\\s]*side`,
          'iu'
        )
      );
    if (splitMatch && !STRICT_NEGATION_RE.test(full) && !UNFINISHED_VOICE_RE.test(full)) {
      const leftApp = resolveCanonicalAppName(splitMatch[1]);
      const rightApp = resolveCanonicalAppName(splitMatch[2]);
      if (leftApp && rightApp && leftApp !== rightApp) {
        const clause = {
          index: 0,
          raw: full,
          category: POLITE_MARKER_RE.test(full) ? INTENT_CATEGORIES.POLITE_ACTION : INTENT_CATEGORIES.DIRECT_ACTION,
          reason: 'verified_split_screen',
          tool: 'arrange_split_screen',
          args: { left_app: leftApp, right_app: rightApp },
          family: 'window_split',
          negated: false,
          ambiguous: false,
          explicitNumber: null,
          mode: 'exact',
        };
        return {
          category: clause.category,
          reason: clause.reason,
          clauses: [clause],
          actionableClauses: [clause],
          ambiguousClauses: [],
          negatedClauses: [],
        };
      }
    }

    // Split on explicit conjunctions while preserving spoken order (never split "40 ya 60"!)
    const rawParts = stripVocatives(full)
      .split(/\s+(?:aur|and|then|phir|fir|lekin|but|magar|tatha|और|फिर|लेकिन|मगर|तथा)\s+|\s*;\s*|,\s*(?=[a-z\u0900-\u097f])/iu)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);

    const lastPart = rawParts[rawParts.length - 1] || '';
    const sharedOpenVerb =
      /(?:^|[\s,.!?।:;])(kholo|khol\s+do|open\s+karo|open|launch|start|खोलो|खोल\s*दो)(?:[\s,.!?।:;]*)$/iu.exec(lastPart)?.[1] || null;
    const sharedActionVerb =
      /(?:^|[\s,.!?।:;])(kar\s+do|kardo|karo|kar|set|rakho|badha\w*|kam|कर\s*दो|करो|रखो)(?:[\s,.!?।:;]*)$/iu.exec(lastPart)?.[1] || null;

    const isPolite = POLITE_MARKER_RE.test(full);
    const baseCategory = isPolite ? INTENT_CATEGORIES.POLITE_ACTION : INTENT_CATEGORIES.DIRECT_ACTION;
    const clauses = [];
    let lastMentionedApp = null;

    for (let i = 0; i < rawParts.length; i++) {
      let part = rawParts[i];
      const hasOwnVerb =
        /(?:khol\w*|open|launch|start|close|quit|exit|band|hata\w*|minimize|maximize|restore|badha\w*|kam|kar\w*|set|mute|unmute|pause|play|next|prev|restart|shutdown|check|kitn[ai]|hai|kya|turn\s+on|turn\s+off|on\b|off\b|बढ़ा\w*|कम|कर\w*|खोल\w*|बंद|रोको|चला\w*|कितन[ाी])/iu.test(
          part
        );
      if (!hasOwnVerb && i < rawParts.length - 1) {
        if (sharedOpenVerb) part = `${part} ${sharedOpenVerb}`;
        else if (sharedActionVerb) part = `${part} ${sharedActionVerb}`;
      }
      const clause = this._classifySingleClause(part, i, baseCategory, lastMentionedApp);
      if (clause.args?.app_name && resolveCanonicalAppName(clause.args.app_name)) {
        lastMentionedApp = resolveCanonicalAppName(clause.args.app_name);
      }
      clauses.push(clause);
    }

    const actionableClauses = clauses.filter(
      (c) =>
        (c.category === INTENT_CATEGORIES.DIRECT_ACTION ||
          c.category === INTENT_CATEGORIES.POLITE_ACTION ||
          c.category === INTENT_CATEGORIES.CLOSE_ACTION) &&
        !c.negated &&
        !c.ambiguous &&
        Boolean(c.tool)
    );
    const ambiguousClauses = clauses.filter((c) => c.ambiguous);
    const negatedClauses = clauses.filter((c) => c.negated);

    let category = INTENT_CATEGORIES.UNKNOWN;
    let reason = 'no_routine_command_match';
    if (actionableClauses.length > 0) {
      category = baseCategory;
      reason = actionableClauses.length > 1 ? 'compound_routine_command' : actionableClauses[0].reason;
    } else if (ambiguousClauses.length > 0) {
      category = INTENT_CATEGORIES.AMBIGUOUS;
      reason = ambiguousClauses[0].reason;
    } else if (negatedClauses.length > 0) {
      category = INTENT_CATEGORIES.NEGATED;
      reason = 'negated_command';
    } else if (TENTATIVE_AMBIGUOUS_REGEX.test(full)) {
      category = INTENT_CATEGORIES.AMBIGUOUS;
      reason = 'ambiguous_tentative_request';
    }

    return {
      category,
      reason,
      clauses,
      actionableClauses,
      ambiguousClauses,
      negatedClauses,
    };
  }

  _classifySingleClause(rawPart, index, baseCategory, prevApp = null) {
    const text = String(rawPart || '').trim();
    const emptyRes = (category, reason, extra = {}) => ({
      index,
      raw: text,
      category,
      reason,
      tool: null,
      args: {},
      family: null,
      negated: false,
      ambiguous: false,
      explicitNumber: null,
      mode: null,
      ...extra,
    });

    if (!text) return emptyRes(INTENT_CATEGORIES.UNKNOWN, 'empty');

    const routineNegationRe =
      /(?:^|[\s,.!?।:;])(?:mat|nahi|nahin|don't|do not|dont|didn't|never|stop|cancel|मत|नहीं|रुक|रुको)(?=$|[\s,.!?।:;])|(?:^|[\s,.!?।:;])(?:na|ना)\s+(?:badha\w*|kam|kar\w*|set|increase|decrease|mute|unmute|play|pause|restart|shutdown|open|close|khol\w*|band|badalna|बढ़ा\w*|कम|कर\w*|म्यूट|बदलना|खोल\w*|बंद)(?=$|[\s,.!?।:;])/iu;
    const isNegated = routineNegationRe.test(text);

    const isBatterySaver = BATTERY_SAVER_PHRASE_RE.test(text);
    const settingsPage = resolveSettingsPageKey(text);
    const isSettingsOpenRequest =
      Boolean(settingsPage) &&
      SETTINGS_WORD_RE.test(text) &&
      OPEN_VERB_SIMPLE_RE.test(text) &&
      !CLOSE_VERB_RE.test(text);

    const assistantSpeechVol = parseAssistantSpeechVolumeIntent(text);
    const isMicExplicit = /\b(?:mic|microphone|माइक)\b/iu.test(text);
    const isBrightness =
      /(?:^|[\s,.!?।:;])(?:brightness|roshni|dim|brighter|ब्राइटनेस|रोशनी)(?=$|[\s,.!?।:;])|(?:screen|display)\s+(?:ki\s+)?light/iu.test(
        text
      );
    const isVolume =
      !isMicExplicit &&
      !assistantSpeechVol &&
      !(settingsPage === 'sound' && SETTINGS_WORD_RE.test(text)) &&
      /(?:^|[\s,.!?।:;])(?:volume|awaz|awaaz|आवाज|आवाज़|वॉल्यूम|साउंड|sound|speaker|audio|mute|unmute)(?=$|[\s,.!?।:;])/iu.test(
        text
      );

    const lowerText = text.toLowerCase();
    const mentionedApps = getKnownAppKeys(lowerText);

    const browserSiteMatch = matchNamedBrowserWebsite(text);
    if (browserSiteMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_named_browser_url',
        tool: 'open_website',
        args: browserSiteMatch,
        family: `browser_url:${browserSiteMatch.browser}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'browser_url',
      };
    }

    const browserTabMatch = matchBrowserTabCommand(text);
    if (browserTabMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_browser_tab_action',
        tool: 'browser_tab_action',
        args: browserTabMatch,
        family: `browser_tab:${browserTabMatch.action}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'browser_tab',
      };
    }

    const browserPageMatch = matchBrowserPageCommand(text);
    if (browserPageMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_browser_page_action',
        tool: 'browser_page_action',
        args: browserPageMatch,
        family: `browser_page:${browserPageMatch.action}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'browser_page',
      };
    }

    const browserWinMatch = matchBrowserWindowCommand(text);
    if (browserWinMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_browser_window_action',
        tool: 'browser_window_action',
        args: browserWinMatch,
        family: `browser_window:${browserWinMatch.action}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'browser_window',
      };
    }

    const ytMatch = matchYouTubeCommand(text);
    if (ytMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_youtube_control',
        tool: 'youtube_control',
        args: ytMatch,
        family: `youtube:${ytMatch.action}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'youtube',
      };
    }

    const siteOpenMatch = matchWebsiteShortcutOpen(text);
    if (siteOpenMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_website_shortcut',
        tool: 'open_website',
        args: { url: siteOpenMatch.url },
        family: 'browser_url',
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'browser_url',
      };
    }

    const webResMatch = matchWebSearchOrUnderstandCommand(text);
    if (webResMatch && !isNegated) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: `verified_${webResMatch.tool}`,
        tool: webResMatch.tool,
        args: webResMatch.args,
        family: `browser_research:${webResMatch.tool}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'browser_research',
      };
    }

    if (isNegated) {
      const fam = isBatterySaver
        ? 'battery_saver'
        : settingsPage && SETTINGS_WORD_RE.test(text)
          ? `settings:${settingsPage}`
          : isBrightness
            ? 'brightness'
            : isVolume
              ? 'volume'
              : mentionedApps.length === 1
                ? (CLOSE_VERB_RE.test(text) ? `close:${mentionedApps[0]}` : `open:${mentionedApps[0]}`)
                : null;
      return emptyRes(INTENT_CATEGORIES.NEGATED, 'negated_command', { negated: true, family: fam });
    }

    // Battery / Energy Saver Settings page shortcut (distinct from toggling Battery Saver!)
    if (isSettingsOpenRequest && settingsPage) {
      return {
        index,
        raw: text,
        category: baseCategory,
        reason: 'verified_open_settings_page',
        tool: 'open_settings_page',
        args: { page: settingsPage },
        family: `settings:${settingsPage}`,
        negated: false,
        ambiguous: false,
        explicitNumber: null,
        mode: 'settings_page',
      };
    }

    // Battery / Energy Saver ON/OFF toggle command (e.g., "Battery saver off karo", "Energy saver band karo")
    if (isBatterySaver && !SETTINGS_WORD_RE.test(text)) {
      const wantsOff =
        /\b(?:off|disable|deactivate|band|close|stop|turn\s+off|switch\s+off)\b|बंद|ऑफ|ऑफ़/iu.test(text);
      const wantsOn =
        /\b(?:on|enable|activate|chalu|start|turn\s+on|switch\s+on)\b|चालू|ऑन/iu.test(text);
      if (wantsOff && wantsOn) {
        return emptyRes(INTENT_CATEGORIES.AMBIGUOUS, 'ambiguous_toggle', {
          ambiguous: true,
          family: 'battery_saver',
        });
      }
      if (wantsOff || wantsOn) {
        return {
          index,
          raw: text,
          category: baseCategory,
          reason: 'verified_set_battery_saver',
          tool: 'set_battery_saver',
          args: { enabled: wantsOn && !wantsOff },
          family: 'battery_saver',
          negated: false,
          ambiguous: false,
          explicitNumber: null,
          mode: 'toggle',
        };
      }
    }

    // Light mode / Dark mode ON/OFF command (e.g., "Light mode on karo", "Dark mode on karo")
    if (
      !SETTINGS_WORD_RE.test(text) &&
      /(?:\b(?:dark\s*(?:mode|theme)|light\s*(?:mode|theme))\b|डार्क\s*मोड|लाइट\s*मोड)/iu.test(text)
    ) {
      const isDarkPhrase = /(?:\bdark\s*(?:mode|theme)\b|डार्क\s*मोड)/iu.test(text);
      const isLightPhrase = /(?:\blight\s*(?:mode|theme)\b|लाइट\s*मोड)/iu.test(text);
      const wantsOff =
        /\b(?:off|disable|deactivate|band|close|turn\s+off|switch\s+off|hatao)\b|बंद|ऑफ|ऑफ़/iu.test(text);
      const wantsOn =
        /\b(?:on|enable|activate|chalu|start|lagao|karo|kar\s+do|set|turn\s+on|switch\s+on|switch\s+to)\b|चालू|ऑन|करो|लगाओ/iu.test(text);
      if (isDarkPhrase && isLightPhrase) {
        return emptyRes(INTENT_CATEGORIES.AMBIGUOUS, 'ambiguous_toggle', {
          ambiguous: true,
          family: 'dark_mode',
        });
      }
      if (wantsOff || wantsOn) {
        const enabled = isDarkPhrase ? !wantsOff : wantsOff;
        return {
          index,
          raw: text,
          category: baseCategory,
          reason: 'verified_set_dark_mode',
          tool: 'set_dark_mode',
          args: { enabled },
          family: 'dark_mode',
          negated: false,
          ambiguous: false,
          explicitNumber: null,
          mode: 'toggle',
        };
      }
    }

    // Graceful close single app window ("File Explorer band karo", "Calculator close karo", "Close Notepad")
    if (CLOSE_VERB_RE.test(text) && !/\b(?:gaana|song|music|video|media|track|playback|sound|awaz|awaaz|volume|speaker|computer|pc|laptop)\b|गाना|म्यूजिक|कंप्यूटर|पीसी|लैपटॉप/iu.test(text)) {
      if (mentionedApps.length === 1) {
        const appName = mentionedApps[0];
        if (appName === 'settings' && settingsPage && settingsPage !== 'settings') {
          return emptyRes(INTENT_CATEGORIES.UNKNOWN, 'settings_close_unclear');
        }
        return {
          index,
          raw: text,
          category: INTENT_CATEGORIES.CLOSE_ACTION,
          reason: 'verified_close_app',
          tool: 'close_app',
          args: { app_name: appName },
          family: `close:${appName}`,
          negated: false,
          ambiguous: false,
          explicitNumber: null,
          mode: 'close_app',
        };
      }
      if (mentionedApps.length > 1) {
        return emptyRes(INTENT_CATEGORIES.AMBIGUOUS, 'ambiguous_multiple_apps', {
          ambiguous: true,
          family: 'close',
        });
      }
    }

    // Follow-up open clause inheriting previous app in explicit close-then-open ("Explorer band karo phir kholo")
    if (
      index > 0 &&
      prevApp &&
      mentionedApps.length === 0 &&
      OPEN_VERB_SIMPLE_RE.test(text) &&
      !isVolume &&
      !isBrightness &&
      !settingsPage
    ) {
      const bareOpenResidue = stripSentenceEnding(text)
        .replace(new RegExp(HINDI_DIRECT_ACTION_RE.source, 'giu'), ' ')
        .replace(/\b(?:open|launch|start|run|it|use|isko|ise|wapas|again|dobara|phir|fir|then)\b|फिर|वापस|दोबारा|इसे/giu, ' ')
        .replace(POLITE_FILLER_PHRASES_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (bareOpenResidue.length === 0) {
        return {
          index,
          raw: text,
          category: baseCategory,
          reason: 'verified_open_app_sequence',
          tool: 'open_app',
          args: { app_name: prevApp },
          family: `open:${prevApp}`,
          negated: false,
          ambiguous: false,
          explicitNumber: null,
          mode: 'app',
        };
      }
    }

    const choiceMatch = text.match(/(\d{1,3})\s*(?:ya|or|या|अथवा)\s*(\d{1,3})/iu);
    if (choiceMatch) {
      const fam = isBrightness ? 'brightness' : isVolume ? 'volume' : null;
      return emptyRes(INTENT_CATEGORIES.AMBIGUOUS, 'ambiguous_choice', {
        ambiguous: true,
        family: fam,
        choices: [Number(choiceMatch[1]), Number(choiceMatch[2])],
      });
    }

    if (TENTATIVE_AMBIGUOUS_REGEX.test(text)) {
      return emptyRes(INTENT_CATEGORIES.AMBIGUOUS, 'ambiguous_tentative_request', { ambiguous: true });
    }

    if (/\b(?:restart|reboot)\b|रीस्टार्ट/iu.test(text)) {
      return { index, raw: text, category: baseCategory, reason: 'verified_power_intent', tool: 'restart_computer', args: {}, family: 'power', negated: false, ambiguous: false, requiresConfirmation: true, explicitNumber: null, mode: 'confirm' };
    }
    if (/\b(?:shutdown|shut\s+down|power\s+off)\b|शटडाउन|बंद\s+कर\s+दो.*(?:कंप्यूटर|पीसी|लैपटॉप|pc|laptop|computer)/iu.test(text)) {
      return { index, raw: text, category: baseCategory, reason: 'verified_power_intent', tool: 'shutdown_computer', args: {}, family: 'power', negated: false, ambiguous: false, requiresConfirmation: true, explicitNumber: null, mode: 'confirm' };
    }

    if (/\b(?:battery)\b|बैटरी/iu.test(text)) {
      const wantsCharge = /\b(?:charg\w*|plugged)\b|चार्जिंग|चार्ज/iu.test(text);
      return {
        index, raw: text, category: baseCategory, reason: 'verified_battery_query',
        tool: wantsCharge ? 'get_charging_status' : 'get_battery_status',
        args: {}, family: 'battery', negated: false, ambiguous: false, explicitNumber: null, mode: 'read',
      };
    }
    if (/\b(?:charg\w*)\b|चार्जिंग|चार्ज/iu.test(text) && /\b(?:hai|kya|status|is|check|batao|ho\s+raha)\b|है|क्या/iu.test(text)) {
      return { index, raw: text, category: baseCategory, reason: 'verified_charging_query', tool: 'get_charging_status', args: {}, family: 'battery', negated: false, ambiguous: false, explicitNumber: null, mode: 'read' };
    }

    if (
      /(?:^|[\s,.!?।:;])(?:time|date|tarikh|tareekh|waqt|samay|cpu|ram|memory|storage|disk|system\s+(?:info|status|usage)|समय|तारीख|टाइम|रैम)(?=$|[\s,.!?।:;])/iu.test(
        text
      ) &&
      /\b(?:kya|kitna|kitni|what|current|abhi|tell|batao|show|check|use|using)\b|क्या|कितना|कितनी|बताओ/iu.test(text)
    ) {
      return { index, raw: text, category: baseCategory, reason: 'verified_sysinfo_query', tool: 'get_system_info', args: {}, family: 'sysinfo', negated: false, ambiguous: false, explicitNumber: null, mode: 'read' };
    }

    const winAliasPat = getEffectiveAliasPattern();
    const minPat = 'minimize|minimise|chhota|मिनिमाइज|मिनिमाइज़|छोटा';
    const maxPat = 'maximize|maximise|bada|full\\s*screen|मैक्सिमाइज|मैक्सिमाइज़|बड़ा|फुल\\s*स्क्रीन';
    const rstPat = 'restore|normal|रिस्टोर|नॉर्मल';
    const winStateMatch =
      text.match(new RegExp(`(${winAliasPat})(?:\\s+window)?\\s+(?:ko\\s+)?(?:(${minPat})|(${maxPat})|(${rstPat}))`, 'iu')) ||
      text.match(new RegExp(`(?:(${minPat})|(${maxPat})|(${rstPat}))\\s+(?:the\\s+)?(${winAliasPat})(?:\\s+window)?`, 'iu'));
    if (winStateMatch) {
      const appRaw = resolveCanonicalAppName(winStateMatch[1]) ? winStateMatch[1] : winStateMatch[4];
      const canonical = resolveCanonicalAppName(appRaw);
      const isMin = new RegExp(minPat, 'iu').test(text);
      const isMax = new RegExp(maxPat, 'iu').test(text);
      if (canonical && (isMin || isMax || new RegExp(rstPat, 'iu').test(text))) {
        const wTool = isMin ? 'minimize_window' : isMax ? 'maximize_window' : 'restore_window';
        return {
          index, raw: text, category: baseCategory, reason: `verified_${wTool}`,
          tool: wTool, args: { app_name: canonical }, family: `window:${canonical}`,
          negated: false, ambiguous: false, explicitNumber: null, mode: 'window',
        };
      }
    }

    if (isBrightness) {
      const isRead =
        /(?:^|[\s,.!?।:;])(?:kitni|kitna|what|current|abhi|check|batao|status|कितनी|कितना|बताओ)(?=$|[\s,.!?।:;])/iu.test(text) &&
        !/(?:^|[\s,.!?।:;])(?:badha\w*|kam|karo|kar|set|increase|decrease|full|low|half|aadha|aadhi|बढ़ा\w*|कम|कर\w*|सेट|आधी|पूरी)(?=$|[\s,.!?।:;])/iu.test(text);
      if (isRead) {
        return { index, raw: text, category: baseCategory, reason: 'verified_brightness_read', tool: 'get_brightness', args: {}, family: 'brightness', negated: false, ambiguous: false, explicitNumber: null, mode: 'read' };
      }
      const hasIncrease = /(?:^|[\s,.!?।:;])(?:badha\w*|increase|up|raise|zyada|tez|brighter|बढ़ा\w*|ज़्यादा|तेज़)(?=$|[\s,.!?।:;])/iu.test(text);
      const hasDecrease = /(?:^|[\s,.!?।:;])(?:kam|decrease|down|reduce|lower|dim|halka|कम|घटा\w*|धीमा)(?=$|[\s,.!?।:;])/iu.test(text);
      const num = this.parseSpokenLevelNumber(text);
      if (/(?:^|[\s,.!?।:;])(?:low|min|minimum)(?=$|[\s,.!?।:;])/iu.test(text) && num === null && !hasDecrease) {
        return { index, raw: text, category: baseCategory, reason: 'verified_brightness_set', tool: 'set_brightness', args: { level: 20 }, family: 'brightness', negated: false, ambiguous: false, explicitNumber: 20, mode: 'exact' };
      }
      if (/(?:^|[\s,.!?।:;])(?:medium)(?=$|[\s,.!?।:;])/iu.test(text) && num === null) {
        return { index, raw: text, category: baseCategory, reason: 'verified_brightness_set', tool: 'set_brightness', args: { level: 50 }, family: 'brightness', negated: false, ambiguous: false, explicitNumber: 50, mode: 'exact' };
      }
      if (hasIncrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        const amt = num && num >= 1 && num <= 100 ? num : 10;
        return { index, raw: text, category: baseCategory, reason: 'verified_brightness_increase', tool: 'increase_brightness', args: { amount: amt }, family: 'brightness', negated: false, ambiguous: false, explicitNumber: num, mode: 'relative_up' };
      }
      if (hasDecrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        const amt = num && num >= 1 && num <= 100 ? num : 10;
        return { index, raw: text, category: baseCategory, reason: 'verified_brightness_decrease', tool: 'decrease_brightness', args: { amount: amt }, family: 'brightness', negated: false, ambiguous: false, explicitNumber: num, mode: 'relative_down' };
      }
      if (num !== null) {
        return { index, raw: text, category: baseCategory, reason: 'verified_brightness_set', tool: 'set_brightness', args: { level: num }, family: 'brightness', negated: false, ambiguous: false, explicitNumber: num, mode: 'exact' };
      }
    }

    if (isVolume) {
      if (
        /\b(?:unmute)\b|(?:wapas|vaapas|phir\s+se)\s+(?:chalu|on|start|chala\w*)|(?:sound|awaz|awaaz|volume|speaker|आवाज़|आवाज|साउंड)\s+(?:on|chalu)\s+kar/iu.test(text)
      ) {
        return { index, raw: text, category: baseCategory, reason: 'verified_volume_unmute', tool: 'unmute_volume', args: {}, family: 'volume', negated: false, ambiguous: false, explicitNumber: null, mode: 'mute' };
      }
      if (
        /\b(?:mute)\b|(?:sound|awaz|awaaz|volume|speaker|आवाज़|आवाज|साउंड)\s+(?:band|off|chup)\s*(?:kar\w*)?/iu.test(text)
      ) {
        return { index, raw: text, category: baseCategory, reason: 'verified_volume_mute', tool: 'mute_volume', args: {}, family: 'volume', negated: false, ambiguous: false, explicitNumber: null, mode: 'mute' };
      }
      const isRead =
        /(?:^|[\s,.!?।:;])(?:kitna|kitni|what|current|abhi|check|batao|status|कितना|कितनी|बताओ)(?=$|[\s,.!?।:;])/iu.test(text) &&
        !/(?:^|[\s,.!?।:;])(?:badha\w*|kam|karo|kar|set|increase|decrease|full|half|aadha|aadhi|बढ़ा\w*|कम|कर\w*|सेट|आधा|पूरी)(?=$|[\s,.!?।:;])/iu.test(text);
      if (isRead) {
        return { index, raw: text, category: baseCategory, reason: 'verified_volume_read', tool: 'get_volume', args: {}, family: 'volume', negated: false, ambiguous: false, explicitNumber: null, mode: 'read' };
      }
      const hasIncrease = /(?:^|[\s,.!?।:;])(?:badha\w*|increase|up|raise|louder|tez|बढ़ा\w*|ऊंचा|तेज़)(?=$|[\s,.!?।:;])/iu.test(text);
      const hasDecrease = /(?:^|[\s,.!?।:;])(?:kam|decrease|down|reduce|lower|softer|slow|कम|घटा\w*|धीमा)(?=$|[\s,.!?।:;])/iu.test(text);
      const num = this.parseSpokenLevelNumber(text);
      if (hasIncrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        const amt = num && num >= 1 && num <= 100 ? num : 10;
        return { index, raw: text, category: baseCategory, reason: 'verified_volume_increase', tool: 'increase_volume', args: { amount: amt }, family: 'volume', negated: false, ambiguous: false, explicitNumber: num, mode: 'relative_up' };
      }
      if (hasDecrease && !/(?:^|[\s,.!?।:;])(?:se|to|par|pe|से|पर)(?=$|[\s,.!?।:;])/iu.test(text)) {
        const amt = num && num >= 1 && num <= 100 ? num : 10;
        return { index, raw: text, category: baseCategory, reason: 'verified_volume_decrease', tool: 'decrease_volume', args: { amount: amt }, family: 'volume', negated: false, ambiguous: false, explicitNumber: num, mode: 'relative_down' };
      }
      if (num !== null) {
        return { index, raw: text, category: baseCategory, reason: 'verified_volume_set', tool: 'set_volume', args: { level: num }, family: 'volume', negated: false, ambiguous: false, explicitNumber: num, mode: 'exact' };
      }
    }

    if (/\b(?:gaana|song|music|video|media|track|playback)\b|गाना|म्यूजिक/iu.test(text)) {
      if (/\b(?:next|agla|skip)\b|अगला/iu.test(text)) {
        return { index, raw: text, category: baseCategory, reason: 'verified_media_next', tool: 'media_next', args: {}, family: 'media', negated: false, ambiguous: false, explicitNumber: null, mode: 'media' };
      }
      if (/\b(?:previous|prev|pichla|pichhla|back)\b|पिछला/iu.test(text)) {
        return { index, raw: text, category: baseCategory, reason: 'verified_media_previous', tool: 'media_previous', args: {}, family: 'media', negated: false, ambiguous: false, explicitNumber: null, mode: 'media' };
      }
      if (/\b(?:pause|roko|band)\b|रोको|पॉज़/iu.test(text)) {
        return { index, raw: text, category: baseCategory, reason: 'verified_media_pause', tool: 'media_pause', args: {}, family: 'media', negated: false, ambiguous: false, explicitNumber: null, mode: 'media' };
      }
      if (/\b(?:play|resume|chalu|chalao|start)\b|चलाओ|चालू|प्ले/iu.test(text)) {
        return { index, raw: text, category: baseCategory, reason: 'verified_media_play', tool: 'media_play', args: {}, family: 'media', negated: false, ambiguous: false, explicitNumber: null, mode: 'media' };
      }
      if (/\b(?:status|kya\s+chal\s+raha|playing)\b/iu.test(text)) {
        return { index, raw: text, category: baseCategory, reason: 'verified_media_status', tool: 'get_media_status', args: {}, family: 'media', negated: false, ambiguous: false, explicitNumber: null, mode: 'read' };
      }
    }

    const openAppCheck = this.classifyUtterance(text);
    if (
      (openAppCheck.category === INTENT_CATEGORIES.DIRECT_ACTION ||
        openAppCheck.category === INTENT_CATEGORIES.POLITE_ACTION) &&
      openAppCheck.mentionedApps?.length === 1
    ) {
      const appName = openAppCheck.mentionedApps[0];
      return {
        index, raw: text, category: openAppCheck.category, reason: 'verified_open_app',
        tool: 'open_app', args: { app_name: appName }, family: `open:${appName}`,
        negated: false, ambiguous: false, explicitNumber: null, mode: 'app',
      };
    }

    return emptyRes(INTENT_CATEGORIES.UNKNOWN, 'no_routine_command_match');
  }

  /**
   * Deterministically classify routine Windows commands via the Phase 9 clause planner.
   */
  classifyRoutineCommand(rawText) {
    const plan = this.planRoutineClauses(rawText);
    if (plan.actionableClauses.length > 0) {
      const first = plan.actionableClauses[0];
      return {
        category: first.category,
        reason: plan.actionableClauses.length > 1 ? 'compound_routine_command' : first.reason,
        tool: first.tool,
        args: first.args,
        family: first.family,
        ...(first.requiresConfirmation ? { requiresConfirmation: true } : {}),
        clauses: plan.actionableClauses,
        negatedClauses: plan.negatedClauses,
        ambiguousClauses: plan.ambiguousClauses,
      };
    }
    return {
      category: plan.category,
      reason: plan.reason,
      tool: null,
      args: {},
      family: plan.ambiguousClauses[0]?.family || plan.negatedClauses[0]?.family || null,
      clauses: [],
      negatedClauses: plan.negatedClauses,
      ambiguousClauses: plan.ambiguousClauses,
    };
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

    const plan = this.planRoutineClauses(this.activeTurnText);
    const expectedFamilyForTool = (tool, args = {}) => {
      if (tool.includes('volume')) return 'volume';
      if (tool.includes('brightness')) return 'brightness';
      if (tool.includes('battery') || tool.includes('charging')) return 'battery';
      if (tool.includes('media')) return 'media';
      if (tool === 'get_system_info') return 'sysinfo';
      if (tool === 'restart_computer' || tool === 'shutdown_computer') return 'power';
      if (tool === 'minimize_window' || tool === 'maximize_window' || tool === 'restore_window') {
        const c = resolveCanonicalAppName(args?.app_name || '');
        return c ? `window:${c}` : 'window';
      }
      if (tool === 'arrange_split_screen') return 'window_split';
      if (tool === 'list_displays') return 'brightness';
      if (tool === 'open_website') {
        return 'browser_url';
      }
      if (tool === 'browser_tab_action') {
        return args?.action ? `browser_tab:${args.action}` : 'browser_tab';
      }
      if (tool === 'browser_page_action') {
        return args?.action ? `browser_page:${args.action}` : 'browser_page';
      }
      if (tool === 'browser_window_action') {
        return args?.action ? `browser_window:${args.action}` : 'browser_window';
      }
      if (tool === 'youtube_control') {
        return args?.action ? `youtube:${args.action}` : 'youtube';
      }
      if (
        tool === 'web_search' ||
        tool === 'open_search_result' ||
        tool === 'understand_webpage' ||
        tool === 'compare_research_pages' ||
        tool === 'inspect_web_form' ||
        tool === 'browser_bookmark_action'
      ) {
        return `browser_research:${tool}`;
      }
      if (tool === 'get_connectivity_status' || tool === 'get_audio_devices' || tool === 'list_unresponsive_apps') {
        return 'sysinfo';
      }
      return null;
    };

    const reqFamily = expectedFamilyForTool(requestedTool, rawArgs);
    if (!reqFamily) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'routine_command_mismatch',
      };
    }

    const negatedMatch = plan.negatedClauses.find((c) => c.family === reqFamily);
    if (negatedMatch) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.NEGATED,
        reason: 'negated_command',
        family: reqFamily,
      };
    }

    const ambigMatch = plan.ambiguousClauses.find((c) => c.family === reqFamily);
    if (ambigMatch) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.AMBIGUOUS,
        reason: ambigMatch.reason,
        family: reqFamily,
        choices: ambigMatch.choices || [],
      };
    }

    const matchingClause = plan.actionableClauses.find((c) => c.family === reqFamily);
    if (!matchingClause) {
      return {
        verified: false,
        classification: plan.actionableClauses.length > 0 ? INTENT_CATEGORIES.UNKNOWN : plan.category,
        reason: plan.actionableClauses.length > 0 ? 'routine_command_mismatch' : plan.reason,
      };
    }

    if (
      typeof matchingClause.explicitNumber === 'number' &&
      (requestedTool === 'set_brightness' || requestedTool === 'set_volume') &&
      typeof rawArgs?.level === 'number' &&
      rawArgs.level !== matchingClause.explicitNumber
    ) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.AMBIGUOUS,
        reason: 'routine_argument_mismatch',
        family: reqFamily,
        expectedLevel: matchingClause.explicitNumber,
      };
    }
    if (
      typeof matchingClause.explicitNumber === 'number' &&
      (requestedTool === 'increase_brightness' ||
        requestedTool === 'decrease_brightness' ||
        requestedTool === 'increase_volume' ||
        requestedTool === 'decrease_volume') &&
      typeof rawArgs?.amount === 'number' &&
      rawArgs.amount !== matchingClause.explicitNumber
    ) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.AMBIGUOUS,
        reason: 'routine_argument_mismatch',
        family: reqFamily,
        expectedAmount: matchingClause.explicitNumber,
      };
    }

    const key = `${this.turnId}:${reqFamily}`;
    const existingOutcome = this.turnRoutineOutcomes.get(key) ?? null;
    if (existingOutcome) {
      return {
        verified: false,
        classification: matchingClause.category,
        reason: existingOutcome.status === 'denied' ? 'denied_in_turn' : 'already_executed_in_turn',
        existingOutcome,
        turnId: this.turnId,
        family: reqFamily,
      };
    }

    return {
      verified: true,
      classification: matchingClause.category,
      reason: matchingClause.reason,
      family: reqFamily,
      turnId: this.turnId,
      suggestedTool: matchingClause.tool,
      suggestedArgs: matchingClause.args,
    };
  }

  inspectCloseAppIntent(rawAppName) {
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
      };
    }
    const now = this.nowFn();
    if (!this.activeTurnText || now - this.lastUpdatedAt > this.turnStaleMs) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'no_fresh_user_request',
        canonical,
      };
    }
    if (!this.speechFinished) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'transcript_incomplete',
        canonical,
      };
    }
    const plan = this.planRoutineClauses(this.activeTurnText);
    const negated = plan.negatedClauses.find(
      (c) => c.family === `close:${canonical}` || c.family === `open:${canonical}`
    );
    if (negated) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.NEGATED,
        reason: 'negated_command',
        canonical,
      };
    }
    if (
      plan.category === INTENT_CATEGORIES.INFORMATIONAL ||
      plan.category === INTENT_CATEGORIES.STATEMENT ||
      plan.category === INTENT_CATEGORIES.HYPOTHETICAL ||
      plan.category === INTENT_CATEGORIES.INDIRECT_UNTRUSTED
    ) {
      return {
        verified: false,
        classification: plan.category,
        reason: plan.reason,
        canonical,
      };
    }
    const match = plan.actionableClauses.find(
      (c) => c.tool === 'close_app' && resolveCanonicalAppName(c.args?.app_name || '') === canonical
    );
    if (!match) {
      const ambig = plan.ambiguousClauses.find((c) => c.family === 'close');
      return {
        verified: false,
        classification: ambig ? INTENT_CATEGORIES.AMBIGUOUS : INTENT_CATEGORIES.UNKNOWN,
        reason: ambig ? ambig.reason : 'close_command_mismatch',
        canonical,
      };
    }
    return {
      verified: true,
      classification: INTENT_CATEGORIES.CLOSE_ACTION,
      reason: match.reason,
      canonical,
      clauseIndex: match.index,
      turnId: this.turnId,
      utteranceId: this.utteranceId,
    };
  }

  inspectSettingsPageIntent(rawPage) {
    const page = String(rawPage || '').trim().toLowerCase().replace(/[-_\s]/g, '');
    if (this.turnClosed) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: this.lastClosedReason === 'interrupted' ? 'turn_interrupted' : 'turn_closed',
        page,
      };
    }
    const now = this.nowFn();
    if (!this.activeTurnText || now - this.lastUpdatedAt > this.turnStaleMs) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'no_fresh_user_request',
        page,
      };
    }
    if (!this.speechFinished) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'transcript_incomplete',
        page,
      };
    }
    const plan = this.planRoutineClauses(this.activeTurnText);
    const negated = plan.negatedClauses.find(
      (c) => c.family === `settings:${page}` || (page === 'batterysaver' && c.family === 'battery_saver')
    );
    if (negated) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.NEGATED,
        reason: 'negated_command',
        page,
      };
    }
    if (
      plan.category === INTENT_CATEGORIES.INFORMATIONAL ||
      plan.category === INTENT_CATEGORIES.STATEMENT ||
      plan.category === INTENT_CATEGORIES.HYPOTHETICAL ||
      plan.category === INTENT_CATEGORIES.INDIRECT_UNTRUSTED
    ) {
      return {
        verified: false,
        classification: plan.category,
        reason: plan.reason,
        page,
      };
    }
    const match = plan.actionableClauses.find(
      (c) => c.tool === 'open_settings_page' && c.args?.page === page
    );
    if (!match) {
      // Allow explicit follow-up open_settings_page('batterysaver') when user asked set_battery_saver so ExecutionLedger can deduplicate cleanly!
      if (
        page === 'batterysaver' &&
        plan.actionableClauses.some((c) => c.tool === 'set_battery_saver')
      ) {
        const bsClause = plan.actionableClauses.find((c) => c.tool === 'set_battery_saver');
        return {
          verified: false,
          classification: INTENT_CATEGORIES.DIRECT_ACTION,
          reason: 'battery_saver_followup_handled_by_tool',
          page,
          clauseIndex: bsClause?.index ?? 0,
          turnId: this.turnId,
          utteranceId: this.utteranceId,
        };
      }
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'settings_page_mismatch',
        page,
      };
    }
    return {
      verified: true,
      classification: match.category,
      reason: match.reason,
      page,
      clauseIndex: match.index,
      turnId: this.turnId,
      utteranceId: this.utteranceId,
    };
  }

  inspectBrowserUrlIntent(url, browser) {
    if (this.turnClosed || !this.speechFinished || !this.activeTurnText) {
      return { verified: false, classification: INTENT_CATEGORIES.UNKNOWN, reason: 'transcript_incomplete' };
    }
    const plan = this.planRoutineClauses(this.activeTurnText);
    const bLower = String(browser || '').toLowerCase();
    let requestedUrl;
    try { requestedUrl = new URL(url).href; } catch { return { verified: false, reason: 'invalid_browser_url' }; }
    const match = plan.actionableClauses.find(
      (c) => c.tool === 'open_website' && new URL(c.args.url).href === requestedUrl &&
        String(c.args.browser || '').toLowerCase() === bLower
    );
    if (!match) {
      return { verified: false, classification: plan.category, reason: 'browser_url_mismatch' };
    }
    return {
      verified: true,
      classification: match.category,
      reason: match.reason,
      clauseIndex: match.index,
      turnId: this.turnId,
      utteranceId: this.utteranceId,
    };
  }

  inspectBrowserTabIntent(action) {
    if (this.turnClosed || !this.speechFinished || !this.activeTurnText) {
      return { verified: false, classification: INTENT_CATEGORIES.UNKNOWN, reason: 'transcript_incomplete' };
    }
    const plan = this.planRoutineClauses(this.activeTurnText);
    const match = plan.actionableClauses.find(
      (c) => c.tool === 'browser_tab_action' && (!action || c.args?.action === action)
    );
    if (!match) {
      return { verified: false, classification: plan.category, reason: 'browser_tab_mismatch' };
    }
    return {
      verified: true,
      classification: match.category,
      reason: match.reason,
      clauseIndex: match.index,
      turnId: this.turnId,
      utteranceId: this.utteranceId,
    };
  }

  inspectPhase14BrowserIntent(toolName, args = {}) {
    if (this.turnClosed || !this.speechFinished || !this.activeTurnText) {
      return { verified: false, classification: INTENT_CATEGORIES.UNKNOWN, reason: 'transcript_incomplete' };
    }
    const plan = this.planRoutineClauses(this.activeTurnText);
    if (
      plan.category === INTENT_CATEGORIES.INFORMATIONAL ||
      plan.category === INTENT_CATEGORIES.STATEMENT ||
      plan.category === INTENT_CATEGORIES.HYPOTHETICAL ||
      plan.category === INTENT_CATEGORIES.NEGATED ||
      plan.category === INTENT_CATEGORIES.INDIRECT_UNTRUSTED
    ) {
      return { verified: false, classification: plan.category, reason: plan.reason };
    }
    const match = plan.actionableClauses.find((c) => c.tool === toolName);
    if (match) {
      return {
        verified: true,
        classification: match.category,
        reason: match.reason,
        clauseIndex: match.index,
        turnId: this.turnId,
        utteranceId: this.utteranceId,
      };
    }
    // Also allow explicit browser research / YouTube / search tools when user clearly asked a browser/web query
    const lower = this.activeTurnText.toLowerCase();
    const isBrowserOrWebTool = new Set([
      'open_browser',
      'browser_page_action',
      'browser_window_action',
      'web_search',
      'open_search_result',
      'understand_webpage',
      'compare_research_pages',
      'youtube_control',
      'inspect_web_form',
      'browser_bookmark_action',
      'search_google',
      'search_youtube',
    ]).has(toolName);
    if (
      isBrowserOrWebTool &&
      /(?:chrome|edge|brave|firefox|browser|tab|page|website|youtube|google|github|search|research|compare|form|bookmark|scroll|zoom|refresh|video|captions?)/iu.test(
        lower
      )
    ) {
      return {
        verified: true,
        classification: INTENT_CATEGORIES.DIRECT_ACTION,
        reason: `verified_${toolName}`,
        clauseIndex: 0,
        turnId: this.turnId,
        utteranceId: this.utteranceId,
      };
    }
    return { verified: false, classification: plan.category, reason: 'browser_intent_mismatch' };
  }

  inspectBatterySaverIntent(enabled) {
    if (typeof enabled !== 'boolean') {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'invalid_arguments',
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
    const plan = this.planRoutineClauses(this.activeTurnText);
    const negated = plan.negatedClauses.find((c) => c.family === 'battery_saver');
    if (negated) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.NEGATED,
        reason: 'negated_command',
      };
    }
    if (
      plan.category === INTENT_CATEGORIES.INFORMATIONAL ||
      plan.category === INTENT_CATEGORIES.STATEMENT ||
      plan.category === INTENT_CATEGORIES.HYPOTHETICAL ||
      plan.category === INTENT_CATEGORIES.INDIRECT_UNTRUSTED
    ) {
      return {
        verified: false,
        classification: plan.category,
        reason: plan.reason,
      };
    }
    const match = plan.actionableClauses.find((c) => c.tool === 'set_battery_saver');
    if (!match) {
      const ambig = plan.ambiguousClauses.find((c) => c.family === 'battery_saver');
      return {
        verified: false,
        classification: ambig ? INTENT_CATEGORIES.AMBIGUOUS : INTENT_CATEGORIES.UNKNOWN,
        reason: ambig ? ambig.reason : 'battery_saver_mismatch',
      };
    }
    if (match.args?.enabled !== enabled) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.AMBIGUOUS,
        reason: 'routine_argument_mismatch',
        expectedEnabled: match.args?.enabled,
      };
    }
    return {
      verified: true,
      classification: match.category,
      reason: match.reason,
      clauseIndex: match.index,
      turnId: this.turnId,
      utteranceId: this.utteranceId,
    };
  }

  inspectDarkModeIntent(enabled) {
    if (typeof enabled !== 'boolean') {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.UNKNOWN,
        reason: 'invalid_arguments',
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
    const plan = this.planRoutineClauses(this.activeTurnText);
    if (
      plan.category === INTENT_CATEGORIES.INFORMATIONAL ||
      plan.category === INTENT_CATEGORIES.STATEMENT ||
      plan.category === INTENT_CATEGORIES.HYPOTHETICAL ||
      plan.category === INTENT_CATEGORIES.NEGATED ||
      plan.category === INTENT_CATEGORIES.INDIRECT_UNTRUSTED
    ) {
      return {
        verified: false,
        classification: plan.category,
        reason: plan.reason,
      };
    }
    const match = plan.actionableClauses.find((c) => c.tool === 'set_dark_mode');
    if (!match) {
      const ambig = plan.ambiguousClauses.find((c) => c.family === 'dark_mode');
      return {
        verified: false,
        classification: ambig ? INTENT_CATEGORIES.AMBIGUOUS : INTENT_CATEGORIES.UNKNOWN,
        reason: ambig ? ambig.reason : 'dark_mode_mismatch',
      };
    }
    if (match.args?.enabled !== enabled) {
      return {
        verified: false,
        classification: INTENT_CATEGORIES.AMBIGUOUS,
        reason: 'routine_argument_mismatch',
        expectedEnabled: match.args?.enabled,
      };
    }
    return {
      verified: true,
      classification: match.category,
      reason: match.reason,
      clauseIndex: match.index,
      turnId: this.turnId,
      utteranceId: this.utteranceId,
    };
  }

  inspectRecoverableRoutineCommands() {
    if (this.turnClosed || !this.speechFinished || !this.activeTurnText) {
      return [];
    }
    const now = this.nowFn();
    if (now - this.lastUpdatedAt > this.turnStaleMs) {
      return [];
    }
    const plan = this.planRoutineClauses(this.activeTurnText);
    const out = [];
    for (const c of plan.actionableClauses) {
      if (!c.tool || c.requiresConfirmation) continue;
      if (c.tool === 'open_app') {
        const key = `${this.turnId}:${c.args.app_name}`;
        if (this.turnAppOutcomes.has(key) || this.consumedLaunchKeys.has(key)) continue;
      } else {
        const key = `${this.turnId}:${c.family}`;
        if (this.turnRoutineOutcomes.has(key)) continue;
      }
      out.push({
        recoverable: true,
        turnId: this.turnId,
        tool: c.tool,
        args: c.args || {},
        family: c.family,
        classification: c.category,
      });
    }
    return out;
  }

  inspectRecoverableRoutineCommand() {
    const list = this.inspectRecoverableRoutineCommands();
    return list[0] ?? { recoverable: false };
  }
}
