/**
 * POST /api/admin/units-grid/edit — one cell, one write, one log row.
 *
 * Two shapes:
 *   { listingId, field, value }   a normal edit
 *   { undoChangeId }              put a logged change back the way it was
 *
 * Rules this route holds, in order:
 *   1. the caller is a person or the scoped agent (verifyGridAccess);
 *   2. the field is on the editable whitelist AND writable by this caller;
 *   3. the value validates against its own field spec;
 *   4. the database decides the rest. If the publish gate refuses the write,
 *      its own message comes back as `reason` with a 422, so the grid shows the
 *      sentence the database wrote rather than a generic failure.
 *
 * An undo is not a rollback of history: it is a new edit, with its own log row,
 * made by whoever pressed it. The old row stays in the feed.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyGridAccess } from '@/lib/server/units-grid/access';
import { resolveActor, writableFieldsFor } from '@/lib/server/units-grid/actor';
import { getUnitsGridStore, GridWriteError } from '@/lib/server/units-grid/store';
import { isEditableField, validateFieldValue } from '@/lib/units-grid/fields';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function refusal(err: GridWriteError) {
  return NextResponse.json(
    {
      ok: false,
      error: err.code,
      code: err.code,
      reason: err.gateReason ?? err.message,
      message: err.message,
    },
    { status: err.status },
  );
}

export async function POST(req: NextRequest) {
  const auth = await verifyGridAccess(req);
  if (!auth) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'bad_json' }, { status: 400 });
  }

  const actor = resolveActor(auth);
  const writable = writableFieldsFor(auth);
  const store = getUnitsGridStore();

  try {
    // ── undo ────────────────────────────────────────────────────────────────
    if (body.undoChangeId !== undefined && body.undoChangeId !== null) {
      const changeId = Number(body.undoChangeId);
      if (!Number.isInteger(changeId) || changeId <= 0) {
        return NextResponse.json({ ok: false, error: 'bad_change_id' }, { status: 400 });
      }
      const result = await store.undo({ changeId, actor });
      return NextResponse.json({ ok: true, store: store.kind, ...result });
    }

    // ── edit ────────────────────────────────────────────────────────────────
    const listingId = typeof body.listingId === 'string' ? body.listingId.trim() : '';
    const field = body.field;
    if (!listingId) return NextResponse.json({ ok: false, error: 'listing_required' }, { status: 400 });
    if (!isEditableField(field)) {
      return NextResponse.json(
        { ok: false, error: 'field_not_editable', reason: `"${String(field)}" is not an editable field` },
        { status: 422 },
      );
    }
    if (!writable.includes(field)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'field_not_allowed_for_caller',
          reason: `${actor.actor} may not edit ${field}`,
        },
        { status: 403 },
      );
    }

    const validated = validateFieldValue(field, body.value);
    if (!validated.ok || validated.value === undefined) {
      return NextResponse.json(
        { ok: false, error: 'invalid_value', reason: validated.reason?.en ?? 'Invalid value' },
        { status: 422 },
      );
    }

    const result = await store.edit({
      listingId,
      field,
      value: validated.value,
      actor,
      source: 'admin_units_grid',
    });

    return NextResponse.json({ ok: true, store: store.kind, ...result });
  } catch (err) {
    if (err instanceof GridWriteError) return refusal(err);
    logger.error('[units-grid] write failed', err);
    return NextResponse.json(
      { ok: false, error: 'write_failed', detail: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
