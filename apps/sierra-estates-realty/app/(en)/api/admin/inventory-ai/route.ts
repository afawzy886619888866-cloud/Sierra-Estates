import { NextRequest, NextResponse } from 'next/server';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { getRecord, getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import {
  embedQuery768,
  isGeminiEmbeddingConfigured,
  GeminiEmbeddingUnavailableError,
} from '@/lib/server/gemini-embeddings';
import { parseQueryIntent, toFiltersJson } from '@/lib/server/intent-parser';
import { logger } from '@/lib/logger';

/**
 * ADMIN INVENTORY AI — the "Ask Inventory AI" bar behind the admin portal.
 *
 * POST /api/admin/inventory-ai
 *   body { query: string, limit?: number, clientKey?: string }
 *   → parseQueryIntent (lib/server/intent-parser.ts, Arabic/English)
 *   → embedQuery768 (nullable — when Gemini is unconfigured the RPC runs in
 *     FTS-only mode; §21: never a fake vector)
 *   → Supabase RPC match_properties_hybrid (migration 061): hard filters
 *     (status/publish gate, ±10% budget/area tolerance) + vector cosine +
 *     FTS + owner priority, EXCLUDING units this client already rejected
 *     (client_interactions, migration 061).
 *   → records `shown` interactions for the clientKey (fire-and-forget) so
 *     the 3-tier memory never repeats a shown/rejected unit.
 *
 * GET /api/admin/inventory-ai?section=kpis    → harness learnings + automation KPIs
 * GET /api/admin/inventory-ai?section=matches → daily client-matches queue
 * GET /api/admin/inventory-ai                  → capability status (honest)
 *
 * Auth mirrors /api/admin/owners-dm: Supabase-authenticated admins, or
 * service callers presenting the X-SBR-SECRET-KEY header.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface HybridMatchRow {
  id: string;
  ref_id: string | null;
  unit_code: string | null;
  code: string | null;
  title: string | null;
  title_ar: string | null;
  compound: string | null;
  location_area: string | null;
  property_type: string | null;
  deal_type: string | null;
  price: number | null;
  price_currency: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqm: number | null;
  finishing_type: string | null;
  status: string | null;
  owner_type: string | null;
  tag: string | null;
  sync_source: string | null;
  owner_name: string | null;
  owner_phone: string | null;
  photos: string[] | null;
  img: string | null;
  updated_at: string | null;
  semantic_score: number | null;
  fts_score: number | null;
  owner_boost: number | null;
  rank: number | null;
}

/** Fails closed: any lookup error denies rather than admits. */
async function isAdmin(uid: string): Promise<boolean> {
  try {
    const profile = await getRecord<{ role?: string }>('profiles', uid);
    return profile?.role === 'admin';
  } catch (error) {
    logger.error('[INVENTORY_AI_AUTH_ERROR] Role check failed:', error);
    return false;
  }
}

async function guard(request: NextRequest): Promise<NextResponse | null> {
  const auth = await verifyRequest(request);
  if (!auth.authenticated) return unauthorizedResponse();
  if (auth.method === 'supabase' && !(await isAdmin(auth.uid!))) {
    return unauthorizedResponse('Admin privileges required');
  }
  return null;
}

/** Client-rejected + previously-shown listing ids (3-tier memory exclusion). */
async function excludedIdsFor(clientKey: string): Promise<string[]> {
  if (!clientKey) return [];
  try {
    const { data, error } = await getSupabaseAdmin()
      .from('client_interactions')
      .select('listing_id,action')
      .eq('client_key', clientKey)
      .limit(500);
    if (error || !Array.isArray(data)) return [];
    const excluded = new Set<string>();
    for (const row of data as { listing_id: string; action: string }[]) {
      if (row?.action === 'rejected' || row?.action === 'shown') {
        if (row.listing_id) excluded.add(row.listing_id);
      }
    }
    return [...excluded];
  } catch (_err) {
    logger.warn('[INVENTORY_AI] interaction lookup failed — searching without exclusions');
    return [];
  }
}

export async function GET(request: NextRequest) {
  const denied = await guard(request);
  if (denied) return denied;

  const section = new URL(request.url).searchParams.get('section');

  // ── section=kpis: harness success/failure KPIs ──────────────────────────
  if (section === 'kpis') {
    if (!isSupabaseAdminConfigured()) {
      return NextResponse.json({ ok: false, error: 'Supabase admin not configured' }, { status: 503 });
    }
    try {
      const admin = getSupabaseAdmin();
      const [learnings, runs] = await Promise.all([
        admin
          .from('harness_learnings')
          .select('kind,source,period_start,period_end,payload,summary,created_at')
          .order('created_at', { ascending: false })
          .limit(50),
        admin
          .from('automation_runs')
          .select('job,status,started_at,summary')
          .order('started_at', { ascending: false })
          .limit(200),
      ]);
      const runRows = (runs.data ?? []) as { job: string; status: string }[];
      const byJob = new Map<string, { total: number; success: number; failed: number }>();
      for (const row of runRows) {
        const bucket = byJob.get(row.job) ?? { total: 0, success: 0, failed: 0 };
        bucket.total += 1;
        if (row.status === 'success') bucket.success += 1;
        if (row.status === 'failed') bucket.failed += 1;
        byJob.set(row.job, bucket);
      }
      return NextResponse.json({
        ok: true,
        learnings: learnings.data ?? [],
        automation: [...byJob.entries()].map(([job, c]) => ({
          job,
          total: c.total,
          success: c.success,
          failed: c.failed,
          successRate: c.total ? Math.round((c.success / c.total) * 100) : null,
        })),
        note: 'batch_eval metrics populate from engines/harness_memory runs; automation KPIs are live from automation_runs.',
      });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: 'KPI read failed', reason: (err as Error).message },
        { status: 502 },
      );
    }
  }

  // ── section=matches: daily client-matches queue ─────────────────────────
  if (section === 'matches') {
    if (!isSupabaseAdminConfigured()) {
      return NextResponse.json({ ok: false, error: 'Supabase admin not configured' }, { status: 503 });
    }
    try {
      const admin = getSupabaseAdmin();
      const { data, error } = await admin
        .from('client_matches')
        .select(
          'id,request_key,client_key,listing_id,score,reason,status,created_at,' +
            'listings(id,code,compound,property_type,deal_type,price,area_sqm,bedrooms,img,photos,owner_type,status)',
        )
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) {
        return NextResponse.json({ ok: false, error: 'Queue read failed', reason: error.message }, { status: 502 });
      }
      const rows = (data ?? []) as unknown as {
        status: string;
      }[];
      const counts = { queued: 0, sent: 0, viewed: 0, rejected: 0, saved: 0 };
      for (const row of rows) {
        if (row.status in counts) counts[row.status as keyof typeof counts] += 1;
      }
      return NextResponse.json({ ok: true, matches: data ?? [], counts, total: rows.length });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: 'Queue read failed', reason: (err as Error).message },
        { status: 502 },
      );
    }
  }

  // ── default: honest capability status ───────────────────────────────────
  return NextResponse.json({
    endpoint: '/api/admin/inventory-ai',
    post: { query: 'string (Arabic or English)', limit: 'number 1..50 (default 20)', clientKey: 'string (optional — enables memory exclusions)' },
    sections: { kpis: 'harness + automation KPIs', matches: 'daily client-matches queue' },
    rpc: 'match_properties_hybrid',
    configured: {
      geminiEmbeddings: isGeminiEmbeddingConfigured(),
      supabaseAdmin: isSupabaseAdminConfigured(),
    },
    note: 'Without the Gemini key the search runs in FTS-only mode (honest fallback, never fabricated vectors).',
  });
}

/** Record `shown` interactions (3-tier memory) — best-effort, never blocks the response. */
async function recordShownInteractions(rows: HybridMatchRow[], clientKey: string): Promise<void> {
  try {
    await getSupabaseAdmin()
      .from('client_interactions')
      .insert(
        rows.map((row) => ({
          client_key: clientKey,
          listing_id: row.id,
          action: 'shown',
          channel: 'rag',
        })),
      );
  } catch (err: unknown) {
    logger.warn(`[INVENTORY_AI] shown-interaction write skipped: ${(err as Error)?.message ?? err}`);
  }
}

export async function POST(request: NextRequest) {
  const denied = await guard(request);
  if (denied) return denied;

  const body = await request.json().catch(() => ({}));
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query) {
    return NextResponse.json({ error: 'Missing `query` (Arabic or English natural-language search)' }, { status: 400 });
  }
  const limit = Math.min(Math.max(Number(body?.limit) || 20, 1), 50);
  const clientKey = typeof body?.clientKey === 'string' ? body.clientKey.trim().slice(0, 64) : '';

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Inventory AI unavailable', reason: 'SUPABASE_SERVICE_ROLE_KEY is not configured' },
      { status: 503 },
    );
  }

  const startedAt = Date.now();
  const parsed = parseQueryIntent(query);
  const filters = toFiltersJson(parsed);

  // Embedding: nullable on purpose — the RPC degrades to FTS-only (§21).
  let embedding: number[] | null = null;
  let mode: 'hybrid' | 'fts-only' = 'fts-only';
  if (isGeminiEmbeddingConfigured()) {
    try {
      embedding = await embedQuery768(query);
      mode = 'hybrid';
    } catch (err) {
      if (!(err instanceof GeminiEmbeddingUnavailableError)) {
        logger.warn(`[INVENTORY_AI] embed failed, falling back to FTS-only: ${(err as Error).message}`);
      }
    }
  }

  const excludedIds = await excludedIdsFor(clientKey);

  try {
    const { data, error } = await getSupabaseAdmin().rpc('match_properties_hybrid', {
      p_query_text: query,
      p_query_embedding: embedding,
      p_filters: filters,
      p_excluded_ids: excludedIds,
      p_limit: limit,
    });
    if (error) {
      const missingRpc = /match_properties_hybrid|does not exist|42883/i.test(String(error.message));
      return NextResponse.json(
        {
          error: 'Hybrid search RPC failed',
          reason: error.message,
          hint: missingRpc ? 'Apply migration supabase/migrations/20261204_061_hybrid_rag_owner_hunting.sql first.' : undefined,
        },
        { status: 502 },
      );
    }
    const rows = (Array.isArray(data) ? data : []) as HybridMatchRow[];
    const latencyMs = Date.now() - startedAt;

    // Record `shown` interactions (3-tier memory) — fire and forget.
    if (clientKey && rows.length > 0) {
      void recordShownInteractions(rows, clientKey);
    }

    return NextResponse.json({
      ok: true,
      query,
      mode,
      latencyMs,
      budgetMs: 800,
      parsed: {
        compounds: parsed.compounds,
        unitTypes: parsed.unitTypes,
        dealType: parsed.dealType,
        budgetMin: parsed.budgetMin,
        budgetMax: parsed.budgetMax,
        areaMin: parsed.areaMin,
        areaMax: parsed.areaMax,
        bedroomsMin: parsed.bedroomsMin,
      },
      excludedCount: excludedIds.length,
      count: rows.length,
      matches: rows.map((row) => ({
        id: row.id,
        refId: row.ref_id,
        unitCode: row.unit_code ?? row.code,
        title: row.title_ar || row.title,
        compound: row.compound,
        locationArea: row.location_area,
        propertyType: row.property_type,
        dealType: row.deal_type,
        price: Number(row.price ?? 0),
        currency: row.price_currency ?? 'EGP',
        bedrooms: row.bedrooms,
        bathrooms: row.bathrooms,
        areaSqm: Number(row.area_sqm ?? 0),
        finishing: row.finishing_type,
        ownerType: row.owner_type,
        tag: row.tag,
        ownerName: row.owner_name,
        ownerPhone: row.owner_phone,
        photos: (row.photos && row.photos.length > 0 ? row.photos : row.img ? [row.img] : []),
        updatedAt: row.updated_at,
        scores: {
          semantic: Number(row.semantic_score ?? 0),
          fts: Number(row.fts_score ?? 0),
          ownerBoost: Number(row.owner_boost ?? 0),
          rank: Number(row.rank ?? 0),
        },
      })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: 'Hybrid search failed', reason: (err as Error).message },
      { status: 500 },
    );
  }
}
