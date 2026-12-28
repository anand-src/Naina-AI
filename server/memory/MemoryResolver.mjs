import { normalizeMemoryQueryAliases } from './MemoryNormalizer.mjs';

/**
 * Resolves working memory references ("Ab ismein YouTube kholo"),
 * paraphrase topic categories (identity / origin / education / completion /
 * preferences / projects), and explicit correction targets.
 */
export function resolveWorkingContextReference(queryText, workingMemory = null) {
  const raw = String(queryText ?? '').trim();
  if (!raw || !workingMemory?.activeAppContext) return null;
  const norm = normalizeMemoryQueryAliases(raw).toLowerCase();

  // Example: "Ab ismein YouTube kholo" after Chrome opened
  if (/\b(?:isme|ismein|is\s*me|is\s*mein|usi\s*mein|usmein|in\s*it|there)\b/iu.test(norm)) {
    const app = workingMemory.activeAppContext;
    if (/\b(?:open|khol\w*|launch|play|search)\b|खोल\w*/iu.test(norm)) {
      return {
        resolved: true,
        referencedApp: app,
        rewrittenQuery: raw.replace(/\b(?:isme|ismein|is\s*me|is\s*mein|usi\s*mein|usmein)\b/iu, `${app} mein`),
      };
    }
  }
  return null;
}

export function classifyParaphraseTopic(queryText) {
  const q = normalizeMemoryQueryAliases(queryText).toLowerCase();

  if (
    /\b(?:naina\s*ai|paisaro|budgetflow|project|kal\s+kya\s+complete|pending\s+task|latest\s+update|updates?\s+hue)\b|प्रोजेक्ट/iu.test(
      q
    ) &&
    !/\b(?:college|university|course|bca|mca)\b/iu.test(q)
  ) {
    return 'projects';
  }
  if (
    /\b(?:kahan\s+se|kahaan\s+se|hometown|where\s+am\s+i\s+from|kis\s+state|kis\s+city|kis\s+shehar|rehne\s+wal[ae]|belong|native\s+place|home\s+city|origin)\b|होमटाउन|शहर|कहाँ\s+से|कहां\s+से/iu.test(
      q
    )
  ) {
    return 'origin';
  }
  if (
    /\b(?:session|batch|duration|kitne\s+saal|kitni|kab\s+se\s+kab\s+tak|which\s+years\s+span|start\s+aur\s+end)\b|सेशन|अवधि|कितनी/iu.test(q) &&
    /\b(?:bca|mca|btech|bsc|mba|degree|course|padhai|study|academic|graduation|college|mera|meri|my)\b|मेरा|मेरी/iu.test(q)
  ) {
    return 'course_session';
  }
  if (
    /(?:\b(?:complete|finish|graduate|graduation|khatam|poora|pura|kab|kis\s+saal|which\s+year|when\s+will\s+i\s+finish|ending\s+year|final\s+year)\b|खत्म|समाप्त|पूरा|पूरी|कब)/iu.test(
      q
    ) &&
    /\b(?:bca|mca|btech|bsc|mba|degree|course|padhai|session|graduate|graduation|college)\b|डिग्री|पढ़ाई/iu.test(q) &&
    !/\b(?:shuru|start|admission|enrolled)\b/iu.test(q)
  ) {
    return 'course_completion';
  }
  if (
    /(?:\b(?:kaun\s+sa\s+course|kaun\s+si\s+degree|what\s+course|which\s+degree|what\s+degree|which\s+course|saved\s+degree|kya\s+padh|kya\s+kar\s+raha|kar\s+raha\s+hoon|stream|mera\s+course|my\s+course|what\s+am\s+i\s+studying)\b|कौन\s+सी\s+degree|कौन\s+सा\s+course|मेरा\s+कोर्स|कोर्स\s+क्या)/iu.test(
      q
    ) &&
    !/\bkab\b|\byear\b|\bsession\b|\buniversity\b|\binstitute\b|\bkis\s+college\b|\bwhich\s+college\b/iu.test(q)
  ) {
    return 'education_course';
  }
  if (
    /\b(?:university|institute|vidyalaya)\b|यूनिवर्सिटी|विश्वविद्यालय|\b(?:where\s+do\s+i\s+study|kis\s+college|which\s+college|what\s+college|name\s+of\s+my\s+college|kahan\s+padh\w*|किस\s+कॉलेज|किस\s+यूनिवर्सिटी)\b|(?:college|कॉलेज)\s+(?:ka\s+naam|name|konsa|kaun\s+sa|kya|kahan|yaad)|पढ़ता\s+हूँ|पढ़ती\s+हूँ/iu.test(
      q
    )
  ) {
    return 'education_university';
  }
  if (
    /\b(?:who\s+am\s+i|main\s+kaun(?!\s*(?:sa|si|se)\b)|mera\s+(?:pura\s+|saved\s+)?naam|my\s+(?:full\s+|saved\s+(?:user\s+)?)?name|what(?:'s|s|\s+is)\s+my\s+(?:full\s+)?name|saved\s+naam|kis\s+naam\s+se|naam\s+kya|name\s+kya)\b|नाम\s+क्या|पूरा\s+नाम|मैं\s+कौन(?!\s*(?:सा|सी|से))/iu.test(
      q
    ) &&
    !/\buniversity\b|\bcollege\b|\bcourse\b|\bdegree\b|\bproject\b|\bapp\b|\bbhai\b|\bbrother\b|\bsister\b|\bbehen\b|\bfriend\b|\bdost\b|\bpapa\b|\bmom\b|डिग्री|कोर्स/iu.test(
      q
    )
  ) {
    return 'identity_name';
  }
  if (
    /\b(?:language|bhasha|kis\s+language|how\s+do\s+i\s+prefer|kaise\s+padhna|learning\s+style|learning\s+preference|answer\s+style|response\s+style|kis\s+mein\s+jawab|explain\s+python|browser|chalata)\b|पसंद|भाषा/iu.test(
      q
    )
  ) {
    return 'preferences';
  }
  return 'general';
}
