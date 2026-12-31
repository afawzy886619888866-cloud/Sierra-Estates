/**
 * GET /api/admin/overview  (staff — ADMIN_CONSOLE_ROLES)
 *
 * Single aggregate endpoint behind the Unified Admin Command Center's main
 * dashboard (/admin). Returns the five headline KPI widgets plus the supporting
 * context they link into, all computed from real Supabase rows (anti-fabrication:
 * an empty database renders honest zeros, never seeded demo numbers):
 *
 *   1. Total Deals Value      — SUM(deals.deal_value) over non-closed deals
 *   2. Active Leads           — leads not archived / won / lost
 *   3. Verified Properties    — PUBLISHABLE, non-stale public inventory
 *   4. Inventory Freshness %  — AVG(listings.freshness_score) (migration 037)
 *   5. Active Bot Status      — system_status heartbeat roll-up (10-bot fleet)
 *
 * Plus: pipeline value by deal stage (feeds the overview's pipeline strip),
 * the recent operational activity feed (public.activities) and the 24h inbound
 * webhook ledger stats (public.webhook_logs — migration 037).
 */
import { NextRequest, NextResponse } from 'next/server';
import { listRecords, listAllRecords, countRecords } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';
import { DEAL_STAGES, CLOSED_STAGES } from '@/lib/server/deal-stages';
import { getCanonicalNumbers } from '@/lib/server/canonical-numbers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DAY_MS = 86_400_000;

/** numeric columns come back from Postgres as strings — normalize to number. */
function num(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
}

function toMillis(v: unknown): number | null {
  if (!v) return null;
  const t = typeof v === 'string' ? Date.parse(v) : Number(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * CACHE: the dashboard polls this endpoint every 30 seconds from every open
 * tab. The computation is cheap now (see below), but three staff tabs should
 * still cost one query set, not three. Fifteen seconds, per isolate, with
 * in-flight de-duplication so simultaneous requests share one run.
 */
// 2026-12-18: 15 s -> 5 minutes. The wallboard polls every 30 s and every open
// tab polls independently, so a 15-second window still recomputed four times a
// minute for numbers that only move on a sheet sync. Five minutes matches the
// inventory snapshot's freshness and is the window the owner asked for.
const OVERVIEW_TTL_MS = 5 * 60 * 1000;
/**
 * WHICH SHAPE OF THIS ROUTE WROTE THE CACHED BODY.
 *
 * This cache is a module-level variable: one per isolate, keyed by nothing, so
 * it cannot be busted by a query string. On 2026-12-18 the route gained
 * `kpis.freshness`; a caller checked six minutes after the deploy with
 * cache-busting and no-store, was answered from an isolate that still held the
 * pre-deploy body, and reasonably concluded the field was missing from the
 * deployed code. It was not. Bump this string whenever the response shape
 * changes, so a body from another shape is recomputed instead of replayed.
 */
const OVERVIEW_CACHE_VERSION = 'overview-v3-2026-12-18-freshness';
let overviewCache: { at: number; v: string; body: Record<string, unknown> } | null = null;
let overviewInFlight: Promise<Record<string, unknown>> | null = null;

/** Drop the cached response. For tests, which call GET several times in one
 *  process against different fixtures; production never needs it. */
export function resetOverviewCache(): void {
  overviewCache = null;
  overviewInFlight = null;
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  // A caller who asks for a fresh read must get one: the entry above is keyed
  // by nothing, so `?nocache` could never bust it without this branch, and a
  // check that thinks it busted the cache but did not is worse than no check.
  const bypass =
    req.nextUrl.searchParams.has('nocache') || req.nextUrl.searchParams.has('bust');

  if (
    !bypass &&
    overviewCache &&
    overviewCache.v === OVERVIEW_CACHE_VERSION &&
    Date.now() - overviewCache.at < OVERVIEW_TTL_MS
  ) {
    return NextResponse.json(overviewCache.body, { headers: { 'x-overview-cache': 'hit' } });
  }
  if (!overviewInFlight) {
    overviewInFlight = computeOverview()
      .then((body) => {
        overviewCache = { at: Date.now(), v: OVERVIEW_CACHE_VERSION, body };
        return body;
      })
      .finally(() => {
        overviewInFlight = null;
      });
  }
  try {
    const body = await overviewInFlight;
    return NextResponse.json(body, {
      headers: { 'x-overview-cache': bypass ? 'bypass' : 'miss' },
    });
  } catch (error) {
    logger.error('[ADMIN_OVERVIEW_API_ERROR]', error);
    return NextResponse.json(
      { error: 'Failed to compute command center overview.' },
      { status: 500 },
    );
  }
}

async function computeOverview(): Promise<Record<string, unknown>> {
  const now = Date.now();
  try {
    const startedAt = Date.now();
    const timings: Record<string, number> = {};
    /**
     * Per-section cost, logged and never returned.
     *
     * The overview is the first screen anyone opens and it answers in 12 to 26
     * seconds cold. The suspicion was the deals walk plus a module-level cache
     * that never hits on a fresh isolate. A suspicion is not a measurement, so
     * every section below is timed and written to the log — not to the response
     * body, not to a header, not to the page. Nothing here can reach a browser.
     */
    const timed = async <T>(label: string, work: PromiseLike<T>): Promise<T> => {
      const started = Date.now();
      try {
        return await work;
      } finally {
        timings[label] = Date.now() - started;
      }
    };
    // Heavy columns (pgvector embeddings, photo arrays) are never selected —
    // same optimization contract as /api/admin/dashboard. Every read is also
    // fail-soft: a pending migration degrades that widget to zero instead of
    // taking the whole dashboard down (the Phase 12 degradation contract).
    // WHY THERE IS NO LISTINGS WALK HERE ANY MORE
    // This route used to page all ~14,800 listings through PostgREST on every
    // request (about 15 sequential round trips) and then overwrite the result
    // with getCanonicalNumbers() a few lines later. That walk is why the
    // endpoint took longer than 30 seconds from a signed-in session and left
    // the dashboard spinning. The canonical numbers are one row from a database
    // view, and they are the definition of these figures anyway.
    const [dealsRows, botsRows, activityRows, webhookRows, numbers] =
      await Promise.all([
        timed('deals', listAllRecords('deals', {
          select: 'id,stage,dealValue,commissionAmount,updatedAt',
          orderBy: { column: 'updatedAt', ascending: false },
        }).catch(() => [] as Record<string, unknown>[])),
        timed('systemStatus', listRecords('system_status', {
          select: 'id,status,lastPulse,enabled,stats',
          limit: 100,
        }).catch(() => [] as Record<string, unknown>[])),
        timed('activities', listRecords('activities', {
          select: 'id,type,actorName,description,text,color,relatedId,relatedType,createdAt',
          limit: 10,
          orderBy: { column: 'createdAt', ascending: false },
        }).catch(() => [] as Record<string, unknown>[])),
        // Only the window the widget reports on, and bounded: this used to walk
        // the whole webhook ledger to count 24 hours of it.
        timed('webhookLogs', listAllRecords('webhook_logs', {
          select: 'id,source,status,createdAt',
          where: [{ column: 'createdAt', op: 'gte', value: new Date(now - DAY_MS).toISOString() }],
          maxRows: 5000,
        }).catch(() => [] as Record<string, unknown>[])),
        timed('canonicalNumbers', getCanonicalNumbers(now).catch(() => null)),
      ]);

    // ── KPI 1: Total deals value (active pipeline) ─────────────────────────
    let totalDealsValue = 0;
    let closedWonValue = 0;
    let activeDealsCount = 0;
    const pipelineByStage: Record<string, { value: number; count: number }> = {};
    for (const stage of DEAL_STAGES) pipelineByStage[stage] = { value: 0, count: 0 };

    for (const row of dealsRows) {
      const stage = String(row.stage ?? 'proposal');
      const value = num(row.dealValue);
      const bucket = pipelineByStage[stage] ?? (pipelineByStage[stage] = { value: 0, count: 0 });
      bucket.value += value;
      bucket.count += 1;
      if ((CLOSED_STAGES as readonly string[]).includes(stage)) {
        if (stage === 'closed_won') closedWonValue += value;
      } else {
        totalDealsValue += value;
        activeDealsCount += 1;
      }
    }

    // ── KPI 2: Active leads ────────────────────────────────────────────────
    //
    // EXACT counts, not a count over a fetched window. The previous version
    // counted rows from a listRecords call, and PostgREST caps a response at
    // 1,000 rows — so on a 5,000-lead book the tile read a flat "1,000", which
    // looked exactly like the listings total repeated. Counting in the database
    // is the only honest way to show a total.
    // Null-safe arithmetic, not a compound filter: `archived = false` and
    // `status <> 'won'` both drop NULL rows in SQL, and leads.archived is NULL on
    // most rows — a compound filter counted ZERO active leads on a 5,000-lead
    // book. Counting each bucket on its own and subtracting is exact here.
    // Hot and new-in-7d are counts of WORK, so the same three buckets that make
    // a lead inactive (won, lost, archived) are counted inside each of them and
    // subtracted, exactly like activeLeads above. A hot lead that is already won
    // is not work, and a lead created this week that is already closed is
    // history, not inflow.
    const HOT_LEAD = [{ column: 'leadScore', op: 'gte' as const, value: 80 }];
    const NEW_LEAD = [
      { column: 'createdAt', op: 'gte' as const, value: new Date(now - 7 * DAY_MS).toISOString() },
    ];
    const [
      leadsTotal, leadsWon, leadsLost, leadsArchived,
      hotTotal, hotWon, hotLost, hotArchived,
      newTotal, newWon, newLost, newArchived,
    ] = await timed('leadCounts', Promise.all([
      countRecords('leads').catch(() => 0),
      countRecords('leads', [{ column: 'status', op: 'eq' as const, value: 'won' }]).catch(() => 0),
      countRecords('leads', [{ column: 'status', op: 'eq' as const, value: 'lost' }]).catch(() => 0),
      countRecords('leads', [{ column: 'archived', op: 'eq' as const, value: true }]).catch(() => 0),
      countRecords('leads', HOT_LEAD).catch(() => 0),
      countRecords('leads', [...HOT_LEAD, { column: 'status', op: 'eq' as const, value: 'won' }]).catch(() => 0),
      countRecords('leads', [...HOT_LEAD, { column: 'status', op: 'eq' as const, value: 'lost' }]).catch(() => 0),
      countRecords('leads', [...HOT_LEAD, { column: 'archived', op: 'eq' as const, value: true }]).catch(() => 0),
      countRecords('leads', NEW_LEAD).catch(() => 0),
      countRecords('leads', [...NEW_LEAD, { column: 'status', op: 'eq' as const, value: 'won' }]).catch(() => 0),
      countRecords('leads', [...NEW_LEAD, { column: 'status', op: 'eq' as const, value: 'lost' }]).catch(() => 0),
      countRecords('leads', [...NEW_LEAD, { column: 'archived', op: 'eq' as const, value: true }]).catch(() => 0),
    ]));

    // One line per cold compute. If these numbers do not add up to the wall
    // clock the caller saw, the cost is in the round trips or the isolate, not
    // in the queries — which is the distinction worth having.
    timings.fetchPhaseMs = Date.now() - startedAt;
    logger.info('[ADMIN_OVERVIEW_TIMING]', JSON.stringify(timings));
    const activeLeads = Math.max(0, leadsTotal - leadsWon - leadsLost - leadsArchived);
    const hotLeads = Math.max(0, hotTotal - hotWon - hotLost - hotArchived);
    const newLeads7d = Math.max(0, newTotal - newWon - newLost - newArchived);

    // ── KPI 3 + 4: Verified properties & inventory freshness ────────────────
    // From getCanonicalNumbers(): one row from public.v_admin_canonical_numbers
    // (or exact counts before that view is applied). null means "the database
    // could not answer", which is not the same as zero and must not render as 0.
    const verifiedProperties = numbers ? numbers.unitsPublished : null;
    const totalListings = numbers ? numbers.listingsTotal : null;
    const staleListings = numbers ? numbers.freshness.stale : null;
    const inventoryFreshnessScore = numbers ? numbers.freshnessPercent : null;
    // No >=90 bucket exists in the canonical numbers, so this one is unknown
    // rather than approximated from a different definition.
    const freshOver90: number | null = null;

    // ── KPI 5: Bot fleet status ────────────────────────────────────────────
    let botsActive = 0;
    let botsErroring = 0;
    let botsEnabled = 0;
    const botStatuses = botsRows.map((row) => {
      const status = String(row.status ?? 'idle');
      if (row.enabled !== false) {
        botsEnabled += 1;
        if (status === 'active' || status === 'syncing') botsActive += 1;
        if (status === 'error') botsErroring += 1;
      }
      return {
        id: String(row.id ?? ''),
        status,
        enabled: row.enabled !== false,
        lastPulse: toMillis(row.lastPulse),
      };
    });

    // ── Webhook ledger (24h) ────────────────────────────────────────────────
    let webhookTotal24h = 0;
    let webhookWhatsapp24h = 0;
    let webhookTelegram24h = 0;
    let webhookErrors24h = 0;
    for (const row of webhookRows) {
      const created = toMillis(row.createdAt);
      if (created === null || now - created > DAY_MS) continue;
      webhookTotal24h += 1;
      const source = String(row.source ?? '');
      if (source === 'whatsapp') webhookWhatsapp24h += 1;
      if (source === 'telegram') webhookTelegram24h += 1;
      if (String(row.status ?? '') === 'error') webhookErrors24h += 1;
    }

    return {
      generatedAt: new Date().toISOString(),
      kpis: {
        totalDealsValue,
        activeDealsCount,
        closedWonValue,
        activeLeads,
        newLeads7d,
        hotLeads,
        verifiedProperties,
        totalListings,
        staleListings,
        inventoryFreshnessScore,
        freshOver90,
        // The four freshness buckets travel together on purpose. The dashboard
        // used to receive two of them (a percentage and a stale count), which
        // read as a contradiction: 10% fresh beside 0 stale, when half the book
        // has never been verified at all.
        freshness: numbers
          ? { ...numbers.freshness, percent: numbers.freshnessPercent }
          : null,
        bots: {
          total: botStatuses.length,
          enabled: botsEnabled,
          active: botsActive,
          erroring: botsErroring,
        },
      },
      pipelineByStage: DEAL_STAGES.map((stage) => ({ stage, ...pipelineByStage[stage] })),
      botStatuses,
      recentActivity: activityRows,
      webhookStats: {
        last24h: {
          total: webhookTotal24h,
          whatsapp: webhookWhatsapp24h,
          telegram: webhookTelegram24h,
          errors: webhookErrors24h,
        },
      },
      // Which figures could not be answered this time, so a screen can say so
      // instead of printing a zero.
      unavailable: numbers
        ? []
        : ['verifiedProperties', 'totalListings', 'staleListings', 'inventoryFreshnessScore'],
    };
  } catch (error) {
    logger.error('[ADMIN_OVERVIEW_API_ERROR]', error);
    throw error;
  }
}
