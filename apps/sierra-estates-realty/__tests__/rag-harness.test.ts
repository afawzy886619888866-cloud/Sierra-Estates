/**
 * lib/server/rag-harness + /api/internal/run-harness — Phase 3 RAG
 * retrieval accuracy evaluation.
 *
 * Contract: benchmark queries run through the same embed→RPC path as
 * /api/internal/rag-search; compound hits are scored; an unconfigured stack
 * reports `configured: false` with the exact blocker (never fabricated
 * accuracy). The route composes the DeepSeek suite + the RAG report.
 */

const rpcMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({ rpc: (...args: unknown[]) => rpcMock(...args) }),
  isSupabaseAdminConfigured: () => true,
}));

jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return {
        embedContent: async () => ({
          embedding: { values: Array.from({ length: 768 }, (_, i) => (i % 5) / 5) },
        }),
      };
    }
  },
}));

import { runRagRetrievalHarness, RAG_BENCHMARK_QUERIES } from '../lib/server/rag-harness';
import { evaluateRagThresholds } from '../lib/server/rag-thresholds';
import { GET as runHarnessGET } from '@/app/(en)/api/internal/run-harness/route';

/** The golden set is category-ordered; tests with Hyde Park fixtures pin the query by id. */
const hydeParkQuery = RAG_BENCHMARK_QUERIES.find((q) => q.id === 'rag-ar-hyde-park-sale')!;

beforeEach(() => {
  rpcMock.mockReset();
  process.env.GOOGLE_GENAI_API_KEY = 'test-gemini-key';
});

afterEach(() => {
  delete process.env.GOOGLE_GENAI_API_KEY;
});

describe('runRagRetrievalHarness — live path', () => {
  it('scores compound hits across the benchmark queries', async () => {
    rpcMock.mockResolvedValue({
      data: [
        { compound: 'Hyde Park', similarity: 0.83 },
        { compound: 'Hyde Park', similarity: 0.79 },
      ],
      error: null,
    });

    const report = await runRagRetrievalHarness([hydeParkQuery]);
    expect(report.configured).toBe(true);
    expect(report.model).toBe('gemini-embedding-001');
    expect(report.scenarios).toHaveLength(1);
    expect(report.scenarios[0].passed).toBe(true);
    expect(report.scenarios[0].topCompound).toBe('Hyde Park');
    expect(report.scenarios[0].topSimilarity).toBeCloseTo(0.83);
    expect(report.accuracy).toBe(1);
  });

  it('fails a scenario whose expected compound never surfaces', async () => {
    rpcMock.mockResolvedValue({ data: [{ compound: 'Madinaty', similarity: 0.4 }], error: null });
    const report = await runRagRetrievalHarness([hydeParkQuery]);
    expect(report.scenarios[0].passed).toBe(false);
    expect(report.accuracy).toBe(0);
  });

  it('flags empty result sets with the embeddings generator hint', async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });
    const report = await runRagRetrievalHarness([hydeParkQuery]);
    expect(report.scenarios[0].passed).toBe(false);
    expect(report.scenarios[0].note).toContain('embeddings:generate');
  });

  it('carries RPC errors into the scenario note without throwing', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'relation does not exist' } });
    const report = await runRagRetrievalHarness([hydeParkQuery]);
    expect(report.scenarios[0].passed).toBe(false);
    expect(report.scenarios[0].note).toContain('relation does not exist');
  });
});

describe('runRagRetrievalHarness — honest unavailability', () => {
  it('reports configured:false with the Gemini blocker and zero scenarios', async () => {
    delete process.env.GOOGLE_GENAI_API_KEY;
    const report = await runRagRetrievalHarness();
    expect(report.configured).toBe(false);
    expect(report.blocker).toContain('GOOGLE_GENAI_API_KEY');
    expect(report.scenarios).toEqual([]);
    expect(report.accuracy).toBe(0);
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe('/api/internal/run-harness — composition', () => {
  it('returns the DeepSeek suite plus the RAG retrieval report', async () => {
    const res = await runHarnessGET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.report).toBeTruthy(); // DeepSeek benchmark suite
    expect(body.ragRetrieval).toBeTruthy();
    expect(body.ragRetrieval.configured).toBe(true);
    expect(Array.isArray(body.ragRetrieval.scenarios)).toBe(true);
    expect(body.executedAt).toBeTruthy();
  });
});

describe('runRagRetrievalHarness — golden-set metrics', () => {
  it('computes rank, MRR and latency for a scenario whose compound is not the top hit', async () => {
    rpcMock.mockResolvedValue({
      data: [
        { compound: 'Madinaty', similarity: 0.4 },
        { compound: 'Hyde Park', similarity: 0.79 },
      ],
      error: null,
    });

    const report = await runRagRetrievalHarness([hydeParkQuery]);
    expect(report.scenarios[0].passed).toBe(true);
    expect(report.scenarios[0].rank).toBe(2);
    expect(report.scenarios[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(report.mrr).toBe(0.5);
    expect(report.recallAt5).toBe(1);
    expect(report.scenarioCount).toBe(1);
    expect(report.p95LatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('breaks the report down by category with totals, passes and per-category MRR', async () => {
    rpcMock.mockResolvedValue({ data: [{ compound: 'Hyde Park', similarity: 0.8 }], error: null });

    const report = await runRagRetrievalHarness([hydeParkQuery]);
    const breakdown = report.categoryBreakdown[report.scenarios[0].category];
    expect(breakdown).toEqual({ total: 1, passed: 1, mrr: 1 });
  });

  it('ships a 40-scenario golden set across all six flywheel categories', () => {
    const categories = new Set(RAG_BENCHMARK_QUERIES.map((q) => q.category));
    expect(RAG_BENCHMARK_QUERIES.length).toBe(40);
    expect(categories).toEqual(
      new Set(['english-core', 'egyptian-arabic', 'franco-arabic', 'compound-alias', 'budget-area', 'price-movement']),
    );
    for (const q of RAG_BENCHMARK_QUERIES) {
      expect(q.id).toMatch(/^rag-/);
      expect(q.query.length).toBeGreaterThan(5);
      expect(q.expectedCompound.length).toBeGreaterThan(2);
    }
  });
});

describe('evaluateRagThresholds — rag:check gate math', () => {
  it('passes a healthy configured report', () => {
    const gate = evaluateRagThresholds({ configured: true, accuracy: 0.95, mrr: 0.8, scenarioCount: 40 });
    expect(gate.status).toBe('pass');
    expect(gate.failures).toEqual([]);
  });

  it('fails a regression below recall or MRR minimums and names the breach', () => {
    const gate = evaluateRagThresholds({ configured: true, accuracy: 0.7, mrr: 0.4, scenarioCount: 40 });
    expect(gate.status).toBe('fail');
    expect(gate.failures.some((f) => f.includes('recall@5'))).toBe(true);
    expect(gate.failures.some((f) => f.includes('MRR'))).toBe(true);
  });

  it('refuses to shrink the golden set below the floor', () => {
    const gate = evaluateRagThresholds({ configured: true, accuracy: 1, mrr: 1, scenarioCount: 4 });
    expect(gate.status).toBe('fail');
    expect(gate.failures.some((f) => f.includes('never shrink'))).toBe(true);
  });

  it('skips — never fake-passes — an unconfigured report and surfaces the blocker', () => {
    const gate = evaluateRagThresholds({ configured: false, blocker: 'GOOGLE_GENAI_API_KEY missing' });
    expect(gate.status).toBe('skip');
    expect(gate.failures[0]).toContain('GOOGLE_GENAI_API_KEY');
  });
});
