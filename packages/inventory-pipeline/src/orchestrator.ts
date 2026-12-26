/**
 * Three-tier ingestion orchestrator.
 *
 * Order is the contract:
 *   1. owners      — highest priority, always written first, and allowed to
 *                    override/enrich a matching lower-tier row.
 *   2. Property Finder — newest ad first, skipping anything tier 1 already
 *                    captured.
 *   3. brokers     — scored, capped at 50, deduped against tiers 1 and 2.
 *
 * The orchestrator owns no I/O. Everything comes in through `PipelineDeps`,
 * which is what makes a dry run, a live run and a unit test the same code path
 * with different adapters.
 */

import {
  bucketsFor,
  dedupeBucketKey,
  isDuplicate,
  isFingerprintable,
  contentHash,
  normalizedCompound,
  normalizedPhone,
  normalizedType,
  type DedupeFields,
} from './dedupe';
import {
  normalizeDealType,
  normalizePhone,
  parseArea,
  parseBedrooms,
  parsePrice,
} from './normalize';
import { scoreBrokerCandidate, selectTopBrokerUnits, BROKER_TOP_N, type AvmBenchmarks } from './scoring';
import { canOverride, mergeByTier, tierRankOf, type SourceTier } from './tiers';

/** One normalized unit, independent of which tier it arrived through. */
export interface PipelineUnit {
  /** Stable id from the source system (PF listing id, broker row id…). */
  externalId?: string;
  compound?: string | null;
  propertyType?: string | null;
  unitType?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  areaSqm?: number | null;
  price?: number | null;
  priceCurrency?: string | null;
  dealType?: 'sale' | 'rent' | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  brokerName?: string | null;
  brokerPhone?: string | null;
  title?: string | null;
  description?: string | null;
  images?: string[] | null;
  publishedAt?: string | null;
  updatedAt?: string | null;
  finishingType?: string | null;
  floorNumber?: number | null;
  sourceChannel?: string | null;
  syncSource?: string | null;
  raw?: Record<string, unknown>;
  /**
   * The broker tier's ranking weight for this unit (0-10), when it has one.
   *
   * It is a property of the row, not of the write: an existing row is patched
   * with it, never duplicated to carry it.
   */
  score?: number | null;
}

/** An inventory row as the store returns it for dedupe. */
export interface ExistingRow extends DedupeFields {
  id: string;
  /**
   * The row's business code, when the store can supply it.
   *
   * The broker tier re-reads the same source rows every run, so the code is the
   * identity that makes a re-read a refresh rather than a second listing. It
   * used to hand each unit the source row's `id` as its code, which never
   * matched and never collided: the row was inserted again under a new code
   * every run (84 of the 141 rows added on 2026-12-22 were that chain), and
   * before that died on the unique code index - 8 per run on 2026-12-21 while
   * the run still answered 200.
   */
  code?: string | null;
  sourceTier: SourceTier;
  status?: string | null;
  publishStatus?: string | null;
  title?: string | null;
  images?: string[] | null;
  updatedAt?: string | null;
  /**
   * What the stored row looks like, when the index carries it (migration 096).
   *
   * `undefined` means the index did not supply the field - the migration is not
   * applied yet - and the comparison skips it rather than reading a missing
   * value as "unchanged".
   */
  imageCount?: number | null;
  firstImageUrl?: string | null;
  titleHash?: string | null;
  descriptionHash?: string | null;
}

/**
 * What a source read, when it read more than it hands over.
 *
 * The broker tier selects its top 50 inside the source, because reading the
 * whole pool with description and raw payloads to keep 50 of them is the
 * allocation that kills the run. That means `fetch()` returns 60 rows while the
 * tier actually looked at ~1,500 — so the source reports the real numbers here
 * and the report counts what was considered, not what survived. A ledger row
 * saying "fetched: 60" would be a quiet lie about the pool.
 */
export interface TierSourceStats {
  /** Rows the source read, before any cap. */
  considered: number;
  /** Rows it handed to the pipeline. */
  selected: number;
  /** Read passes it took, when the source pages. */
  pages?: number;
  /** Rows the source hydrated with details before capping, when it does that. */
  hydrated?: number;
}

export interface TierSource<T = PipelineUnit> {
  /** Human name for the report ("owners", "property_finder", "broker"). */
  name: string;
  fetch(): Promise<T[]>;
  /** Counts for the run report when the source reads more than it returns. */
  lastStats?(): TierSourceStats | null;
}

export interface StorePort {
  /** Load rows the pipeline may dedupe against (id, tier and dedupe fields). */
  loadExisting(): Promise<ExistingRow[]>;
  /**
   * Anything the store found that the run must report: a truncated index, a
   * read that fell back, a code that already existed. The pipeline drains this
   * into `report.warnings`, so a degraded read is a line in the report instead
   * of a silence.
   */
  takeWarnings?(): string[];
  /** Insert a new unit at the given tier. Returns the stored row id. */
  insert(unit: PipelineUnit, tier: SourceTier, score?: number | null): Promise<string>;
  /**
   * Insert several units in ONE call, returning ids in the order given.
   *
   * Every write is a subrequest and a Worker invocation gets ~50 of them, so a
   * per-row insert caps a run at a few dozen rows no matter how much work it has
   * to do. Measured on ingest-tiers: 51 of the invocation's 63 subrequests were
   * row writes. A store that can batch should; one that cannot falls back to
   * `insert` row by row, which is the old behaviour and still correct.
   */
  insertMany?(units: PipelineUnit[], tier: SourceTier): Promise<string[]>;
  /** Patch an existing row (owner override / enrichment, refresh). */
  update(id: string, patch: Record<string, unknown>): Promise<void>;
  /**
   * Apply several patches in ONE call.
   *
   * Same reason as `insertMany`: every call is a subrequest and the invocation
   * gets ~50. After inserts were batched, 36 of a run's 48 subrequests were
   * updates - the broker tier merges up to 50 existing rows a run, one call
   * each. A field absent from a patch must be left untouched, exactly as the
   * per-row update did.
   */
  updateMany?(patches: Array<{ id: string; patch: Record<string, unknown> }>): Promise<number>;
  /** Mark a run in the ledger and return its id. */
  startRun(mode: 'live' | 'dry_run', trigger: string): Promise<string>;
  /**
   * Append one line to the run's own row while it is still running.
   *
   * WHY (2026-12-22). A run that is killed - Cloudflare 1102, isolate gone -
   * never reaches `finishRun`, so the row it opened carries no report and no
   * counters: the 13:27 run that day died after 5 min 38 s and the only thing
   * written about it was the dispatcher sweep's guess. A trail written as the
   * run goes means the next kill says "died after brokers, 1,453 pool rows
   * scored" instead of nothing.
   *
   * A store that cannot write it must not fail the run: progress is a trail,
   * not a result.
   */
  progress?(runId: string, label: string, detail?: Record<string, unknown>): Promise<void>;
  /** Close the run with the final counters. */
  finishRun(runId: string, report: IngestionReport): Promise<void>;
}

export interface PipelineDeps {
  owners: TierSource;
  propertyFinder: TierSource;
  brokers: TierSource;
  store: StorePort;
  benchmarks?: AvmBenchmarks;
  /** Maximum broker units kept per run. */
  brokerTopN?: number;
  mode?: 'live' | 'dry_run';
  trigger?: string;
  /**
   * Called before each phase, with a short label ("dedupe-index", "owners",
   * "brokers", "writes", "ledger").
   *
   * The pipeline makes its own network calls through the sources and the store,
   * so the only place that knows what a phase is *for* is here. A caller that
   * counts subrequests hangs its attribution off this hook; the pipeline itself
   * ignores it.
   */
  onStep?: (label: string) => void;
}

export interface TierCounters {
  fetched: number;
  written: number;
  merged: number;
  /**
   * Rows matched to an existing row whose comparable fields are identical, so
   * nothing was written (see sameIdentity below). Re-declared here after R39
   * removed it as a phantom: nothing wrote it on old main. This feature is
   * what writes it, so the counter is real again, and every counter block
   * still zeroes it.
   */
  skippedDuplicate: number;
  skippedLowerTier: number;
  /**
   * Rows refused because they carry no compound, area or price, so no dedupe
   * fingerprint can be built from them.
   *
   * This is a counter of its own because it used to be nothing: the gate that
   * drops these rows incremented no field, so on 2026-12-22 a run fetched 100
   * Property Finder rows, refused all 100 and recorded `pf_inserted: 0`,
   * `pf_skipped_owner: 0`, `pf_skipped_dupe: 0` - a run that looked like it
   * had nothing to do rather than one that threw away everything it read.
   */
  skippedUnfingerprintable: number;
  /**
   * Rows written without a compound, on their own source code as identity.
   *
   * The fingerprint needs a compound; some ads do not have one anywhere in the
   * source. Refusing them threw away 1,100 new ads a day, so a row with its own
   * source id, an area and a price is ingested under that id: the code index
   * keeps a re-crawl from inserting a second row. It cannot be matched across
   * sources, and that is the cost - named here rather than hidden in `written`.
   */
  ingestedWithoutCompound: number;
  errors: number;
  rejectedByCap: number;
}

export interface SkippedRow {
  tier: 'owner' | 'property_finder' | 'broker';
  externalId: string | null;
  compound: string | null;
  reason: string;
  /** Which fingerprint fields were missing, e.g. "compound" or "area+price". */
  missing?: string;
  matchedId?: string | null;
  matchedTier?: SourceTier | null;
}

export interface IngestionReport {
  mode: 'live' | 'dry_run';
  startedAt: string;
  finishedAt: string;
  tiers: Record<'owner' | 'property_finder' | 'broker', TierCounters>;
  skipped: SkippedRow[];
  /** Rows an owner submission upgraded from a lower tier. */
  overrides: Array<{ id: string; from: SourceTier; compound: string | null }>;
  warnings: string[];
  totals: {
    fetched: number;
    written: number;
    merged: number;
    skipped: number;
  };
  /**
   * True when any tier failed to do its work.
   *
   * R15 in RULES.md: a report that cannot be reconciled with its own inputs is
   * a failed run. One tier's failure does not abort the others - the remaining
   * tiers still do their work - but the run must not answer as a success, and
   * the caller turns this into a failed status and a non-2xx response.
   */
  failed: boolean;
}

/**
 * True when a re-read says nothing new about a unit's identity.
 *
 * Only the fields the dedupe index carries can be compared: compound, type,
 * bedrooms, phone, area and price. Title, description and images are not in the
 * index, so an ad whose photos changed but whose identity did not reads as
 * unchanged here. That is why this is a counter and a warning rather than a
 * silence: `skippedDuplicate` means "matched an existing row and wrote nothing
 * because the comparable fields are identical", and it is the first thing that
 * column has ever meant.
 */
function sameIdentity(unit: PipelineUnit, fields: DedupeFields, existing: ExistingRow): boolean {
  const sameNumbers =
    normalizedCompound(fields.compound) === normalizedCompound(existing.compound) &&
    normalizedType(fields) === normalizedType(existing) &&
    Math.max(0, Math.round(fields.bedrooms ?? 0)) ===
      Math.max(0, Math.round(existing.bedrooms ?? 0)) &&
    normalizedPhone(fields) === normalizedPhone(existing) &&
    Number(fields.areaSqm ?? 0) === Number(existing.areaSqm ?? 0) &&
    Number(fields.price ?? 0) === Number(existing.price ?? 0);
  if (!sameNumbers) return false;

  // What the row looks like. Photos are most of what a listing is, so a changed
  // photo set has to count as a change even when every number is identical.
  // Only compared when the index supplies them (migration 096): an absent field
  // means "the index cannot say", not "nothing changed".
  if (existing.imageCount != null) {
    const images = Array.isArray(unit.images)
      ? unit.images.filter((url): url is string => typeof url === 'string' && url.length > 0)
      : [];
    if (Number(existing.imageCount) !== images.length) return false;
    if ((existing.firstImageUrl ?? '') !== (images[0] ?? '')) return false;
  }
  if (existing.titleHash != null && existing.titleHash !== contentHash(unit.title)) return false;
  if (existing.descriptionHash != null && existing.descriptionHash !== contentHash(unit.description)) {
    return false;
  }
  return true;
}

function emptyCounters(): TierCounters {
  return {
    fetched: 0,
    written: 0,
    merged: 0,
    skippedDuplicate: 0,
    skippedLowerTier: 0,
    skippedUnfingerprintable: 0,
    ingestedWithoutCompound: 0,
    errors: 0,
    rejectedByCap: 0,
  };
}

/** Normalize a fetched row into comparable dedupe fields. */
export function toDedupeFields(unit: PipelineUnit): DedupeFields {
  return {
    compound: unit.compound,
    propertyType: unit.propertyType ?? unit.unitType,
    unitType: unit.unitType,
    bedrooms: parseBedrooms(unit.bedrooms),
    areaSqm: parseArea(unit.areaSqm),
    price: parsePrice(unit.price),
    ownerPhone: unit.ownerPhone ?? unit.brokerPhone,
    phone: unit.ownerPhone ?? unit.brokerPhone,
  };
}

/** A raw source row: the numeric fields arrive as whatever the source sends,
 *  which is usually a string ("3", "195 m²", "14,500,000"). Normalizing them is
 *  this function's job, so its input says so instead of pretending they are
 *  already numbers. */
export type RawUnitInput = Omit<
  Partial<PipelineUnit>,
  'bedrooms' | 'bathrooms' | 'areaSqm' | 'price' | 'floorNumber'
> & {
  bedrooms?: number | string | null;
  bathrooms?: number | string | null;
  areaSqm?: number | string | null;
  price?: number | string | null;
  floorNumber?: number | string | null;
};

/** Parse a raw source row into the pipeline shape. */
export function normalizeUnit(raw: RawUnitInput): PipelineUnit {
  const out: PipelineUnit = {
    externalId: raw.externalId != null ? String(raw.externalId) : undefined,
    compound: raw.compound ?? null,
    propertyType: raw.propertyType ?? raw.unitType ?? null,
    unitType: raw.unitType ?? raw.propertyType ?? null,
    bedrooms: parseBedrooms(raw.bedrooms),
    bathrooms: raw.bathrooms == null ? null : parseBedrooms(raw.bathrooms),
    areaSqm: parseArea(raw.areaSqm),
    price: parsePrice(raw.price),
    priceCurrency: raw.priceCurrency ?? 'EGP',
    dealType: raw.dealType ? normalizeDealType(raw.dealType) : null,
    ownerName: raw.ownerName ?? null,
    ownerPhone: raw.ownerPhone ?? null,
    brokerName: raw.brokerName ?? null,
    brokerPhone: raw.brokerPhone ?? null,
    title: raw.title ?? null,
    description: raw.description ?? null,
    images: Array.isArray(raw.images) ? raw.images.filter(Boolean) : [],
    publishedAt: raw.publishedAt ?? null,
    updatedAt: raw.updatedAt ?? null,
    finishingType: raw.finishingType ?? null,
    // floorNumber may arrive as "3" or "ground" — keep a real number, else null.
    floorNumber: (() => {
      const n = raw.floorNumber == null ? NaN : Number(raw.floorNumber);
      return Number.isFinite(n) ? n : null;
    })(),
    sourceChannel: raw.sourceChannel ?? null,
    syncSource: raw.syncSource ?? null,
    raw: raw.raw ?? {},
  };
  return out;
}

/** Newest-first ordering used by the Property Finder tier. */
export function sortNewestFirst(units: PipelineUnit[]): PipelineUnit[] {
  const ts = (u: PipelineUnit) =>
    Date.parse(String(u.publishedAt ?? u.updatedAt ?? '')) || 0;
  return [...units].sort((a, b) => ts(b) - ts(a));
}

/** Price per m², guarded — 0 when either input is unusable. */
export function pricePerSqm(unit: PipelineUnit): number {
  const area = parseArea(unit.areaSqm);
  const price = parsePrice(unit.price);
  return area > 0 ? Math.round(price / area) : 0;
}

interface RunContext {
  report: IngestionReport;
  existing: ExistingRow[];
  /** In-memory index for dry runs; live runs also consult the store probe. */
  indexByBucket: Map<string, ExistingRow[]>;
  /** Business code → row. An exact code match wins before the composite rule. */
  indexByCode: Map<string, ExistingRow>;
  mode: 'live' | 'dry_run';
  /** Synthetic id counter for rows a dry run would have written. */
  drySeq: number;
  /**
   * Write a line to the run's own row while it is still going.
   *
   * Set by `runIngestion`. Used on failure paths as well as phase boundaries,
   * because a per-row insert error is recorded in `report.warnings` and a run
   * that is killed never writes that report: the message is collected and then
   * thrown away with the isolate. On 2026-12-22 the 15:20 run counted five
   * Property Finder errors and not one of their messages survived.
   */
  mark?: (label: string, detail?: Record<string, unknown>) => Promise<void>;
}

function buildCodeIndex(rows: ExistingRow[]): Map<string, ExistingRow> {
  const map = new Map<string, ExistingRow>();
  for (const row of rows) {
    if (row.code) map.set(row.code, row);
  }
  return map;
}

function buildIndex(rows: ExistingRow[]): Map<string, ExistingRow[]> {
  const map = new Map<string, ExistingRow[]>();
  for (const row of rows) {
    // Each row is registered under its exact phone bucket AND the phoneless
    // bucket, so a phoneless ad can still find an owner row and be skipped by
    // the tier rule instead of becoming a second row.
    for (const bucket of bucketsFor(row)) {
      const list = map.get(bucket);
      if (list) list.push(row);
      else map.set(bucket, [row]);
    }
  }
  return map;
}

/**
 * Resolve a candidate against the index.
 *
 * Two passes:
 *   1. the exact phone bucket — the normal case;
 *   2. the phoneless bucket — a Property Finder ad that carries no phone is an
 *      unowned row. A candidate that *does* carry a phone may adopt it, which
 *      is what stops an owner submission and a phoneless PF ad from becoming
 *      two rows for one unit.
 *
 * Returns the single best match — highest tier first, then newest.
 */
export function resolveDuplicate(
  unit: PipelineUnit,
  index: Map<string, ExistingRow[]>,
  byCode?: Map<string, ExistingRow>,
): { row: ExistingRow | null; reason: string } {
  const fields = toDedupeFields(unit);

  // An exact code match is the strongest identity there is: the source row has
  // been ingested before, whatever its fields now look like. Checked before the
  // composite rule because a re-read broker ad does not fingerprint the same way
  // twice, and treating it as new is what filled the unique code index with
  // collisions.
  const code = unit.externalId ? String(unit.externalId) : null;
  const byCodeMatch = code && byCode ? byCode.get(code) : null;
  if (byCodeMatch) return { row: byCodeMatch, reason: 'code_match' };

  if (!isFingerprintable(fields)) {
    return { row: null, reason: 'not_fingerprintable' };
  }

  const phone = normalizePhone(fields.ownerPhone ?? fields.phone);
  const buckets = [dedupeBucketKey(fields)];
  if (phone) {
    buckets.push(dedupeBucketKey({ ...fields, ownerPhone: '', phone: '' }));
  }

  let best: ExistingRow | null = null;
  for (const bucket of buckets) {
    for (const row of index.get(bucket) ?? []) {
      if (!isDuplicate(fields, row).duplicate) continue;
      if (!best || tierRankOf(row.sourceTier) < tierRankOf(best.sourceTier)) best = row;
    }
  }
  return best
    ? { row: best, reason: 'composite_match' }
    : { row: null, reason: 'no_candidate' };
}

/** A row that has been decided on but not yet written. */
interface PendingInsert {
  unit: PipelineUnit;
  /** The index row, registered before the write so later units can find it. */
  row: ExistingRow;
  /** The provisional id it was registered under. */
  provisionalId: string;
  /** Patches a later same-tier unit asked to apply to it. */
  patches: Record<string, unknown>[];
}

/** How many calls one rejected batch may spend isolating its bad rows. */
const MAX_PARTITION_CALLS = 12;

/**
 * Write `entries`, halving on failure, until the rows that cannot be written are
 * isolated and named.
 *
 * Returns how many rows were written. A single row that still fails is counted
 * as an error with its own message - that message is the thing the 43 errors of
 * 2026-12-22 never carried, because they were written into a report the run then
 * failed to save.
 */
async function partitionInsert(
  tier: SourceTier,
  counterKey: 'owner' | 'property_finder' | 'broker',
  entries: PendingInsert[],
  ctx: RunContext,
  deps: PipelineDeps,
  budget: { calls: number },
): Promise<number> {
  if (entries.length === 0) return 0;
  const counters = ctx.report.tiers[counterKey];

  if (budget.calls >= MAX_PARTITION_CALLS) return 0;

  budget.calls += 1;
  try {
    const ids = await deps.store.insertMany!(
      entries.map((entry) => entry.unit),
      tier,
    );
    let written = 0;
    entries.forEach((entry, i) => {
      const id = ids[i];
      if (id) {
        entry.row.id = id;
        written += 1;
      } else {
        counters.errors += 1;
        ctx.report.warnings.push(
          `${counterKey}: no id returned for ${entry.unit.externalId ?? entry.unit.compound ?? 'unknown'}`,
        );
      }
    });
    return written;
  } catch (error) {
    if (entries.length === 1) {
      counters.errors += 1;
      ctx.report.warnings.push(
        `${counterKey}: insert failed for ${entries[0].unit.externalId ?? entries[0].unit.compound ?? 'unknown'} — ${(error as Error).message}`,
      );
      await ctx.mark?.(`${counterKey}-insert-failed`, {
        externalId: entries[0].unit.externalId ?? null,
        error: (error as Error).message.slice(0, 300),
      });
      return 0;
    }
    const half = Math.ceil(entries.length / 2);
    const first = await partitionInsert(tier, counterKey, entries.slice(0, half), ctx, deps, budget);
    const second = await partitionInsert(tier, counterKey, entries.slice(half), ctx, deps, budget);
    return first + second;
  }
}

/**
 * Write a tier's new rows in batches instead of one at a time.
 *
 * The provisional id is what makes this safe: the index registers the row
 * before the write, exactly as a dry run does, so a second unit for the same
 * property in the same tier still merges instead of becoming a duplicate. The
 * real id replaces the provisional one after the flush, and any patch that
 * landed on the provisional row is applied then - by which time the row exists.
 */
async function flushPendingInserts(
  tier: SourceTier,
  counterKey: 'owner' | 'property_finder' | 'broker',
  pending: PendingInsert[],
  patches: Array<{ id: string; patch: Record<string, unknown> }>,
  ctx: RunContext,
  deps: PipelineDeps,
): Promise<void> {
  if (ctx.mode !== 'live') {
    // A dry run writes nothing; the provisional ids are the report's ids.
    return;
  }

  const counters = ctx.report.tiers[counterKey];
  if (pending.length === 0 && patches.length === 0) return;

  try {
    if (deps.store.insertMany) {
      const ids = await deps.store.insertMany(
        pending.map((entry) => entry.unit),
        tier,
      );
      pending.forEach((entry, i) => {
        const id = ids[i];
        if (id) entry.row.id = id;
        else {
          counters.errors += 1;
          ctx.report.warnings.push(
            `${counterKey}: batched insert returned no id for ${entry.unit.externalId ?? entry.unit.compound ?? 'unknown'}`,
          );
        }
      });
    } else {
      for (const entry of pending) {
        entry.row.id = await deps.store.insert(entry.unit, tier, null);
      }
    }
  } catch (error) {
    // A batch can fail on ONE row - a duplicate code in an eight-row batch took
    // the other seven with it on the first production run (2026-12-21 16:30).
    //
    // It used to retry the whole batch row by row, which turned one rejected
    // statement into one subrequest per row: on 2026-12-22 a 69-row batch spent
    // 47 of the invocation's 77 subrequests in the writes phase and then died at
    // finishRun without a ledger row. So the retry PARTITIONS instead: half the
    // batch, then a quarter, and so on, until the rows that fail are isolated.
    // A bad row costs O(log n) calls rather than one call each, and the rows
    // around it are still written in batches.
    //
    // A cap makes the worst case bounded. If the partitions are still failing
    // after MAX_PARTITION_CALLS the run stops writing and says so, because at
    // that point the failure is not per-row data and hammering the database
    // tells nobody anything.
    ctx.report.warnings.push(
      `${counterKey}: batched insert failed for ${pending.length} row(s), partitioning — ${(error as Error).message}`,
    );
    await ctx.mark?.(`${counterKey}-batch-failed`, {
      rows: pending.length,
      error: (error as Error).message.slice(0, 300),
    });

    const budget = { calls: 0 };
    const written = await partitionInsert(tier, counterKey, pending, ctx, deps, budget);
    counters.written += written;
    if (budget.calls >= MAX_PARTITION_CALLS) {
      ctx.report.warnings.push(
        `${counterKey}: stopped partitioning after ${budget.calls} call(s) — the remaining rows were not written, and a failure this wide is not per-row data. ${(error as Error).message}`,
      );
      await ctx.mark?.(`${counterKey}-partition-stopped`, {
        rows: pending.length,
        written,
        calls: budget.calls,
        error: (error as Error).message.slice(0, 300),
      });
    }
    await applyDeferredPatches(pending, deps, patches);
    await flushPatches(counterKey, patches, ctx, deps);
    return;
  }

  counters.written += pending.length;
  await applyDeferredPatches(pending, deps, patches);
  await flushPatches(counterKey, patches, ctx, deps);
}

/**
 * Apply a tier's patches in one call.
 *
 * A batch that fails retries row by row, for the same reason the inserts do: a
 * single bad row must not cost the rest of the batch.
 */
async function flushPatches(
  counterKey: 'owner' | 'property_finder' | 'broker',
  patches: Array<{ id: string; patch: Record<string, unknown> }>,
  ctx: RunContext,
  deps: PipelineDeps,
): Promise<void> {
  if (patches.length === 0 || ctx.mode !== 'live') return;

  // One row can be patched more than once in a tier: several source ads resolve
  // to the same listing, and the last patch is the one that should survive.
  // Sending both would make the database report fewer affected rows than
  // patches sent, which reads as a failed batch and sends every patch back
  // through the row-by-row fallback - 28 subrequests for 44 rows on
  // 2026-12-21, when one call would have done. Collapse first, then write.
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of patches) {
    byId.set(entry.id, { ...(byId.get(entry.id) ?? {}), ...entry.patch });
  }
  const collapsed = [...byId.entries()].map(([id, patch]) => ({ id, patch }));

  if (!deps.store.updateMany) {
    for (const entry of collapsed) await deps.store.update(entry.id, entry.patch);
    return;
  }
  try {
    // The count is the only evidence that the write happened. A store that
    // reports fewer applied rows than patches sent has addressed rows that do
    // not exist - PostgREST calls that success - so it is an error here, and the
    // row-by-row fallback below will fail on the same rows rather than papering
    // over it. R15 in RULES.md.
    const applied = await deps.store.updateMany(collapsed);
    if (typeof applied === 'number' && applied < collapsed.length) {
      throw new Error(`applied ${applied} of ${collapsed.length} patch(es) - the rest address rows that do not exist`);
    }
  } catch (error) {
    ctx.report.warnings.push(
      `${counterKey}: batched update failed for ${collapsed.length} row(s), retrying row by row — ${(error as Error).message}`,
    );
    for (const entry of collapsed) await deps.store.update(entry.id, entry.patch);
  }
}

/** Patches that landed on a provisional row, queued once it has a real id. */
async function applyDeferredPatches(
  pending: PendingInsert[],
  deps: PipelineDeps,
  patches: Array<{ id: string; patch: Record<string, unknown> }>,
): Promise<void> {
  for (const entry of pending) {
    for (const patch of entry.patches) {
      patches.push({ id: entry.row.id, patch });
    }
    entry.patches.length = 0;
  }
}

async function ingestTier(
  tier: SourceTier,
  counterKey: 'owner' | 'property_finder' | 'broker',
  units: PipelineUnit[],
  ctx: RunContext,
  deps: PipelineDeps,
  existingIds: Set<string>,
): Promise<void> {
  const counters = ctx.report.tiers[counterKey];
  const pending: PendingInsert[] = [];
  const pendingByProvisionalId = new Map<string, PendingInsert>();
  const patches: Array<{ id: string; patch: Record<string, unknown> }> = [];

  const unfingerprintable = { total: 0, compound: 0, area: 0, price: 0 };

  for (const unit of units) {
    counters.fetched++;
    const fields = toDedupeFields(unit);

    // Resolve the duplicate BEFORE the fingerprint gate.
    //
    // An exact code match is the strongest identity there is: the source row
    // has been ingested before, whatever its fields look like now. The gate
    // used to run first, so a re-crawled ad that came back without a compound
    // was thrown away as unfingerprintable instead of being refreshed - the
    // row existed, and the pipeline refused to look at it.
    const match = resolveDuplicate(unit, ctx.indexByBucket, ctx.indexByCode);

    const hasOwnIdentity =
      Boolean(unit.externalId) && Number(fields.areaSqm) > 0 && Number(fields.price) > 0;

    if (!match.row && match.reason === 'not_fingerprintable' && hasOwnIdentity) {
      // No compound anywhere in the source, but the ad has its own id, an area
      // and a price. It has an identity the code index can hold: the same ad
      // re-crawled matches by code and refreshes, and a second ad cannot land
      // on the same code. What it loses is cross-source dedupe - this row can
      // never be matched to an owner or broker row that carries a compound.
      // That is the price of not throwing it away, and it is counted.
      counters.ingestedWithoutCompound++;
    } else if (!match.row && match.reason === 'not_fingerprintable') {
      // No compound, no area or no price: there is no fingerprint to dedupe on,
      // so this row cannot be written without guessing. Count it and say which
      // field was missing. On 2026-12-22 this branch dropped 1,100 of 1,100
      // Property Finder rows and every counter stayed at zero.
      const missing = {
        compound: !String(fields.compound ?? '').trim(),
        area: !(Number(fields.areaSqm) > 0),
        price: !(Number(fields.price) > 0),
      };
      const missingList = Object.entries(missing)
        .filter(([, absent]) => absent)
        .map(([field]) => field)
        .join('+');
      unfingerprintable.total++;
      if (missing.compound) unfingerprintable.compound++;
      if (missing.area) unfingerprintable.area++;
      if (missing.price) unfingerprintable.price++;
      counters.skippedUnfingerprintable++;
      ctx.report.skipped.push({
        tier: counterKey,
        externalId: unit.externalId ?? null,
        compound: unit.compound ?? null,
        reason: 'missing_compound_area_or_price',
        missing: missingList,
      });
      continue;
    }

    if (match.row) {
      const existing = match.row;
      const incomingRank = tierRankOf(tier);
      const existingRank = tierRankOf(existing.sourceTier);

      // A lower tier never touches a higher-tier row.
      if (incomingRank > existingRank) {
        counters.skippedLowerTier++;
        ctx.report.skipped.push({
          tier: counterKey,
          externalId: unit.externalId ?? null,
          compound: unit.compound ?? null,
          reason: `lower_tier_than_existing_${existing.sourceTier}`,
          matchedId: existing.id,
          matchedTier: existing.sourceTier,
        });
        continue;
      }

      // Equal tier: the same owner re-sent the unit, or a PF ad was re-crawled.
      // That is a refresh, not an override — non-empty fields win, tier stays.
      const isOverride = incomingRank < existingRank;

      // A re-read that carries nothing new: same compound, type, bedrooms,
      // phone, area and price, and no tier change to record. Writing it would
      // spend a subrequest to store the values the row already holds, so it is
      // not written and it is counted as what it is - a skipped duplicate.
      //
      // A broker unit is never treated as unchanged: it carries the ranking
      // score this run computed, and the store cannot be asked whether that
      // score differs from the stored one. Writing it is the safe side.
      // Two different events used to arrive here as one. A row that matches
      // something written on a PREVIOUS run is a duplicate: nothing new to
      // store, counted as skippedDuplicate. A row that matches one written
      // earlier in THIS pass is not a duplicate at all - it is the same unit
      // seen twice in one crawl, and the second sighting still has to merge
      // into the provisional row and queue its patch, or the values it carries
      // are dropped on the floor. The pending map is what tells them apart.
      const writtenThisPass = pendingByProvisionalId.get(existing.id);
      if (!isOverride && unit.score == null && !writtenThisPass && sameIdentity(unit, fields, existing)) {
        counters.skippedDuplicate++;
        continue;
      }

      counters.merged++;
      if (ctx.mode === 'live') {
        const patch = buildOverridePatch(unit, tier, isOverride);
        const stillPending = pendingByProvisionalId.get(existing.id);
        if (stillPending) {
          // The row is decided on but not written yet; the patch waits for the
          // flush so it can be applied to the real id.
          stillPending.patches.push(patch);
        } else if (deps.store.updateMany) {
          // Buffered and applied with the rest of the tier's patches, in one
          // call instead of one per row.
          patches.push({ id: existing.id, patch });
        } else {
          await deps.store.update(existing.id, patch);
        }
      }
      if (isOverride) {
        ctx.report.overrides.push({
          id: existing.id,
          from: existing.sourceTier,
          compound: unit.compound ?? null,
        });
        existing.sourceTier = tier;
      }
      continue;
    }

    // Brand-new row. Broker rows beyond the cap never reach here (they are
    // filtered before ingestTier), so this is a genuine insert.
    //
    // The row is registered in the in-memory index BEFORE the store write, and
    // in dry-run mode it is registered even though nothing is written. A dry
    // run that did not register the row would report a second copy of the same
    // unit as a fresh insert — exactly the lie a rehearsal must not tell.
    // Provisional id: the row is registered in the index now and written on the
    // flush, so a second unit for the same property in this tier still merges.
    const newRowId = ctx.mode === 'live'
      ? `pending:${tier}:${ctx.drySeq++}`
      : `dry-${tier}-${ctx.drySeq++}`;

    existingIds.add(newRowId);
    const newRow: ExistingRow = {
      id: newRowId,
      sourceTier: tier,
      compound: unit.compound ?? null,
      propertyType: unit.propertyType ?? unit.unitType ?? null,
      bedrooms: parseBedrooms(unit.bedrooms),
      areaSqm: parseArea(unit.areaSqm),
      price: parsePrice(unit.price),
      ownerPhone: unit.ownerPhone ?? unit.brokerPhone ?? null,
    };
    // A row ingested on its own code has no compound, and `isDuplicate` treats
    // two empty compounds as the same compound. Putting it in the bucket index
    // would let the next ad in the same district merge into it, so it is
    // indexed by code only.
    if (isFingerprintable(fields)) {
      for (const b of bucketsFor(newRow)) {
        ctx.indexByBucket.set(b, [...(ctx.indexByBucket.get(b) ?? []), newRow]);
      }
    }
    if (unit.externalId) ctx.indexByCode.set(String(unit.externalId), newRow);
    if (ctx.mode === 'live') {
      const entry: PendingInsert = { unit, row: newRow, provisionalId: newRowId, patches: [] };
      pending.push(entry);
      pendingByProvisionalId.set(newRowId, entry);
    } else {
      // A dry run writes nothing, so "written" here means "would write".
      counters.written++;
    }
  }

  if (counters.ingestedWithoutCompound > 0) {
    ctx.report.warnings.push(
      `${counterKey}: ${counters.ingestedWithoutCompound} of ${counters.fetched} row(s) written on their own source code — no compound in the source, so they cannot be matched across sources`,
    );
  }

  if (unfingerprintable.total > 0) {
    const parts = [
      unfingerprintable.compound ? `no compound on ${unfingerprintable.compound}` : '',
      unfingerprintable.area ? `no area on ${unfingerprintable.area}` : '',
      unfingerprintable.price ? `no price on ${unfingerprintable.price}` : '',
    ].filter(Boolean).join(', ');
    ctx.report.warnings.push(
      `${counterKey}: ${unfingerprintable.total} of ${counters.fetched} row(s) skipped — no dedupe fingerprint (${parts})`,
    );
    // A tier that refused every row it read did no work at all. That is not a
    // quiet run: it is the shape that hid this for two days behind
    // `inserted: 0`. Say so, so the run answers as a failure.
    if (unfingerprintable.total === counters.fetched) {
      ctx.report.failed = true;
      ctx.report.warnings.push(
        `${counterKey}: every row this tier read was refused (${counters.fetched} of ${counters.fetched}) — the tier did no work`,
      );
    }
  }

  await flushPendingInserts(tier, counterKey, pending, patches, ctx, deps);
}

/** Fields a higher-tier or same-tier payload is allowed to correct on a row. */
function buildOverridePatch(
  unit: PipelineUnit,
  tier: SourceTier,
  isOverride: boolean,
): Record<string, unknown> {
  const area = parseArea(unit.areaSqm);
  const price = parsePrice(unit.price);
  const patch: Record<string, unknown> = {
    compound: unit.compound ?? null,
    property_type: unit.propertyType ?? unit.unitType ?? null,
    bedrooms: parseBedrooms(unit.bedrooms),
    area_sqm: area,
    price,
    price_per_sqm: area > 0 ? Math.round(price / area) : null,
    ...(unit.dealType ? { deal_type: unit.dealType } : {}),
    ...(unit.ownerName ? { owner_name: unit.ownerName } : {}),
    ...(unit.ownerPhone ? { owner_phone: unit.ownerPhone } : {}),
    ...(unit.images && unit.images.length > 0 ? { images: unit.images } : {}),
    ...(unit.title ? { title: unit.title } : {}),
    ...(unit.description ? { description: unit.description } : {}),
    ...(unit.bathrooms != null ? { bathrooms: parseBedrooms(unit.bathrooms) } : {}),
    // The broker tier's ranking weight belongs to the row it ranked. It is
    // written in place; it is never a reason to write a second row.
    ...(typeof unit.score === 'number' && Number.isFinite(unit.score) ? { ai_score: unit.score } : {}),
    updated_at: new Date().toISOString(),
  };
  if (isOverride) {
    patch.source_tier = tier;
    patch.source_tier_rank = tierRankOf(tier);
    patch.tier_overridden_at = new Date().toISOString();
  }
  return patch;
}

/**
 * Run the full pipeline.
 *
 * In `dry_run` mode nothing is written: the report is still complete, which is
 * what makes it a usable rehearsal of the live run.
 */
export async function runIngestion(deps: PipelineDeps): Promise<IngestionReport> {
  const mode = deps.mode ?? 'dry_run';
  const step = deps.onStep ?? (() => {});
  const startedAt = new Date().toISOString();
  step('ledger');
  const runId = mode === 'live' ? await deps.store.startRun('live', deps.trigger ?? 'manual') : '';

  /**
   * Announce a phase, and write it to the run's row.
   *
   * `step` is the caller's subrequest attribution and stays synchronous;
   * `progress` is the trail a killed run leaves behind. Wrapped so a ledger
   * that cannot take the line never stops the work it describes.
   */
  const mark = async (label: string, detail?: Record<string, unknown>): Promise<void> => {
    step(label);
    if (mode !== 'live' || !runId || !deps.store.progress) return;
    try {
      await deps.store.progress(runId, label, detail);
    } catch {
      // A trail that breaks the run is worse than no trail.
    }
  };

  const report: IngestionReport = {
    mode,
    startedAt,
    finishedAt: '',
    tiers: {
      owner: emptyCounters(),
      property_finder: emptyCounters(),
      broker: emptyCounters(),
    },
    skipped: [],
    overrides: [],
    warnings: [],
    totals: { fetched: 0, written: 0, merged: 0, skipped: 0 },
    failed: false,
  };

  await mark('dedupe-index');
  // The index read is the one phase outside a tier's try/catch, and it is the
  // one that can die on a statement timeout: it pages 29,000 rows through
  // `rpc_listing_dedupe_index_page`. When it threw, `runIngestion` rejected
  // before `finishRun`, so the ledger row stayed `running`, the dispatcher's
  // sweep closed it as `abandoned`, and the run's report - the only record of
  // what it did - was never written. On 2026-12-21 that is what every
  // abandoned ingest row looks like: no report, no counters, no reason.
  let existing: ExistingRow[];
  try {
    existing = await deps.store.loadExisting();
  } catch (error) {
    const message = `dedupe index read failed — ${(error as Error).message}`;
    report.warnings.push(message);
    report.failed = true;
    report.finishedAt = new Date().toISOString();
    if (mode === 'live' && runId) {
      try {
        await deps.store.finishRun(runId, report);
      } catch (ledgerError) {
        // The original failure is the one worth reporting; the sweep will
        // close the row either way.
        report.warnings.push(`ledger: could not record the failed run — ${(ledgerError as Error).message}`);
      }
    }
    (error as Error & { report?: IngestionReport }).report = report;
    throw error;
  }
  const ctx: RunContext = {
    report,
    existing,
    indexByBucket: buildIndex(existing),
    indexByCode: buildCodeIndex(existing),
    mode,
    drySeq: 1,
    mark,
  };

  const existingIds = new Set(existing.map((r) => r.id));

  // ── Tier 1: owners ────────────────────────────────────────────────────────
  try {
    await mark('owners');
    const ownerUnits = (await deps.owners.fetch()).map(normalizeUnit);
    await mark('writes');
    await ingestTier('owner', 'owner', ownerUnits, ctx, deps, existingIds);
    await mark('owners-done', { ...report.tiers.owner });
  } catch (error) {
    report.tiers.owner.errors++;
    report.failed = true;
    report.warnings.push(`owners: fetch failed — ${(error as Error).message}`);
  }

  // ── Tier 2: Property Finder, newest first ────────────────────────────────
  try {
    await mark('property_finder');
    const pfUnits = sortNewestFirst((await deps.propertyFinder.fetch()).map(normalizeUnit));
    await mark('writes');
    await ingestTier('property_finder', 'property_finder', pfUnits, ctx, deps, existingIds);
    await mark('property_finder-done', { ...report.tiers.property_finder });
  } catch (error) {
    report.tiers.property_finder.errors++;
    report.failed = true;
    report.warnings.push(`property_finder: fetch failed — ${(error as Error).message}`);
  }

  // ── Tier 3: brokers, scored and capped ────────────────────────────────────
  try {
    await mark('brokers');
    const brokerRaw = (await deps.brokers.fetch()).map(normalizeUnit);
    const brokerStats = deps.brokers.lastStats?.() ?? null;
    await mark('brokers-pool-read', {
      handedOver: brokerRaw.length,
      considered: brokerStats?.considered ?? null,
      pages: brokerStats?.pages ?? null,
      hydrated: brokerStats?.hydrated ?? null,
    });
    const selected = selectTopBrokerUnits(brokerRaw, deps.benchmarks ?? {}, deps.brokerTopN ?? BROKER_TOP_N);
    await mark('brokers-scored', {
      selected: selected.selected.length,
      rejected: selected.rejected.length,
    });
    // A source that capped its own read (the broker pool does) hands over only
    // the survivors, so the rows it considered and dropped never reach
    // `ingestTier`. Their count belongs in the report all the same, otherwise
    // the ledger records a pool of 60 and the cap looks like it rejected 10.
    const cappedInside = brokerStats ? Math.max(0, brokerStats.considered - brokerRaw.length) : 0;
    report.tiers.broker.rejectedByCap = selected.rejected.length + cappedInside;
    for (const rejected of selected.rejected) {
      report.skipped.push({
        tier: 'broker',
        externalId: rejected.candidate.externalId ?? null,
        compound: rejected.candidate.compound ?? null,
        reason: `below_top_${deps.brokerTopN ?? BROKER_TOP_N}_cap`,
      });
    }
    // Score is attached so the store can persist ai_score.
    const scoredUnits = selected.selected.map((r) => ({
      ...r.candidate,
      score: r.score.score,
    }));
    await mark('writes');
    await ingestTier('broker_top_50', 'broker', scoredUnits, ctx, deps, existingIds);
    // `ingestTier` counted the survivors it walked. The tier's real fetch is
    // the whole pool, so the counter says that.
    if (brokerStats) report.tiers.broker.fetched = brokerStats.considered;
    await mark('brokers-done', {
      considered: report.tiers.broker.fetched,
      scored: scoredUnits.length,
      ...report.tiers.broker,
    });
  } catch (error) {
    report.tiers.broker.errors++;
    report.failed = true;
    report.warnings.push(`brokers: fetch failed — ${(error as Error).message}`);
  }

  for (const tier of ['owner', 'property_finder', 'broker'] as const) {
    report.totals.fetched += report.tiers[tier].fetched;
    report.totals.written += report.tiers[tier].written;
    report.totals.merged += report.tiers[tier].merged;
    report.totals.skipped +=
      report.tiers[tier].skippedLowerTier + report.tiers[tier].skippedUnfingerprintable;
  }

  report.finishedAt = new Date().toISOString();
  if (mode === 'live' && runId) {
    await mark('ledger');
    try {
      await deps.store.finishRun(runId, report);
    } catch (error) {
      // The run did its work and died writing the ledger - which is exactly the
      // failure that told us nothing on 2026-12-21, because the report was
      // built and then thrown away with the exception. Attach it so the caller
      // can say what the tiers actually did.
      (error as Error & { report?: IngestionReport }).report = report;
      throw error;
    }
  }
  return report;
}

export { BROKER_TOP_N, scoreBrokerCandidate, mergeByTier };
