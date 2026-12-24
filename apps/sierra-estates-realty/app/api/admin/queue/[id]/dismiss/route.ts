import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { dismissWork } from '@/lib/server/work-queue-store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/queue/[id]/dismiss — a person closes a row as not needing doing.
 *
 * WHY THIS ROUTE EXISTS (2026-12-24). `closed_unverified` used to be written by
 * the queue ingest, for rows it had never checked: six in one day, two of them
 * minutes after the row's own failure while the failure was still open. The
 * state now means one thing only - a person decided this does not need doing -
 * so it needs a name, and this is where the name comes from.
 *
 * The name is not free text the browser invents: it must match the signed-in
 * admin, so a dismissal cannot be attributed to somebody who did not do it.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    const authResult = await verifyAdminRequest(req);
    if (!authResult.authenticated) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await ctx.params;
    if (!id) return NextResponse.json({ error: 'no row id' }, { status: 400 });

    let body: { note?: unknown } = {};
    try {
        body = (await req.json()) as { note?: unknown };
    } catch {
        body = {};
    }
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length < 10) {
        return NextResponse.json(
            { error: 'a dismissal needs a sentence saying why this does not need doing' },
            { status: 400 },
        );
    }

    // The signed-in identity, not a name the caller typed: a dismissal has to be
    // attributable to somebody who was actually here.
    const by = authResult.email || authResult.uid || 'admin';
    try {
        const row = await dismissWork(id, by, note);
        return NextResponse.json({ ok: true, dismissedBy: by, row });
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(`[queue-dismiss] ${id} failed: ${message}`);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
