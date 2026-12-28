import crypto from 'node:crypto';
import { normalizeMemoryQueryAliases } from './MemoryIntentClassifier.mjs';

export const VECTOR_DIM = 256;
export const CONCEPT_COORDS = 96;
export const VECTOR_RECORD_MAGIC = 'nvec_v1';

export const BUILTIN_EMBEDDING_MODEL_ID = 'builtin_hybrid_fts5_semantic_v1';

export const LOCAL_EMBEDDING_CANDIDATES = Object.freeze([
  {
    id: BUILTIN_EMBEDDING_MODEL_ID,
    name: 'Built-in Hybrid (SQLite FTS5 + Multilingual Semantic Vectors)',
    license: 'MIT (In-repo)',
    diskMb: 0,
    ramMb: 12,
    requiresDownload: false,
    recommended: true,
    description:
      'Works completely offline out of the box using SQLite FTS5 BM25 + 256-dim bilingual Hindi/Hinglish/English concept & character vectors.',
  },
  {
    id: 'multilingual-e5-small-int8',
    name: 'intfloat/multilingual-e5-small (INT8 ONNX, Opt-in)',
    license: 'MIT',
    diskMb: 129,
    ramMb: 220,
    requiresDownload: true,
    recommended: true,
    description:
      'Compact multilingual ONNX embedding model (~129 MB download, ~220 MB RAM). Optional user-initiated download — never downloaded silently.',
  },
  {
    id: 'paraphrase-multilingual-MiniLM-L12-v2-q8',
    name: 'paraphrase-multilingual-MiniLM-L12-v2 (INT8 ONNX, Opt-in)',
    license: 'Apache-2.0',
    diskMb: 129,
    ramMb: 240,
    requiresDownload: true,
    recommended: false,
    description:
      'Alternative 50+ language ONNX encoder (~129 MB INT8 download, ~240 MB RAM). Optional user-initiated download.',
  },
]);

// Bilingual Hindi / Hinglish / English semantic concept clusters mapped to deterministic vector dims [0..95]
const SEMANTIC_CONCEPT_CLUSTERS = [
  // Education & Degree Completion
  [0, /\b(?:bca|mca|btech|bsc|msc|mba|bba|degree|graduation|graduate|college|university|course|study|studies|padhai|session|semester|admission|enroll\w*|exam|assignment\w*)\b|पढ़ाई|डिग्री|ग्रेजुएशन|कोर्स|कॉलेज|सेमेस्टर|परीक्षा|एडमिशन/iu, 1.35],
  [1, /\b(?:complete\w*|finish\w*|end|khatam|poora|pura|kab|when|saal|year)\b|कब|खत्म|समाप्त|पूरा|पूरी/iu, 1.4],
  [2, /\b(?:duration|kitne|how\s+long|how\s+many\s+years|span|saal\s+ka)\b|कितने\s*साल|अवधि/iu, 1.45],
  [3, /\b(?:admission|admit|joined|join|enroll\w*|started|shuru)\b|एडमिशन|दाखिला|शुरू/iu, 1.5],
  [4, /\b(?:20\d{2})\b/u, 1.15],
  [5, /\b(?:assignment\w*|homework|syllabus|revision|notes)\b|असाइनमेंट|सिलेबस/iu, 1.2],
  // Projects & Software Engineering
  [6, /\b(?:project|projects|paisaro|naina|app|repo|code|codebase|build|feature|phase|milestone)\b|प्रोजेक्ट|फेज/iu, 1.35],
  [7, /\b(?:bug|bugs|issue|issues|error|fix\w*|broken|repair)\b|बग|समस्या|एरर/iu, 1.35],
  [8, /\b(?:pending|todo|baaki|incomplete|remaining|next\s+step|next\s+action)\b|पेंडिंग|बाकी|अधूरा/iu, 1.3],
  [9, /\b(?:progress|status|update|work|kaam|done|completed|working\s+on)\b|प्रोग्रेस|काम/iu, 1.25],
  // Preferences & Coding / Learning Style
  [10, /\b(?:prefer\w*|pasand|favourite|favorite|like|love|style|method)\b|पसंद|फेवरेट/iu, 1.35],
  [11, /\b(?:language|bhasha|hindi|english|hinglish|programming|coding|python|javascript|typescript|java|c\+\+)\b|भाषा|हिंदी|अंग्रेजी|प्रोग्रामिंग|कोडिंग/iu, 1.35],
  [12, /\b(?:maths|math|science|explain|samajhna|samjhana|short|concise|brief)\b|समझना|गणित|छोटे/iu, 1.25],
  // Temporal, Daily & Weekly Episodic
  [13, /\b(?:yesterday|kal|बीते\s*कल)\b|कल/iu, 1.4],
  [14, /\b(?:today|aaj|आज)\b|आज/iu, 1.35],
  [15, /\b(?:week|weekly|hafta|hafte|achievements|recurring)\b|सप्ताह|हफ्ते/iu, 1.35],
  [16, /\b(?:summary|summaries|discuss\w*|charcha|activity|events|kiya\s+tha)\b|सारांश|चर्चा/iu, 1.3],
  // Prospective, Goals & Important Dates
  [17, /\b(?:deadline|due|date|dates|important\s+date|schedule|commitment|promise)\b|तारीख|डेडलाइन/iu, 1.35],
  [18, /\b(?:goal|goals|aim|target|dream|lakshya)\b|लक्ष्य|गोल/iu, 1.35],
  [19, /\b(?:decision|decisions|decided|faisla|architecture|chose|chosen)\b|फैसला|निर्णय/iu, 1.35],
  // Profile & Personal Identity
  [20, /\b(?:name|naam|profile|age|city|live|birthday|family|friend|relationship)\b|नाम|शहर|जन्मदिन/iu, 1.35],
  // Routines & Procedural
  [21, /\b(?:routine|workflow|shortcut|habit|morning|evening|daily)\b|रूटीन|आदत/iu, 1.3],
  // Knowledge & Concepts
  [22, /\b(?:knowledge|concept|fact|learn|note|notes|topic)\b|ज्ञान|जानकारी/iu, 1.2],
];

function fnv1aHash(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function normalizeVectorInput(text) {
  return normalizeMemoryQueryAliases(String(text ?? ''))
    .toLowerCase()
    .replace(/(\b20\d{2})\s+से\s+(\d{2,4}\b)/giu, '$1-$2')
    .replace(/[–—−]/g, '-')
    .replace(/[_/\\]/g, ' ')
    .replace(/[?!.,।:;'"`()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VECTOR_STOPWORDS = new Set([
  'mera', 'meri', 'mere', 'main', 'mein', 'me', 'kya', 'hai', 'hain', 'kaun', 'kis',
  'kaise', 'kaisi', 'kab', 'ko', 'ka', 'ke', 'ki', 'se', 'par', 'pe', 'tak', 'aur',
  'tha', 'thi', 'the', 'hoga', 'hogi', 'honge', 'hua', 'hui', 'kiya', 'kr', 'kar',
  'is', 'in', 'my', 'your', 'the', 'and', 'for', 'to', 'of', 'a', 'an', 'was', 'did',
  'what', 'which', 'when', 'how', 'who', 'will', 'do', 'does', 'please', 'batao',
  'tell', 'show', 'naina', 'मुझे', 'मेरा', 'मेरी', 'मेरे', 'क्या', 'है', 'हैं',
  'को', 'से', 'का', 'के', 'की', 'मैं', 'था', 'थी', 'ने',
]);

export function extractBlindedFtsTokens(text, hmacSecret) {
  const norm = normalizeVectorInput(text);
  if (!norm) return [];
  const rawTokens = norm.split(' ').filter((t) => t.length >= 2 && !VECTOR_STOPWORDS.has(t));
  const out = new Set();
  for (const tok of rawTokens) {
    const digest = crypto
      .createHmac('sha256', String(hmacSecret || 'naina-fts'))
      .update(tok, 'utf8')
      .digest('hex')
      .slice(0, 12);
    out.add(`tok_${digest}`);
  }
  return Array.from(out);
}

export function computeVectorContentHash(text, category = '', key = '') {
  return crypto
    .createHash('sha256')
    .update(`${String(category)}\n${String(key)}\n${normalizeVectorInput(text)}`, 'utf8')
    .digest('hex');
}

/**
 * Computes a deterministic 256-dim L2-normalized dense Float32Array combining
 * multilingual concept clusters (dims 0..95) + signed FNV-1a token & trigram features (dims 96..255).
 */
export function vectorizeText(text, meta = {}) {
  const vec = new Float32Array(VECTOR_DIM);
  const fullInput = [meta.category || '', meta.normalizedKey || '', text || '']
    .filter(Boolean)
    .join(' ');
  const norm = normalizeVectorInput(fullInput);
  if (!norm) return vec;

  for (const [coord, regex, weight] of SEMANTIC_CONCEPT_CLUSTERS) {
    if (regex.test(norm) || regex.test(String(text ?? ''))) {
      vec[coord] += weight;
    }
  }

  // Also encode academic span cue (e.g. 2026-2029) cleanly so duration & completion queries align
  const spanMatch = norm.match(/\b(20\d{2})-(20\d{2}|\d{2})\b/);
  if (spanMatch) {
    vec[0] += 0.9;
    vec[1] += 0.85;
    vec[2] += 0.85;
  }

  const hashSpan = VECTOR_DIM - CONCEPT_COORDS;
  const tokens = norm.split(' ').filter((t) => t.length >= 2 && !VECTOR_STOPWORDS.has(t));
  for (const tok of tokens) {
    const idx = CONCEPT_COORDS + (fnv1aHash(tok, 2166136261) % hashSpan);
    const sign = (fnv1aHash(tok, 0x811c9dc5) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * (tok.length >= 4 ? 1.15 : 0.75);

    // Character trigrams capture spelling variants & suffixes cleanly
    if (tok.length >= 4) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3);
        const triIdx = CONCEPT_COORDS + (fnv1aHash(tri, 0x9e3779b1) % hashSpan);
        const triSign = (fnv1aHash(tri, 0x85ebca6b) & 1) === 0 ? 1 : -1;
        vec[triIdx] += triSign * 0.32;
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < VECTOR_DIM; i++) {
    normSq += vec[i] * vec[i];
  }
  if (normSq > 0) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < VECTOR_DIM; i++) {
      vec[i] *= inv;
    }
  }
  return vec;
}

export function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let dot = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
  }
  return Number.isFinite(dot) ? dot : 0;
}

export function computeVectorChecksum(vectorPayloadBase64, contentHash, modelId) {
  return crypto
    .createHash('sha256')
    .update(`${VECTOR_RECORD_MAGIC}|${modelId}|${contentHash}|${vectorPayloadBase64}`, 'utf8')
    .digest('hex');
}

export function encodeVectorRecord(vec, contentHash, modelId = BUILTIN_EMBEDDING_MODEL_ID) {
  const buf = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
  const b64 = buf.toString('base64');
  return {
    modelId,
    dim: vec.length,
    vectorPayload: b64,
    contentHash,
    checksum: computeVectorChecksum(b64, contentHash, modelId),
  };
}

export function decodeAndVerifyVectorRecord(row, expectedContentHash = null) {
  try {
    if (!row || typeof row.vector_payload !== 'string' || !row.checksum || !row.content_hash) {
      return { valid: false, reason: 'missing_fields' };
    }
    const modelId = String(row.model_id || BUILTIN_EMBEDDING_MODEL_ID);
    const dim = Number(row.dim || 0);
    if (dim !== VECTOR_DIM) {
      return { valid: false, reason: 'dim_mismatch' };
    }
    if (expectedContentHash && row.content_hash !== expectedContentHash) {
      return { valid: false, reason: 'stale_content_hash' };
    }
    const expectedChecksum = computeVectorChecksum(row.vector_payload, row.content_hash, modelId);
    if (expectedChecksum !== row.checksum) {
      return { valid: false, reason: 'checksum_mismatch' };
    }
    const rawBuf = Buffer.from(row.vector_payload, 'base64');
    if (rawBuf.byteLength !== VECTOR_DIM * 4) {
      return { valid: false, reason: 'corrupt_byte_length' };
    }
    const copyBuf = Uint8Array.from(rawBuf).buffer;
    const vec = new Float32Array(copyBuf);
    for (let i = 0; i < vec.length; i++) {
      if (!Number.isFinite(vec[i])) {
        return { valid: false, reason: 'nan_value' };
      }
    }
    return { valid: true, vector: vec };
  } catch {
    return { valid: false, reason: 'decode_error' };
  }
}

export function encodeNeuralVectorRecord(vec, contentHash, modelId) {
  if (!modelId || modelId === BUILTIN_EMBEDDING_MODEL_ID) {
    throw new Error('encodeNeuralVectorRecord requires a non-builtin modelId');
  }
  const len = Array.isArray(vec) || ArrayBuffer.isView(vec) ? vec.length : 0;
  if (len < 16 || len > 4096) {
    throw new Error(`Invalid neural embedding dimension: ${len}`);
  }
  const f32 = new Float32Array(len);
  let normSq = 0;
  for (let i = 0; i < len; i++) {
    const v = Number(vec[i]);
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite vector component at index ${i}`);
    }
    f32[i] = v;
    normSq += v * v;
  }
  if (normSq > 0 && Math.abs(normSq - 1.0) > 1e-3) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < len; i++) f32[i] *= inv;
  }
  const buf = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
  const b64 = buf.toString('base64');
  return {
    modelId: String(modelId),
    dim: len,
    vectorPayload: b64,
    contentHash: String(contentHash),
    checksum: computeVectorChecksum(b64, String(contentHash), String(modelId)),
  };
}

export function decodeAndVerifyNeuralVectorRecord(
  row,
  expectedContentHash = null,
  expectedModelId = null,
  expectedDim = null
) {
  try {
    if (!row || typeof row.vector_payload !== 'string' || !row.checksum || !row.content_hash) {
      return { valid: false, reason: 'missing_fields' };
    }
    const modelId = String(row.model_id || '');
    if (!modelId || modelId === BUILTIN_EMBEDDING_MODEL_ID) {
      return { valid: false, reason: 'invalid_neural_model_id' };
    }
    if (expectedModelId && modelId !== expectedModelId) {
      return { valid: false, reason: 'model_mismatch' };
    }
    const dim = Number(row.dim || 0);
    if (!Number.isInteger(dim) || dim < 16 || dim > 4096) {
      return { valid: false, reason: 'invalid_dim' };
    }
    if (expectedDim && dim !== Number(expectedDim)) {
      return { valid: false, reason: 'dim_mismatch' };
    }
    if (expectedContentHash && row.content_hash !== expectedContentHash) {
      return { valid: false, reason: 'stale_content_hash' };
    }
    const expectedChecksum = computeVectorChecksum(row.vector_payload, row.content_hash, modelId);
    if (expectedChecksum !== row.checksum) {
      return { valid: false, reason: 'checksum_mismatch' };
    }
    const rawBuf = Buffer.from(row.vector_payload, 'base64');
    if (rawBuf.byteLength !== dim * 4) {
      return { valid: false, reason: 'corrupt_byte_length' };
    }
    const copyBuf = Uint8Array.from(rawBuf).buffer;
    const vec = new Float32Array(copyBuf);
    for (let i = 0; i < vec.length; i++) {
      if (!Number.isFinite(vec[i])) {
        return { valid: false, reason: 'nan_value' };
      }
    }
    return { valid: true, dim, modelId, vector: vec };
  } catch {
    return { valid: false, reason: 'decode_error' };
  }
}
