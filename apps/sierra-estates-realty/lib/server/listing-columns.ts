import 'server-only';
import { migrateMediaUrl, migrateMediaUrls } from '@/lib/media/remote-media';

/**
 * Column mapping for public.listings.
 *
 * The Firestore era stored listings as free-form documents in the app's own
 * vocabulary (`beds`, `bath`, `area`, `mode`, `type`, …) across two
 * collections, `listings` and `houyez_listings`. Postgres has one table with a
 * fixed set of columns whose names come from the canonical property model
 * (`bedrooms`, `bathrooms`, `area_sqm`, `deal_type`, `property_type`, …), so
 * every write has to be translated and every read translated back — otherwise
 * an insert fails on an unknown column, or a route starts returning a
 * differently-shaped object than the frontend has always received.
 *
 * Two rules this file exists to hold:
 *
 * 1. **Nothing is dropped.** A key that has no column lands in the `raw_data`
 *    JSONB blob rather than being discarded, and `toListingRecord()` spreads it
 *    back out, so a round-trip is lossless even for fields nobody modelled.
 * 2. **The response shape never moves.** Routes keep handing the frontend the
 *    camelCase app shape; the snake_case columns stop at this boundary (the
 *    record layer in `@sierra-estates/db` does the case conversion itself).
 */

/** App field name → the camelCase name of the column that stores it. */
const COLUMN_ALIASES: Record<string, string> = {
    type: 'propertyType',
    beds: 'bedrooms',
    bath: 'bathrooms',
    baths: 'bathrooms',
    area: 'areaSqm',
    mode: 'dealType',
    finishing: 'finishingType',
    mobile: 'ownerPhone',
    comment: 'description',
    source: 'sourceChannel',
    submittedAt: 'createdAt',
    // The deployed public.listings table stores the listing agent as
    // agent_name (it never had an `agent` column); the app vocabulary says
    // `agent`, so translate instead of parking it in raw_data.
    agent: 'agentName',
    titleArabic: 'titleAr',
    location: 'locationArea',
};

/**
 * Every column on the deployed public.listings, in the camelCase form the
 * record layer uses. This mirrors the LIVE Supabase table (62 columns,
 * introspected from PostgREST) — NOT the older supabase/schema.sql draft,
 * which lists several columns (`agent`, `img`, `photos`, `tag`, `ago`,
 * `egp_m`, `usd`, `ai_score`, `zone`, `owner_type`, `verified`,
 * `publish_to_client`, …) that the deployed table does not have. Keys that
 * are not columns here land in `raw_data` (below), so a write never fails
 * on the schema cache and a read still exposes them via toListingRecord().
 */
const LISTING_COLUMNS = new Set([
    'id', 'refId', 'title', 'titleAr', 'description', 'descriptionAr',
    'compound', 'developer', 'locationArea', 'city', 'propertyType', 'dealType',
    'price', 'priceCurrency', 'bedrooms', 'bathrooms', 'areaSqm',
    'finishingType', 'deliveryYear', 'downPayment', 'installmentYears',
    'monthlyInstallment', 'roiPercentage', 'capRate', 'valuationStatus',
    'status', 'code', 'sbrCode', 'agentName', 'amenities',
    'sourceChannel', 'pfReferenceNumber', 'pfStatus', 'featured', 'isHotDeal',
    'ownerId', 'ownerPhone', 'ownerName', 'brokerName', 'brokerPhone',
    'images', 'floorPlanUrl', 'virtualTourUrl', 'latitude', 'longitude',
    'locationCoords', 'rawData', 'automation', 'furnishingStatus',
    'pricePerSqm', 'registryAssetId', 'registryStatus', 'lastSyncAt',
    'syncHash', 'syncedToRegistry', 'lastRegistrySync', 'referenceCode',
    'syncSource', 'createdAt', 'updatedAt',
    // The renewal half of the freshness anchor (migration 146, 2026-12-25).
    // A person confirming the unit is still available stamps reconfirmedAt;
    // the public reads count 30 days from the later of it and publishedAt.
    // reconfirmNote keeps the reason with the stamp for the audit trail.
    'reconfirmedAt', 'reconfirmNote',
    // Added by Inventory OS v2 (supabase/migrations/011_inventory_os_v2.sql —
    // applied automatically at deploy time by scripts/apply-pending-migrations.mjs).
    // Keep in lockstep with that migration's ALTER TABLE list.
    'unitCode', 'projectId', 'compoundId', 'developerId',
    'offerType', 'listingType', 'gardenSqm', 'roofSqm', 'terraceSqm',
    'plotSqm', 'floorNumber', 'unitView', 'maintenanceFeePerSqm',
    'deliveryQuarter', 'verifiedAt', 'verifiedBy', 'ownershipDocRef',
    'publishedAt', 'reservedUntil', 'reservationRef', 'daysOnMarket',
    'photoCount', 'hasFloorPlan', 'hasVirtualTour', 'dataQualityScore',
    'stale',
    // Added by master-inventory activation (supabase/migrations/013):
    // publish gate phase D reads this column — ingest pipelines must be able
    // to write it so unverified rows are explicitly REVIEW_REQUIRED.
    'publishStatus',
    'dupeCheckHash',
    // Real columns on the deployed table since migrations 020/037–040
    // (unified command center, inventory console reconciliation, master
    // inventory operational columns). These used to land in raw_data — the
    // 2026-11-01 PII hardening retired that parking for public reads
    // (raw_data is not grantable to the anon role), so writes MUST target
    // the real columns now. Keep in lockstep with those ALTER TABLE lists.
    'seCode', 'freshnessScore', 'agent', 'aiScore', 'verified',
    'publishToClient', 'img', 'tag',
    'contactStatus', 'listingStatus', 'verifiedAvailableDate', 'aiFairPrice',
    'isFeaturedGem', 'sourcedByAgent', 'verifiedByEmployee',
    // Tier model (migration 070). The easy-listing intake route tags every
    // submission sourceTier: 'owner'; without this entry toListingColumns
    // parks it in raw_data and the row is stored with the column default
    // 'legacy', so the pipeline's tier precedence, the duplicate probe and
    // the broker-pool filter all treat an owner unit as unranked.
    'sourceTier',
    // The rank that belongs with the tier. ck_listings_source_tier_rank
    // (migration 070) requires the pair to agree — property_finder must arrive
    // with rank 2 — and the column default is 4, so a write that carried only
    // the tier was rejected on every attempt. That is the real error in the
    // 2026-12-20 morning dispatch log:
    //   [supabase:insert listings] new row for relation "listings" violates
    //   check constraint "ck_listings_source_tier_rank"
    // The BEFORE INSERT trigger derives the rank when it is present, so
    // sending it explicitly is idempotent where the trigger runs and correct
    // where it does not.
    'sourceTierRank',
]);

/**
 * Translate an app-shaped listing payload into a column payload.
 *
 * Keys with no column are collected into `rawData` instead of being dropped:
 * the admin create/update endpoints accept a passthrough body, so unmodelled
 * fields are expected rather than exceptional.
 */
export function toListingColumns(input: Record<string, unknown>): Record<string, unknown> {
    const columns: Record<string, unknown> = {};
    const extras: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(input)) {
        if (value === undefined) continue;
        const column = COLUMN_ALIASES[key] ?? key;
        if (LISTING_COLUMNS.has(column)) {
            columns[column] = value;
        } else {
            extras[key] = value;
        }
    }

    if (Object.keys(extras).length > 0) {
        columns.rawData = { ...(columns.rawData as object | undefined), ...extras };
    }
    return columns;
}

/**
 * Translate a stored row back into the app shape the API has always returned.
 *
 * `rawData` is spread first so a real column always wins over a stale copy of
 * the same field that an older write parked in the blob.
 */
export function toListingRecord(row: Record<string, unknown>): Record<string, unknown> {
    const { rawData, ...rest } = row as Record<string, unknown> & { rawData?: Record<string, unknown> };

    const record: Record<string, unknown> = { ...(rawData ?? {}), ...rest };

    // Re-expose the app-vocabulary aliases alongside the canonical columns, so
    // a consumer reading `beds`/`area`/`mode` sees what it always saw.
    for (const [appKey, column] of Object.entries(COLUMN_ALIASES)) {
        if (record[appKey] === undefined && rest[column] !== undefined) {
            record[appKey] = rest[column];
        }
    }

    // Media host translation lives here, at the boundary where a stored row
    // becomes an app record, so every reader gets it: /api/listings, matches,
    // inquiries and the client pipeline. It is applied on read rather than
    // written into the table because the daily sheet sync rewrites `img` and
    // `images` from Master_Inventory, which still carries the old CDN URLs.
    if (typeof record.img === 'string') {
        record.img = migrateMediaUrl(record.img) ?? record.img;
    }
    if (Array.isArray(record.images)) {
        record.images = migrateMediaUrls(record.images.filter((value): value is string => typeof value === 'string'));
    }
    return record;
}
