import 'server-only';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import {
  embedQuery768,
  isGeminiEmbeddingConfigured,
  GEMINI_EMBEDDING_MODEL,
} from '@/lib/server/gemini-embeddings';
import { evaluateRagThresholds, RAG_DEFAULT_THRESHOLDS } from '@/lib/server/rag-thresholds';
import { routeWithFreeQuota } from '@/lib/llm/agent-router';

export { evaluateRagThresholds, RAG_DEFAULT_THRESHOLDS };
export type { RagThresholds, RagGateReport, RagGateResult, RagGateStatus } from '@/lib/server/rag-thresholds';

/**
 * SIERRA ESTATES 3.0 — RAG RETRIEVAL EVALUATION HARNESS (Phase 3, golden set)
 *
 * Benchmark scenarios for the autonomous evaluation harness
 * (/api/internal/run-harness): Arabic / Franco-Arabic / English buyer-intent
 * queries are embedded with gemini-embedding-001 and matched against
 * match_listings_gemini; a scenario passes when the expected compound surfaces
 * in the top results with a healthy similarity score.
 *
 * Golden-set contract (self-improving flywheel, docs/IDEAS_AND_ROADMAP.md §3A):
 *  - categories cover Egyptian Arabic dialect, Franco-Arabic transliteration,
 *    compound aliases/nicknames, budget/area ranges and price-movement queries
 *    drawn from the real compound gazetteer vocabulary;
 *  - every retrieval failure diagnosed in the flywheel becomes a new scenario
 *    here — expand, never shrink, the suite (gate enforces minScenarios);
 *  - the report carries recall@5, MRR and per-scenario latency so the
 *    `rag:check` threshold gate can fail a merge that regresses retrieval.
 *
 * §21 honesty: when Gemini or the Supabase admin client is not configured
 * the harness reports `configured: false` with the exact blocker — it never
 * fabricates retrieval accuracy.
 */

export type RagQueryCategory =
  | 'english-core'
  | 'egyptian-arabic'
  | 'franco-arabic'
  | 'compound-alias'
  | 'budget-area'
  | 'price-movement';

export interface RagHarnessQuery {
  id: string;
  query: string;
  /** Compound (case-insensitive substring) expected in the top matches. */
  expectedCompound: string;
  category: RagQueryCategory;
}

export const RAG_MATCH_THRESHOLD = 0.3;
export const RAG_MATCH_COUNT = 5;

export const RAG_BENCHMARK_QUERIES: RagHarnessQuery[] = [
  // ── english-core ──────────────────────────────────────────────────────────
  { id: 'rag-en-mountain-view-rent', query: 'villa for rent in Mountain View New Cairo with private garden', expectedCompound: 'mountain view', category: 'english-core' },
  { id: 'rag-en-uptown-penthouse', query: 'luxury penthouse for sale in Uptown Cairo with panoramic view', expectedCompound: 'uptown', category: 'english-core' },
  { id: 'rag-en-madinaty-apartment', query: '2 bedroom apartment for sale in Madinaty near the park', expectedCompound: 'madinaty', category: 'english-core' },
  { id: 'rag-en-palm-hills-family', query: 'family home with clubhouse access in Palm Hills Capital Gardens', expectedCompound: 'palm hills', category: 'english-core' },
  { id: 'rag-en-taj-city-ground', query: 'ground floor apartment for rent in Taj City compound', expectedCompound: 'taj city', category: 'english-core' },
  { id: 'rag-en-sarai-townhouse', query: 'townhouse for sale in Sarai compound New Cairo', expectedCompound: 'sarai', category: 'english-core' },

  // ── egyptian-arabic (dialect + property slang) ────────────────────────────
  { id: 'rag-ar-hyde-park-sale', query: 'شقة 3 غرف في هايد بارك بسعر مناسب للبيع', expectedCompound: 'hyde park', category: 'egyptian-arabic' },
  { id: 'rag-ar-mivida-rent', query: 'تاون هاوس مفروش للإيجار في ميفيدا التجمع', expectedCompound: 'mivida', category: 'egyptian-arabic' },
  { id: 'rag-ar-madinaty-villa', query: 'فيلا مستخلصة للبيع في مدينة نتية قريبة من المدارس', expectedCompound: 'madinaty', category: 'egyptian-arabic' },
  { id: 'rag-ar-narges-apartment', query: 'شقة 165 متر في النرجس التجمع الخامس للبيع', expectedCompound: 'narges', category: 'egyptian-arabic' },
  { id: 'rag-ar-rehab-sale', query: 'عايز شقة للبيع في الرحاب على مساحة 140 متر', expectedCompound: 'rehab', category: 'egyptian-arabic' },
  { id: 'rag-ar-zed-east-villa', query: 'فيلا في زد إيست للبيع مباشرة من المالك', expectedCompound: 'zed east', category: 'egyptian-arabic' },
  { id: 'rag-ar-beit-alwatan-studio', query: 'استوديو مفروش للإيجار في بيوت الوطن التجمع', expectedCompound: 'beit al watan', category: 'egyptian-arabic' },
  { id: 'rag-ar-katameya-villa', query: 'فيلا في كتمية هايتس للبيع بحديقة خاصة', expectedCompound: 'katameya', category: 'egyptian-arabic' },
  { id: 'rag-ar-cfc-duplex', query: 'دوبلكس للإيجار في كايرو فيستيفال سيتي', expectedCompound: 'cairo festival city', category: 'egyptian-arabic' },
  { id: 'rag-ar-mv-penthouse', query: 'بنتهاوس للبيع في مونتن فيو التجمع الخامس', expectedCompound: 'mountain view', category: 'egyptian-arabic' },

  // ── franco-arabic (real Egyptian chat transliteration) ────────────────────
  { id: 'rag-fr-hyde-park-sale', query: 'sha2a lel be3 fe hyde park new cairo', expectedCompound: 'hyde park', category: 'franco-arabic' },
  { id: 'rag-fr-madinaty-chalet', query: 'chalet le rent fe madinaty 3nd el garden', expectedCompound: 'madinaty', category: 'franco-arabic' },
  { id: 'rag-fr-mv-icity-villa', query: 'villa le sale fe mountain view iCity', expectedCompound: 'mountain view', category: 'franco-arabic' },
  { id: 'rag-fr-rehab-apartment', query: 'apartment 120 meters fe al rehab lel be3', expectedCompound: 'rehab', category: 'franco-arabic' },
  { id: 'rag-fr-taj-city-ta2ses', query: 'ta2ses lel be3 fe taj city', expectedCompound: 'taj city', category: 'franco-arabic' },
  { id: 'rag-fr-90avenue-flat', query: 'flat le rent fe 90 avenue new cairo', expectedCompound: '90 avenue', category: 'franco-arabic' },
  { id: 'rag-fr-district5-duplex', query: 'duplex le sale fe district 5 marakez', expectedCompound: 'district 5', category: 'franco-arabic' },
  { id: 'rag-fr-bloomfields-studio', query: 'studio mafroosh le rent fe bloomfields', expectedCompound: 'bloomfields', category: 'franco-arabic' },

  // ── compound-alias (nicknames + misspellings from the gazetteer) ──────────
  { id: 'rag-alias-hyde-park-ph2', query: 'شقة للبيع في هايد بارك فيز 2', expectedCompound: 'hyde park', category: 'compound-alias' },
  { id: 'rag-alias-rehab2', query: 'شقة في الرحاب 2 بسعر مناسب للبيع', expectedCompound: 'rehab', category: 'compound-alias' },
  { id: 'rag-alias-fifth-square', query: 'فيلا في المراسم فيف سكوير التجمع', expectedCompound: 'fifth square', category: 'compound-alias' },
  { id: 'rag-alias-waterway', query: 'unit fe the waterway compound new cairo', expectedCompound: 'waterway', category: 'compound-alias' },
  { id: 'rag-alias-lotus', query: 'شقة تمليك في اللوتس التجمع الخامس', expectedCompound: 'lotus', category: 'compound-alias' },
  { id: 'rag-alias-swan-lake', query: 'فيلا في سوان ليك للإيجار', expectedCompound: 'swan lake', category: 'compound-alias' },
  { id: 'rag-alias-narges', query: 'sha2a fe al narges yalla lel be3', expectedCompound: 'narges', category: 'compound-alias' },
  { id: 'rag-alias-haid-bark', query: 'flat in haid bark compound le sale', expectedCompound: 'hyde park', category: 'compound-alias' },

  // ── budget-area (numeric ranges must not break compound retrieval) ────────
  { id: 'rag-budget-mivida-5m', query: 'شقة 150 متر في ميفيدا في حدود 5 مليون جنيه', expectedCompound: 'mivida', category: 'budget-area' },
  { id: 'rag-budget-madinaty-8m', query: 'apartment 200 sqm for sale in Madinaty budget 8 million EGP', expectedCompound: 'madinaty', category: 'budget-area' },
  { id: 'rag-budget-palmhills-15m', query: 'فيلا 300 متر في بالمر هيلز ميزانية 15 مليون', expectedCompound: 'palm hills', category: 'budget-area' },
  { id: 'rag-budget-hydepark-rent', query: 'villa 350 sqm for rent in Hyde Park up to 120k EGP monthly', expectedCompound: 'hyde park', category: 'budget-area' },
  { id: 'rag-budget-sodiceast-rent', query: 'شقة 120 متر في السوديك إيست للإيجار', expectedCompound: 'sodic east', category: 'budget-area' },

  // ── price-movement (Soul / price-index style questions) ───────────────────
  { id: 'rag-price-madinaty-meter', query: 'كم سعر المتر في مدينة نتية النهارده', expectedCompound: 'madinaty', category: 'price-movement' },
  { id: 'rag-price-madinaty-en', query: 'Madinaty price per meter latest update', expectedCompound: 'madinaty', category: 'price-movement' },
  { id: 'rag-price-mivida-compare', query: 'قارن اسعار المتر بين ميفيدا ومدينتي', expectedCompound: 'mivida', category: 'price-movement' },
];

export interface RagScenarioResult {
  id: string;
  query: string;
  expectedCompound: string;
  category: RagQueryCategory;
  passed: boolean;
  topCompound: string | null;
  topSimilarity: number | null;
  matchCount: number;
  /** 1-based rank of the first row matching the expected compound (null = miss). */
  rank: number | null;
  /** Wall-clock ms for embed + RPC on this scenario. */
  latencyMs: number;
  note?: string;
}

export interface RagCategoryBreakdown {
  total: number;
  passed: number;
  mrr: number;
}

export interface RagFreeLlmAudit {
  attempted: boolean;
  ok: boolean;
  provider?: string;
  model?: string;
  summary?: string;
  suggestedFixes?: string[];
  error?: string;
}

export interface RagHarnessReport {
  configured: boolean;
  blocker?: string;
  model: string;
  scenarios: RagScenarioResult[];
  scenarioCount: number;
  passedCount: number;
  accuracy: number;
  /** recall@5 — same value as accuracy, named for the threshold gate. */
  recallAt5: number;
  /** Mean reciprocal rank of the first correct compound across scenarios. */
  mrr: number;
  /** 95th percentile of per-scenario embed+RPC latency (ms). */
  p95LatencyMs: number;
  categoryBreakdown: Partial<Record<RagQueryCategory, RagCategoryBreakdown>>;
  ranAt: string;
  freeLlmAudit?: RagFreeLlmAudit;
}

interface MatchRow {
  compound: string | null;
  similarity: number;
}

function percentile95(latenciesMs: number[]): number {
  if (latenciesMs.length === 0) return 0;
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(0.95 * sorted.length) - 1]);
}

/**
 * Run the RAG retrieval benchmark against the live vector store. When the
 * stack is not configured, returns an honest unconfigured report.
 */
export async function runRagRetrievalHarness(
  queries: RagHarnessQuery[] = RAG_BENCHMARK_QUERIES,
  options: { includeFreeLlmAudit?: boolean } = {},
): Promise<RagHarnessReport> {
  const ranAt = new Date().toISOString();
  const base = {
    configured: false,
    model: GEMINI_EMBEDDING_MODEL,
    scenarios: [] as RagScenarioResult[],
    scenarioCount: 0,
    passedCount: 0,
    accuracy: 0,
    recallAt5: 0,
    mrr: 0,
    p95LatencyMs: 0,
    categoryBreakdown: {} as Partial<Record<RagQueryCategory, RagCategoryBreakdown>>,
    ranAt,
  };

  if (!isGeminiEmbeddingConfigured()) {
    return {
      ...base,
      blocker: 'GOOGLE_GENAI_API_KEY (or GEMINI_API_KEY / GOOGLE_AI_API_KEY) is not configured — query vectorization impossible.',
    };
  }
  if (!isSupabaseAdminConfigured()) {
    return {
      ...base,
      blocker: 'SUPABASE_SERVICE_ROLE_KEY is not configured — match_listings_gemini unreachable.',
    };
  }

  const scenarios: RagScenarioResult[] = [];
  for (const scenario of queries) {
    const startedAt = Date.now();
    try {
      const embedding = await embedQuery768(scenario.query);
      const { data, error } = await getSupabaseAdmin().rpc('match_listings_gemini', {
        query_embedding: embedding,
        match_threshold: RAG_MATCH_THRESHOLD,
        match_count: RAG_MATCH_COUNT,
      });
      if (error) throw new Error(error.message);
      const rows = (Array.isArray(data) ? data : []) as MatchRow[];
      const topCompound = rows[0]?.compound ?? null;
      const topSimilarity = rows[0] ? Number(Number(rows[0].similarity).toFixed(4)) : null;
      const rank = rows.findIndex((row) =>
        String(row.compound ?? '').toLowerCase().includes(scenario.expectedCompound),
      );
      const passed = rank >= 0;
      scenarios.push({
        id: scenario.id,
        query: scenario.query,
        expectedCompound: scenario.expectedCompound,
        category: scenario.category,
        passed,
        topCompound,
        topSimilarity,
        matchCount: rows.length,
        rank: passed ? rank + 1 : null,
        latencyMs: Date.now() - startedAt,
        ...(rows.length === 0 ? { note: 'No vectors above threshold — run pnpm embeddings:generate.' } : {}),
      });
    } catch (err) {
      scenarios.push({
        id: scenario.id,
        query: scenario.query,
        expectedCompound: scenario.expectedCompound,
        category: scenario.category,
        passed: false,
        topCompound: null,
        topSimilarity: null,
        matchCount: 0,
        rank: null,
        latencyMs: Date.now() - startedAt,
        note: (err as Error)?.message,
      });
    }
  }

  const passedCount = scenarios.filter((s) => s.passed).length;
  const mrr =
    scenarios.length > 0
      ? Number((scenarios.reduce((acc, s) => acc + (s.rank ? 1 / s.rank : 0), 0) / scenarios.length).toFixed(4))
      : 0;

  const categoryBreakdown: Partial<Record<RagQueryCategory, RagCategoryBreakdown>> = {};
  for (const s of scenarios) {
    const bucket = (categoryBreakdown[s.category] ??= { total: 0, passed: 0, mrr: 0 });
    bucket.total += 1;
    if (s.passed) bucket.passed += 1;
  }
  for (const key of Object.keys(categoryBreakdown) as RagQueryCategory[]) {
    const bucket = categoryBreakdown[key]!;
    bucket.mrr = Number(
      (
        scenarios
          .filter((s) => s.category === key)
          .reduce((acc, s) => acc + (s.rank ? 1 / s.rank : 0), 0) / bucket.total
      ).toFixed(4),
    );
  }

  const accuracy = scenarios.length > 0 ? Number((passedCount / scenarios.length).toFixed(4)) : 0;

  let freeLlmAudit: RagFreeLlmAudit | undefined;
  const weakScenarios = scenarios.filter((s) => !s.passed || (s.topSimilarity ?? 0) < 0.55);
  if (options.includeFreeLlmAudit && weakScenarios.length > 0) {
    try {
      const llmRes = await routeWithFreeQuota({
        agent: 'rag-harness',
        task: 'rag-gap-diagnosis',
        preferFast: true,
        jsonMode: true,
        maxTokens: 350,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'You are a $0 PropTech RAG Engineer for Sierra Estates New Cairo. Diagnose weak retrieval scenarios and return JSON { "summary": string, "suggestedFixes": string[] } referencing only the scenarios given.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              accuracy,
              weakScenarios: weakScenarios.map((w) => ({
                id: w.id,
                expectedCompound: w.expectedCompound,
                topCompound: w.topCompound,
                topSimilarity: w.topSimilarity,
                note: w.note,
              })),
            }),
          },
        ],
      });
      if (llmRes.ok) {
        let parsed: { summary?: string; suggestedFixes?: string[] } = {};
        try {
          parsed = JSON.parse(llmRes.content) as { summary?: string; suggestedFixes?: string[] };
        } catch {
          parsed = { summary: llmRes.content.slice(0, 300) };
        }
        freeLlmAudit = {
          attempted: true,
          ok: true,
          provider: llmRes.provider,
          model: llmRes.model,
          summary: parsed.summary ?? llmRes.content.slice(0, 300),
          suggestedFixes: Array.isArray(parsed.suggestedFixes) ? parsed.suggestedFixes.slice(0, 5) : [],
        };
      } else {
        freeLlmAudit = { attempted: true, ok: false, error: llmRes.error };
      }
    } catch (auditErr) {
      freeLlmAudit = {
        attempted: true,
        ok: false,
        error: auditErr instanceof Error ? auditErr.message : 'free_llm_audit_failed',
      };
    }
  }
  return {
    configured: true,
    model: GEMINI_EMBEDDING_MODEL,
    scenarios,
    scenarioCount: scenarios.length,
    passedCount,
    accuracy,
    recallAt5: accuracy,
    mrr,
    p95LatencyMs: percentile95(scenarios.map((s) => s.latencyMs)),
    categoryBreakdown,
    ranAt,
    ...(freeLlmAudit ? { freeLlmAudit } : {}),
  };
}
