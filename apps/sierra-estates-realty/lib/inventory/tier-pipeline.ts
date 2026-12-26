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
import { peekSubrequestTotal } from '@/lib/server/subrequest-count';
import { listKnownEgyptPfLocations } from '@/lib/property-finder/egypt-locations';
import {
  BROKER_TOP_N,
  type SourceTier,
  rankBrokerCandidates,
  type AvmBenchmarks,
  type BrokerCandidate,
  type ExistingRow,
  type IngestionReport,
  type PipelineUnit,
  type RankedBroker,
  type StorePort,
  type TierSource,
} from '@sierra-estates/inventory-pipeline';

const DEDUPE_COLUMNS =
  'id,code,compound,property_type,bedrooms,area_sqm,price,owner_phone,source_tier,status,publish_status';

/** One row of the dedupe index, from either read path. */
function toExistingRow(row: Record<string, unknown>): ExistingRow {
  return {
    id: String(row.id),
    code: (row.code as string | null) ?? null,
    compound: (row.compound as string | null) ?? null,
    propertyType: (row.property_type as string | null) ?? null,
    bedrooms: (row.bedrooms as number | null) ?? null,
    areaSqm: (row.area_sqm as number | null) ?? null,
    price: (row.price as number | null) ?? null,
    ownerPhone: (row.owner_phone as string | null) ?? null,
    sourceTier: (row.source_tier as ExistingRow['sourceTier']) ?? 'legacy',
    status: (row.status as string | null) ?? null,
    publishStatus: (row.publish_status as string | null) ?? null,
    // Migration 096. Absent on an older index: left undefined on purpose, so
    // the pipeline skips the comparison instead of reading a missing value as
    // "nothing changed".
    imageCount: row.image_count == null ? undefined : Number(row.image_count),
    firstImageUrl: row.first_image_url == null ? undefined : String(row.first_image_url),
    titleHash: row.title_hash == null ? undefined : String(row.title_hash),
    descriptionHash: row.description_hash == null ? undefined : String(row.description_hash),
  };
}

/** PostgREST's way of saying the function is not deployed yet. */
function isMissingFunction(error: { code?: string; message?: string }): boolean {
  const code = String(error.code ?? '');
  const message = String(error.message ?? '');
  return (
    code === 'PGRST202' ||
    /could not find the function/i.test(message) ||
    /function .* does not exist/i.test(message)
  );
}

/**
 * The paged read: the fallback for a deploy that lands before migration 086.
 *
 * Paged by primary key, not by offset: `range()` over an unordered table can
 * skip or repeat rows between pages, and a dedupe index that silently misses
 * rows would let duplicates through - a worse bug than the one being fixed.
 */
async function loadExistingPaged(db: ReturnType<typeof getSupabaseAdmin>): Promise<ExistingRow[]> {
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

    for (const row of page) rows.push(toExistingRow(row));

    lastId = String(page[page.length - 1].id);
    if (page.length < pageSize) break;
  }

  return rows;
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

/** One unit as a `listings` row. Shared by the single and batched writes. */
function unitToRow(unit: PipelineUnit, tier: SourceTier): Record<string, unknown> {
  const area = asNumber(unit.areaSqm);
  const price = asNumber(unit.price);
  // The CODE is the database's to mint. Migration 031 installs
  // `trg_listings_assign_code`: a NULL code becomes SE-{RNT|SL}-{AREA}-{SERIAL}
  // from a sequence, atomically, and is immutable afterwards. A code hashed in
  // JavaScript was a second identity that collided and could never be trusted;
  // it is gone. A source's own reference is provenance, not an identity, and it
  // is written on `raw_data.source_code` below.
  const sourceCode = unit.externalId ? String(unit.externalId) : null;
  return {
    ...(sourceCode ? { code: sourceCode } : {}),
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
    raw_data: {
      ...(unit.raw ?? {}),
      ...(sourceCode ? { source_code: sourceCode } : {}),
    },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

/** Rows per call when the dedupe index is paged through its function. */
const DEDUPE_PAGE_SIZE = 5000;
/** A ceiling on the loop, so a page that never advances fails instead of spinning. */
const DEDUPE_MAX_PAGES = 40;

/**
 * Read the whole dedupe index through `rpc_listing_dedupe_index_page`.
 *
 * Returns null when the function is not deployed, which is the caller's signal
 * to fall back to the PostgREST paged read.
 *
 * Keyset pagination on `id`: an OFFSET over an unordered table skips or repeats
 * rows, and an index that misses a row manufactures the duplicate it exists to
 * prevent. A page that does not advance is an error, not a retry.
 */
async function loadExistingByRpcPages(
  db: ReturnType<typeof getSupabaseAdmin>,
): Promise<ExistingRow[] | null> {
  const out: ExistingRow[] = [];
  let after = '';

  for (let page = 0; page < DEDUPE_MAX_PAGES; page++) {
    const { data, error } = await db.rpc('rpc_listing_dedupe_index_page', {
      after_id: after,
      page_size: DEDUPE_PAGE_SIZE,
    });
    if (error) {
      if (isMissingFunction(error)) return null;
      throw new Error(`loadExisting page failed: ${error.message}`);
    }

    const rows = (data ?? []) as Record<string, unknown>[];
    for (const row of rows) out.push(toExistingRow(row));

    // An empty page is the only honest end-of-table signal. A page shorter than
    // requested is not: a server that caps responses returns short pages in the
    // middle of the table, and stopping there is exactly the truncation this
    // loop exists to prevent.
    if (rows.length === 0) return out;

    const last = String(rows[rows.length - 1].id);
    if (last === after) {
      throw new Error(`loadExisting page did not advance past id ${after}`);
    }
    after = last;
  }

  throw new Error(
    `loadExisting read ${DEDUPE_MAX_PAGES} pages of ${DEDUPE_PAGE_SIZE} and did not reach the end of the table`,
  );
}

/**
 * A Worker invocation gets ~50 subrequests. A run that spends all of them on
 * writes cannot close its own ledger row, and a run that cannot record itself is
 * indistinguishable from a run that never happened — which is exactly what
 * ingest-tiers did at 13:28 on 2026-12-22: 95 subrequests, `finishRun failed:
 * Too many subrequests`, the work done and the ledger empty.
 *
 * So the store keeps a budget and refuses to spend the reserve. When the budget
 * runs out the pipeline is told, stops writing, and the run closes its row with
 * what it has. The number is deliberately conservative: the ceiling is not
 * documented per plan and being wrong by a few costs a partial run, not a
 * missing one.
 */
const SUBREQUEST_CEILING = Number(process.env.INGEST_SUBREQUEST_CEILING ?? 46);
/** Held back so the ledger row can always be written. */
const LEDGER_RESERVE = 6;

export class IngestBudgetExhausted extends Error {
  constructor(spent: number) {
    super(`write budget exhausted after ${spent} subrequest(s); the rest of the run was not written and the ledger row is next`);
    this.name = 'IngestBudgetExhausted';
  }
}

/** Build a Supabase StorePort over the service-role client. */
export function createSupabaseStorePort(): StorePort {
  // The ceiling is per INVOCATION, and the store is not the only thing spending
  // it: the dispatcher, the killed-run sweep, the ledger open, the dedupe-index
  // paging and the source fetches all draw from the same ~50. On 2026-12-22 at
  // 17:05Z a store-only budget of 40 still died at finishRun, because 26
  // subrequests had already gone before the first row was written. So the cap
  // starts from what the counter says the invocation has already spent.
  const alreadySpent = peekSubrequestTotal();
  const budget = Math.max(SUBREQUEST_CEILING - LEDGER_RESERVE - alreadySpent, 4);
  let spent = 0;
  const spend = (n = 1) => {
    spent += n;
    if (spent > budget) throw new IngestBudgetExhausted(spent + alreadySpent);
  };
  // Things the store found that the pipeline must not swallow. The route drains
  // these into the run report, so a degraded read is a sentence in the report
  // rather than a silence.
  const portWarnings: string[] = [];

  return {
    takeWarnings(): string[] {
      return portWarnings.splice(0, portWarnings.length);
    },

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
      spend();
      const db = getSupabaseAdmin();

      // Paged inside the function (migration 093). One call to
      // `rpc_listing_dedupe_index` returns 31,311 rows in SQL but PostgREST
      // caps the response at the project's max-rows setting and truncates it
      // without saying so: on 2026-12-21 the worker was deduping against a
      // fraction of the table, treated codes that already existed as new, and
      // 38 duplicate rows reached live inventory in one day.
      //
      // Reading the table through PostgREST instead costs 32 subrequests at
      // 1,000 rows a page, against a Worker ceiling of 50, and the next run
      // died at `finishRun` for it. So the paging happens in the function,
      // where a page is 5,000 rows and the whole index is 7 calls. The count
      // below is the proof that nothing was left behind: a capped response
      // cannot pass for the whole table any more.
      const rows = await loadExistingByRpcPages(db);
      if (rows) {
        const { count } = await db
          .from('listings')
          .select('id', { count: 'exact', head: true });
        if (typeof count === 'number' && count > rows.length) {
          portWarnings.push(
            `dedupe index truncated: rpc_listing_dedupe_index_page returned ${rows.length} of ${count} listing(s) — read the table in pages instead`,
          );
          return loadExistingPaged(db);
        }
        return rows;
      }

      portWarnings.push('dedupe index RPC is not deployed — fell back to the paged read');
      return loadExistingPaged(db);
    },

    async insert(unit, tier): Promise<string> {
      const db = getSupabaseAdmin();
      const row = unitToRow(unit, tier);
      const { data, error } = await db.from('listings').insert(row).select('id').single();
      if (error) {
        // A code that already exists is not an insert failure: it is a row this
        // pipeline has written before. Returning its id keeps the caller's
        // patches addressed to a row that exists, instead of a provisional id
        // that never will - which is how 42 merges applied to nothing on
        // 2026-12-21.
        if (/duplicate key value violates unique constraint "(uq_listings_code|uq_listings_code_full)"/.test(error.message)) {
          const { data: existing } = await db
            .from('listings')
            .select('id')
            .eq('code', row.code)
            .maybeSingle();
          if (existing?.id) {
            portWarnings.push(`insert ${row.code} already existed — resolved to the existing row`);
            return String(existing.id);
          }
        }
        throw new Error(`insert ${row.code} failed: ${error.message}`);
      }
      return String(data?.id);
    },

    /**
     * Write a tier's new rows in one call (2026-12-21).
     *
     * Measured on ingest-tiers: 51 of the invocation's 63 subrequests were row
     * writes, against a ceiling of 50. One call per batch is the whole fix, and
     * it is the shape client-matches has run on since 18 December.
     *
     * Ids come back matched by `code`, which every row carries and which is
     * what the pipeline keys the row on - PostgREST does not promise that
     * `insert(...).select()` returns rows in the order they were sent, and a
     * mis-ordered id would attach the wrong id to the wrong index row.
     */
    async insertMany(units, tier): Promise<string[]> {
      spend();
      if (units.length === 0) return [];
      const db = getSupabaseAdmin();
      const rows = units.map((unit) => unitToRow(unit, tier));

      // Upsert-and-ignore rather than insert: a code that already exists is not
      // an error, it is a row this pipeline has written before. A plain insert
      // failed the whole batch on one collision (2026-12-21), and the ids the
      // caller then needed never existed - which is how 42 merges ended up
      // addressed to phantom ids and the run wrote nothing at all.
      const { data, error } = await db
        .from('listings')
        .upsert(rows, { onConflict: 'code', ignoreDuplicates: true })
        .select('id,code');
      if (error) throw new Error(`insertMany failed for ${rows.length} row(s): ${error.message}`);

      const byCode = new Map<string, string>();
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        byCode.set(String(row.code), String(row.id));
      }

      // The rows the upsert skipped already existed; their ids are what the
      // caller needs, so read them back rather than returning blanks.
      const missing = rows.map((row) => String(row.code)).filter((code) => !byCode.has(code));
      if (missing.length > 0) {
        const { data: existing, error: readError } = await db
          .from('listings')
          .select('id,code')
          .in('code', missing);
        if (readError) throw new Error(`insertMany could not resolve ${missing.length} existing code(s): ${readError.message}`);
        for (const row of (existing ?? []) as Record<string, unknown>[]) {
          byCode.set(String(row.code), String(row.id));
        }
      }

      return rows.map((row) => byCode.get(String(row.code)) ?? '');
    },

    async update(id, patch): Promise<void> {
      spend();
      const db = getSupabaseAdmin();
      // `.select('id')` so the row count is visible: PostgREST reports a
      // zero-row update as a success, and a patch to an id that does not exist
      // is exactly how writes went missing without an error on 2026-12-21.
      const { data, error } = await db.from('listings').update(patch).eq('id', id).select('id');
      if (error) throw new Error(`update ${id} failed: ${error.message}`);
      if (!data || data.length === 0) throw new Error(`update ${id} matched no row`);
    },

    /**
     * Apply many patches in one call (2026-12-21).
     *
     * After inserts were batched, 36 of a run's 48 subrequests were updates:
     * the broker tier merges up to 50 existing rows a run and PostgREST cannot
     * send different values for different rows in one update. The RPC in
     * migration 090 does it in one statement, and a field absent from a patch
     * is left untouched - the same contract the per-row update had.
     */
    async updateMany(patches): Promise<number> {
      spend();
      if (patches.length === 0) return 0;
      const db = getSupabaseAdmin();
      const { data, error } = await db.rpc('rpc_apply_listing_patches', { p_patches: patches });
      if (error) throw new Error(`updateMany failed for ${patches.length} row(s): ${error.message}`);
      const applied = Number(data ?? 0);
      // A patch addressed to an id that does not exist updates nothing and
      // reports success - which is how 42 merges into provisional row ids went
      // unnoticed on 2026-12-21. Say so instead of returning a number nobody
      // compares.
      if (applied < patches.length) {
        throw new Error(
          `updateMany applied ${applied} of ${patches.length} patch(es) - the rest address rows that do not exist`,
        );
      }
      return applied;
    },

    /**
     * Append one line to the run's own row while it is still going.
     *
     * A killed run never reaches `finishRun`, and on 2026-12-22 that meant the
     * 13:27 run's row said nothing except the dispatcher's guess about how it
     * died. One RPC per phase is one subrequest, and the trail it leaves is the
     * difference between "it died somewhere" and "it died after brokers, 1,453
     * pool rows scored".
     */
    async progress(runId: string, label: string, detail?: Record<string, unknown>): Promise<void> {
      const db = getSupabaseAdmin();
      const line =
        detail && Object.keys(detail).length > 0
          ? `${new Date().toISOString()} ${label} :: ${JSON.stringify(detail)}`
          : `${new Date().toISOString()} ${label}`;
      const { error } = await db.rpc('rpc_append_ingest_progress', { p_run_id: runId, p_line: line });
      if (error) throw new Error(`progress append failed: ${error.message}`);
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
          status: report.failed ? 'failed' : report.warnings.length ? 'partial' : 'completed',
          finished_at: new Date().toISOString(),
          owner_fetched: t.owner.fetched,
          owner_upserted: t.owner.written,
          owner_merged: t.owner.merged,
          owner_skipped: t.owner.skippedLowerTier,
          pf_fetched: t.property_finder.fetched,
          pf_inserted: t.property_finder.written,
          pf_skipped_owner: t.property_finder.skippedLowerTier,
          // Duplicates are refreshed in place, never skipped (RULES.md R39), so this
          // column is always zero; it is written because the row shape is.
          pf_skipped_dupe: 0,
          pf_errors: t.property_finder.errors,
          broker_fetched: t.broker.fetched,
          // A selected broker row is written, refreshed or recognised as
          // unchanged. All three mean the tier selected it; leaving the
          // unchanged ones out would make a run that ranked 50 rows look like
          // it ranked none.
          broker_selected: t.broker.written + t.broker.merged + t.broker.skippedDuplicate,
          broker_inserted: t.broker.written,
          broker_skipped: t.broker.skippedLowerTier + t.broker.rejectedByCap,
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
 * The location a Property Finder ad names, as a compound.
 *
 * `location.name` is the compound when the ad sits in one, but the v1 payload
 * carries a `location` object for every ad and only sometimes a name: on
 * 2026-12-22 every one of the 1,100 PF rows the tier read in 40 hours had
 * `location.name` empty, so `compound` was null, the dedupe fingerprint could
 * not be built, and all 1,100 were dropped at the gate in `ingestTier` —
 * invisibly, because that gate incremented no counter.
 *
 * `path` is the same location as a hierarchy, and its last segment is the most
 * specific name the ad has. The Atlas catalog in
 * `lib/property-finder/egypt-locations.ts` (extracted from 311 live listings)
 * maps a compound label to a PF location id, so read backwards it names an id.
 *
 * `null` when none of the three resolves: an ad with no location at all cannot
 * be deduped against anything, and the run reports how many it dropped.
 */
export function resolvePfCompound(location: PFLocationLike | undefined | null): {
  compound: string | null;
  source: 'name' | 'path' | 'atlas' | null;
} {
  const name = typeof location?.name === 'string' ? location.name.trim() : '';
  if (name) return { compound: name, source: 'name' };

  const segment =
    typeof location?.path === 'string'
      ? (location.path
          .split('/')
          .map((part) => part.trim())
          .filter(Boolean)
          .pop() ?? '')
      : '';
  if (segment) return { compound: segment, source: 'path' };

  const atlas = pfLocationLabel(location?.id);
  if (atlas) return { compound: atlas, source: 'atlas' };

  return { compound: null, source: null };
}

interface PFLocationLike {
  id?: number;
  name?: string;
  path?: string;
}

/** id → compound label, built once from the static Atlas catalog. */
let pfLocationNameById: Map<number, string> | null = null;

function pfLocationLabel(id: number | undefined): string | null {
  if (typeof id !== 'number' || !Number.isFinite(id)) return null;
  if (!pfLocationNameById) {
    pfLocationNameById = new Map();
    for (const { key, locationId } of listKnownEgyptPfLocations()) {
      // The catalog is ordered longest-first per compound with the English
      // label first, so the first label seen for an id is the one kept.
      if (!pfLocationNameById.has(locationId)) pfLocationNameById.set(locationId, key);
    }
  }
  return pfLocationNameById.get(id) ?? null;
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
      return (result.data ?? []).map((listing) => {
        const location = resolvePfCompound(listing.location);
        return {
          externalId: String(listing.id),
          compound: location.compound,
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
          raw: {
            pf_reference: listing.reference ?? null,
            pf_id: listing.id,
            // Which field named the location, so the next run's report says
            // whether `name`, `path` or the Atlas catalog is doing the work —
            // and a run that still resolves nothing says so.
            pf_location_source: location.source,
            pf_location_id: listing.location?.id ?? null,
          },
        };
      });
    },
  };
}

/**
 * Columns the broker pool is scored on.
 *
 * Exactly what `scoreBrokerCandidate` reads, and nothing else. `description`
 * and `raw_data` are the bulk of a listing row and neither is scored, so they
 * are not read for the ~1,500 rows that only exist to be ranked out.
 */
const BROKER_SCORE_COLUMNS =
  'id,compound,property_type,bedrooms,area_sqm,price,owner_phone,broker_phone,images,floor_number,finishing_type,title';

/** Columns the survivors need to become a `PipelineUnit`. */
const BROKER_UNIT_COLUMNS =
  'id,compound,property_type,bedrooms,bathrooms,area_sqm,price,owner_name,owner_phone,broker_name,broker_phone,title,description,images,finishing_type,floor_number,source_channel,created_at,updated_at,raw_data';

/** Rows per read while scoring the broker pool. */
const BROKER_PAGE_SIZE = 500;

/**
 * How many survivors the source hands over for a top-N run.
 *
 * The pipeline caps at N again, so a few extra rows cost nothing and cover the
 * one gap between the two reads: a row deleted between the scoring pass and the
 * hydration would otherwise shrink the run below its own cap.
 */
const BROKER_HYDRATE_MARGIN = 10;

export interface BrokerPoolStats {
  /** Rows the pool read held, across every page. */
  considered: number;
  /** Rows scored and kept for hydration. */
  selected: number;
  /** Hydrated rows handed to the pipeline. */
  hydrated: number;
  pages: number;
  cap: number;
}

function brokerRowToCandidate(row: Record<string, unknown>): BrokerCandidate {
  return {
    externalId: String(row.id),
    compound: (row.compound as string | null) ?? null,
    propertyType: (row.property_type as string | null) ?? null,
    bedrooms: (row.bedrooms as number | null) ?? null,
    areaSqm: (row.area_sqm as number | null) ?? null,
    price: (row.price as number | null) ?? null,
    ownerPhone: (row.owner_phone as string | null) ?? (row.broker_phone as string | null) ?? null,
    images: Array.isArray(row.images) ? (row.images as string[]) : [],
    finishingType: (row.finishing_type as string | null) ?? null,
    floorNumber: (row.floor_number as number | null) ?? null,
    title: (row.title as string | null) ?? null,
  };
}

/**
 * Tier 3 — the broker pool.
 *
 * Brokers are already harvested into `public.listings` by workflow 20
 * (`whatsapp-30d-harvest`). The tier does not re-import them; it scores that
 * pool against the compound AVM and tags the best 50. Rows below the cap keep
 * their existing tier, so a weak broker ad never outranks an owner unit.
 *
 * 2026-12-21: the pool is read, scored and capped in pages, and only the
 * survivors are hydrated. This used to be one `select(...).limit(5000)` that
 * pulled `description`, `images` and `raw_data` for every broker row in the
 * pool - 1,476 rows / ~1 MB today - then threw all but 50 away inside the
 * pipeline. That is the same mistake the dedupe index had: the volume is
 * small, but it is materialised in one response inside the isolate, and the
 * work the pipeline then does (1,476 score objects, 1,426 skipped-row records)
 * is proportional to the pool rather than to the 50 rows that matter.
 *
 * The selection is unchanged: the ranking is `rankBrokerCandidates`, the same
 * function the pipeline's `selectTopBrokerUnits` uses, applied page by page to
 * a running best-N. A test asserts the paged read selects the same 50 rows as
 * a single-shot read over the whole pool.
 *
 * Ordered and paged by primary key, like `loadExisting()`: the old read was
 * ordered by `updated_at` but the pool never reached its 5,000 cap, so the
 * order never decided which rows were seen. A page by key cannot skip a row.
 */
/**
 * The identity a broker-pool row is written back under.
 *
 * The broker pool IS `listings`: every row it offers is already a listing, so
 * its identity is that row's own `code`, never its `id`. Handing the pipeline
 * the row's `id` minted a NEW row whose code was the id of the row it was built
 * from — so each run inserted the same advert again under a fresh code and the
 * next run chained off that. Measured on 2026-12-22: 84 of the 141 rows added
 * in one day had a `code` that was another row's `id`, all of them
 * `whatsapp_broker`, one New Cairo 800 m advert held eight times.
 *
 * A row with no code returns `undefined`, which leaves `code` NULL on the way
 * in: the database's own sequence trigger mints it (migration 031), and the
 * upsert on `code` skips the row the second time.
 */
export function brokerIdentity(row: Record<string, unknown>): string | undefined {
  const code = row.code;
  return typeof code === 'string' && code.trim() ? code : undefined;
}

export function createBrokerSource(
  benchmarks?: AvmBenchmarks,
  topN: number = BROKER_TOP_N,
): TierSource & { lastStats(): BrokerPoolStats | null } {
  let stats: BrokerPoolStats | null = null;

  return {
    name: 'brokers',
    lastStats: () => stats,
    async fetch(): Promise<PipelineUnit[]> {
      const db = getSupabaseAdmin();
      const avm = benchmarks ?? (await loadAvmBenchmarks());
      const cap = Math.max(1, topN);
      const keep = cap + BROKER_HYDRATE_MARGIN;

      let best: RankedBroker[] = [];
      let considered = 0;
      let pages = 0;
      let lastId: string | null = null;

      for (;;) {
        let query = db
          .from('listings')
          .select(BROKER_SCORE_COLUMNS)
          .or(
            'source_channel.eq.whatsapp_broker,source_channel.eq.broker,owner_type.eq.Broker,sync_source.eq.whatsapp-30d-harvest',
          )
          .neq('source_tier', 'owner')
          .neq('source_tier', 'property_finder')
          .order('id', { ascending: true })
          .limit(BROKER_PAGE_SIZE);
        if (lastId) query = query.gt('id', lastId);

        const { data, error } = await query;
        if (error) throw new Error(`broker pool read failed: ${error.message}`);

        const page = (data ?? []) as Record<string, unknown>[];
        if (page.length === 0) break;

        pages++;
        considered += page.length;
        best = rankBrokerCandidates(
          [...best.map((entry) => entry.candidate), ...page.map(brokerRowToCandidate)],
          avm,
        ).slice(0, keep);

        lastId = String(page[page.length - 1].id);
        if (page.length < BROKER_PAGE_SIZE) break;
      }

      if (best.length === 0) {
        stats = { considered, selected: 0, hydrated: 0, pages, cap };
        return [];
      }

      // Hydrate only the survivors: one read for `keep` rows, not for the pool.
      const ids = best.map((entry) => String(entry.candidate.externalId));
      const { data: hydrated, error: hydrateError } = await db
        .from('listings')
        .select(BROKER_UNIT_COLUMNS)
        .in('id', ids);
      if (hydrateError) throw new Error(`broker pool hydrate failed: ${hydrateError.message}`);

      const byId = new Map<string, Record<string, unknown>>();
      for (const row of (hydrated ?? []) as Record<string, unknown>[]) byId.set(String(row.id), row);

      const units: PipelineUnit[] = [];
      for (const entry of best) {
        const row = byId.get(String(entry.candidate.externalId));
        if (!row) continue;
        units.push({
          externalId: brokerIdentity(row),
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
        });
      }

      stats = { considered, selected: best.length, hydrated: units.length, pages, cap };
      return units;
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
