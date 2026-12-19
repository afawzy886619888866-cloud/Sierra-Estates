/**
 * The one definition of every headline number the admin console shows.
 *
 * Why this exists: `public.listings` holds 31,178 rows, PostgREST returns at
 * most 1,000 per response, and different screens counted different things over
 * different windows. The same console therefore said 1,000 units (dashboard,
 * first 1,000 rows), 31,178 units (reports, exact count), 1,076 owner-direct
 * (hunter-status, exact count) and 231 published (dashboard, inside the first
 * 1,000 rows). Ahmed saw the numbers move and stopped trusting them.
 *
 * Every screen now calls getCanonicalNumbers() and nothing else. The numbers
 * come from public.v_admin_canonical_numbers — one row, computed by the
 * database over the whole table — so two screens cannot disagree. Before that
 * view is applied (migration 20261218_071), the function falls back to exact
 * `count: exact` queries and reports `source: 'counts'`; the three numbers that
 * need a GROUP BY (distinct units, units with photos, units on Property Finder)
 * are then null instead of guessed.
 */
import { countRecords, listRecords } from '@sierra-estates/db';
import { SNAPSHOT_META } from '@/lib/inventory/snapshot-meta';

const DAY_MS = 86_400_000;

export interface CanonicalNumbers {
    /** Rows in public.listings — the raw table, duplicates included. */
    listingsTotal: number;
    /** Listings a visitor can find today (status active/available). */
    listingsActive: number;
    /** Physical units after de-duplication (distinct dedupe_bucket + unfingerprinted rows). */
    unitsDistinct: number | null;
    /** Units cleared to appear on the public site. */
    unitsPublished: number;
    /** Units whose owner is the direct owner, not a broker. */
    unitsOwnerDirect: number;
    /** Units that arrived through a broker. */
    unitsBroker: number;
    unitsWithPhotos: number | null;
    /** Units carrying a Property Finder reference. */
    unitsOnPropertyFinder: number | null;
    freshness: { fresh: number; aging: number; stale: number; never: number };
    publishStatusCounts: Record<string, number>;
    needsVerification: number;
    unfingerprinted: number;
    freshnessPercent: number;
    /**
     * What the public site actually serves (GET /api/inventory/snapshot). A
     * different population from listingsTotal: the site serves a curated
     * snapshot, the table holds raw ingestion rows. Show this one when the
     * screen says "units on the site", and never add the two together.
     */
    siteSnapshot: {
        units: number;
        ownerDirect: number;
        broker: number;
        unknown: number;
        generatedAt: string;
        source: string;
    } | null;
    /** 'view' = the canonical database view; 'counts' = the pre-migration fallback. */
    source: 'view' | 'counts';
    generatedAt: string;
}

const PUBLISH_STATUSES = ['PUBLISHABLE', 'REVIEW_REQUIRED', 'DRAFT', 'ARCHIVED_EXTERNAL'] as const;

/**
 * The public-site figures come from lib/inventory/snapshot-meta.ts, regenerated
 * by scripts/write-snapshot-meta.mjs (SNAPSHOT_URL=https://sierra-estates.net/api/inventory/snapshot).
 * Its own generatedAt travels with the numbers so the console can date them.
 */
function siteSnapshot(): CanonicalNumbers['siteSnapshot'] {
    const meta = SNAPSHOT_META as {
        count?: number;
        generatedAt?: string;
        source?: string;
        segments?: Record<string, number>;
    };
    if (!Number.isFinite(meta.count)) return null;
    const segments = meta.segments ?? {};
    return {
        units: Number(meta.count),
        ownerDirect: Number(segments.owners_rent ?? 0) + Number(segments.owners_buy ?? 0),
        broker: Number(segments.broker_rent ?? 0) + Number(segments.broker_buy ?? 0),
        unknown: Number(segments.unknown ?? 0),
        generatedAt: String(meta.generatedAt ?? ''),
        source: String(meta.source ?? 'snapshot'),
    };
}

/** `dupe_check_hash IS NOT NULL`, as a plain PostgREST filter. */
const HAS_FINGERPRINT = [{ column: 'dupe_check_hash', op: 'like' as const, value: '%' }];

async function fromView(): Promise<CanonicalNumbers | null> {
    try {
        const rows = await listRecords<Record<string, unknown>>('v_admin_canonical_numbers', { limit: 1 });
        const row = rows[0];
        if (!row) return null;
        const num = (value: unknown): number => {
            const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number(value);
            return Number.isFinite(parsed) ? parsed : 0;
        };
        /** For the figures the view can honestly leave unknown (NULL). */
        const maybeNum = (value: unknown): number | null => {
            if (value === null || value === undefined || value === '') return null;
            const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number(value);
            return Number.isFinite(parsed) ? parsed : null;
        };
        return {
            listingsTotal: num(row.listingsTotal),
            listingsActive: num(row.listingsActive),
            // NULL in the view means not known (no dedupe fingerprint), not zero.
            unitsDistinct: maybeNum(row.unitsDistinct),
            unitsPublished: num(row.unitsPublished),
            unitsOwnerDirect: num(row.unitsOwnerDirect),
            unitsBroker: num(row.unitsBroker),
            unitsWithPhotos: maybeNum(row.unitsWithPhotos),
            unitsOnPropertyFinder: maybeNum(row.unitsOnPropertyFinder),
            freshness: {
                fresh: num(row.freshCount),
                aging: num(row.agingCount),
                stale: num(row.staleCount),
                never: num(row.neverCount),
            },
            publishStatusCounts: {
                PUBLISHABLE: num(row.publishable),
                REVIEW_REQUIRED: num(row.reviewRequired),
                DRAFT: num(row.draft),
                ARCHIVED_EXTERNAL: num(row.archivedExternal),
                UNCLASSIFIED: num(row.unclassified),
            },
            needsVerification: num(row.needsVerification),
            unfingerprinted: num(row.unfingerprinted),
            freshnessPercent: num(row.freshnessPercent),
            siteSnapshot: siteSnapshot(),
            source: 'view',
            generatedAt: String(row.generatedAt ?? new Date().toISOString()),
        };
    } catch {
        return null;
    }
}

async function fromCounts(now: number): Promise<CanonicalNumbers> {
    const since30 = new Date(now - 30 * DAY_MS).toISOString();
    const since90 = new Date(now - 90 * DAY_MS).toISOString();
    const [
        listingsTotal,
        listingsActive,
        fresh,
        aging,
        stale,
        verified,
        fingerprinted,
        published,
        ownerDirect,
        broker,
        ...publishCounts
    ] = await Promise.all([
        countRecords('listings'),
        countRecords('listings', [{ column: 'status', op: 'in', value: ['available', 'active'] }]),
        countRecords('listings', [{ column: 'source_verified_at', op: 'gte', value: since30 }]),
        countRecords('listings', [
            { column: 'source_verified_at', op: 'gte', value: since90 },
            { column: 'source_verified_at', op: 'lt', value: since30 },
        ]),
        countRecords('listings', [{ column: 'source_verified_at', op: 'lt', value: since90 }]),
        countRecords('listings', [{ column: 'verified', op: 'eq', value: true }]),
        countRecords('listings', HAS_FINGERPRINT),
        countRecords('listings', [{ column: 'publish_status', op: 'eq', value: 'PUBLISHABLE' }]),
        countRecords('listings', [{ column: 'owner_type', op: 'ilike', value: 'owner%' }]),
        countRecords('listings', [{ column: 'owner_type', op: 'ilike', value: 'broker%' }]),
        ...PUBLISH_STATUSES.map((status) =>
            countRecords('listings', [{ column: 'publish_status', op: 'eq', value: status }])
        ),
    ]);

    const publishStatusCounts: Record<string, number> = {};
    PUBLISH_STATUSES.forEach((status, index) => {
        publishStatusCounts[status] = publishCounts[index] ?? 0;
    });
    const classified = Object.values(publishStatusCounts).reduce((sum, value) => sum + value, 0);
    publishStatusCounts.UNCLASSIFIED = Math.max(0, listingsTotal - classified);
    const never = Math.max(0, listingsTotal - fresh - aging - stale);

    return {
        listingsTotal,
        listingsActive,
        unitsDistinct: null,
        unitsPublished: published,
        unitsOwnerDirect: ownerDirect,
        unitsBroker: broker,
        unitsWithPhotos: null,
        unitsOnPropertyFinder: null,
        freshness: { fresh, aging, stale, never },
        publishStatusCounts,
        needsVerification: Math.max(0, listingsTotal - verified),
        unfingerprinted: Math.max(0, listingsTotal - fingerprinted),
        freshnessPercent: listingsTotal > 0 ? Math.round((fresh / listingsTotal) * 100) : 0,
        siteSnapshot: siteSnapshot(),
        source: 'counts',
        generatedAt: new Date(now).toISOString(),
    };
}

/**
 * The numbers every admin screen must use. One call, one shape, one source.
 */
export async function getCanonicalNumbers(now: number = Date.now()): Promise<CanonicalNumbers> {
    const fromDatabaseView = await fromView();
    if (fromDatabaseView) return fromDatabaseView;
    return fromCounts(now);
}
