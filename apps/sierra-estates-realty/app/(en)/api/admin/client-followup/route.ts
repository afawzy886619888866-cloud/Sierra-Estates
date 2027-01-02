import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord, insertRecord } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { roleHasPermission } from '@/lib/types';
import { MigrationMissingError, TABLES, readDay } from '@/lib/server/client-followup/build';
import { FOLLOWUP_RULES, dayKey } from '@/lib/server/client-followup/plan';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/admin/client-followup — the surface the owner approves from.
 *
 *   GET   ?day=YYYY-MM-DD   today's plan, the counts, and the last seven days
 *   PATCH { ids, action }   approve | reject
 *
 * The approval here is the gate the whole follow-up rests on: Hermes is served
 * only rows with an approver, and the database refuses a 'sent' row without
 * one. Approving records who and when, and leaves the exact words
 * (body_fingerprint) untouched, so a send that changed them is refused.
 *
 * Reads are open to any signed-in staff role; approving needs
 * `leads:write:all`, the same permission that already governs a lead.
 */
export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const day = req.nextUrl.searchParams.get('day') ?? dayKey(new Date());
  try {
    const [plans, runs, daily] = await Promise.all([
      readDay(day),
      listRecords<Record<string, unknown>>(TABLES.runs, {
        orderBy: { column: 'startedAt', ascending: false },
        limit: 10,
      }).catch(() => []),
      listRecords<Record<string, unknown>>('v_client_followup_daily', {
        orderBy: { column: 'day', ascending: false },
        limit: 7,
      }).catch(() => []),
    ]);

    const counts = {
      planned: plans.length,
      proposed: plans.filter((p) => p.status === 'proposed').length,
      approved: plans.filter((p) => p.status === 'approved').length,
      sent: plans.filter((p) => p.status === 'sent').length,
      rejected: plans.filter((p) => p.status === 'rejected').length,
      skipped: plans.filter((p) => p.status === 'skipped').length,
      failed: plans.filter((p) => p.status === 'failed').length,
      with_unit: plans.filter((p) => p.unitCode).length,
      without_unit: plans.filter((p) => !p.unitCode).length,
    };

    return NextResponse.json({
      day,
      counts,
      canApprove: roleHasPermission(auth.role, 'leads:write:all'),
      rules: FOLLOWUP_RULES,
      plans,
      runs,
      daily,
    });
  } catch (error) {
    if (error instanceof MigrationMissingError) {
      return NextResponse.json({ error: 'migration_not_applied', detail: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[admin/client-followup] GET ${message}`);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();
  if (!roleHasPermission(auth.role, 'leads:write:all')) {
    return NextResponse.json({ error: 'forbidden', detail: 'Approving client messages needs leads:write:all.' }, { status: 403 });
  }

  let payload: { ids?: unknown; action?: unknown };
  try {
    payload = (await req.json()) as { ids?: unknown; action?: unknown };
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const ids = Array.isArray(payload.ids) ? payload.ids.map((id) => String(id)).filter(Boolean) : [];
  const action = String(payload.action ?? '');
  if (!ids.length) return NextResponse.json({ error: 'ids_required' }, { status: 400 });
  if (action !== 'approve' && action !== 'reject') {
    return NextResponse.json({ error: 'unknown_action', allowed: ['approve', 'reject'] }, { status: 400 });
  }

  const approver = String(auth.email ?? auth.uid ?? 'staff');
  const now = new Date().toISOString();
  const changed: string[] = [];

  try {
    for (const id of ids) {
      await updateRecord(TABLES.plans, id, {
        status: action === 'approve' ? 'approved' : 'rejected',
        approvedBy: approver,
        approvedAt: now,
        updatedAt: now,
      });
      await insertRecord(TABLES.events, {
        planId: id,
        kind: action === 'approve' ? 'approved' : 'rejected',
        actor: `staff:${approver}`,
        eventKey: `${action === 'approve' ? 'approved' : 'rejected'}:${id}`,
        payload: { at: now },
      });
      changed.push(id);
    }
    return NextResponse.json({ ok: true, action, changed: changed.length, ids: changed });
  } catch (error) {
    if (error instanceof MigrationMissingError) {
      return NextResponse.json({ error: 'migration_not_applied', detail: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[admin/client-followup] PATCH ${message}`);
    return NextResponse.json({ error: message, changed }, { status: 500 });
  }
}
