import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { getSupabaseAdmin, isSupabaseAdminConfigured, listRecords, insertRecord, insertRecords, getRecord, updateRecord } from '@sierra-estates/db';
import { loadMatchPool, matchInventoryForRequestFromPool } from '@/lib/services/ClientRequestPipeline';
import { logger } from '@/lib/logger';

/**
 * CRON: DAILY CLIENT MATCHES QUEUE + OWNER VERIFICATION DISPATCH
 * ─────────────────────────────────────────────────────────
 * Wires the daily client matching (unconfirmed note 2026-12-04, not his
 * decision — see engines/clients/daily_matching.py): for every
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
 * Bounded pass (2026-12-18). The route used to load 50 requests and call the
 * matcher per request, which re-fetched 700 listings each time: ~100 listing
 * queries, ~35,000 rows, up to 250 single-row inserts, then the verification
 * dispatch. Every run was killed mid-flight (Cloudflare 1102 class) and left
 * no completion, which is why client_matches sat at 19 rows against 1,610
 * active requests. It now: loads the candidate pool ONCE, walks a bounded
 * slice of requests in id order with a stored cursor so the next pass
 * continues, resolves only the codes the matcher returned, and writes every
 * match in one bulk insert.
 *
 * Idempotency: a (client_key, listing_id) pair is only queued once per
 * 7-day window — re-runs never duplicate the queue, and a partial pass simply
 * re-walks the same requests without re-inserting.
 *
 * Auth: CRON_SECRET (verifyCronRequest) — same doctrine as every /api/cron
 * route. Never destructive: inserts + verify-status flips only.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Requests per pass. Bounded so one invocation stays inside the Workers
 * subrequest budget: with the pool loaded once, a pass costs ~6 round trips
 * plus one bulk insert, whatever the batch size — 20 keeps the CPU small and
 * still clears 1,610 requests in ~80 passes.
 */
const REQUEST_BATCH = 20;
/** Cursor key in system_config: the last request id this pass finished. */
const CURSOR_KEY = 'client_matches_cursor';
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

    // 1. Bounded slice of active client requests (New or Contacted), walked in
    //    id order from a stored cursor so successive passes cover the whole
    //    book instead of re-reading the newest 50 forever.
    const cursorRow = await getRecord<{ value?: { lastRequestId?: string } }>(
      'system_config',
      CURSOR_KEY,
      'key',
    ).catch(() => null);
    const cursor = cursorRow?.value?.lastRequestId;

    const requests = (await listRecords<Record<string, unknown>>('client_requests', {
      where: [
        { column: 'status', op: 'in', value: ['New', 'Contacted'] },
        ...(cursor ? [{ column: 'id', op: 'gt' as const, value: cursor }] : []),
      ],
      orderBy: { column: 'id', ascending: true },
      limit: REQUEST_BATCH,
    }).catch(() => [])) as unknown as ClientRequestRow[];

    if (requests.length === 0) {
      // The cursor has reached the end of the book: clear it so the next pass
      // starts from the beginning, then run the verification dispatch (the
      // Python engine may have queued rows since the last cron pass).
      if (cursor) {
        await updateRecord('system_config', CURSOR_KEY, {
          value: {},
          updatedAt: new Date().toISOString(),
        }).catch(() => undefined);
      }
      const verificationOnly = await dispatchVerification();
      return NextResponse.json({
        ok: true,
        requests: 0,
        queued: 0,
        verification: verificationOnly,
        note: cursor ? 'pass complete — cursor reset' : 'no active client requests',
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

    // 3. The candidate pool, loaded ONCE for the whole pass.
    const pool = await loadMatchPool();

    let queued = 0;
    let requestsTouched = 0;
    const failures: string[] = [];
    const pendingRows: Record<string, unknown>[] = [];
    const codesToResolve = new Set<string>();

    // 4. Match each request against the pool. Nothing is written inside this
    //    loop — matches are collected and resolved in one round trip, because
    //    a per-row insert is a subrequest and the invocation only gets ~50.
    for (const request of requests) {
      const clientKey = request.phoneNormalized || request.id;
      if (!clientKey) continue;
      try {
        const transactionType = (['Rent', 'Primary', 'Advisory'] as const).includes(
          request.transactionType as 'Rent' | 'Primary' | 'Advisory',
        )
          ? (request.transactionType as 'Rent' | 'Primary' | 'Advisory')
          : 'Sale';
        const matched = await matchInventoryForRequestFromPool(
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
          pool,
          MATCHES_PER_REQUEST,
        );
        let queuedForRequest = 0;
        for (const match of matched) {
          if (!match.code) continue;
          codesToResolve.add(match.code);
          pendingRows.push({
            requestKey: request.requestCode ?? request.id,
            clientKey,
            code: match.code,
            score: match.score,
            reason: match.reason ?? 'Inventory match',
            status: 'queued',
            createdAt: new Date().toISOString(),
          });
          queuedForRequest += 1;
        }
        if (queuedForRequest > 0) requestsTouched += 1;
      } catch (err) {
        failures.push(`${request.requestCode ?? request.id}: ${(err as Error).message}`);
        logger.warn(`[CRON_CLIENT_MATCHES] matcher failed for ${request.requestCode ?? request.id}: ${(err as Error).message}`);
      }
    }

    // 5. Resolve only the codes the matcher actually returned — not 5,000
    //    listings for an id map nobody needed.
    const codeToId = new Map<string, string>();
    if (codesToResolve.size > 0) {
      const codes = [...codesToResolve].slice(0, 400);
      const { data: listingRows } = await admin
        .from('listings')
        .select('id,code,unit_code,ref_id')
        .or(
          codes
            .map((c) => `code.eq.${c},unit_code.eq.${c},ref_id.eq.${c}`)
            .join(','),
        )
        .limit(400);
      for (const row of (listingRows ?? []) as { id: string; code?: string; unit_code?: string; ref_id?: string }[]) {
        if (row.code) codeToId.set(row.code, row.id);
        if (row.unit_code) codeToId.set(row.unit_code, row.id);
        if (row.ref_id) codeToId.set(row.ref_id, row.id);
      }
    }

    // 6. Idempotent bulk insert: drop pairs already queued inside the window
    //    and any duplicate inside this batch, then write them all at once.
    //
    //    The insert is unconditional because a match is presented because it
    //    matched. Owner verification is dispatched at step 8 as an audit that
    //    admins can see; it gates nothing and it is not a parent of this write.
    const batchSeen = new Set<string>();
    const toInsert: Record<string, unknown>[] = [];
    for (const row of pendingRows) {
      const listingId = codeToId.get(String(row.code));
      if (!listingId) continue;
      const key = `${row.clientKey}|${listingId}`;
      if (seen.has(key) || batchSeen.has(key)) continue;
      batchSeen.add(key);
      const { code: _code, ...rest } = row;
      toInsert.push({ ...rest, listingId });
    }
    if (toInsert.length > 0) {
      await insertRecords('client_matches', toInsert);
      queued = toInsert.length;
    }

    // 7. Advance the cursor to the last request this pass touched.
    const lastRequestId = String(requests[requests.length - 1]?.id ?? '');
    if (lastRequestId) {
      await updateRecord('system_config', CURSOR_KEY, {
        value: { lastRequestId, updatedAt: new Date().toISOString() },
        updatedAt: new Date().toISOString(),
      }).catch(() => undefined);
    }

    // 8. Owner-verification dispatch (Phase 3, migration 062) — covers every
    //    pending row, including the ones queued just above. Lazy import keeps
    //    this cron's cold start light (same doctrine as the SLA route).
    const verification = await dispatchVerification();

    // 9. Ledger. When this route runs through /api/cron/dispatch the dispatcher
    //    already opened the automation_runs row BEFORE the job ran, so a kill
    //    leaves a trace and a second insert here would be a duplicate — the
    //    reason every attempt showed two rows. Only a direct call writes one.
    if (!req.headers.get('x-automation-dispatch')) {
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
    }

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
