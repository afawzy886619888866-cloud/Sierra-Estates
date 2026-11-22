import { NextRequest, NextResponse } from 'next/server';
import { DeepSeekHarness } from '@sierra-estates/deepseek-harness';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { getApiFactoryQuotaSummary } from '@/lib/llm/agent-router';
import { runRagRetrievalHarness } from '@/lib/server/rag-harness';
import { MemoryService } from '@/lib/services/memory-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface GithubRadarItem {
  fullName: string;
  url: string;
  description: string;
  stars: number;
  license: string;
  pushedAt: string;
  topic: string;
  whyForSierra: string;
  costTier: '$0 OSS';
}

const FREE_OSS_LICENSES = new Set(['MIT', 'Apache-2.0', 'BSD-3-Clause', 'BSD-2-Clause', 'ISC']);

const RADAR_TOPICS: Array<{ query: string; topic: string; whyForSierra: string }> = [
  {
    query: 'cloudflare workers nextjs opennextjs stars:>20',
    topic: 'cloudflare-workers-nextjs',
    whyForSierra: 'Free-tier Cloudflare Workers optimization & OpenNext bundle/CPU reductions',
  },
  {
    query: 'supabase pgvector hybrid rag evaluation stars:>25',
    topic: 'supabase-rag-eval',
    whyForSierra: 'Zero-cost hybrid retrieval & RAG evaluation benchmarks on Postgres/pgvector',
  },
  {
    query: 'ai agent skills mcp memory stars:>30',
    topic: 'agent-skills-memory',
    whyForSierra: 'Reusable agent skills, MCP orchestration, and shared long-term memory patterns',
  },
];

async function runLightweightGithubRadar(): Promise<{
  ok: boolean;
  scannedQueries: number;
  items: GithubRadarItem[];
  error?: string;
  scannedAt: string;
}> {
  const scannedAt = new Date().toISOString();
  const seen = new Map<string, GithubRadarItem>();
  const sinceDate = new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10);
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  let lastError: string | undefined;
  let successQueries = 0;

  for (const spec of RADAR_TOPICS) {
    try {
      const q = encodeURIComponent(`${spec.query} pushed:>=${sinceDate}`);
      const url = `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=5`;
      const baseHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'sierra-estates-github-radar/1.0',
      };
      let res = await fetch(url, {
        headers: {
          ...baseHeaders,
          ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
        },
        signal: AbortSignal.timeout(8000),
      });
      if ((res.status === 401 || res.status === 403) && githubToken) {
        res = await fetch(url, {
          headers: baseHeaders,
          signal: AbortSignal.timeout(8000),
        });
      }
      if (!res.ok) {
        lastError = `GitHub API HTTP ${res.status}`;
        continue;
      }
      successQueries++;
      const payload = (await res.json()) as {
        items?: Array<{
          full_name?: string;
          html_url?: string;
          description?: string | null;
          stargazers_count?: number;
          license?: { spdx_id?: string | null } | null;
          pushed_at?: string;
        }>;
      };
      for (const repo of payload.items ?? []) {
        const spdx = repo.license?.spdx_id ?? '';
        if (!FREE_OSS_LICENSES.has(spdx)) continue;
        const fullName = String(repo.full_name ?? '').trim();
        if (!fullName || seen.has(fullName)) continue;
        seen.set(fullName, {
          fullName,
          url: String(repo.html_url ?? ''),
          description: String(repo.description ?? '').slice(0, 220),
          stars: Number(repo.stargazers_count ?? 0),
          license: spdx,
          pushedAt: String(repo.pushed_at ?? ''),
          topic: spec.topic,
          whyForSierra: spec.whyForSierra,
          costTier: '$0 OSS',
        });
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'github_fetch_failed';
    }
  }

  const items = Array.from(seen.values())
    .sort((a, b) => b.stars - a.stars)
    .slice(0, 8);

  return {
    ok: successQueries > 0,
    scannedQueries: RADAR_TOPICS.length,
    items,
    ...(lastError && successQueries === 0 ? { error: lastError } : {}),
    scannedAt,
  };
}

async function isAuthorized(req: NextRequest): Promise<boolean> {
  const adminAuth = await verifyAdminRequest(req);
  if (adminAuth.authenticated) return true;

  if (process.env.CRON_SECRET) {
    return verifyCronRequest(req) === null;
  }

  return process.env.NODE_ENV === 'development';
}

async function handleIdleSelfImprove(req: NextRequest) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const executedAt = new Date().toISOString();

  try {
    const apiFactory = await getApiFactoryQuotaSummary().catch(() => null);
    const harness = new DeepSeekHarness();
    const [harnessReport, ragRetrieval, githubRadar] = await Promise.all([
      harness.runFullSuite().catch(() => null),
      runRagRetrievalHarness(undefined, { includeFreeLlmAudit: true }),
      runLightweightGithubRadar(),
    ]);

    const persistResults = await Promise.all([
      MemoryService.rememberUnified({
        agentId: 'harness-engineer',
        category: 'self_improvement',
        key: 'idle_self_improve_latest',
        source: '/api/cron/idle-self-improve',
        ttlSeconds: 86400 * 30,
        value: {
          costTier: 'free-$0',
          executedAt,
          harnessOverallScore: harnessReport?.overallScore ?? null,
          harnessPassedCount: harnessReport?.passedCount ?? null,
          ragConfigured: ragRetrieval.configured,
          ragAccuracy: ragRetrieval.accuracy,
          ragPassedCount: ragRetrieval.passedCount,
          ragTotalScenarios: ragRetrieval.scenarios.length,
          ragBlocker: ragRetrieval.blocker ?? null,
          freeLlmAudit: ragRetrieval.freeLlmAudit ?? null,
          apiFactoryActiveReady: apiFactory?.activeReadyCount ?? 0,
          apiFactoryCoolingDown: apiFactory?.coolingDownSlugs ?? [],
          githubRadarCount: githubRadar.items.length,
        },
      }).catch(() => ({ ok: false, id: 'harness-engineer:idle_self_improve_latest', storedIn: [] })),
      githubRadar.items.length > 0
        ? MemoryService.rememberUnified({
            agentId: 'harness-engineer',
            category: 'github_radar',
            key: 'github_daily_radar_latest',
            source: '/api/cron/idle-self-improve',
            ttlSeconds: 86400 * 7,
            value: {
              costTier: '$0 OSS',
              scannedAt: githubRadar.scannedAt,
              count: githubRadar.items.length,
              items: githubRadar.items,
            },
          }).catch(() => ({ ok: false, id: 'harness-engineer:github_daily_radar_latest', storedIn: [] }))
        : Promise.resolve(null),
    ]);

    return NextResponse.json({
      success: true,
      costTier: 'free-$0',
      apiFactory,
      harnessReport,
      ragRetrieval,
      githubRadar,
      persistedToBrain: {
        idleSelfImprove: persistResults[0],
        githubRadar: persistResults[1],
      },
      executedAt,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        costTier: 'free-$0',
        error: error instanceof Error ? error.message : 'idle_self_improve_failed',
        executedAt,
      },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return handleIdleSelfImprove(req);
}

export async function POST(req: NextRequest) {
  return handleIdleSelfImprove(req);
}
