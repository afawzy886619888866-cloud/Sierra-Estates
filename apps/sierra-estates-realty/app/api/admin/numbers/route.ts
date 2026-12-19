/**
 * GET /api/admin/numbers  (staff — ADMIN_CONSOLE_ROLES)
 *
 * The one place the console's headline inventory numbers come from. Every
 * screen that shows a total must read this instead of counting rows itself,
 * so two screens cannot disagree.
 *
 * Definitions (see supabase/migrations/20261218_071):
 *   listingsTotal          rows in public.listings, duplicates included
 *   listingsActive         status active/available — what a visitor can find
 *   unitsDistinct          one per dedupe_bucket, plus unfingerprinted rows
 *   unitsPublished         publish_status PUBLISHABLE, status active/available, not stale
 *   unitsOwnerDirect       owner_type ILIKE 'owner%'
 *   unitsBroker            owner_type ILIKE 'broker%'
 *   unitsWithPhotos        has a photo array or a legacy img
 *   unitsOnPropertyFinder  carries a pf_reference_number
 *   siteSnapshot           what the public site actually serves, from the
 *                          inventory snapshot (GET /api/inventory/snapshot),
 *                          with its own generatedAt. A different population
 *                          from listingsTotal: the site serves a curated
 *                          snapshot, the table holds raw ingestion rows. Show
 *                          siteSnapshot.units when the screen says "units on
 *                          the site", and never add the two together.
 *
 * `source` says whether the figures came from the canonical database view
 * ('view') or from the pre-migration count fallback ('counts'). In 'counts'
 * mode the three numbers that need a GROUP BY are null, never guessed.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { getCanonicalNumbers } from '@/lib/server/canonical-numbers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
    const auth = await verifyAdminRequest(req);
    if (!auth.authenticated) return unauthorizedResponse();

    try {
        const numbers = await getCanonicalNumbers();
        return NextResponse.json({ ok: true, numbers });
    } catch (err) {
        return NextResponse.json(
            { ok: false, error: 'Canonical numbers unavailable', reason: (err as Error)?.message },
            { status: 502 }
        );
    }
}
