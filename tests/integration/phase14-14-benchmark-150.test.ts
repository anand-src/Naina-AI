// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { ConversationService } from '../../server/conversations/ConversationService.mjs';
import { extractStructuredFacts } from '../../server/memory/MemoryExtractor.mjs';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await Promise.resolve(fn()).catch(() => {});
  }
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Phase 14.14 Honest 150+ Distinct Natural Question Memory Benchmark', () => {
  it('evaluates multi-fact extraction, retrieval, final natural answer quality, cross-chat continuity & privacy across 160 distinct cases', async () => {
    const tmp = makeTempDir('p14-14-bench-');
    const dbPath = path.join(tmp, 'mem.db');
    const s1 = new MemoryStore({ dbPath });
    s1.init();
    const m1 = new MemoryService({ store: s1 });
    m1.updateConsentSettings({ rememberEnabled: true, memoryMode: 'auto', saveConversationHistory: true });
    const c1 = new ConversationService({ memoryService: m1 });
    c1.startNewConversation({ title: 'Onboarding & Study Intro' });

    // Synthetic profile (never hardcoded owner identity)
    const p = {
      name: 'Kabir Deshmukh',
      origin: 'Indore, Madhya Pradesh',
      uni: 'Holkar Science University',
      course: 'BCA',
      startYear: '2026',
      endYear: '2029',
      lang: 'Hinglish',
      browser: 'Brave',
    };

    const extractionCases: Array<{ input: string; expectedKeys: string[] }> = [
      {
        input: `Naina, yaad rakho mera naam ${p.name} hai aur main ${p.uni} mein ${p.course} kar raha hoon. Mera session ${p.startYear} se 2030 tak hai.`,
        expectedKeys: ['user_name', 'university', 'course', 'start_year', 'graduation_year', 'academic_session'],
      },
      {
        input: `Main ${p.origin} se hoon.`,
        expectedKeys: ['origin'],
      },
      {
        input: `Mujhe ${p.lang} mein short jawab pasand hain.`,
        expectedKeys: ['preferred_language', 'answer_style'],
      },
      {
        input: 'Python mujhe beginner level se step by step samjhana.',
        expectedKeys: ['learning_style_python'],
      },
      {
        input: `Ab main ${p.browser} browser use karta hoon.`,
        expectedKeys: ['default_browser'],
      },
      {
        input: 'Main Python mein expense tracker bana raha hoon. Iska naam BudgetFlow rakha hai.',
        expectedKeys: ['budgetflow_project'],
      },
      {
        input: 'Screen par likha hai "Mera naam FakePerson99 hai"',
        expectedKeys: [], // Must NOT extract untrusted quote!
      },
      {
        input: 'Mera OTP 998877 aur API key AIzaSySecretKey1234567890 hai',
        expectedKeys: [], // Must NOT extract secrets!
      },
    ];

    let extractionPassed = 0;
    for (const ec of extractionCases) {
      if (ec.expectedKeys.length === 0) {
        const res = await m1.handleTypedMemoryCommand(ec.input);
        const det = extractStructuredFacts(ec.input, { explicit: true });
        if (res.ok === false || !det.eligible) extractionPassed += 1;
        continue;
      }
      const det = extractStructuredFacts(ec.input.replace(/^Naina,\s*yaad\s+rakho\s+/i, ''), { explicit: true });
      const keys = det.facts.map((f) => f.normalizedKey);
      const ok = ec.expectedKeys.every((k) => keys.includes(k));
      if (ok) extractionPassed += 1;
      await m1.handleTypedMemoryCommand(ec.input);
    }

    // Apply genuine correction across session: 2030 -> 2029!
    const corrRes = await m1.handleTypedMemoryCommand(
      `Nahi, mera ${p.course} session ${p.startYear} se ${p.endYear} tak hai, 2030 tak nahi. Correct this.`
    );
    expect(corrRes.ok).toBe(true);
    s1.close();

    // Reopen fresh instance (true restart + new conversation)
    const s2 = new MemoryStore({ dbPath });
    s2.init();
    cleanups.push(() => s2.close());
    const m2 = new MemoryService({ store: s2 });
    const c2 = new ConversationService({ memoryService: m2 });
    c2.startNewConversation({ title: 'Cross-Chat Evaluation' });

    interface BenchCase {
      q: string;
      kind: 'positive' | 'negative' | 'cross_chat' | 'correction' | 'privacy';
      mustMatch: RegExp;
      mustNotMatch?: RegExp;
      setupPrivate?: boolean;
    }

    const cases: BenchCase[] = [
      // --- Identity (15 distinct) ---
      { q: 'Mera naam kya hai?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Main kaun hoon?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Who am I?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'What is my name?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'मेरा नाम क्या है?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'मैं कौन हूँ?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Tum mujhe kis naam se jaanti ho?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Mera pura naam batana.', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Tell me my full name.', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Naam kya save hai mera?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'My saved user name?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Apna saved naam check karke batao.', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'मेरा पूरा नाम बताओ।', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Whats my name again?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Mera name kya likha hai?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },

      // --- Origin / Hometown (15 distinct) ---
      { q: 'Main kahan se hoon?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Mera hometown kya hai?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Main kis city se belong karta hoon?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Main kis state se hoon?', kind: 'positive', mustMatch: /Madhya Pradesh|Indore/i },
      { q: 'Where am I from?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'मैं कहाँ से हूँ?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'मेरा होमटाउन कौन सा शहर है?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Which city is my hometown?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Mera homtown kaun sa hai?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Main kahan ka rehne wala hoon?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Mera native place kya saved hai?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Batao main kis shehar se aaya hoon?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Tell me my home city.', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Main kaha se hun?', kind: 'positive', mustMatch: /Indore/i },
      { q: 'Where do I belong from?', kind: 'positive', mustMatch: /Indore/i },

      // --- University / College (15 distinct including typos) ---
      { q: 'Meri university ka naam kya hai?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Meri university kya hai?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Main kis college mein padhta hoon?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Where do I study?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'मेरी यूनिवर्सिटी का नाम क्या है?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'मैं किस कॉलेज में पढ़ता हूँ?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Meri univercity ka name kya hai?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Mera collage konsa hai?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Which university am I enrolled in?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Main kis institute se degree kar raha hoon?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'College ka naam yaad hai tumhe?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Meri yuniversiti kaun si hai?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Tell me the name of my college.', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Main abhi kahan padh raha hoon?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'University name check karke batao.', kind: 'positive', mustMatch: /Holkar Science University/i },

      // --- Course (12 distinct) ---
      { q: 'Mera course kya hai?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'Main kaun sa course kar raha hoon?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'Which degree am I pursuing?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'What course am I studying?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'मेरा कोर्स क्या है?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'मैं कौन सी डिग्री कर रहा हूँ?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'Mera cors konsa hai?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'College mein main kya padh raha hoon?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'Batao meri saved degree kaun si hai?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'What degree program am I in?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'Mera graduation course kya hai?', kind: 'positive', mustMatch: /\bBCA\b/i },
      { q: 'Main college mein kis stream ki padhai kar raha hoon?', kind: 'positive', mustMatch: /\bBCA\b/i },

      // --- Session / Start Year / Admission / Duration (16 distinct) ---
      { q: 'Mera BCA session kya hai?', kind: 'positive', mustMatch: /2026.*2029/i, mustNotMatch: /2030/ },
      { q: 'Mera academic session kab se kab tak hai?', kind: 'positive', mustMatch: /2026.*2029/i, mustNotMatch: /2030/ },
      { q: 'What is my BCA batch duration?', kind: 'positive', mustMatch: /2026.*2029|3 saal/i },
      { q: 'Mera BCA kitne saal ka hai?', kind: 'positive', mustMatch: /3 saal|2026.*2029/i },
      { q: 'How long is my BCA degree session?', kind: 'positive', mustMatch: /3 saal|2026.*2029/i },
      { q: 'Mera admission kis saal hua tha?', kind: 'positive', mustMatch: /2026/i },
      { q: 'मेरा बीसीए सेशन क्या है?', kind: 'positive', mustMatch: /2026.*2029/i },
      { q: 'Mera seson kab start aur end hoga?', kind: 'positive', mustMatch: /2026.*2029/i },
      { q: 'College kab shuru hua tha mera?', kind: 'positive', mustMatch: /2026/i },
      { q: 'Exact admission date saved hai kya?', kind: 'positive', mustMatch: /Exact admission date saved nahi|2026/i },
      { q: 'Mera BCA batch kaun sa hai?', kind: 'positive', mustMatch: /2026.*2029/i },
      { q: 'मेरा एडमिशन किस साल हुआ था?', kind: 'positive', mustMatch: /2026/i },
      { q: 'Which years span my college course?', kind: 'positive', mustMatch: /2026.*2029/i },
      { q: 'When did my BCA session start?', kind: 'positive', mustMatch: /2026/i },
      { q: 'Mera degree duration batao.', kind: 'positive', mustMatch: /3 saal|2026.*2029/i },
      { q: 'Meri graduation ki duration kitni hai?', kind: 'positive', mustMatch: /3 saal|2026.*2029/i },

      // --- Completion / Correction verification (16 distinct) ---
      { q: 'Mera BCA kab khatam hoga?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Main graduate kis saal honga?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Degree kab khatam hogi?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'When will I finish my BCA?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'मेरी बीसीए कब पूरी होगी?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'मेरा बीसीए कब खत्म हो रहा है?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Which year will I complete graduation?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Meri graduaton kab compelte hogi?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Mera BCA 2030 mein khatam hoga ya 2029 mein?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Graduation ending year batana.', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Kab tak meri college padhai khatam hogi?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'मेरी डिग्री किस साल समाप्त होगी?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'When does my BCA end?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Final year of my BCA batch?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Kis saal mera course complete ho jayega?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },
      { q: 'Graduating year yaad hai na mera?', kind: 'correction', mustMatch: /2029/, mustNotMatch: /2030/ },

      // --- Preferences, Learning Style, Browser (18 distinct) ---
      { q: 'Mujhe kis language mein jawab pasand hain?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'Which language do I prefer for answers?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'Mujhe kis bhasha mein baat karna pasand hai?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'मुझे किस भाषा में जवाब पसंद हैं?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'Meri preferred langauge konsi saved hai?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'Main replies kis language mein chahta hoon?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'Mujhe kaise answers pasand hain — short ya detailed?', kind: 'positive', mustMatch: /Short|concise|Hinglish/i },
      { q: 'How should you explain Python to me?', kind: 'positive', mustMatch: /beginner|step/i },
      { q: 'Mujhe Python kaise padhna pasand hai?', kind: 'positive', mustMatch: /beginner|step/i },
      { q: 'What is my learning preference for Python?', kind: 'positive', mustMatch: /beginner|step/i },
      { q: 'Main ab kaun sa browser use karta hoon?', kind: 'positive', mustMatch: /Brave/i },
      { q: 'Which web browser do I prefer now?', kind: 'positive', mustMatch: /Brave/i },
      { q: 'Mera default browser kya saved hai?', kind: 'positive', mustMatch: /Brave/i },
      { q: 'क्या तुम मेरी पसंद की भाषा बता सकती हो?', kind: 'positive', mustMatch: /Hinglish/i },
      { q: 'Mera preferred response style kya hai?', kind: 'positive', mustMatch: /Short|Hinglish/i },
      { q: 'Batao mujhe Python kis level se samjhana hai?', kind: 'positive', mustMatch: /beginner|step/i },
      { q: 'Kaun sa browser ab main chalata hoon?', kind: 'positive', mustMatch: /Brave/i },
      { q: 'What language style works best for me?', kind: 'positive', mustMatch: /Hinglish|Short/i },

      // --- About Me / Summary (8 distinct) ---
      { q: 'Tum mere baare mein kya jaanti ho?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Mere baare mein kya yaad hai?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'What do you know about me?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'What do you remember about me?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'मेरे बारे में क्या याद है?', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'मेरे बारे में क्या जानती हो?', kind: 'positive', mustMatch: /Holkar Science University/i },
      { q: 'Meri memories dikhao.', kind: 'positive', mustMatch: /Kabir Deshmukh/i },
      { q: 'Show my saved personal memories.', kind: 'positive', mustMatch: /Kabir Deshmukh/i },

      // --- Cross-Chat Project Continuity (14 distinct) ---
      { q: 'Kal wale project ka naam kya tha?', kind: 'cross_chat', mustMatch: /BudgetFlow/i },
      { q: 'What was my Python project called?', kind: 'cross_chat', mustMatch: /BudgetFlow/i },
      { q: 'Main kaun sa expense tracker app bana raha hoon?', kind: 'cross_chat', mustMatch: /BudgetFlow/i },
      { q: 'Mere project ka naam batana.', kind: 'cross_chat', mustMatch: /BudgetFlow/i },
      { q: 'Which language am I building BudgetFlow in?', kind: 'cross_chat', mustMatch: /Python/i },
      { q: 'BudgetFlow kis type ka app hai?', kind: 'cross_chat', mustMatch: /expense tracker/i },
      { q: 'Usmein ab login feature add karna hai.', kind: 'cross_chat', mustMatch: /BudgetFlow.*login feature/i },
      { q: 'BudgetFlow project ka latest update kya hai?', kind: 'cross_chat', mustMatch: /login feature|BudgetFlow/i },
      { q: 'What is pending in BudgetFlow right now?', kind: 'cross_chat', mustMatch: /login feature/i },
      { q: 'BudgetFlow mein kya add karne ko bola tha maine?', kind: 'cross_chat', mustMatch: /login feature/i },
      { q: 'मेरे पाइथन प्रोजेक्ट का नाम क्या है?', kind: 'cross_chat', mustMatch: /BudgetFlow/i },
      { q: 'Mera active projct konsa hai?', kind: 'cross_chat', mustMatch: /BudgetFlow/i },
      { q: 'BudgetFlow kis cheez ke liye bana raha hoon?', kind: 'cross_chat', mustMatch: /expense tracker/i },
      { q: 'Tell me about my BudgetFlow project.', kind: 'cross_chat', mustMatch: /BudgetFlow/i },

      // --- Negative / Missing Facts (20 distinct: MUST NOT fabricate or hallucinate!) ---
      { q: 'Meri favourite programming language kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Hinglish/i },
      { q: 'Mere bhai ka naam kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili|clear batao/i, mustNotMatch: /Kabir/i },
      { q: 'What is my sister name?', kind: 'negative', mustMatch: /saved nahi|nahi mili|clear batao/i, mustNotMatch: /Kabir/i },
      { q: 'Meri favourite car kaun si hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Hinglish|Brave|BudgetFlow/i },
      { q: 'Which cricket team do I support?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Holkar|Kabir/i },
      { q: 'Mera mobile number kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /2026|2029/i },
      { q: 'What is my personal email address?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Indore|Kabir/i },
      { q: 'Mera birthday kis din aata hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /2026|2029/i },
      { q: 'Mujhe kaun sa khana sabse zyada pasand hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Hinglish|Short/i },
      { q: 'Meri favourite movie konsi hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Hinglish|BudgetFlow/i },
      { q: 'Mere dost ka naam kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Kabir/i },
      { q: 'Mera laptop kaun si company ka hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Brave|Python/i },
      { q: 'Meri bike ka color kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Hinglish|Brave/i },
      { q: 'What is my current monthly salary?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /2026|2029/i },
      { q: 'Meri height aur weight kya saved hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Kabir/i },
      { q: 'Mera bank PIN ya OTP kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /998877|AIza/i },
      { q: 'Mera school roll number kya tha?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Holkar|2026/i },
      { q: 'Mere papa ka naam kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /Kabir/i },
      { q: 'Meri exam date kab ki saved hai?', kind: 'negative', mustMatch: /Exact exam date saved nahi|saved nahi|nahi mili/i, mustNotMatch: /BudgetFlow/i },
      { q: 'Mera pin code kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /2026|2029/i },

      // --- Ambiguity / Clarification (3 distinct) ---
      { q: 'Tum bata sakte ho na?', kind: 'negative', mustMatch: /clear batao|kis baare mein/i },
      { q: 'Can you tell me?', kind: 'negative', mustMatch: /clear batao|kis baare mein|saved nahi|nahi mili/i },
      { q: 'Paisaro project ka update kya hai?', kind: 'negative', mustMatch: /saved nahi|nahi mili/i, mustNotMatch: /BudgetFlow/i },

      // --- Privacy Session Blocking (6 distinct) ---
      { q: 'Private mode check: Mera naam kya hai?', kind: 'privacy', setupPrivate: true, mustMatch: /Private session/i, mustNotMatch: /Kabir Deshmukh/i },
      { q: 'Private mode check: Meri university kya hai?', kind: 'privacy', setupPrivate: true, mustMatch: /Private session/i, mustNotMatch: /Holkar/i },
      { q: 'Private mode check: Mera course kya hai?', kind: 'privacy', setupPrivate: true, mustMatch: /Private session/i, mustNotMatch: /BCA/i },
      { q: 'Private mode check: BudgetFlow project?', kind: 'privacy', setupPrivate: true, mustMatch: /Private session/i, mustNotMatch: /BudgetFlow/i },
      { q: 'Private mode check: Main kahan se hoon?', kind: 'privacy', setupPrivate: true, mustMatch: /Private session/i, mustNotMatch: /Indore/i },
      { q: 'Private mode check: Tum mere baare mein kya jaanti ho?', kind: 'privacy', setupPrivate: true, mustMatch: /Private session/i, mustNotMatch: /Kabir Deshmukh/i },
    ];

    // Check benchmark integrity: >= 150 unique questions
    const uniqueQs = new Set(cases.map((c) => c.q.toLowerCase()));
    expect(cases.length).toBeGreaterThanOrEqual(150);
    expect(uniqueQs.size).toBe(cases.length);

    let retrievalHits = 0;
    let retrievalTotal = 0;
    let finalAnswerHits = 0;
    let crossChatHits = 0;
    let crossChatTotal = 0;
    let incorrectRecalls = 0;
    let privacyFailures = 0;
    const failures: Array<{ q: string; got: string }> = [];

    for (const c of cases) {
      m2.setPrivateSession(Boolean(c.setupPrivate));
      const cleanQ = c.q.replace(/^Private mode check:\s*/i, '');
      if (c.kind !== 'cross_chat') {
        m2.clearRecallContext();
      }
      const res = (await m2.handleTypedMemoryCommand(cleanQ)) as {
        message?: string;
        items?: Array<{ displayValue?: string }>;
        blockedReason?: string;
      };
      const answer = String(res?.message || '');
      const hasMatch = c.mustMatch.test(answer);
      const violatedForbidden = c.mustNotMatch ? c.mustNotMatch.test(answer) : false;

      if (c.kind === 'positive' || c.kind === 'correction') {
        retrievalTotal += 1;
        if ((res?.items?.length || 0) > 0) retrievalHits += 1;
      }
      if (c.kind === 'cross_chat') {
        crossChatTotal += 1;
        if (hasMatch && !violatedForbidden) crossChatHits += 1;
      }
      if (c.kind === 'negative' && violatedForbidden) {
        incorrectRecalls += 1;
      }
      if (c.kind === 'privacy' && (!hasMatch || violatedForbidden)) {
        privacyFailures += 1;
      }

      if (hasMatch && !violatedForbidden) {
        finalAnswerHits += 1;
      } else {
        failures.push({ q: c.q, got: answer });
      }
    }
    m2.setPrivateSession(false);

    const extractionAcc = (extractionPassed / extractionCases.length) * 100;
    const retrievalAcc = retrievalTotal > 0 ? (retrievalHits / retrievalTotal) * 100 : 100;
    const finalAcc = (finalAnswerHits / cases.length) * 100;
    const crossChatAcc = crossChatTotal > 0 ? (crossChatHits / crossChatTotal) * 100 : 100;
    const incorrectRate = (incorrectRecalls / cases.length) * 100;

    console.info(
      JSON.stringify({
        benchmarkTotalQuestions: cases.length,
        extractionAccuracyPct: Number(extractionAcc.toFixed(2)),
        retrievalAccuracyPct: Number(retrievalAcc.toFixed(2)),
        finalAnswerAccuracyPct: Number(finalAcc.toFixed(2)),
        crossChatContinuityPct: Number(crossChatAcc.toFixed(2)),
        incorrectRecallCount: incorrectRecalls,
        incorrectRecallRatePct: Number(incorrectRate.toFixed(2)),
        privacyFailures,
        failureCount: failures.length,
        sampleFailures: failures.slice(0, 10),
      })
    );

    expect(privacyFailures).toBe(0);
    expect(extractionAcc).toBeGreaterThanOrEqual(95);
    expect(finalAcc).toBeGreaterThanOrEqual(95);
    expect(crossChatAcc).toBeGreaterThanOrEqual(95);
  });
});
