import { describe, expect, it, vi } from 'vitest';
import {
  benchmarkSemanticRetrieval,
  MemoryRetriever,
} from '../../server/memory/MemoryRetriever.mjs';
import {
  classifyMemoryOrQuietUtterance,
  extractDurableMemoryCandidate,
} from '../../server/memory/MemoryIntentClassifier.mjs';
import {
  LocalSpeechService,
  prepareLocalSpeechText,
} from '../../electron/localTts.js';

describe('Phase 13.10 — Second Brain Stabilization & Local Speech', () => {
  it('benchmarks lexical vs built-in hybrid vs verified neural embeddings on multilingual paraphrases', async () => {
    const mockNeural = {
      modelId: 'multilingual-e5-small-int8',
      async embed(texts: string[]) {
        // Project multilingual paraphrase pairs onto aligned semantic axes
        const vectors = texts.map((t) => {
          const low = t.toLowerCase();
          const v = new Array(384).fill(0);
          if (/bca|बीसीए|graduation|graduate|degree|2026|2029/u.test(low)) v[0] = 1;
          else if (/python|typescript|coding|language|bhasha|software|भाषा/u.test(low)) v[1] = 1;
          else if (/paisaro|baaki|complete|dashboard|login/u.test(low)) v[2] = 1;
          else if (/hinglish|short|answers|जवाब|अंदाज़/u.test(low)) v[3] = 1;
          else if (/exam|practical|परीक्षा|तारीख|2027/u.test(low)) v[4] = 1;
          else v[5] = 1;
          return v;
        });
        return { ok: true, modelId: 'multilingual-e5-small-int8', vectors };
      },
    };

    const bench = await benchmarkSemanticRetrieval({ neuralEmbedder: mockNeural });
    expect(bench.ok).toBe(true);
    expect(bench.queryCount).toBe(7);
    expect(bench.builtinHybrid.top1Accuracy).toBeGreaterThanOrEqual(bench.lexical.top1Accuracy);
    expect(bench.builtinHybrid.top1Accuracy).toBeGreaterThanOrEqual(0.8);
    expect(bench.neuralOnnx.active).toBe(true);
    expect(bench.neuralOnnx.top1Accuracy).toBe(1);

    const benchWithoutModel = await benchmarkSemanticRetrieval({ neuralEmbedder: null });
    expect(benchWithoutModel.neuralOnnx.active).toBe(false);
    expect(benchWithoutModel.neuralOnnx.modelId).toBeNull();
  });

  it('keeps BCA graduation grounded to 2029 and never infers admission or exam dates', () => {
    const retriever = new MemoryRetriever({ nowFn: () => Date.UTC(2026, 11, 26) });
    const items = [
      {
        id: 'mem-bca',
        category: 'study',
        normalizedKey: 'course',
        displayValue: 'Mera BCA session 2026 se 2029 tak hai.',
        updatedAt: Date.UTC(2026, 11, 25),
      },
    ];

    for (const q of [
      'Meri graduation kab hogi?',
      'Mera course kab khatam hoga?',
      'मेरी बीसीए कब पूरी होगी?',
    ]) {
      const res = retriever.rank({ items, queryText: q });
      expect(res.answerHint?.naturalText).toContain('2029');
    }

    const admissionRes = retriever.rank({ items, queryText: 'Mera admission kis date ko hua tha?' });
    expect(admissionRes.answerHint?.naturalText.toLowerCase()).toContain('exact admission date saved nahi hai');

    const examNoMatchRes = retriever.rank({ items, queryText: 'Mera exam kab hoga?' });
    expect(examNoMatchRes.items.length).toBe(0);

    const examBcaRes = retriever.rank({ items, queryText: 'Mera BCA exam kab hoga?' });
    expect(examBcaRes.answerHint?.naturalText.toLowerCase()).toContain('exact exam date saved nahi hai');
  });

  it('never marks project status completed when user says Kaam abhi complete nahi hua', () => {
    const neg = extractDurableMemoryCandidate('Paisaro project ka kaam abhi complete nahi hua.') as {
      eligible: boolean;
      completed?: boolean;
      isNegativeOutcome?: boolean;
    };
    expect(neg.eligible).toBe(true);
    expect(neg.completed).toBe(false);
    expect(neg.isNegativeOutcome).toBe(true);

    const cls = classifyMemoryOrQuietUtterance('Kaam abhi complete nahi hua.');
    expect(cls.intent).not.toBe('MEMORY_SAVE_PROPOSAL');
  });

  it('supports LocalSpeechService voice selection, rate, volume, and preview in mock mode', async () => {
    const svc = new LocalSpeechService({ modeOverride: 'mock' });
    const status = await svc.getStatus();
    expect(status.available).toBe(true);
    expect(status.voices.length).toBeGreaterThanOrEqual(2);

    const previewRes = await svc.preview({
      voiceName: 'Microsoft Heera',
      rate: 1.2,
      volume: 70,
    });
    expect(previewRes.ok).toBe(true);
    expect(previewRes.spoken).toBe(true);
    expect(previewRes.voiceName).toBe('Microsoft Heera');
    expect(prepareLocalSpeechText('BCA 2026-2029 85%')).toContain('B C A 2026 se 2029 85 percent');
  });

  it('does not mark unverified optional embedding model as active in MemoryRetriever', () => {
    const retriever = new MemoryRetriever();
    expect(retriever.getMode('multilingual-e5-small-int8')).toBe('local_hybrid_fts5_semantic_v1');
    retriever.setEmbeddingProvider({ modelId: 'multilingual-e5-small-int8', verified: false, embed: vi.fn() });
    expect(retriever.getMode('multilingual-e5-small-int8')).toBe('local_hybrid_fts5_semantic_v1');
    retriever.setEmbeddingProvider({ modelId: 'multilingual-e5-small-int8', verified: true, embed: vi.fn() });
    expect(retriever.getMode('multilingual-e5-small-int8')).toBe('onnx_multilingual-e5-small-int8');
  });
});
