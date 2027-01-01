import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, verifyInventoryAgentOrAdmin } from '@/lib/server/auth-guard';
import { validateInventoryAgentPatch } from '@/lib/inventory-agent-access';
import { insertRecord, updateRecord, deleteRecord, type RecordData } from '@sierra-estates/db';
import { mapListingToSpa, mapSpaToListingPatch } from '@/lib/server/admin-spa-mappers';
import { toListingColumns } from '@/lib/server/listing-columns';
import { reconfirmAuditRow, reconfirmStampFor } from '@/lib/server/listing-reconfirm';
import { statusForLabel } from '@/lib/admin/listing-status';
import { logger } from '@/lib/logger';
import { revalidateTag } from 'next/cache';

// Force dynamic rendering — uses Supabase/auth at runtime
export const dynamic = 'force-dynamic';

/** See app/(en)/api/admin/listings/route.ts — area_sqm/location_area are the only renamed columns. */
function rowToListingDoc(row: RecordData): Record<string, unknown> {
  const { areaSqm, locationArea, ...rest } = row as Record<string, unknown>;
  return { ...rest, area: areaSqm, location: locationArea };
}

function listingPatchToColumns(patch: Record<string, unknown>): RecordData {
  const { area, ...rest } = patch;
  const out: RecordData = { ...rest };
  if (area !== undefined) out.areaSqm = area;
  return out;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authResult = await verifyInventoryAgentOrAdmin(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await params;
    const body = (await req.json()) as Record<string, unknown>;

    let patchSource: Record<string, unknown> = body;
    if (authResult.access === 'inventory_agent') {
      const validation = validateInventoryAgentPatch(body);
      if (!validation.ok) {
        return NextResponse.json(
          {
            error: 'Inventory agent may only edit availability/status fields.',
            forbiddenFields: validation.forbiddenFields,
          },
          { status: 403 }
        );
      }
      patchSource = validation.patch;
    }

    const patch = listingPatchToColumns(mapSpaToListingPatch(patchSource));

    // A status this route cannot store is refused, not clamped.
    //
    // WHY (2026-12-31). mapSpaToListingPatch clamps anything it does not recognise
    // to 'active', so the console's Rented arrived as 'active', the update
    // succeeded, updated_at moved, and the screen said Rented while the row said
    // active. A write that lands the wrong value is worse than one that fails: it
    // leaves a trail that reads as success. The label-to-status rule lives in
    // lib/admin/listing-status.ts, where it is tested without a client.
    //
    // The decision is APPLIED, not merely checked (2026-12-31, second miss): the
    // first version refused what it could not map and then let the mapper clamp
    // what it could, so Rented was accepted here and written as 'active' below.
    // Validating a value and then not using it is the same lie one layer down.
    const statusDecision =
      typeof patchSource.status === 'string' ? statusForLabel(patchSource.status) : null;
    if (statusDecision && !statusDecision.ok) {
      return NextResponse.json({ error: 'status_not_settable', reason: statusDecision.reason }, { status: 400 });
    }
    if (statusDecision?.ok) {
      patch.status = statusDecision.status;
    }

    // A person confirming the unit is still available moves the freshness clock.
    // Migration 147: reconfirmed_at is "when a person last confirmed this unit is
    // still available". The card prints it as "Checked <date>", and the window
    // counts from the later of it and published_at.
    //
    // It fires on one thing only: an availability edit that states the unit IS
    // available. A rename, a price change or a photo edit carries no availability
    // field and must not move the clock — a date that moves without anyone having
    // confirmed anything is the defect this column exists to end, and a fresh
    // clock on a unit nobody checked lies in the direction of looking maintained.
    //
    // The rule itself lives in lib/server/listing-reconfirm.ts, where it is
    // testable without a client. Null is the common case and that is the point.
    const stamp = reconfirmStampFor({
      patch: patchSource,
      note: body.reconfirmNote,
      actor: { uid: authResult.uid, email: authResult.email, access: authResult.access },
    });

    // toListingColumns parks any non-column field (publishToClient, …) in
    // raw_data so the update can never fail on the deployed schema cache.
    const updated = await updateRecord('listings', id, {
      ...toListingColumns(patch),
      updatedAt: new Date().toISOString(),
      ...(stamp ? { reconfirmedAt: stamp.reconfirmedAt, reconfirmNote: stamp.reconfirmNote } : {}),
    });
    if (!updated) {
      return NextResponse.json({ error: 'Listing not found' }, { status: 404 });
    }

    // A date that appears on a card with no record of who set it is impossible to
    // explain six months later. The audit row is written beside the update, in
    // the same shape the other admin routes use (actorUid, action, target, after),
    // and a failure to write it is logged rather than failing the edit: the
    // confirmation has already happened by then.
    if (stamp) {
      await insertRecord(
        'audit_logs',
        reconfirmAuditRow(id, stamp, { uid: authResult.uid, email: authResult.email, access: authResult.access }),
      ).catch((err: unknown) => {
        logger.warn(`[admin/listings] audit_logs write failed for ${id}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    // Revalidate the public inventory cache so the Client Page Map reflects
    // status/publish_status changes immediately without waiting for cache TTL.
    revalidateTag('inventory', 'max');

    return NextResponse.json({ success: true, listing: mapListingToSpa(id, rowToListingDoc(updated)) });
  } catch (err) {
    logger.error('Error updating listing:', err);
    return NextResponse.json(
      { error: 'Failed to update listing', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await params;
    await deleteRecord('listings', id);

    // Revalidate inventory cache after deletion
    revalidateTag('inventory', 'max');

    return NextResponse.json({ success: true });
  } catch (err) {
    logger.error('Error deleting listing:', err);
    return NextResponse.json(
      { error: 'Failed to delete listing', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
