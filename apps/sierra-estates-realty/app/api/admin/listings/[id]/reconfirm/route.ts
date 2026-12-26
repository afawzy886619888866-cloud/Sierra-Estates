/**
 * POST /api/admin/listings/[id]/reconfirm  (manager+)
 *
 * "A person looked at this unit and it is still available."
 *
 * WHY THIS ENDPOINT EXISTS (2026-12-25). The site now prints a date on every
 * listing and stops serving a listing 30 days after its freshness anchor
 * (lib/inventory/freshness.ts). An expiry with no way to renew is just a
 * countdown to an empty site, so the renewal is its own action, with its own
 * record of who did it and when.
 *
 * WHAT IT DOES NOT DO. It does not touch status, publish_status, the owner, the
 * price or anything else on the row. It writes exactly two things: the moment
 * of the confirmation, and who confirmed it. A unit that is genuinely gone is
 * taken off the market the way it always was (status), not by re-confirming it
 * by accident.
 *
 * The body may carry `note` (free text, stored with the confirmation for the
 * audit trail) and nothing else is accepted, so this cannot become a second,
 * quieter way to edit a listing.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { updateRecord } from '@sierra-estates/db';
import { requireRole } from '@/lib/auth';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await verifyRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();
  try {
    await requireRole(req, 'manager');
  } catch (err) {
    if (err instanceof Response) return err;
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.issues }, { status: 400 });
  }

  const now = new Date().toISOString();
  try {
    // updated_at is deliberately NOT written: it is the sync's column, and
    // touching it here would make the row look freshly synced when all that
    // happened is a person confirming it. The confirmation has its own column
    // so the two facts stay separate.
    await updateRecord('listings', id, {
      reconfirmedAt: now,
      ...(parsed.data.note ? { reconfirmNote: parsed.data.note } : {}),
    });
    return NextResponse.json({ ok: true, id, reconfirmedAt: now, by: auth.email ?? auth.uid ?? null });
  } catch (error) {
    logger.error(`[listings/reconfirm] failed for ${id}:`, error);
    return NextResponse.json({ error: 'reconfirm_failed' }, { status: 503 });
  }
}
