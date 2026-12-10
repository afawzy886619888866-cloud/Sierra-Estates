import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { getSupabaseAdmin, isSupabaseAdminConfigured, listRecords, insertRecord } from '@sierra-estates/db';
import { matchInventoryForRequest } from '@/lib/services/ClientRequestPipeline';
import { logger } from '@/lib/logger';

/**
 * CRON: DAILY CLIENT MATCHES QUEUE + OWNER VERIFICATION DISPATCH
 * ─────────────────────────────────────────────────────────
 * Wires the daily client matching (owner directive 2026-12-04): for every
 * client request still in status 'New'/'Contacted', run the canonical
 * matcher (ClientRequestPipeline.matchInventoryForRequest) and queue the
 * top matches into `client_matches` (migration 061) so the admin command
 * center has a Daily Client Matches queue to work through.
 *
 * Phase-3 addition (migration 062): after queueing, the route dispatches
 * owner-availability verification for pending rows (both this cron's fresh
 * rows AND rows queued by engines/clients/daily_matching.py) through
 * lib/services/ClientMatchVerification — bounded 25/run, WhatsApp queue
 * (rate-limited drain), one BatchAvailabilitySession per client request.
 * Owner replies settle on the existing webhook path; the
 * check-availability-sla cron syncs the rows afterwards.
 *
 * Idempotency: a (client_key, listing_id) pair is only queued once per
 * 7-day window — re-runs never duplicate the queue.
 *
 * Auth: CRON_SECRET (verifyCronRequest) — same doctrine as every /api/cron
 * route. Never destructive: inserts + verify-status flips only.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** How many recent client requests to consider per pass. */
const REQUEST_BATCH = 50;
/** Matches queued per request. */
const MATCHES_PER_REQUEST = 5;
/** Re-queue window (days) — a pair already queued inside it is skipped. */
const REQUEUE_WINDOW_DAYS = 7;

interface ClientRequestRow {
  id: string;
  requestCode?: string;
  clientName?: string;
  phoneNormalized?: string;
  transactionType?: string;
  propertyType?: string;
  compoundZone?: string;
  budgetEgp?: number | null;
  areaSqm?: number | null;
  bedrooms?: number | null;
  status?: string;
}

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is not configured — cannot run client matching' },
      { status: 503 },
    );
  }

  try {
    const admin = getSupabaseAdmin();

    // 1. Load active client requests (New or Contacted — the ones a daily
    //    review should keep feeding).
    const requests = (await listRecords<Record<string, unknown>>('client_requests', {
      where: [
        { column: 'status', op: 'in', value: ['New', 'Contacted'] },
      ],
      orderBy: { column: 'createdAt', ascending: false },
      limit: REQUEST_BATCH,
    }).catch(() => [])) as unknown as ClientRequestRow[];

    if (requests.length === 0) {
      // Still run the verification dispatch — the Python engine may have
      // queued rows since the last cron pass.
      const verificationOnly = await dispatchVerification();
      return NextResponse.json({
        ok: true,
        requests: 0,
        queued: 0,
        verification: verificationOnly,
        note: 'no active client requests',
      });
    }

    // 2. Existing queue rows inside the re-queue window (idempotency set).
    const since = new Date(Date.now() - REQUEUE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data: existing } = await admin
      .from('client_matches')
      .select('client_key,listing_id')
      .gte('created_at', since)
      .limit(2000);
    const seen = new Set(
      ((existing ?? []) as { client_key: string; listing_id: string }[]).map(
        (r) => `${r.client_key}|${r.listing_id}`,
      ),
    );

    // 3. Resolve listing codes → ids (matcher returns unit codes).
    const { data: listingRows } = await admin
      .from('listings')
      .select('id,code,unit_code,ref_id')
      .limit(5000);
    const codeToId = new Map<string, string>();
    for (const row of (listingRows ?? []) as { id: string; code?: string; unit_code?: string; ref_id?: string }[]) {
      if (row.code) codeToId.set(row.code, row.id);
      if (row.unit_code) codeToId.set(row.unit_code, row.id);
      if (row.ref_id) codeToId.set(row.ref_id, row.id);
    }

    let queued = 0;
    let requestsTouched = 0;
    const failures: string[] = [];

    for (const request of requests) {
      const clientKey = request.phoneNormalized || request.id;
      if (!clientKey) continue;
      try {
        const transactionType = (['Rent', 'Primary', 'Advisory'] as const).includes(
          request.transactionType as 'Rent' | 'Primary' | 'Advisory',
        )
          ? (request.transactionType as 'Rent' | 'Primary' | 'Advisory')
          : 'Sale';
        const matched = await matchInventoryForRequest(
          {
            clientName: request.clientName ?? 'Client',
            phone: request.phoneNormalized ?? '',
            transactionType,
            propertyType: request.propertyType ?? undefined,
            compoundZone: request.compoundZone ?? undefined,
            budgetEgp: request.budgetEgp ?? undefined,
            areaSqm: request.areaSqm ?? undefined,
            bedrooms: request.bedrooms ?? undefined,
          },
          MATCHES_PER_REQUEST,
        );
        let queuedForRequest = 0;
        for (const match of matched) {
          const listingId = codeToId.get(match.code);
          if (!listingId) continue;
          const key = `${clientKey}|${listingId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          await insertRecord('client_matches', {
            requestKey: request.requestCode ?? request.id,
            clientKey,
            listingId,
            score: match.score,
            reason: match.reason ?? 'Inventory match',
            status: 'queued',
            createdAt: new Date().toISOString(),
          });
          queued += 1;
          queuedForRequest += 1;
        }
        if (queuedForRequest > 0) requestsTouched += 1;
      } catch (err) {
        failures.push(`${request.requestCode ?? request.id}: ${(err as Error).message}`);
        logger.warn(`[CRON_CLIENT_MATCHES] matcher failed for ${request.requestCode ?? request.id}: ${(err as Error).message}`);
      }
    }

    // 4. Owner-verification dispatch (Phase 3, migration 062) — covers every
    //    pending row, including the ones queued just above. Lazy import keeps
    //    this cron's cold start light (same doctrine as the SLA route).
    const verification = await dispatchVerification();

    // 5. Audit trail in automation_runs (soft-fail).
    await insertRecord('automation_runs', {
      job: 'client-matches',
      triggerSource: 'scheduled',
      status: failures.length === 0 ? 'success' : 'failed',
      startedAt: new Date().toISOString(),
      summary: {
        requests: requests.length,
        requestsTouched,
        queued,
        failures: failures.length,
        verification,
      },
      error: failures.length > 0 ? failures.slice(0, 5).join('; ') : null,
    }).catch(() => undefined);

    return NextResponse.json({
      ok: failures.length === 0,
      requests: requests.length,
      requestsTouched,
      queued,
      verification,
      failures: failures.slice(0, 5),
    });
  } catch (err) {
    logger.error(`[CRON_CLIENT_MATCHES] fatal: ${(err as Error).message}`);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}

/** Best-effort owner-verification dispatch — never fails the cron. */
async function dispatchVerification(): Promise<import('@/lib/services/ClientMatchVerification').DispatchSummary | null> {
  try {
    const { dispatchOwnerVerificationForPendingMatches } = await import(
      '@/lib/services/ClientMatchVerification'
    );
    return await dispatchOwnerVerificationForPendingMatches();
  } catch (err) {
    logger.warn(`[CRON_CLIENT_MATCHES] verification dispatch skipped: ${(err as Error).message}`);
    return null;
  }
}
