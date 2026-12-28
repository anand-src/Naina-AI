import { sanitizeForUntrustedPrompt } from './MemorySafety.mjs';
import { normalizeMemoryQueryAliases } from './MemoryNormalizer.mjs';
import { isDiagnosticOrTestMemory } from './MemoryPolicy.mjs';
import { classifyParaphraseTopic } from './MemoryResolver.mjs';
import {
  BUILTIN_EMBEDDING_MODEL_ID,
  computeVectorContentHash,
  cosineSimilarity,
  vectorizeText,
} from './MemoryVectorIndex.mjs';

export const DEFAULT_LOCAL_RETRIEVAL_MODE = 'local_hybrid_fts5_semantic_v1';

const TOKEN_CANONICAL_MAP = new Map([
  ['answers', 'answer'],
  ['replies', 'reply'],
  ['responses', 'response'],
  ['jawab', 'answer'],
  ['jawaab', 'answer'],
  ['जवाब', 'answer'],
  ['उत्तर', 'answer'],
  ['छोटे', 'short'],
  ['छोटा', 'short'],
  ['भाषा', 'language'],
  ['bhasha', 'language'],
  ['preferred', 'prefer'],
  ['preference', 'prefer'],
  ['preferences', 'prefer'],
  ['favourite', 'prefer'],
  ['favorite', 'prefer'],
  ['फेवरेट', 'prefer'],
  ['पसंद', 'prefer'],
  ['pasand', 'prefer'],
  ['programming', 'programming'],
  ['coding', 'programming'],
  ['english', 'english'],
  ['hindi', 'hindi'],
  ['hinglish', 'hinglish'],
  ['हिंग्लिश', 'hinglish'],
  ['हिंदी', 'hindi'],
  ['अंग्रेजी', 'english'],
  ['bca', 'bca'],
  ['बी.सी.ए', 'bca'],
  ['बीसीए', 'bca'],
  ['mca', 'mca'],
  ['एमसीए', 'mca'],
  ['batch', 'batch'],
  ['बैच', 'batch'],
  ['course', 'course'],
  ['कोर्स', 'course'],
  ['degree', 'course'],
  ['डिग्री', 'course'],
  ['college', 'university'],
  ['कॉलेज', 'university'],
  ['hostel', 'origin'],
  ['होमटाउन', 'origin'],
  ['शहर', 'origin'],
  ['shehar', 'origin'],
  ['city', 'origin'],
  ['rehne', 'origin'],
  ['browser', 'browser'],
  ['chalata', 'browser'],
  ['डिग्री', 'course'],
  ['stream', 'course'],
  ['start', 'start'],
  ['shuru', 'start'],
  ['padh', 'study'],
  ['padhai', 'study'],
  ['पढ़ाई', 'study'],
  ['पढ़', 'study'],
  ['exam', 'exam'],
  ['परीक्षा', 'exam'],
  ['revision', 'revision'],
  ['admission', 'admission'],
  ['एडमिशन', 'admission'],
  ['दाखिला', 'admission'],
  ['saal', 'year'],
  ['साल', 'year'],
  ['year', 'year'],
  ['years', 'year'],
  ['kitne', 'duration'],
  ['kitni', 'duration'],
  ['कितने', 'duration'],
  ['कितनी', 'duration'],
  ['अवधि', 'duration'],
  ['complete', 'complete'],
  ['completed', 'complete'],
  ['finish', 'complete'],
  ['finished', 'complete'],
  ['graduate', 'complete'],
  ['graduation', 'complete'],
  ['ग्रेजुएशन', 'complete'],
  ['khatam', 'complete'],
  ['खत्म', 'complete'],
  ['समाप्त', 'complete'],
  ['पूरा', 'complete'],
  ['पूरी', 'complete'],
  ['poora', 'complete'],
  ['pura', 'complete'],
  ['कब', 'when'],
  ['kab', 'when'],
  ['सेशन', 'session'],
  ['session', 'session'],
  ['project', 'project'],
  ['projects', 'project'],
  ['प्रोजेक्ट', 'project'],
  ['progress', 'progress'],
  ['status', 'progress'],
  ['phase', 'phase'],
  ['फेज', 'phase'],
  ['update', 'progress'],
  ['dashboard', 'dashboard'],
  ['डैशबोर्ड', 'dashboard'],
  ['release', 'release'],
  ['pending', 'pending'],
  ['पेंडिंग', 'pending'],
  ['assignments', 'assignment'],
  ['assignment', 'assignment'],
  ['असाइनमेंट', 'assignment'],
  ['paisaro', 'paisaro'],
  ['पैसारो', 'paisaro'],
  ['task', 'task'],
  ['tasks', 'task'],
  ['टास्क', 'task'],
  ['todo', 'task'],
  ['due', 'due'],
  ['routine', 'routine'],
  ['routines', 'routine'],
  ['रूटीन', 'routine'],
  ['naam', 'name'],
  ['नाम', 'name'],
  ['name', 'name'],
  ['kaun', 'name'],
  ['who', 'name'],
  ['कौन', 'name'],
  ['kahan', 'origin'],
  ['kaha', 'origin'],
  ['where', 'origin'],
  ['कहाँ', 'origin'],
  ['कहां', 'origin'],
  ['hometown', 'origin'],
  ['city', 'origin'],
  ['state', 'origin'],
  ['university', 'university'],
  ['यूनिवर्सिटी', 'university'],
  ['padhta', 'university'],
  ['padhti', 'university'],
  ['kal', 'yesterday'],
  ['कल', 'yesterday'],
  ['yesterday', 'yesterday'],
  ['aaj', 'today'],
  ['आज', 'today'],
  ['today', 'today'],
  ['discuss', 'discuss'],
  ['discussed', 'discuss'],
  ['baat', 'discuss'],
  ['चर्चा', 'discuss'],
  ['summary', 'summary'],
  ['सारांश', 'summary'],
  ['kiya', 'activity'],
  ['किया', 'activity'],
  ['week', 'weekly'],
  ['hafta', 'weekly'],
  ['hafte', 'weekly'],
  ['सप्ताह', 'weekly'],
]);

const QUERY_SYNONYMS = {
  browser: ['browser', 'default_browser', 'chrome', 'brave', 'edge', 'firefox', 'prefer'],
  answer: ['answer', 'answer_style', 'reply', 'short', 'hinglish', 'style'],
  prefer: ['prefer', 'preferences', 'language', 'answer_style', 'style', 'programming'],
  programming: ['programming', 'coding', 'language', 'prefer'],
  language: ['language', 'preferred_language', 'hindi', 'english', 'hinglish', 'programming'],
  course: ['course', 'study', 'bca', 'mca', 'btech', 'degree', 'batch', 'year', 'complete', 'session'],
  bca: ['bca', 'course', 'batch', 'study', 'year', 'complete', 'session'],
  batch: ['batch', 'course', 'bca', 'mca', 'study', 'year', 'complete'],
  year: ['year', 'batch', 'course', 'complete', 'bca', 'mca', 'duration'],
  duration: ['duration', 'year', 'course', 'session', 'bca', 'mca'],
  admission: ['admission', 'dates', 'course', 'session', 'study'],
  complete: ['complete', 'batch', 'course', 'year', 'progress', 'dashboard'],
  study: ['study', 'course', 'bca', 'mca', 'exam', 'revision', 'batch', 'assignment'],
  project: ['project', 'projects', 'active_project', 'progress', 'dashboard', 'release', 'pending', 'phase'],
  phase: ['phase', 'project', 'projects', 'progress'],
  progress: ['progress', 'project', 'projects', 'dashboard', 'release', 'pending', 'complete'],
  dashboard: ['dashboard', 'project', 'projects', 'release', 'pending', 'progress'],
  release: ['release', 'pending', 'project', 'projects', 'progress'],
  pending: ['pending', 'task', 'tasks', 'project', 'release', 'assignment'],
  assignment: ['assignment', 'task', 'study', 'pending'],
  task: ['task', 'tasks', 'pending', 'due', 'assignment'],
  routine: ['routine', 'routines', 'daily_routine', 'schedule'],
  name: ['name', 'profile'],
  origin: ['origin', 'profile', 'user', 'from', 'city', 'state', 'location'],
  university: ['university', 'college', 'institute', 'study', 'course'],
  college: ['college', 'university', 'institute', 'study', 'course'],
  session: ['session', 'academic_session', 'start_year', 'graduation_year', 'batch', 'course'],
  discuss: ['daily', 'summary', 'discuss', 'yesterday', 'today', 'activity'],
  activity: ['daily', 'summary', 'discuss', 'yesterday', 'today'],
  summary: ['daily', 'weekly', 'summary', 'discuss'],
  yesterday: ['daily', 'summary', 'discuss', 'activity'],
  today: ['daily', 'summary', 'discuss'],
  weekly: ['weekly', 'summary', 'daily'],
};

const STOPWORDS = new Set([
  'mujhe', 'mere', 'meri', 'mera', 'main', 'mein', 'me', 'kya', 'hai', 'hain', 'kaun', 'kis',
  'kaise', 'kaisi', 'yaad', 'rakhna', 'rakho', 'about', 'what', 'which', 'how', 'do', 'you',
  'remember', 'for', 'the', 'and', 'kar', 'raha', 'hoon', 'hun', 'wali', 'waali', 'batao',
  'bataiye', 'please', 'hoga', 'hogi', 'honge', 'humne', 'huva', 'hua', 'hue', 'ki',
  'ka', 'ke', 'ko', 'se', 'par', 'pe', 'is', 'in', 'my', 'was', 'did', 'we', 'on', 'tell',
  'show', 'the', 'tha', 'thi', 'the', 'mujhe', 'मुझे', 'मेरा', 'मेरी', 'मेरे', 'क्या', 'है', 'हैं',
  'को', 'से', 'का', 'के', 'की', 'मैं', 'था', 'थी', 'ने',
]);

export function formatLocalDayKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatKolkataDayKey(ms) {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date(ms));
  } catch {
    return formatLocalDayKey(ms);
  }
}

export function formatKolkataWeekKey(ms) {
  const kolDay = formatKolkataDayKey(ms);
  const [yStr, mStr, dStr] = kolDay.split('-');
  const utcDate = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utcDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utcDate.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function formatLocalIsoWithOffset(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const oh = String(Math.floor(abs / 60)).padStart(2, '0');
  const om = String(abs % 60).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}:${ss}${sign}${oh}:${om}`;
}

export function normalizeRetrievalText(text) {
  return normalizeMemoryQueryAliases(String(text ?? ''))
    .toLowerCase()
    .replace(/(\b20\d{2})\s+से\s+(\d{2,4}\b)/giu, '$1-$2')
    .replace(/[–—−]/g, '-')
    .replace(/_/g, ' ')
    .replace(/[?!.,।:;'"`()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function expandTokens(text) {
  const normalized = normalizeRetrievalText(text);
  const rawTokens = normalized
    .split(' ')
    .map((tok) => TOKEN_CANONICAL_MAP.get(tok) ?? tok)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  const out = new Set(rawTokens);
  for (const tok of rawTokens) {
    const mapped = QUERY_SYNONYMS[tok];
    if (mapped) {
      for (const alias of mapped) out.add(alias);
    }
  }
  return Array.from(out);
}

export function detectQueryDateFilter(queryText, nowMs) {
  const norm = normalizeRetrievalText(queryText);
  const isoMatch = norm.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    return { kind: 'exact', dayKey: isoMatch[1], label: isoMatch[1] };
  }
  if (/\b(?:yesterday|kal|बीते\s*कल|कल)\b/iu.test(String(queryText ?? ''))) {
    if (!/\b(?:dilana|remind|karna|karunga|karenge|milenge|isi\s+task)\b/iu.test(norm)) {
      const yMs = nowMs - 24 * 60 * 60 * 1000;
      const dayKey = formatKolkataDayKey(yMs);
      return { kind: 'yesterday', dayKey, label: dayKey };
    }
  }
  if (/\b(?:today|aaj|आज)\b/iu.test(String(queryText ?? ''))) {
    const dayKey = formatKolkataDayKey(nowMs);
    return { kind: 'today', dayKey, label: dayKey };
  }
  return null;
}

function extractEndYearRange(value) {
  const normalized = String(value || '')
    .replace(/(\b20\d{2})\s*(?:से|se|to|tak|[-–—])\s*(20\d{2}|\d{2})\b/i, '$1-$2');
  const m = normalized.match(/\b(20\d{2})-(20\d{2}|\d{2})\b/);
  if (!m) return null;
  const startYear = m[1];
  let endYear = m[2];
  if (endYear.length === 2) {
    endYear = `${startYear.slice(0, 2)}${endYear}`;
  }
  return { startYear, endYear };
}

function inferStudyCourseLabel(item) {
  const combined = normalizeMemoryQueryAliases(`${item?.normalizedKey || ''} ${item?.displayValue || ''}`);
  const match = combined.match(/\b(bca|mca|btech|bsc|msc|mba|bba|ba|ma)\b/i);
  if (match) {
    const token = match[1].toLowerCase();
    if (token === 'btech') return 'B.Tech';
    if (token === 'bsc') return 'B.Sc';
    if (token === 'msc') return 'M.Sc';
    return token.toUpperCase();
  }
  return 'study';
}

export function buildGroundedAnswerHint(queryText, topItems) {
  if (!Array.isArray(topItems) || topItems.length === 0) return null;
  const qNorm = normalizeRetrievalText(queryText);

  // 1. Admission date vs inferred session start honesty check
  const asksAdmission =
    /(?:\b(?:admission|admit)\b|एडमिशन|दाखिला|\b(?:when\s+did\s+.*?\bstart|kab\s+shuru\s+hua|college\s+kab\s+shuru)\b)/iu.test(
      qNorm
    );
  if (asksAdmission) {
    const explicitAdmission = topItems.find(
      (i) =>
        (i.category === 'dates' || i.normalizedKey.includes('admission')) &&
        /\b(?:admission|admit|enrolled|19\d{2}|20\d{2})\b/i.test(i.displayValue || '')
    );
    if (explicitAdmission) {
      return {
        text: explicitAdmission.displayValue,
        naturalText: `Aapka recorded admission detail: ${explicitAdmission.displayValue}`,
        sourceId: explicitAdmission.id,
        sourceLabel: explicitAdmission.relPath || `${explicitAdmission.category}/${explicitAdmission.normalizedKey}`,
        date: formatLocalDayKey(explicitAdmission.updatedAt || Date.now()),
      };
    }
    const studyWithSpan = topItems.find((i) => i.category === 'study' && extractEndYearRange(i.displayValue));
    if (studyWithSpan) {
      const span = extractEndYearRange(studyWithSpan.displayValue);
      const courseFromList = topItems.find((i) => i.normalizedKey === 'course');
      const courseLabel = courseFromList ? inferStudyCourseLabel(courseFromList) : inferStudyCourseLabel(studyWithSpan);
      const honestText = `Exact admission date saved nahi hai; aapka recorded ${courseLabel === 'study' ? '' : `${courseLabel} `}session ${span.startYear} se ${span.endYear} tak hai (session start ${span.startYear}).`;
      return {
        text: honestText,
        naturalText: honestText,
        inferredNotice: true,
        sourceId: studyWithSpan.id,
        sourceLabel: studyWithSpan.relPath || `${studyWithSpan.category}/${studyWithSpan.normalizedKey}`,
        date: formatLocalDayKey(studyWithSpan.updatedAt || Date.now()),
      };
    }
    const startYearItem = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'start_year');
    if (startYearItem) {
      const yrMatch = String(startYearItem.displayValue || '').match(/\b(20\d{2})\b/);
      const yr = yrMatch ? yrMatch[1] : startYearItem.displayValue;
      const courseFromList = topItems.find((i) => i.normalizedKey === 'course');
      const courseLabel = courseFromList ? inferStudyCourseLabel(courseFromList) : 'session';
      const honestStart = `Exact admission date saved nahi hai; aapka ${courseLabel === 'study' ? 'session' : courseLabel} start year ${yr} recorded hai.`;
      return {
        text: honestStart,
        naturalText: honestStart,
        inferredNotice: true,
        sourceId: startYearItem.id,
        sourceLabel: startYearItem.relPath || `${startYearItem.category}/${startYearItem.normalizedKey}`,
        date: formatLocalDayKey(startYearItem.updatedAt || Date.now()),
      };
    }
  }

  // 1b. Exam date honesty check — never infer exam dates from session start/end years!
  const asksExamDate =
    /(?:\b(?:exam|exams|examination|test|paper|datesheet|date\s*sheet)\b|परीक्षा|एग्जाम)/iu.test(qNorm) &&
    /(?:\b(?:kab|when|date|dates|schedule|month)\b|कब|तारीख|तिथि)/iu.test(qNorm);
  if (asksExamDate) {
    const explicitExam = topItems.find(
      (i) =>
        (i.category === 'dates' || i.normalizedKey.includes('exam') || i.category === 'study') &&
        !extractEndYearRange(i.displayValue) &&
        /\b(?:exam|examination|paper|datesheet|19\d{2}|20\d{2})\b|परीक्षा/iu.test(i.displayValue || '')
    );
    if (explicitExam) {
      return {
        text: explicitExam.displayValue,
        naturalText: `Aapki saved exam detail: ${explicitExam.displayValue}`,
        sourceId: explicitExam.id,
        sourceLabel: explicitExam.relPath || `${explicitExam.category}/${explicitExam.normalizedKey}`,
        date: formatLocalDayKey(explicitExam.updatedAt || Date.now()),
      };
    }
    const studyWithSpan = topItems.find((i) => i.category === 'study' && extractEndYearRange(i.displayValue));
    if (studyWithSpan) {
      const span = extractEndYearRange(studyWithSpan.displayValue);
      const courseLabel = inferStudyCourseLabel(studyWithSpan);
      const honestExam = `Exact exam date saved nahi hai; sirf aapka ${courseLabel === 'study' ? '' : `${courseLabel} `}session ${span.startYear} se ${span.endYear} tak recorded hai.`;
      return {
        text: honestExam,
        naturalText: honestExam,
        inferredNotice: true,
        sourceId: studyWithSpan.id,
        sourceLabel: studyWithSpan.relPath || `${studyWithSpan.category}/${studyWithSpan.normalizedKey}`,
        date: formatLocalDayKey(studyWithSpan.updatedAt || Date.now()),
      };
    }
  }

  // 2. Course duration ("College kitne saal ka hai?")
  const asksDuration =
    /(?:\b(?:kitne\s+saal|how\s+many\s+years?|how\s+long|duration|span)\b|कितने\s*साल|अवधि)/iu.test(qNorm) &&
    /(?:\b(?:saal|year|years|college|course|degree|bca|mca|btech|graduation|session)\b|साल|कॉलेज|कोर्स|डिग्री|ग्रेजुएशन)/iu.test(
      qNorm
    );
  if (asksDuration) {
    const studyWithSpan = topItems.find((i) => i.category === 'study' && extractEndYearRange(i.displayValue));
    if (studyWithSpan) {
      const span = extractEndYearRange(studyWithSpan.displayValue);
      const yearsDiff = Number(span.endYear) - Number(span.startYear);
      const courseLabel = inferStudyCourseLabel(studyWithSpan);
      const durText =
        yearsDiff > 0 && yearsDiff <= 8
          ? `Aapka ${courseLabel === 'study' ? 'course' : courseLabel} session ${span.startYear} se ${span.endYear} tak hai — yani ${yearsDiff} saal ka hai.`
          : `Aapka ${courseLabel === 'study' ? 'course' : courseLabel} session ${span.startYear} se ${span.endYear} tak hai.`;
      return {
        text: durText,
        naturalText: durText,
        sourceId: studyWithSpan.id,
        sourceLabel: studyWithSpan.relPath || `${studyWithSpan.category}/${studyWithSpan.normalizedKey}`,
        date: formatLocalDayKey(studyWithSpan.updatedAt || Date.now()),
      };
    }
  }

  const top = topItems[0];
  const topic = classifyParaphraseTopic(queryText);

  if (topic === 'course_session') {
    const sessionItem = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'academic_session');
    const courseFromList = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'course');
    const courseLabel = courseFromList ? inferStudyCourseLabel(courseFromList) : '';
    if (sessionItem) {
      const prefix = courseLabel && courseLabel !== 'study' ? `${courseLabel} ` : '';
      return {
        text: sessionItem.displayValue,
        naturalText: `Aapka ${prefix}session ${sessionItem.displayValue} hai.`,
        sourceId: sessionItem.id,
        sourceLabel: sessionItem.relPath || `${sessionItem.category}/${sessionItem.normalizedKey}`,
        date: formatLocalDayKey(sessionItem.updatedAt || Date.now()),
      };
    }
    const sYr = topItems.find((i) => i.normalizedKey === 'start_year')?.displayValue;
    const eYr = topItems.find((i) => i.normalizedKey === 'graduation_year')?.displayValue;
    if (sYr && eYr) {
      const prefix = courseLabel && courseLabel !== 'study' ? `${courseLabel} ` : '';
      const span = `${sYr}–${eYr}`;
      return {
        text: span,
        naturalText: `Aapka ${prefix}session ${sYr} se ${eYr} tak hai.`,
        sourceId: top.id,
        sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
        date: formatLocalDayKey(top.updatedAt || Date.now()),
      };
    }
  }

  // 3. Completion / graduation year
  const asksCompletionYear =
    /(?:\b(?:saal|year|kab|when|session|end)\b|कब|साल|सेशन)/iu.test(qNorm) &&
    /(?:\b(?:complete|completed|finish|finished|graduate|graduation|degree|padhai|khatam|poora|pura|end)\b|खत्म|समाप्त|पूरा|पूरी|कंप्लीट|ग्रेजुएशन|डिग्री|पढ़ाई)/iu.test(qNorm);

  if (asksCompletionYear) {
    const studyMatches = [];
    for (const item of topItems) {
      if (item.category !== 'study') continue;
      const range = extractEndYearRange(item.displayValue);
      if (range) {
        studyMatches.push({
          item,
          courseLabel: inferStudyCourseLabel(item),
          endYear: range.endYear,
        });
      }
    }
    const distinctEndYears = new Set(studyMatches.map((m) => `${m.courseLabel}:${m.endYear}`));
    if (distinctEndYears.size > 1) {
      const a = `${studyMatches[0].courseLabel} (${studyMatches[0].endYear})`;
      const b = `${studyMatches[1].courseLabel} (${studyMatches[1].endYear})`;
      const clarifyText = `Do study records mile hain — kya aap ${a} ya ${b} ke baare mein pooch rahe hain?`;
      return {
        text: clarifyText,
        naturalText: clarifyText,
        ambiguous: true,
        sourceId: studyMatches[0].item.id,
        sourceLabel: studyMatches[0].item.relPath || `${studyMatches[0].item.category}/${studyMatches[0].item.normalizedKey}`,
        date: formatLocalDayKey(studyMatches[0].item.updatedAt || Date.now()),
      };
    }
    if (studyMatches.length >= 1) {
      const best = studyMatches[0];
      const courseItemLabel = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'course');
      const resolvedCourseLabel =
        best.courseLabel !== 'study'
          ? best.courseLabel
          : courseItemLabel
            ? inferStudyCourseLabel(courseItemLabel)
            : inferStudyCourseLabel({ displayValue: qNorm });
      const naturalText =
        resolvedCourseLabel === 'study'
          ? `Aapka session ${best.endYear} mein complete hoga.`
          : `Aapka ${resolvedCourseLabel} session ${best.endYear} mein khatam hoga.`;
      return {
        text: best.endYear,
        naturalText,
        sourceId: best.item.id,
        sourceLabel: best.item.relPath || `${best.item.category}/${best.item.normalizedKey}`,
        date: formatLocalDayKey(best.item.updatedAt || Date.now()),
      };
    }
  }

  if (topic === 'education_university') {
    const uniItem = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'university');
    if (uniItem) {
      return {
        text: uniItem.displayValue,
        naturalText: `Aap ${uniItem.displayValue} mein padhte hain.`,
        sourceId: uniItem.id,
        sourceLabel: uniItem.relPath || `${uniItem.category}/${uniItem.normalizedKey}`,
        date: formatLocalDayKey(uniItem.updatedAt || Date.now()),
      };
    }
    const uniFromCourse = topItems.find((i) => i.category === 'study' && /\b(?:university|college|institute)\b/iu.test(i.displayValue || ''));
    if (uniFromCourse) {
      const m = uniFromCourse.displayValue.match(/([A-Za-z][A-Za-z\s]{2,44}?\b(?:University|College|Institute))/iu);
      const val = m ? m[1].trim() : uniFromCourse.displayValue;
      return {
        text: val,
        naturalText: `Aap ${val} mein padhte hain.`,
        sourceId: uniFromCourse.id,
        sourceLabel: uniFromCourse.relPath || `${uniFromCourse.category}/${uniFromCourse.normalizedKey}`,
        date: formatLocalDayKey(uniFromCourse.updatedAt || Date.now()),
      };
    }
  }

  if (topic === 'course_session') {
    const sessionItem = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'academic_session');
    const courseFromList = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'course');
    const courseLabel = courseFromList ? inferStudyCourseLabel(courseFromList) : '';
    if (sessionItem) {
      const prefix = courseLabel && courseLabel !== 'study' ? `${courseLabel} ` : '';
      return {
        text: sessionItem.displayValue,
        naturalText: `Aapka ${prefix}session ${sessionItem.displayValue} hai.`,
        sourceId: sessionItem.id,
        sourceLabel: sessionItem.relPath || `${sessionItem.category}/${sessionItem.normalizedKey}`,
        date: formatLocalDayKey(sessionItem.updatedAt || Date.now()),
      };
    }
    const sYr = topItems.find((i) => i.normalizedKey === 'start_year')?.displayValue;
    const eYr = topItems.find((i) => i.normalizedKey === 'graduation_year')?.displayValue;
    if (sYr && eYr) {
      const prefix = courseLabel && courseLabel !== 'study' ? `${courseLabel} ` : '';
      const span = `${sYr}–${eYr}`;
      return {
        text: span,
        naturalText: `Aapka ${prefix}session ${sYr} se ${eYr} tak hai.`,
        sourceId: top.id,
        sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
        date: formatLocalDayKey(top.updatedAt || Date.now()),
      };
    }
  }

  if (topic === 'education_course') {
    const courseItem = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'course');
    if (courseItem) {
      return {
        text: courseItem.displayValue,
        naturalText: `Aap ${courseItem.displayValue} kar rahe hain.`,
        sourceId: courseItem.id,
        sourceLabel: courseItem.relPath || `${courseItem.category}/${courseItem.normalizedKey}`,
        date: formatLocalDayKey(courseItem.updatedAt || Date.now()),
      };
    }
  }

  if (topic === 'course_completion') {
    const gradItem = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'graduation_year');
    const courseFromList = topItems.find((i) => i.category === 'study' && i.normalizedKey === 'course');
    const courseLabel = courseFromList ? inferStudyCourseLabel(courseFromList) : 'degree/session';
    if (gradItem && /\b20\d{2}\b/.test(gradItem.displayValue)) {
      const yr = gradItem.displayValue.match(/\b(20\d{2})\b/)[1];
      return {
        text: yr,
        naturalText: `Aapka ${courseLabel === 'study' ? 'degree/session' : `${courseLabel} session`} ${yr} mein khatam hoga.`,
        sourceId: gradItem.id,
        sourceLabel: gradItem.relPath || `${gradItem.category}/${gradItem.normalizedKey}`,
        date: formatLocalDayKey(gradItem.updatedAt || Date.now()),
      };
    }
  }

  if (
    top.category === 'projects' &&
    (/\b(?:naam|name)\b|नाम/iu.test(qNorm) || /\b(?:project|app)\b/iu.test(qNorm)) &&
    /\b(?:naam|name|what\s+was|kya\s+tha|kya\s+hai)\b|नाम/iu.test(qNorm)
  ) {
    const dashMatch = String(top.displayValue || '').match(/^([A-Za-z][A-Za-z0-9_-]{1,28})\s+[—–-]\s+/);
    const niceFromSlug = top.normalizedKey
      ? top.normalizedKey.replace(/_project$/, '').replace(/_/g, ' ')
      : '';
    const projectName = dashMatch?.[1] || niceFromSlug || top.displayValue;
    return {
      text: projectName,
      naturalText: /\b(?:kal|yesterday|tha|was)\b/iu.test(qNorm)
        ? `Kal wale project ka naam ${projectName} tha.`
        : `Aapke project ka naam ${projectName} hai.`,
      sourceId: top.id,
      sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
      date: formatLocalDayKey(top.updatedAt || Date.now()),
    };
  }

  if (top.category === 'profile' && top.normalizedKey === 'user_name' && topic !== 'education_university' && /\b(?:naam|name|who|kaun|कौन)\b|नाम/iu.test(qNorm)) {
    return {
      text: top.displayValue,
      naturalText: `Aapka naam ${top.displayValue} hai.`,
      sourceId: top.id,
      sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
      date: formatLocalDayKey(top.updatedAt || Date.now()),
    };
  }
  if (top.category === 'profile' && top.normalizedKey === 'origin') {
    return {
      text: top.displayValue,
      naturalText: `Aap ${top.displayValue} se hain.`,
      sourceId: top.id,
      sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
      date: formatLocalDayKey(top.updatedAt || Date.now()),
    };
  }
  if (
    top.category === 'study' &&
    (top.normalizedKey === 'university' || /\b(?:college|university|institute)\b|कॉलेज|यूनिवर्सिटी/iu.test(qNorm))
  ) {
    return {
      text: top.displayValue,
      naturalText: `Aap ${top.displayValue} mein padhte hain.`,
      sourceId: top.id,
      sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
      date: formatLocalDayKey(top.updatedAt || Date.now()),
    };
  }
  if (
    top.category === 'preferences' &&
    top.normalizedKey === 'preferred_language' &&
    /\b(?:language|bhasha|preferred|mein\s+jawab)\b|भाषा|जवाब/iu.test(qNorm)
  ) {
    return {
      text: top.displayValue,
      naturalText: `Aapki preferred language ${top.displayValue} hai.`,
      sourceId: top.id,
      sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
      date: formatLocalDayKey(top.updatedAt || Date.now()),
    };
  }
  return {
    text: top.displayValue,
    naturalText: top.displayValue,
    sourceId: top.id,
    sourceLabel: top.relPath || `${top.category}/${top.normalizedKey}`,
    date: formatLocalDayKey(top.updatedAt || Date.now()),
  };
}

export class MemoryRetriever {
  constructor(options = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.embeddingProvider = options.embeddingProvider ?? null;
    this.store = options.store ?? null;
    this._memNeuralCache = new Map();
    this.retrievalStatus = {
      state: 'builtin_active',
      modelId: BUILTIN_EMBEDDING_MODEL_ID,
      neuralActive: false,
      fallbackActive: false,
      lastError: null,
      lastProviderCalls: 0,
      dim: null,
      updatedAt: this.nowFn(),
    };
  }

  setRetrievalState(patch = {}) {
    this.retrievalStatus = {
      ...this.retrievalStatus,
      ...patch,
      updatedAt: this.nowFn(),
    };
    return this.getRetrievalStatus();
  }

  getRetrievalStatus() {
    return { ...this.retrievalStatus };
  }

  /**
   * @param {string | null} [settingModelId]
   */
  getMode(settingModelId = null) {
    if (this.embeddingProvider && this.embeddingProvider.verified === true && this.embeddingProvider.modelId) {
      return `onnx_${this.embeddingProvider.modelId}`;
    }
    if (settingModelId && settingModelId !== BUILTIN_EMBEDDING_MODEL_ID) {
      // Honest reporting: never mark an optional ONNX provider active unless actually loaded & verified!
      return DEFAULT_LOCAL_RETRIEVAL_MODE;
    }
    return DEFAULT_LOCAL_RETRIEVAL_MODE;
  }

  /**
   * @param {{ modelId?: string; verified?: boolean; embed?: (texts: string[], kind?: string) => Promise<unknown> } | null} [provider]
   */
  setEmbeddingProvider(provider = null) {
    if (provider && typeof provider.embed === 'function') {
      this.embeddingProvider = provider;
      this.setRetrievalState({
        state: provider.verified === true ? 'neural_inference_verified' : 'model_downloaded',
        modelId: String(provider.modelId || 'onnx_neural'),
        neuralActive: false,
        fallbackActive: false,
        lastError: null,
      });
    } else {
      this.embeddingProvider = null;
      this.setRetrievalState({
        state: 'builtin_active',
        modelId: BUILTIN_EMBEDDING_MODEL_ID,
        neuralActive: false,
        fallbackActive: false,
        lastError: null,
        dim: null,
      });
    }
  }

  _prepareRankContext({ items, queryText, ftsScores = null, includeArchived = false }) {
    const nowMs = this.nowFn();
    const dateFilter = detectQueryDateFilter(queryText, nowMs);
    const tokens = expandTokens(queryText);
    const rawQ = normalizeRetrievalText(queryText);
    const topic = classifyParaphraseTopic(queryText);
    const isDiscussOrSummaryQuery =
      /\b(?:discuss|discussed|summary|baat|charcha|kiya|activity|padha|weekly|report)\b|चर्चा|सारांश|सप्ताह|किया/iu.test(
        String(queryText ?? '')
      );
    const isWeeklyQuery = /\b(?:weekly|haft[ae]|week)\b|सप्ताह/iu.test(rawQ);
    const isProjectQuery = topic === 'projects' || /\b(?:project|paisaro|naina\s*ai|budgetflow|dashboard|login|release|progress|pending|phase|bug|fix)\b|प्रोजेक्ट/iu.test(rawQ);
    const isStudyQuery =
      topic === 'education_university' ||
      topic === 'education_course' ||
      topic === 'course_session' ||
      topic === 'course_completion' ||
      /\b(?:bca|mca|btech|bsc|course|study|batch|exam|revision|degree|graduation|college|university|admission|padh|padhai|saal|kitne)\b|पढ़ाई|डिग्री|ग्रेजुएशन|कॉलेज/iu.test(rawQ);
    const isProgrammingPrefQuery = /\b(?:programming|coding)\s+language\b/iu.test(rawQ);

    // Distinct relation/entity noun guard: prevents false positives on negative questions
    // like "Mere bhai ka naam kya hai?" or "Meri favourite car kya hai?"
    const distinctiveNouns = [];
    const distinctNounList = [
      'brother', 'bhai', 'sister', 'behen', 'bahan', 'friend', 'dost', 'father', 'papa',
      'mother', 'mom', 'mummy', 'teacher', 'sir', 'pet', 'dog', 'cat', 'car', 'bike',
      'phone', 'mobile', 'email', 'salary', 'age', 'umar', 'birthday', 'weight', 'height',
      'color', 'colour', 'rang', 'food', 'dish', 'khana', 'movie', 'film', 'song', 'sport',
      'cricket', 'team', 'hobby', 'roll', 'marks', 'pincode', 'address', 'pata',
      'laptop', 'company', 'bank', 'pin', 'otp', 'paisaro', 'budgetflow',
    ];
    for (const dn of distinctNounList) {
      if (new RegExp(`\\b${dn}\\b`, 'iu').test(rawQ)) distinctiveNouns.push(dn);
    }

    if (topic === 'identity_name' && !tokens.includes('name')) tokens.push('name');
    if (topic === 'origin' && !tokens.includes('origin')) tokens.push('origin');
    if (topic === 'education_university' && !tokens.includes('university')) tokens.push('university');
    if (topic === 'course_completion' && !tokens.includes('complete')) tokens.push('complete');
    if (topic === 'education_course' && !tokens.includes('course')) tokens.push('course');
    if (topic === 'course_session' && !tokens.includes('session')) tokens.push('session');

    if (!dateFilter && tokens.length === 0) {
      return { empty: true, nowMs, dateFilter: null, tokens, rawQ, topic, candidates: [] };
    }

    const effFts =
      ftsScores instanceof Map
        ? ftsScores
        : this.store && typeof this.store.searchFts === 'function'
          ? this.store.searchFts(queryText, 40)
          : new Map();

    const candidates = [];
    for (const item of items || []) {
      if (!item || item.decryptError || !item.displayValue) continue;
      if (item.syncState === 'missing_external' || item.status === 'forgotten') continue;
      if (item.activeStatus && item.activeStatus !== 'active') continue;
      if (isDiagnosticOrTestMemory(item)) continue;
      if (item.archived && !includeArchived) continue;
      candidates.push(item);
    }

    return {
      empty: false,
      nowMs,
      dateFilter,
      tokens,
      rawQ,
      topic,
      distinctiveNouns,
      isDiscussOrSummaryQuery,
      isWeeklyQuery,
      isProjectQuery,
      isStudyQuery,
      isProgrammingPrefQuery,
      effFts,
      queryWords: rawQ.split(' ').filter((w) => w.length >= 4 && !STOPWORDS.has(w)),
      candidates,
    };
  }

  _scoreCandidateBase(item, ctx) {
    const catLower = normalizeRetrievalText(item.category);
    const keyLower = normalizeRetrievalText(item.normalizedKey).replace(/_/g, ' ');
    const valLower = normalizeRetrievalText(item.displayValue);
    const itemDayKey = item.dayKey || formatKolkataDayKey(item.updatedAt || ctx.nowMs);

    if (ctx.isProjectQuery && !ctx.isStudyQuery && !/\bassignment|college\b/iu.test(ctx.rawQ) && item.category === 'study') {
      return null;
    }
    if (ctx.isStudyQuery && !ctx.isProjectQuery && item.category === 'projects') {
      return null;
    }

    if (ctx.distinctiveNouns && ctx.distinctiveNouns.length > 0) {
      const combinedItemText = `${catLower} ${keyLower} ${valLower} ${(item.tags || []).join(' ').toLowerCase()}`;
      const matchedAnyDistinct = ctx.distinctiveNouns.some((dn) =>
        new RegExp(`\\b${dn}\\b`, 'iu').test(combinedItemText)
      );
      if (!matchedAnyDistinct) {
        return null;
      }
    }

    // Generic exam query without a specific course token must never substitute academic_session
    if (
      /\b(?:exam|exams|examination|datesheet)\b|परीक्षा/iu.test(ctx.rawQ) &&
      !/\b(?:bca|mca|btech|bsc|msc|mba|bba)\b/iu.test(ctx.rawQ) &&
      !/\b(?:exam|exams|examination|test|viva|datesheet)\b|परीक्षा/iu.test(`${keyLower} ${valLower}`)
    ) {
      return null;
    }

    let score = 0;

    // Entity-aware intent disambiguation
    if (ctx.topic === 'education_university') {
      if (item.normalizedKey === 'user_name' || item.normalizedKey === 'origin') {
        return null;
      }
      if (item.normalizedKey === 'university') score += 34;
      else if (item.normalizedKey === 'course' && /\b(?:university|college|institute)\b/iu.test(valLower)) score += 10;
      else if (item.normalizedKey === 'course') score -= 6;
    } else if (ctx.topic === 'education_course') {
      if (item.normalizedKey === 'user_name' || item.normalizedKey === 'origin') {
        return null;
      }
      if (item.normalizedKey === 'course') score += 34;
      else if (item.normalizedKey === 'academic_session') score += 8;
      else if (item.normalizedKey === 'university' || item.normalizedKey === 'start_year' || item.normalizedKey === 'graduation_year') score -= 6;
    } else if (ctx.topic === 'course_session') {
      if (item.normalizedKey === 'user_name' || item.normalizedKey === 'origin') {
        return null;
      }
      if (item.normalizedKey === 'academic_session') score += 34;
      else if (item.normalizedKey === 'graduation_year') score += 16;
      else if (item.normalizedKey === 'start_year') score += 16;
      else if (item.normalizedKey === 'course') score += 8;
    } else if (ctx.topic === 'origin') {
      if (item.normalizedKey === 'origin') score += 30;
      else if (item.normalizedKey === 'user_name') return null;
      else if (item.category !== 'profile') return null;
    } else if (ctx.topic === 'identity_name') {
      if (item.normalizedKey === 'user_name') score += 30;
      else if (item.category !== 'profile') return null;
    } else if (ctx.topic === 'course_completion') {
      if (item.normalizedKey === 'graduation_year') score += 32;
      else if (item.normalizedKey === 'academic_session') score += 22;
      else if (item.normalizedKey === 'course') score += 10;
      else if (item.normalizedKey === 'university' || item.normalizedKey === 'user_name' || item.normalizedKey === 'start_year') score -= 4;
    } else if (ctx.topic === 'projects') {
      if (/\bpaisaro\b/i.test(ctx.rawQ) && item.normalizedKey.includes('naina')) return null;
      if (/\bnaina\b/i.test(ctx.rawQ) && item.normalizedKey.includes('paisaro')) return null;
      if (item.category === 'projects') score += 18;
    }

    if (/\b(?:admission|admit|shuru|start\b)\b|एडमिशन|दाखिला/iu.test(ctx.rawQ) && !/\b(?:which|kis)\s+(?:university|college)\b/iu.test(ctx.rawQ)) {
      if (item.normalizedKey === 'admission_date') score += 32;
      else if (item.normalizedKey === 'academic_session') score += 24;
      else if (item.normalizedKey === 'start_year') score += 30;
    }

    if (ctx.dateFilter) {
      if ((item.category === 'daily' || item.category === 'conversations') && itemDayKey === ctx.dateFilter.dayKey) {
        score += 22;
      } else if (ctx.isProjectQuery && item.category === 'projects' && itemDayKey === ctx.dateFilter.dayKey) {
        score += 18;
      } else if (ctx.isDiscussOrSummaryQuery && !ctx.isProjectQuery && itemDayKey === ctx.dateFilter.dayKey) {
        score += 14;
      } else if (ctx.isDiscussOrSummaryQuery && !ctx.isProjectQuery && itemDayKey !== ctx.dateFilter.dayKey) {
        return null;
      }
    }

    if (ctx.isWeeklyQuery && item.category === 'weekly') {
      score += 20;
    }

    if (ctx.isProgrammingPrefQuery) {
      if (item.normalizedKey === 'favourite_programming_language') {
        score += 24;
      } else if (/\bprogramming\s+language\b/iu.test(valLower)) {
        score += 16;
      } else {
        return null;
      }
    } else if (ctx.topic === 'preferences' && item.category === 'preferences') {
      if (/\b(?:browser|chalata)\b/iu.test(ctx.rawQ)) {
        if (item.normalizedKey === 'default_browser') score += 40;
        else score -= 12;
      } else if (/\b(?:python|samjhana|explain|learning\s+preference|padhna)\b/iu.test(ctx.rawQ)) {
        if (item.normalizedKey.startsWith('learning_')) score += 40;
        else score -= 12;
      } else if (/\b(?:short\s+ya\s+detailed|answer\s+style|response\s+style)\b/iu.test(ctx.rawQ)) {
        if (item.normalizedKey === 'answer_style') score += 40;
        else score -= 10;
      } else if (/\b(?:language|bhasha)\b|भाषा/iu.test(ctx.rawQ)) {
        if (item.normalizedKey === 'preferred_language') score += 40;
        else if (item.normalizedKey === 'answer_style' || item.normalizedKey.startsWith('learning_')) score -= 14;
      }
    } else if (/\b(?:language|bhasha|भाषा)\b/iu.test(ctx.rawQ) && item.category === 'preferences') {
      if (item.normalizedKey === 'preferred_language') score += 34;
      else if (item.normalizedKey === 'answer_style' || item.normalizedKey.startsWith('learning_')) score -= 12;
    }

    const keyTokens = keyLower.split(' ');
    const valTokens = new Set(valLower.split(' ').map((t) => TOKEN_CANONICAL_MAP.get(t) ?? t));

    for (const tok of ctx.tokens) {
      if (keyTokens.includes(tok) || keyLower.includes(tok)) score += 6;
      if (catLower === tok || catLower.includes(tok)) score += 4;
      if (valTokens.has(tok) || valLower.includes(tok)) score += 3;
    }

    const ftsScore = ctx.effFts.get(String(item.id));
    if (ftsScore) {
      score += ftsScore * 2.5;
    }

    for (const w of ctx.queryWords) {
      if (!QUERY_SYNONYMS[TOKEN_CANONICAL_MAP.get(w) ?? w] && (keyLower.includes(w) || valLower.includes(w))) {
        score += 12;
      }
    }

    if (
      ctx.activeWorkingContext?.activeProjectSlug &&
      !ctx.tokens.includes('origin') &&
      !ctx.tokens.includes('name') &&
      !ctx.isStudyQuery &&
      item.normalizedKey === ctx.activeWorkingContext.activeProjectSlug
    ) {
      score += 6;
    }

    return score;
  }

  _finalizeScored(scored, { queryText, maxItems, maxChars, dateFilter, retrievalMode, extra = {} }) {
    scored.sort((a, b) => b.score - a.score || (b.item.updatedAt || 0) - (a.item.updatedAt || 0));

    const selected = [];
    let usedChars = 0;
    for (const { item } of scored) {
      if (selected.length >= maxItems) break;
      const entryText = `${item.category}/${item.normalizedKey}: ${item.displayValue}`;
      const limit =
        item.category === 'daily' || item.category === 'weekly' || item.category === 'projects'
          ? Math.max(maxChars, 1400)
          : maxChars;
      if (usedChars + entryText.length > limit && selected.length > 0) break;
      selected.push(item);
      usedChars += entryText.length;
    }

    const answerHint = buildGroundedAnswerHint(queryText, selected);
    return {
      items: selected,
      dateFilter,
      answerHint,
      retrievalMode,
      ...extra,
    };
  }

  rank({
    items,
    queryText,
    maxItems = 3,
    maxChars = 360,
    ftsScores = null,
    vectorMap = null,
    activeWorkingContext = null,
    includeArchived = false,
  }) {
    const ctx = this._prepareRankContext({ items, queryText, ftsScores, includeArchived });
    ctx.activeWorkingContext = activeWorkingContext;
    if (ctx.empty) {
      return {
        items: [],
        dateFilter: null,
        answerHint: null,
        retrievalMode: this.getMode(),
        usedNeural: false,
      };
    }

    const queryVec = vectorizeText(queryText);
    const effVectors =
      vectorMap instanceof Map
        ? vectorMap
        : this.store && typeof this.store.getVerifiedVectorMap === 'function' && ctx.candidates.length <= 20000
          ? this.store.getVerifiedVectorMap(ctx.candidates).vectors
          : new Map();

    const scored = [];
    for (const item of ctx.candidates) {
      const base = this._scoreCandidateBase(item, ctx);
      if (base === null) continue;
      let score = base;

      const itemVec =
        effVectors.get(String(item.id)) ||
        vectorizeText(item.displayValue, {
          category: item.category,
          normalizedKey: item.normalizedKey,
        });
      const sim = cosineSimilarity(queryVec, itemVec);
      if (sim >= 0.44) {
        score += sim * 14;
      }

      if (
        (ctx.isProjectQuery || ctx.isStudyQuery) &&
        !ctx.dateFilter &&
        !ctx.isDiscussOrSummaryQuery &&
        (item.category === 'daily' || item.category === 'weekly')
      ) {
        continue;
      }
      if (
        !ctx.dateFilter &&
        !ctx.isDiscussOrSummaryQuery &&
        (item.category === 'daily' || item.category === 'weekly') &&
        score < 12
      ) {
        score = 0;
      }

      if (score > 0) {
        const impBoost = (Number(item.importance ?? 3) - 3) * 0.4;
        scored.push({ item, score: score + impBoost });
      }
    }

    return this._finalizeScored(scored, {
      queryText,
      maxItems,
      maxChars,
      dateFilter: ctx.dateFilter,
      retrievalMode: this.getMode(),
      extra: { usedNeural: false },
    });
  }

  async rankAsync({
    items,
    queryText,
    maxItems = 3,
    maxChars = 360,
    ftsScores = null,
    activeWorkingContext = null,
    includeArchived = false,
  }) {
    const provider = this.embeddingProvider;
    const providerReady = Boolean(provider && provider.verified === true && typeof provider.embed === 'function');
    if (!providerReady) {
      const syncRes = this.rank({
        items,
        queryText,
        maxItems,
        maxChars,
        ftsScores,
        activeWorkingContext,
        includeArchived,
      });
      this.setRetrievalState({
        state: provider ? 'model_downloaded' : 'builtin_active',
        modelId: provider?.modelId ? String(provider.modelId) : BUILTIN_EMBEDDING_MODEL_ID,
        neuralActive: false,
        fallbackActive: false,
        lastProviderCalls: 0,
      });
      return {
        ...syncRes,
        retrievalMode: DEFAULT_LOCAL_RETRIEVAL_MODE,
        usedNeural: false,
        providerCalls: 0,
        retrievalStatus: this.getRetrievalStatus(),
      };
    }

    const modelId = String(provider.modelId || 'onnx_neural');
    let providerCalls = 0;
    this.setRetrievalState({
      state: 'loading',
      modelId,
      neuralActive: false,
      fallbackActive: false,
      lastError: null,
    });

    const ctx = this._prepareRankContext({ items, queryText, ftsScores, includeArchived });
    ctx.activeWorkingContext = activeWorkingContext;
    if (ctx.empty) {
      this.setRetrievalState({
        state: 'neural_inference_verified',
        modelId,
        neuralActive: false,
        fallbackActive: false,
        lastProviderCalls: 0,
      });
      return {
        items: [],
        dateFilter: null,
        answerHint: null,
        retrievalMode: this.getMode(modelId),
        usedNeural: false,
        providerCalls: 0,
        retrievalStatus: this.getRetrievalStatus(),
      };
    }

    try {
      providerCalls += 1;
      const qRes = await provider.embed([String(queryText || '')], 'query');
      if (!qRes || !qRes.ok || !Array.isArray(qRes.vectors) || !Array.isArray(qRes.vectors[0]) || qRes.vectors[0].length < 16) {
        throw new Error(qRes?.error || 'Query embedding failed or returned invalid vector');
      }
      const queryVec = Float32Array.from(qRes.vectors[0].map(Number));
      const dim = queryVec.length;
      for (let i = 0; i < dim; i++) {
        if (!Number.isFinite(queryVec[i])) throw new Error('Non-finite query embedding vector');
      }

      let neuralVectors = new Map();
      let missingItems = [];

      if (this.store && typeof this.store.getNeuralVectorMap === 'function') {
        const resMap = this.store.getNeuralVectorMap(ctx.candidates, modelId, dim);
        neuralVectors = resMap.vectors;
        missingItems = resMap.missingItems;
      } else {
        const cacheKey = `${modelId}:${dim}`;
        let memCache = this._memNeuralCache.get(cacheKey);
        if (!memCache) {
          memCache = new Map();
          this._memNeuralCache.set(cacheKey, memCache);
        }
        for (const item of ctx.candidates) {
          const id = String(item.id);
          const contentHash = computeVectorContentHash(item.displayValue, item.category, item.normalizedKey);
          const cached = memCache.get(id);
          if (cached && cached.contentHash === contentHash && cached.vec.length === dim) {
            neuralVectors.set(id, cached.vec);
          } else {
            missingItems.push(item);
          }
        }
      }

      // Incrementally embed only new or edited items
      const batchSize = 32;
      for (let start = 0; start < missingItems.length; start += batchSize) {
        const chunk = missingItems.slice(start, start + batchSize);
        const texts = chunk.map((it) => `${it.category} ${it.normalizedKey.replace(/_/g, ' ')}: ${it.displayValue}`);
        providerCalls += 1;
        const pRes = await provider.embed(texts, 'passage');
        if (!pRes || !pRes.ok || !Array.isArray(pRes.vectors) || pRes.vectors.length !== chunk.length) {
          throw new Error(pRes?.error || 'Passage embedding batch returned invalid vector count');
        }
        const toPersist = [];
        const cacheKey = `${modelId}:${dim}`;
        let memCache = this._memNeuralCache.get(cacheKey);
        if (!memCache) {
          memCache = new Map();
          this._memNeuralCache.set(cacheKey, memCache);
        }
        for (let k = 0; k < chunk.length; k++) {
          const item = chunk[k];
          const rawVec = pRes.vectors[k];
          if (!Array.isArray(rawVec) || rawVec.length !== dim) {
            throw new Error(`Passage embedding dim mismatch (${rawVec?.length ?? 0} != ${dim})`);
          }
          const f32 = Float32Array.from(rawVec.map(Number));
          for (let j = 0; j < dim; j++) {
            if (!Number.isFinite(f32[j])) throw new Error('Non-finite passage embedding vector');
          }
          const id = String(item.id);
          const contentHash = computeVectorContentHash(item.displayValue, item.category, item.normalizedKey);
          neuralVectors.set(id, f32);
          memCache.set(id, { contentHash, vec: f32 });
          toPersist.push({
            id,
            category: item.category,
            normalizedKey: item.normalizedKey,
            displayValue: item.displayValue,
            contentHash,
            vector: f32,
          });
        }
        if (this.store && typeof this.store.upsertNeuralVectors === 'function') {
          this.store.upsertNeuralVectors(toPersist, modelId);
        }
      }

      const scored = [];
      for (const item of ctx.candidates) {
        const base = this._scoreCandidateBase(item, ctx);
        if (base === null) continue;
        let score = base;

        const itemVec = neuralVectors.get(String(item.id));
        if (itemVec && itemVec.length === queryVec.length) {
          const sim = cosineSimilarity(queryVec, itemVec);
          if (sim >= 0.15) {
            score += sim * 22;
          }
        }

        if (
          (ctx.isProjectQuery || ctx.isStudyQuery) &&
          !ctx.dateFilter &&
          !ctx.isDiscussOrSummaryQuery &&
          (item.category === 'daily' || item.category === 'weekly')
        ) {
          continue;
        }
        if (
          !ctx.dateFilter &&
          !ctx.isDiscussOrSummaryQuery &&
          (item.category === 'daily' || item.category === 'weekly') &&
          score < 12
        ) {
          score = 0;
        }

        if (score > 0) {
          const impBoost = (Number(item.importance ?? 3) - 3) * 0.4;
          scored.push({ item, score: score + impBoost });
        }
      }

      const statusSnap = this.setRetrievalState({
        state: 'neural_retrieval_active',
        modelId,
        neuralActive: true,
        fallbackActive: false,
        lastError: null,
        lastProviderCalls: providerCalls,
        dim,
      });

      return this._finalizeScored(scored, {
        queryText,
        maxItems,
        maxChars,
        dateFilter: ctx.dateFilter,
        retrievalMode: this.getMode(modelId),
        extra: {
          usedNeural: true,
          providerCalls,
          dim,
          retrievalStatus: statusSnap,
        },
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const statusSnap = this.setRetrievalState({
        state: 'fallback_active',
        modelId,
        neuralActive: false,
        fallbackActive: true,
        lastError: errMsg,
        lastProviderCalls: providerCalls,
        dim: null,
      });
      const fb = this.rank({
        items,
        queryText,
        maxItems,
        maxChars,
        ftsScores,
        activeWorkingContext,
        includeArchived,
      });
      return {
        ...fb,
        retrievalMode: DEFAULT_LOCAL_RETRIEVAL_MODE,
        usedNeural: false,
        fallbackUsed: true,
        fallbackError: errMsg,
        providerCalls,
        retrievalStatus: statusSnap,
      };
    }
  }

  formatExcerptForPrompt(item) {
    const cat = sanitizeForUntrustedPrompt(item.category);
    const key = sanitizeForUntrustedPrompt(item.normalizedKey);
    const val = sanitizeForUntrustedPrompt(item.displayValue);
    const dateLabel = item.dayKey || formatKolkataDayKey(item.updatedAt || this.nowFn());
    return `- (${cat} · ${key} · ${dateLabel}): "${val}"`;
  }
}

export const MULTILINGUAL_PARAPHRASE_BENCHMARK_CORPUS = Object.freeze([
  {
    id: 'bench_bca_session',
    category: 'study',
    normalizedKey: 'course',
    displayValue: 'Mera BCA session 2026 se 2029 tak hai.',
  },
  {
    id: 'bench_lang_pref',
    category: 'preferences',
    normalizedKey: 'favourite_programming_language',
    displayValue: 'Mujhe Python aur TypeScript coding mein sabse zyada pasand hai.',
  },
  {
    id: 'bench_project_paisaro',
    category: 'projects',
    normalizedKey: 'paisaro_project',
    displayValue: 'Paisaro expense tracker ka dashboard ban raha hai, login page abhi complete nahi hua.',
  },
  {
    id: 'bench_answer_style',
    category: 'preferences',
    normalizedKey: 'answer_style',
    displayValue: 'Short answers in Hinglish preferred.',
  },
  {
    id: 'bench_exam_date',
    category: 'dates',
    normalizedKey: 'midterm_exam',
    displayValue: 'Semester 2 practical exam 2027-04-18 ko scheduled hai.',
  },
]);

export const MULTILINGUAL_PARAPHRASE_BENCHMARK_QUERIES = Object.freeze([
  { query: 'मेरी बीसीए कब पूरी होगी?', expectedId: 'bench_bca_session', lang: 'hi' },
  { query: 'When will I graduate from my degree?', expectedId: 'bench_bca_session', lang: 'en' },
  { query: 'Coding ke liye kaun si bhasha pasand hai?', expectedId: 'bench_lang_pref', lang: 'hinglish' },
  { query: 'Which software engineering language do I favor?', expectedId: 'bench_lang_pref', lang: 'en' },
  { query: 'Paisaro app mein kya baaki hai?', expectedId: 'bench_project_paisaro', lang: 'hinglish' },
  { query: 'जवाब किस अंदाज़ में चाहिए?', expectedId: 'bench_answer_style', lang: 'hi' },
  { query: 'मेरी प्रैक्टिकल परीक्षा किस तारीख को है?', expectedId: 'bench_exam_date', lang: 'hi' },
]);

/**
 * Benchmarks pure lexical token matching vs built-in 256-dim hybrid retrieval
 * vs optional verified ONNX neural embeddings across multilingual paraphrases.
 * @param {{ corpus?: ReadonlyArray<Record<string, unknown>>; queries?: ReadonlyArray<{ query: string; expectedId: string; lang?: string }>; neuralEmbedder?: { modelId?: string; embed: (texts: string[], kind?: string) => Promise<{ ok?: boolean; modelId?: string; vectors?: number[][] }> } | null }} [options]
 */
export async function benchmarkSemanticRetrieval({
  corpus = MULTILINGUAL_PARAPHRASE_BENCHMARK_CORPUS,
  queries = MULTILINGUAL_PARAPHRASE_BENCHMARK_QUERIES,
  neuralEmbedder = null,
} = {}) {
  const nowMs = Date.now();
  const enriched = corpus.map((c, idx) => ({
    ...c,
    updatedAt: nowMs - idx * 1000,
    dayKey: formatKolkataDayKey(nowMs),
  }));

  // 1. Pure lexical baseline (exact lowercased word overlap only, no aliases/vectors)
  const tLex0 = performance.now();
  let lexTop1 = 0;
  let lexMrr = 0;
  for (const q of queries) {
    const qWords = new Set(String(q.query).toLowerCase().replace(/[?!.,।]/g, ' ').split(/\s+/).filter((w) => w.length >= 2));
    const scored = enriched
      .map((item) => {
        const words = String(item.displayValue).toLowerCase().replace(/[?!.,।]/g, ' ').split(/\s+/);
        let hits = 0;
        for (const w of words) if (qWords.has(w)) hits += 1;
        return { id: item.id, score: hits };
      })
      .sort((a, b) => b.score - a.score);
    const rankIdx = scored.findIndex((s) => s.score > 0 && s.id === q.expectedId);
    if (rankIdx === 0) lexTop1 += 1;
    if (rankIdx >= 0) lexMrr += 1 / (rankIdx + 1);
  }
  const lexMs = Number((performance.now() - tLex0).toFixed(2));

  // 2. Built-in 256-dim multilingual hybrid engine
  const retriever = new MemoryRetriever({ nowFn: () => nowMs });
  const tHyb0 = performance.now();
  let hybTop1 = 0;
  let hybMrr = 0;
  for (const q of queries) {
    const res = retriever.rank({ items: enriched, queryText: q.query, maxItems: enriched.length });
    const rankIdx = res.items.findIndex((it) => it.id === q.expectedId);
    if (rankIdx === 0) hybTop1 += 1;
    if (rankIdx >= 0) hybMrr += 1 / (rankIdx + 1);
  }
  const hybMs = Number((performance.now() - tHyb0).toFixed(2));

  // 3. Optional neural ONNX embedding benchmark (only when verified embedder is supplied)
  let neuralResult = {
    available: false,
    active: false,
    modelId: null,
    top1Accuracy: null,
    mrr: null,
    latencyMs: null,
    note: 'No optional ONNX model loaded; built-in hybrid retrieval active.',
  };

  if (neuralEmbedder && typeof neuralEmbedder.embed === 'function') {
    const tNeu0 = performance.now();
    const passageRes = await neuralEmbedder.embed(
      enriched.map((it) => it.displayValue),
      'passage'
    );
    const queryRes = await neuralEmbedder.embed(
      queries.map((q) => q.query),
      'query'
    );
    if (
      passageRes?.ok &&
      queryRes?.ok &&
      Array.isArray(passageRes.vectors) &&
      Array.isArray(queryRes.vectors) &&
      passageRes.vectors.length === enriched.length &&
      queryRes.vectors.length === queries.length
    ) {
      let neuTop1 = 0;
      let neuMrr = 0;
      for (let qi = 0; qi < queries.length; qi++) {
        const qv = queryRes.vectors[qi];
        const scored = enriched
          .map((it, pi) => ({ id: it.id, sim: cosineSimilarity(qv, passageRes.vectors[pi]) }))
          .sort((a, b) => b.sim - a.sim);
        const rankIdx = scored.findIndex((s) => s.id === queries[qi].expectedId);
        if (rankIdx === 0) neuTop1 += 1;
        if (rankIdx >= 0) neuMrr += 1 / (rankIdx + 1);
      }
      neuralResult = {
        available: true,
        active: true,
        modelId: passageRes.modelId || neuralEmbedder.modelId || 'onnx_neural',
        top1Accuracy: Number((neuTop1 / queries.length).toFixed(3)),
        mrr: Number((neuMrr / queries.length).toFixed(3)),
        latencyMs: Number((performance.now() - tNeu0).toFixed(2)),
        note: `Real ONNX inference evaluated across ${queries.length} multilingual paraphrases.`,
      };
    }
  }

  return {
    ok: true,
    queryCount: queries.length,
    corpusSize: enriched.length,
    lexical: {
      top1Accuracy: Number((lexTop1 / queries.length).toFixed(3)),
      mrr: Number((lexMrr / queries.length).toFixed(3)),
      latencyMs: lexMs,
    },
    builtinHybrid: {
      modelId: BUILTIN_EMBEDDING_MODEL_ID,
      top1Accuracy: Number((hybTop1 / queries.length).toFixed(3)),
      mrr: Number((hybMrr / queries.length).toFixed(3)),
      latencyMs: hybMs,
    },
    neuralOnnx: neuralResult,
  };
}
