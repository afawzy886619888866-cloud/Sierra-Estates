import { NextRequest, NextResponse } from 'next/server';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { getRecord, getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

/**
 * ADMIN OWNER-HUNTER STATUS — the "Owner Hunter status" panel of the admin
 * command center (unconfirmed note 2026-12-04, not his decision).
 *
 * GET /api/admin/hunter-status            → overview (runs + funnel + queue)
 * GET /api/admin/hunter-status?section=runs → the last 20 hunter run rows
 *
 * Sections (all read-only):
 *   runs      — the latest automation_runs rows with job LIKE 'hunter%'
 *               (written by engines/hunter/run.py under --apply, PII-safe
 *               summaries: candidates / owners / brokers_rejected counts).
 *   funnel    — listings with sync_source LIKE 'owner-hunter-%': found →
 *               pending moderation → live (available/active).
 *   ownerShare— owner-direct share of the whole inventory (owner_type=Owner).
 *   queue     — client_matches verification counts (migration 062), so the
 *               panel shows how hunter-found units flow into daily matching.
 *
 * Auth mirrors /api/admin/inventory-ai: Supabase-authenticated admins, or
 * service callers presenting the X-SBR-SECRET-KEY header.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Fails closed: any lookup error denies rather than admits. */
async function isAdmin(uid: string): Promise<boolean> {
  try {
    const profile = await getRecord<{ role?: string }>('profiles', uid);
    return profile?.role === 'admin';
  } catch (error) {
    logger.error('[HUNTER_STATUS_AUTH_ERROR] Role check failed:', error);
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

/** Head-count helper over an already-built supabase count query — null on
 * any error (honest “unknown”, never a fabricated number). */
async function countOf(
  result: PromiseLike<{ count: number | null; error: { message: string } | null }>,
): Promise<number | null> {
  try {
    const { count, error } = await result;
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const denied = await guard(request);
  if (denied) return denied;

  const section = new URL(request.url).searchParams.get('section');

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ ok: false, error: 'Supabase admin not configured' }, { status: 503 });
  }
  try {
    const admin = getSupabaseAdmin();

    if (section === 'runs') {
      const { data, error } = await admin
        .from('automation_runs')
        .select('job,status,trigger_source,started_at,finished_at,summary,error')
        .like('job', 'hunter%')
        .order('started_at', { ascending: false })
        .limit(20);
      if (error) {
        return NextResponse.json({ ok: false, error: 'Runs read failed', reason: error.message }, { status: 502 });
      }
      return NextResponse.json({ ok: true, runs: data ?? [] });
    }

    const [runsRes, pendingModeration, hunterTotal, liveHunter, ownerListings, totalListings, pendingVerify, sentVerify, availableVerify, unavailableVerify] =
      await Promise.all([
        admin
          .from('automation_runs')
          .select('job,status,trigger_source,started_at,summary,error')
          .like('job', 'hunter%')
          .order('started_at', { ascending: false })
          .limit(10),
        countOf(
          admin.from('listings').select('*', { count: 'exact', head: true })
            .like('sync_source', 'owner-hunter-%').eq('status', 'pending'),
        ),
        countOf(
          admin.from('listings').select('*', { count: 'exact', head: true })
            .like('sync_source', 'owner-hunter-%'),
        ),
        countOf(
          admin.from('listings').select('*', { count: 'exact', head: true })
            .like('sync_source', 'owner-hunter-%').in('status', ['available', 'active']),
        ),
        countOf(
          admin.from('listings').select('*', { count: 'exact', head: true })
            .ilike('owner_type', 'owner%'),
        ),
        countOf(admin.from('listings').select('*', { count: 'exact', head: true })),
        countOf(
          admin.from('client_matches').select('*', { count: 'exact', head: true })
            .eq('verify_status', 'pending'),
        ),
        countOf(
          admin.from('client_matches').select('*', { count: 'exact', head: true })
            .eq('verify_status', 'inquiry_sent'),
        ),
        countOf(
          admin.from('client_matches').select('*', { count: 'exact', head: true })
            .eq('verify_status', 'available'),
        ),
        countOf(
          admin.from('client_matches').select('*', { count: 'exact', head: true })
            .eq('verify_status', 'unavailable'),
        ),
      ]);

    if (runsRes.error) {
      logger.warn(`[HUNTER_STATUS] runs read failed: ${runsRes.error.message}`);
    }
    return NextResponse.json({
      ok: true,
      runs: runsRes.error ? [] : (runsRes.data ?? []),
      funnel: {
        hunterTotal,
        pendingModeration,
        live: liveHunter,
      },
      ownerShare: {
        ownerListings,
        totalListings,
        pct: ownerListings !== null && totalListings ? Math.round((ownerListings / totalListings) * 100) : null,
      },
      verification: {
        pending: pendingVerify,
        inquirySent: sentVerify,
        available: availableVerify,
        unavailable: unavailableVerify,
      },
      notes: [
        'runs appear when engines/hunter runs with --apply (heartbeat writes automation_runs job=hunter)',
        'pending moderation rows are hunter-found owner listings awaiting staff verification (status=pending by doctrine)',
        'verify counts require migration 20261205_062 (client-match owner verification)',
      ],
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: 'Hunter status read failed', reason: (err as Error).message },
      { status: 502 },
    );
  }
}
