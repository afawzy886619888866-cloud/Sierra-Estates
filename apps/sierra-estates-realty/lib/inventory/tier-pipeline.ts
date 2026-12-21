/**
 * Supabase adapter for the 3-tier ingestion pipeline.
 *
 * The pipeline itself (`@sierra-estates/inventory-pipeline`) owns the rules —
 * tier precedence, composite dedupe, broker scoring. This module owns I/O:
 * how each tier's rows are read, how a new unit is written, and how a run is
 * recorded in `public.tier_ingest_runs`.
 *
 * Doctrine honoured here:
 *   * an automated ingest NEVER publishes. New rows land as `status='pending'`
 *     and `publish_status='REVIEW_REQUIRED'`; the 8-condition human gate is the
 *     only path to PUBLISHABLE.
 *   * nothing is invented: a field the source did not provide stays null.
 */

import { getSupabaseAdmin } from '@sierra-estates/db';
import type {
  ExistingRow,
  IngestionReport,
  PipelineUnit,
  StorePort,
  TierSource,
} from '@sierra-estates/inventory-pipeline';

const DEDUPE_COLUMNS =
  'id,compound,property_type,bedrooms,area_sqm,price,owner_phone,source_tier,status,publish_status';

/** Deterministic, collision-resistant code for a row the source had no code for. */
function syntheticCode(tier: string, unit: PipelineUnit): string {
  const seed = [
    unit.compound ?? '',
    unit.propertyType ?? unit.unitType ?? '',
    unit.bedrooms ?? '',
    unit.areaSqm ?? '',
    unit.price ?? '',
    unit.ownerPhone ?? unit.brokerPhone ?? '',
  ].join('|');
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const prefix = tier === 'owner' ? 'OWN' : tier === 'property_finder' ? 'PF' : 'BRK';
  return `SE-${prefix}-${Math.abs(hash).toString(36).toUpperCase().padStart(7, '0')}`;
}

function asNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

/** Build a Supabase StorePort over the service-role client. */
export function createSupabaseStorePort(): StorePort {
  return {
    /**
     * The dedupe index, read in pages rather than in one response.
     *
     * 2026-12-21: this was a single `select(...).limit(20000)`. At 31,288
     * listings the cap was already being hit, and a 20,000-row JSON response is
     * parsed into objects in one go inside a 128 MB isolate - the same shape
     * that kills the other heavy jobs. Reading 1,000 rows at a time keeps the
     * peak to one page; the index it builds is the same size either way, so the
     * dedupe behaviour does not change.
     *
     * Paged by primary key, not by offset: `range()` over an unordered table
     * can skip or repeat rows between pages, and a dedupe index that silently
     * misses rows would let duplicates through.
     */
    async loadExisting(): Promise<ExistingRow[]> {
      const db = getSupabaseAdmin();
      const pageSize = 1000;
      const rows: ExistingRow[] = [];
      let lastId: string | null = null;

      for (;;) {
        let query = db
          .from('listings')
          .select(DEDUPE_COLUMNS)
          .order('id', { ascending: true })
          .limit(pageSize);
        if (lastId) query = query.gt('id', lastId);

        const { data, error } = await query;
        if (error) throw new Error(`loadExisting failed: ${error.message}`);
        const page = (data ?? []) as Record<string, unknown>[];
        if (page.length === 0) break;

        for (const row of page) {
          rows.push({
            id: String(row.id),
            compound: (row.compound as string | null) ?? null,
            propertyType: (row.property_type as string | null) ?? null,
            bedrooms: (row.bedrooms as number | null) ?? null,
            areaSqm: (row.area_sqm as number | null) ?? null,
            price: (row.price as number | null) ?? null,
            ownerPhone: (row.owner_phone as string | null) ?? null,
            sourceTier: (row.source_tier as ExistingRow['sourceTier']) ?? 'legacy',
            status: (row.status as string | null) ?? null,
            publishStatus: (row.publish_status as string | null) ?? null,
          });
        }

        lastId = String(page[page.length - 1].id);
        if (page.length < pageSize) break;
      }

      return rows;
    },

    async insert(unit, tier): Promise<string> {
      const db = getSupabaseAdmin();
      const area = asNumber(unit.areaSqm);
      const price = asNumber(unit.price);
      const code = unit.externalId ? String(unit.externalId) : syntheticCode(tier, unit);
      const row = {
        code,
        title: unit.title ?? `${unit.propertyType ?? unit.unitType ?? 'Unit'} · ${unit.compound ?? 'Unknown'}`,
        compound: unit.compound ?? null,
        property_type: unit.propertyType ?? unit.unitType ?? null,
        bedrooms: asNumber(unit.bedrooms),
        bathrooms: asNumber(unit.bathrooms),
        area_sqm: area,
        price,
        price_per_sqm: area && price && area > 0 ? Math.round(price / area) : null,
        deal_type: unit.dealType ?? 'sale',
        price_currency: unit.priceCurrency ?? 'EGP',
        owner_name: unit.ownerName ?? null,
        owner_phone: unit.ownerPhone ?? null,
        broker_name: unit.brokerName ?? null,
        broker_phone: unit.brokerPhone ?? null,
        images: asStringArray(unit.images),
        description: unit.description ?? null,
        finishing_type: unit.finishingType ?? null,
        floor_number: asNumber(unit.floorNumber),
        // Automated ingest is never a publish.
        status: 'pending',
        publish_status: 'REVIEW_REQUIRED',
        listing_status: 'Pending Verification',
        source_tier: tier,
        source_channel: unit.sourceChannel ?? tier,
        sync_source: unit.syncSource ?? `tier-${tier}`,
        last_sync_at: new Date().toISOString(),
        raw_data: unit.raw ?? {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await db.from('listings').insert(row).select('id').single();
      if (error) throw new Error(`insert ${code} failed: ${error.message}`);
      return String(data?.id);
    },

    async update(id, patch): Promise<void> {
      const db = getSupabaseAdmin();
      const { error } = await db.from('listings').update(patch).eq('id', id);
      if (error) throw new Error(`update ${id} failed: ${error.message}`);
    },

    async startRun(mode, trigger): Promise<string> {
      const db = getSupabaseAdmin();
      const { data, error } = await db
        .from('tier_ingest_runs')
        .insert({ mode, trigger, status: 'running', started_at: new Date().toISOString() })
        .select('id')
        .single();
      if (error) throw new Error(`startRun failed: ${error.message}`);
      return String(data?.id);
    },

    async finishRun(runId, report): Promise<void> {
      const db = getSupabaseAdmin();
      const t = report.tiers;
      const { error } = await db
        .from('tier_ingest_runs')
        .update({
          status: report.warnings.length ? 'partial' : 'completed',
          finished_at: new Date().toISOString(),
          owner_fetched: t.owner.fetched,
          owner_upserted: t.owner.written,
          owner_merged: t.owner.merged,
          owner_skipped: t.owner.skippedDuplicate + t.owner.skippedLowerTier,
          pf_fetched: t.property_finder.fetched,
          pf_inserted: t.property_finder.written,
          pf_skipped_owner: t.property_finder.skippedLowerTier,
          pf_skipped_dupe: t.property_finder.skippedDuplicate,
          pf_errors: t.property_finder.errors,
          broker_fetched: t.broker.fetched,
          broker_selected: t.broker.written + t.broker.merged,
          broker_inserted: t.broker.written,
          broker_skipped: t.broker.skippedDuplicate + t.broker.skippedLowerTier + t.broker.rejectedByCap,
          broker_errors: t.broker.errors,
          warnings: report.warnings,
          report: report as unknown as Record<string, unknown>,
        })
        .eq('id', runId);
      if (error) throw new Error(`finishRun failed: ${error.message}`);
    },
  };
}

/**
 * Tier 1 — direct-owner units.
 *
 * Source of truth is `owner_listing_intakes`: one durable record per owner
 * submission, with the parsed fields in `extracted` and, once staff verify it,
 * a link to the canonical `listings` row. Reading the intake table (rather than
 * the listings table) is what makes an owner unit ingestible BEFORE a human
 * promotes it, which is the whole point of putting owners first.
 */
export function createOwnerSource(): TierSource {
  return {
    name: 'owners',
    async fetch(): Promise<PipelineUnit[]> {
      const db = getSupabaseAdmin();
      const { data, error } = await db
        .from('owner_listing_intakes')
        .select('id,intake_code,state,extracted,sender_phone,source,unit_id,media_urls')
        .in('state', ['HUMAN_VERIFIED', 'PUBLISHABLE', 'PUBLISHED'])
        .order('created_at', { ascending: false })
        .limit(2000);
      if (error) throw new Error(`owner intake read failed: ${error.message}`);

      return ((data ?? []) as Record<string, unknown>[]).map((row) => {
        const extracted = (row.extracted ?? {}) as Record<string, unknown>;
        const phone = (extracted.owner_phone ??
          extracted.phone ??
          row.sender_phone ??
          null) as string | null;
        return {
          externalId: row.unit_id ? String(row.unit_id) : `intake-${row.intake_code}`,
          compound: (extracted.compound ?? null) as string | null,
          propertyType: (extracted.unit_type ?? extracted.property_type ?? null) as string | null,
          bedrooms: extracted.bedrooms as number | null,
          bathrooms: extracted.bathrooms as number | null,
          areaSqm: extracted.area_m2 as number | null,
          price: extracted.price_egp as number | null,
          dealType: (extracted.deal_type as 'sale' | 'rent') ?? null,
          ownerName: (extracted.owner_name ?? null) as string | null,
          ownerPhone: phone,
          title: (extracted.title ?? null) as string | null,
          description: (extracted.description ?? null) as string | null,
          images: Array.isArray(row.media_urls) ? row.media_urls : [],
          sourceChannel: 'owner_workflow',
          syncSource: 'tier-owner',
          raw: { intake_id: row.id, intake_code: row.intake_code, source: row.source },
        };
      });
    },
  };
}

/**
 * Tier 2 — Property Finder, newest ad first.
 *
 * `sort=-updatedAt` is a server-side sort, so "newest first" is true of the
 * page we fetch and not only of the rows we happen to keep. The client-side
 * `sortNewestFirst` in the orchestrator is a second guard, not the primary
 * mechanism.
 */
export function createPropertyFinderSource(): TierSource {
  return {
    name: 'property_finder',
    async fetch(): Promise<PipelineUnit[]> {
      const { pfClient } = await import('@/lib/property-finder-client');
      const result = await pfClient.searchListings({ perPage: '100', sort: '-updatedAt' });
      return (result.data ?? []).map((listing) => ({
        externalId: String(listing.id),
        compound: listing.location?.name ?? null,
        propertyType: listing.type ?? null,
        bedrooms:
          listing.bedrooms === 'studio'
            ? 0
            : Number.parseInt(String(listing.bedrooms ?? '0'), 10) || null,
        bathrooms:
          listing.bathrooms && listing.bathrooms !== 'none'
            ? Number.parseInt(String(listing.bathrooms), 10) || null
            : null,
        areaSqm: listing.size ?? null,
        price:
          listing.price?.amounts?.sale ??
          listing.price?.amounts?.yearly ??
          listing.price?.amounts?.monthly ??
          null,
        dealType: listing.offeringType === 'rent' ? 'rent' : 'sale',
        title: listing.title?.en ?? listing.title?.ar ?? null,
        description: listing.description?.en ?? listing.description?.ar ?? null,
        images: (listing.media?.images ?? []).map((image) => image.original.url),
        publishedAt: listing.updatedAt ?? listing.createdAt ?? null,
        sourceChannel: 'property_finder',
        syncSource: 'tier-property_finder',
        raw: { pf_reference: listing.reference ?? null, pf_id: listing.id },
      }));
    },
  };
}

/**
 * Tier 3 — the broker pool.
 *
 * Brokers are already harvested into `public.listings` by workflow 20
 * (`whatsapp-30d-harvest`). The tier does not re-import them; it scores that
 * pool against the compound AVM and tags the best 50. Rows below the cap keep
 * their existing tier, so a weak broker ad never outranks an owner unit.
 */
export function createBrokerSource(): TierSource {
  return {
    name: 'brokers',
    async fetch(): Promise<PipelineUnit[]> {
      const db = getSupabaseAdmin();
      const { data, error } = await db
        .from('listings')
        .select(
          'id,code,compound,property_type,bedrooms,bathrooms,area_sqm,price,owner_phone,broker_phone,owner_name,broker_name,title,description,images,finishing_type,floor_number,source_channel,created_at,updated_at,raw_data',
        )
        .or(
          "source_channel.eq.whatsapp_broker,source_channel.eq.broker,owner_type.eq.Broker,sync_source.eq.whatsapp-30d-harvest",
        )
        .neq('source_tier', 'owner')
        .neq('source_tier', 'property_finder')
        .order('updated_at', { ascending: false })
        .limit(5000);
      if (error) throw new Error(`broker pool read failed: ${error.message}`);

      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        externalId: String(row.id),
        compound: (row.compound as string | null) ?? null,
        propertyType: (row.property_type as string | null) ?? null,
        bedrooms: (row.bedrooms as number | null) ?? null,
        bathrooms: (row.bathrooms as number | null) ?? null,
        areaSqm: (row.area_sqm as number | null) ?? null,
        price: (row.price as number | null) ?? null,
        ownerName: (row.owner_name as string | null) ?? null,
        ownerPhone: (row.owner_phone as string | null) ?? (row.broker_phone as string | null) ?? null,
        brokerName: (row.broker_name as string | null) ?? null,
        brokerPhone: (row.broker_phone as string | null) ?? null,
        title: (row.title as string | null) ?? null,
        description: (row.description as string | null) ?? null,
        images: Array.isArray(row.images) ? (row.images as string[]) : [],
        finishingType: (row.finishing_type as string | null) ?? null,
        floorNumber: (row.floor_number as number | null) ?? null,
        publishedAt: (row.created_at as string | null) ?? null,
        updatedAt: (row.updated_at as string | null) ?? null,
        sourceChannel: (row.source_channel as string | null) ?? 'whatsapp_broker',
        syncSource: 'tier-broker_top_50',
        raw: (row.raw_data as Record<string, unknown>) ?? {},
      }));
    },
  };
}

/** Compound → EGP/m² benchmarks from the AVM column the sheets sync maintains. */
export async function loadAvmBenchmarks(): Promise<Record<string, number>> {
  const db = getSupabaseAdmin();
  const { data, error } = await db
    .from('listings')
    .select('compound,ai_fair_price,area_sqm')
    .not('ai_fair_price', 'is', null)
    .gt('ai_fair_price', 0)
    .gt('area_sqm', 0)
    .limit(5000);
  if (error || !data) return {};

  const totals = new Map<string, { sum: number; count: number }>();
  for (const row of data) {
    const compound = String(row.compound ?? '').trim().toLowerCase();
    if (!compound) continue;
    const perSqm = Number(row.ai_fair_price) / Number(row.area_sqm);
    if (!Number.isFinite(perSqm) || perSqm <= 0) continue;
    const entry = totals.get(compound) ?? { sum: 0, count: 0 };
    entry.sum += perSqm;
    entry.count += 1;
    totals.set(compound, entry);
  }

  const out: Record<string, number> = {};
  for (const [compound, { sum, count }] of totals) {
    out[compound] = Math.round(sum / count);
  }
  return out;
}
