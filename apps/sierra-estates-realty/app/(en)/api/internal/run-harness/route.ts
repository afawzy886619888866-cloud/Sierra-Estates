import { NextResponse } from 'next/server';
import { DeepSeekHarness } from '@sierra-estates/deepseek-harness';
import { runRagRetrievalHarness } from '@/lib/server/rag-harness';
import { getApiFactoryQuotaSummary } from '@/lib/llm/agent-router';
import { MemoryService } from '@/lib/services/memory-service';

/**
 * POST/GET /api/internal/run-harness
 *
 * Sierra Estates 3.0 autonomous evaluation harness:
 *  - DeepSeek benchmark suite — NLP unit extraction (sc-easy-listing-scribe),
 *    price calibration / AVM (sc-cairo-avm, fx-gold parity) and RAG memory
 *    (sc-rag-memory) scenarios from packages/deepseek-harness.
 *  - Gemini vector RAG retrieval accuracy (Phase 3) — live
 *    gemini-embedding-001 + match_listings_gemini benchmark queries; an
 *    honest `configured: false` report is returned when credentials are
 *    absent rather than fabricated accuracy.
 *  - API Factory quota readiness & Unified Brain persistence ($0 free tier).
 */
export async function POST() {
  try {
    const harness = new DeepSeekHarness();
    const report = await harness.runFullSuite();
    const ragRetrieval = await runRagRetrievalHarness();
    const executedAt = new Date().toISOString();

    const apiFactory = await getApiFactoryQuotaSummary().catch(() => null);
    const githubRadar = await MemoryService.getLatestGithubRadar().catch(() => null);

    await MemoryService.rememberUnified({
      agentId: 'harness-engineer',
      category: 'harness_run',
      key: 'harness_run_latest',
      source: '/api/internal/run-harness',
      ttlSeconds: 86400 * 30,
      value: {
        overallScore: report.overallScore,
        passedCount: report.passedCount,
        totalScenarios: report.totalScenarios,
        ragConfigured: ragRetrieval.configured,
        ragAccuracy: ragRetrieval.accuracy,
        executedAt,
      },
    }).catch(() => null);

    return NextResponse.json({
      success: true,
      report,
      ragRetrieval,
      apiFactory,
      githubRadar,
      executedAt,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 500 }
    );
  }
}

export async function GET() {
  return POST();
}
