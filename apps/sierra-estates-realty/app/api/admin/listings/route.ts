import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyPortalRequest, verifyInventoryAgentOrAdmin } from '@/lib/server/auth-guard';
import { listRecords, insertRecord, getRecord, getSupabaseAdmin, type RecordData } from '@sierra-estates/db';
import { mapListingToSpa, mapSpaToListingPatch } from '@/lib/server/admin-spa-mappers';
import { toListingColumns } from '@/lib/server/listing-columns';
import { listingInScope } from '@/lib/server/partner-scope';
import { fingerprint } from '@/lib/services/inventory/dedupe';
import { logger } from '@/lib/logger';
import { upsertCanonicalListing } from '@/lib/services/inventory/ingest-bridge';

// Validates the SPA listing shape; passthrough keeps extra fields the mapper reads.
const listingCreateSchema = z
  .object({
    cmp: z.string().min(1).max(100),
    type: z.string().min(1).max(50),
    code: z.string().max(50).optional(),
    beds: z.number().int().min(0).optional(),
    area: z.number().min(0).optional(),
    price: z.union([z.string(), z.number()]).optional(),
    ai: z.number().optional(),
    status: z.string().max(50).optional(),
    img: z.number().int().optional(),
    publishToClient: z.boolean().optional(),
    // Inventory OS v2: explicit offer type (was hardcoded to 'sale' in the
    // fingerprint, breaking rent dedupe — see FUTURE_PLAN/04 follow-up).
    offerType: z.enum(['sale', 'rent']).optional(),
    offer: z.enum(['sale', 'rent']).optional(),
  })
  .passthrough();

/**
 * A `public.listings` row → the document shape the SPA mappers were written
 * against. Only two columns were renamed by the Supabase schema:
 *   area_sqm      → area
 *   location_area → location   (the mapper's fallback for `compound`)
 */
function rowToListingDoc(row: RecordData): Record<string, unknown> {
  const { areaSqm, locationArea, ...rest } = row as Record<string, unknown>;
  return { ...rest, area: areaSqm, location: locationArea };
}

/** Inverse of rowToListingDoc, for the patches mapSpaToListingPatch produces. */
function listingPatchToColumns(patch: Record<string, unknown>): RecordData {
  const { area, ...rest } = patch;
  const out: RecordData = { ...rest };
  if (area !== undefined) out.areaSqm = area;
  return out;
}

/** Admin-scoped listings CRUD via the service-role client — unlike the public /api/listings. */
export async function GET(req: NextRequest) {
  let auth = await verifyPortalRequest(req);
  if (!auth.authenticated) {
    const invAuth = await verifyInventoryAgentOrAdmin(req);
    if (invAuth.authenticated) {
      auth = {
        authenticated: true,
        access: 'admin',
        uid: invAuth.uid,
        email: invAuth.email,
        role: invAuth.role,
        method: invAuth.method,
        scope: null,
      };
    }
  }
  if (!auth.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const limit = parseInt(new URL(req.url).searchParams.get('limit') || '500', 10);
    const includeArchived = new URL(req.url).searchParams.get('includeArchived') === '1';

    // This used to read the Firestore collections 'listings' and 'properties'
    // and merge them by doc id. Both were consolidated into public.listings by
    // the migration, so a single read now returns the same set.
    //
    // Archived rows are excluded by default: they are retained for audit but
    // are not inventory, and a recent bulk archive (9.7k stale sheet rows)
    // would otherwise bury every live listing inside the first page.
    let rows = await listRecords('listings', {
      limit,
      orderBy: { column: 'updatedAt', ascending: false },
      ...(includeArchived ? {} : { where: [{ column: 'status', op: 'neq', value: 'archived' }] }),
    });

    // Partner accounts (merged-in property accounts) see only their own
    // portfolio — filter on the raw rows BEFORE the SPA mapping so compound /
    // developer matching works on the real column names.
    if (auth.access === 'partner') {
      rows = rows.filter((row) => listingInScope(row, auth.scope));
    }

    const listings = rows.map((row) => mapListingToSpa(String(row.id), rowToListingDoc(row)));

    // The table's own counts, not the page's length. `limit` caps how many rows a
    // caller may read, and the console asked for 500 and then printed that cap as
    // the inventory total ("TOTAL ACTIVE UNITS 500", "500 total units"). Two
    // head-only counts answer "how many are there" without reading the rows.
    // Partner accounts get no counts: their scope is a subset of the table, and a
    // table-wide number beside their own rows would contradict them.
    // A count that fails must not take the page down with it: the rows are what
    // the caller asked for, and the screen already knows how to fall back to
    // "N loaded here" when it gets no totals.
    let totals: { total: number; active: number } | null = null;
    if (auth.access !== 'partner') {
      try {
        const sb = getSupabaseAdmin();
        const totalQuery = includeArchived
          ? sb.from('listings').select('id', { count: 'exact', head: true })
          : sb.from('listings').select('id', { count: 'exact', head: true }).neq('status', 'archived');
        const [totalRes, activeRes] = await Promise.all([
          totalQuery,
          sb.from('listings').select('id', { count: 'exact', head: true }).eq('status', 'active'),
        ]);
        if (!totalRes.error && !activeRes.error) {
          totals = { total: totalRes.count ?? 0, active: activeRes.count ?? 0 };
        } else {
          logger.warn('listing counts unavailable; the console will show loaded rows only', {
            total: totalRes.error?.message,
            active: activeRes.error?.message,
          });
        }
      } catch (err) {
        logger.warn('listing counts threw; the console will show loaded rows only', {
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return NextResponse.json({ success: true, listings, count: listings.length, ...(totals ? { totals } : {}) });
  } catch (err) {
    logger.error('Error fetching admin listings:', err);
    return NextResponse.json(
      { error: 'Failed to fetch listings', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const authResult = await verifyInventoryAgentOrAdmin(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const parsed = listingCreateSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid listing payload', details: parsed.error.flatten() }, { status: 400 });
    }
    const patch = mapSpaToListingPatch(parsed.data);

    if (!patch.compound || !patch.propertyType) {
      return NextResponse.json({ error: 'cmp and type are required' }, { status: 400 });
    }

    // Inventory OS v2 (additive, non-breaking):
    // 1. offerType is no longer hardcoded to 'sale' — the SPA may send
    //    `offerType` or `offer`; default remains 'sale' for backwards compat.
    // 2. New manual listings enter the lifecycle at 'pending_verification'
    //    (the Egypt 2023 listing-transparency queue) unless an explicit legacy
    //    status is provided.
    //
    // G2 wiring (2026-10-19): when the §21 mandatory field set is complete,
    // the create goes through InventoryDomainService — fingerprint identity,
    // sources provenance, DB-minted SE- code (migration 031), and a duplicate
    // unit MERGES into the existing row instead of failing with a raw unique
    // constraint 500. Incomplete payloads keep the legacy direct insert
    // (unfingerprinted, as before).
    const offerType: 'sale' | 'rent' =
      (patch.offerType as 'sale' | 'rent') ??
      parsed.data.offerType ??
      parsed.data.offer ??
      'sale';

    const hasMandatoryFieldSet =
      typeof patch.bedrooms === 'number' &&
      typeof patch.area === 'number' &&
      typeof patch.price === 'number' &&
      (patch.area as number) > 0 &&
      (patch.price as number) > 0;

    if (hasMandatoryFieldSet && patch.compound && patch.propertyType) {
      const spaColumns = toListingColumns({
        ...listingPatchToColumns(patch),
        status: patch.status || 'pending_verification',
        category: 'residential',
        ownerType: 'internal',
        dealType: offerType,
        offerType,
      });

      const result = await upsertCanonicalListing(
        'admin_manual',
        {
          title: `${patch.compound} · ${patch.propertyType}`,
          compound: patch.compound,
          propertyType: patch.propertyType,
          offerType,
          bedrooms: patch.bedrooms as number,
          area: patch.area as number,
          price: patch.price as number,
        },
        {
          extraColumns: {
            ...spaColumns,
            syncSource: 'manual',
            ...(patch.status ? { status: patch.status } : {}),
          },
        },
      );

      const row = await getRecord<RecordData>('listings', result.id);
      return NextResponse.json({
        success: true,
        duplicate: result.action === 'duplicate_merged',
        listing: mapListingToSpa(result.id, rowToListingDoc(row ?? ({} as RecordData))),
      });
    }

    const inventoryFields: RecordData = {
      syncSource: 'manual',
      dealType: offerType,
      offerType,
    };
    if (
      typeof patch.bedrooms === 'number' &&
      typeof patch.area === 'number' &&
      typeof patch.price === 'number'
    ) {
      inventoryFields.dupeCheckHash = fingerprint({
        compound: patch.compound,
        propertyType: patch.propertyType,
        offerType,
        bedrooms: patch.bedrooms,
        area: patch.area,
        price: patch.price,
      });
    }

    // Route every field through toListingColumns so anything that is not a
    // real column on the deployed table (category, ownerType, publishToClient…)
    // is parked in raw_data instead of failing the PostgREST schema cache.
    const created = await insertRecord('listings', {
      ...toListingColumns({
        ...listingPatchToColumns(patch),
        ...inventoryFields,
        status: patch.status || 'pending_verification',
        category: 'residential',
        ownerType: 'internal',
      }),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({ success: true, listing: mapListingToSpa(String(created.id), rowToListingDoc(created)) });
  } catch (err) {
    logger.error('Error creating listing:', err);
    return NextResponse.json(
      { error: 'Failed to create listing', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
