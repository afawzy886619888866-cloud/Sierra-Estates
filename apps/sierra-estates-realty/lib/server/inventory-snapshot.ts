import 'server-only';

/**
 * INVENTORY SNAPSHOT STORE (2026-12-18, v3)
 * ─────────────────────────────────────────
 * WHY: the public inventory used to cost the database a full-table read on
 * every visit. The map client drains `/api/inventory/v2` in pages of 50, so one
 * visitor visit = 296 PostgREST reads = 14,779 rows = 13.1 MB of Supabase
 * egress (measured 2026-12-17 23:18 EET: 74 pages at pageSize 200,
 * 13,107,661 bytes, 14,779 distinct unit ids). 5 GB / 13.1 MB is ~381 full
 * traversals for the whole free allowance — that is the budget, not the burn.
 * Mapping those rows inside the Worker is also what produces Cloudflare error
 * 1102, and the kills are `exceededCpu` during cold start.
 *
 * WHAT THIS DOES: one JSON object in Workers KV, written once a day by
 * `.github/workflows/inventory-snapshot.yml` from PostgREST directly.
 *
 * HOW IT IS SERVED: through Workers Cache, not the Cache API. Workers Cache is
 * consulted BEFORE the Worker runs, is tiered by default and collapses
 * concurrent misses, so a cached response costs no Worker execution at all —
 * which is the only thing that helps a cold isolate. The Cache API is per-data
 * centre and does not collapse concurrent requests, so it was the wrong tool.
 * https://developers.cloudflare.com/workers/cache/
 *
 * THREE PROPERTIES THIS FILE GUARANTEES
 *
 *  1. NO PARSING ON THE REQUEST PATH. The object is stored GZIPPED and read
 *     with KV type 'stream', then handed to the Response as the body. Nothing
 *     parses 13 MB per request and nothing re-compresses it.
 *
 *  2. STORE PLAIN JSON. The OpenNext preview stripped Content-Encoding from
 *     a precompressed response. Stream the stored JSON and let Cloudflare
 *     manage compression according to the client request.
 *
 *  3. BODY AND METADATA ARE ONE VALUE. They are written as one KV entry with
 *     the metadata attached to the same key and read with `getWithMetadata`,
 *     so a reader can never see new metadata over an old body. Two separate
 *     keys are independently eventually consistent and a failed second write
 *     would leave a mismatched pair.
 *
 * HEADERS ARE CACHE-SAFE BY CONSTRUCTION. Everything the response states is
 * true for as long as the object lives (its own generatedAt and unit count).
 * Nothing time-relative like an age in hours is emitted, because a Workers
 * Cache hit serves the headers it was stored with and a frozen age would lie.
 * Clients compute age from generatedAt.
 */

/** One key: raw JSON body with the generation metadata attached. */
export const SNAPSHOT_KV_KEY = 'inventory/snapshot.json';
/** Pre-reduced atlas model (one row per compound), written by the same job.
 *  A few kilobytes, so /atlas can read it without parsing the catalogue. */
export const ATLAS_KV_KEY = 'inventory/atlas.json';

interface KvBinding {
  getWithMetadata(
    key: string,
    type: 'stream',
  ): Promise<{ value: ReadableStream | null; metadata: SnapshotMeta | null }>;
  get(key: string, type: 'text'): Promise<string | null>;
}

export interface SnapshotMeta {
  /** ISO timestamp the snapshot was produced. */
  generatedAt: string;
  /** Units in the payload after the mapper and the code dedup. */
  count: number;
  /** Distinct listing ids the database returned. */
  rowsRead: number;
  /** Rows the database said matched the predicate (exact count). */
  rowsExpected: number;
  /** Uncompressed payload size in bytes. */
  bytes: number;
  /** Size in bytes of the generation artifact before the JSON upload. */
  gzipBytes: number;
  /** sha256 of the uncompressed payload. */
  sha256: string;
  /** Which credential set produced it, for forensics. */
  keySet: string;
  source: string;
}

async function getKv(): Promise<KvBinding | null> {
  try {
    const mod = await import('@opennextjs/cloudflare');
    const cf = await mod.getCloudflareContext({ async: true });
    const env = cf?.env as unknown as { INVENTORY_SNAPSHOT?: KvBinding } | undefined;
    return env?.INVENTORY_SNAPSHOT ?? null;
  } catch {
    // Local dev / build time: no binding. Callers fall back to the live feed.
    return null;
  }
}

function snapshotHeaders(meta: Pick<SnapshotMeta, 'generatedAt' | 'count'>, extra: Record<string, string> = {}): Headers {
  const ageHours = Math.max(0, (Date.now() - Date.parse(meta.generatedAt)) / 3_600_000);
  return new Headers({
    'Content-Type': 'application/json',
    // Workers Cache holds this at the edge (tiered, collapsing misses) and
    // serves it without running the Worker. Six hours: the object changes once
    // a day, and every extra hour is one less cold-isolate execution.
    'Cache-Control': 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400',
    'X-Inventory-Snapshot-Generated': meta.generatedAt,
    'X-Inventory-Snapshot-Count': String(meta.count),
    'X-Inventory-Snapshot-Age-Hours': Number.isFinite(ageHours) ? String(Math.floor(ageHours)) : 'unknown',
    ...(ageHours >= 48 ? { 'X-Inventory-Snapshot-Stale': 'true' } : {}),
    ...extra,
  });
}

/**
 * The pre-reduced atlas model (/atlas). Written by the daily job from the same
 * units as the snapshot, so the page reads kilobytes instead of paging the
 * listings table on every render. Returns null when absent — the caller falls
 * back to the live read.
 */
export async function readAtlasSnapshot(): Promise<import('@/lib/atlas/aggregate').AtlasLiveData | null> {
  const kv = await getKv();
  if (!kv) return null;
  try {
    const raw = await kv.get(ATLAS_KV_KEY, 'text');
    if (!raw) return null;
    const data = JSON.parse(raw) as import('@/lib/atlas/aggregate').AtlasLiveData;
    return Array.isArray(data?.compounds) && data.compounds.length > 0 ? data : null;
  } catch {
    return null;
  }
}

/** Metadata only — used by the home page's listing count, so it can answer
 *  without a database call. */
export async function readSnapshotMeta(): Promise<SnapshotMeta | null> {
  const kv = await getKv();
  if (!kv) return null;
  try {
    const { value, metadata } = await kv.getWithMetadata(SNAPSHOT_KV_KEY, 'stream');
    if (!value) return null;
    // The stream is never consumed here: metadata is the whole answer.
    void value.cancel().catch(() => undefined);
    return metadata && typeof metadata.generatedAt === 'string' && typeof metadata.count === 'number'
      ? metadata
      : null;
  } catch {
    return null;
  }
}

/**
 * Serve the snapshot: one streamed KV read, no parsing.
 * Returns null when no snapshot exists — the caller must fall back, never
 * fabricate an empty catalogue.
 */
export async function serveSnapshot(extra: Record<string, string> = {}): Promise<Response | null> {
  const kv = await getKv();
  if (!kv) return null;

  let stream: ReadableStream | null = null;
  let meta: SnapshotMeta | null = null;
  try {
    const read = await kv.getWithMetadata(SNAPSHOT_KV_KEY, 'stream');
    stream = read.value;
    meta = read.metadata;
  } catch {
    return null;
  }
  if (!stream || !meta || typeof meta.generatedAt !== 'string') return null;

  // OpenNext removed Content-Encoding on the preview. Keep the stored and
  // application response bytes JSON; Cloudflare handles wire compression.
  return new Response(stream, { headers: snapshotHeaders(meta, extra) });
}

/** The parsed snapshot payload — the same shape /api/inventory serves. */
export interface SnapshotPayload {
  generatedAt: string;
  source: string;
  count?: number;
  complete?: boolean;
  segments?: Record<string, number>;
  units: unknown[];
}

/**
 * Read the snapshot as a parsed object.
 *
 * serveSnapshot() streams the bytes and never parses them, which is right for
 * the public route. An internal caller that has to FILTER the snapshot cannot
 * do that, and it must not fetch its own HTTP route either: on a Worker that
 * self-fetch re-reads 13 MB through the whole request pipeline and dies on CPU
 * exactly the way the public route was fixed not to. So this reads the same KV
 * value directly, inflates it when the stored bytes are gzipped, and keeps the
 * parsed result for a short while so a page of tabs costs one parse per
 * isolate, not one per request.
 *
 * Returns null when there is no snapshot (local dev, missing binding, broken
 * value) — the caller reports that honestly instead of showing an empty list.
 */
const PAYLOAD_TTL_MS = 10 * 60 * 1000;
let payloadCache: { at: number; generatedAt: string; payload: SnapshotPayload } | null = null;
let payloadInFlight: Promise<SnapshotPayload | null> | null = null;

async function inflate(stream: ReadableStream): Promise<ArrayBuffer> {
  const buf = await new Response(stream).arrayBuffer();
  const bytes = new Uint8Array(buf);
  const gzipped = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!gzipped) return buf;
  const Decompressor = (globalThis as unknown as { DecompressionStream?: new (format: string) => unknown })
    .DecompressionStream;
  if (!Decompressor) throw new Error('DecompressionStream unavailable');
  const inflated = new Response(
    new Response(buf).body!.pipeThrough(new Decompressor('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>),
  );
  return await inflated.arrayBuffer();
}

export async function readSnapshotJson(): Promise<SnapshotPayload | null> {
  if (payloadCache && Date.now() - payloadCache.at < PAYLOAD_TTL_MS) return payloadCache.payload;
  if (payloadInFlight) return payloadInFlight;

  const run = (async (): Promise<SnapshotPayload | null> => {
    const kv = await getKv();
    if (!kv) return null;
    try {
      const { value, metadata } = await kv.getWithMetadata(SNAPSHOT_KV_KEY, 'stream');
      if (!value) return null;
      const text = new TextDecoder().decode(await inflate(value));
      const parsed = JSON.parse(text) as SnapshotPayload;
      if (!Array.isArray(parsed?.units)) return null;
      const entry = {
        at: Date.now(),
        generatedAt: String(parsed.generatedAt ?? metadata?.generatedAt ?? ''),
        payload: parsed,
      };
      payloadCache = entry;
      return entry.payload;
    } catch {
      return null;
    }
  })();

  payloadInFlight = run;
  try {
    return await run;
  } finally {
    if (payloadInFlight === run) payloadInFlight = null;
  }
}

/**
 * THE SHEET CATALOGUE (owner rule, 2026-12-26).
 * ──────────────────────────────────────────────
 * "Units without a photo are read like the Excel sheet, and when a client is
 *  interested in the details we get a photo." (owner, chat 259278163)
 *
 * So the browse page carries the whole publish-gated inventory, not only the
 * photographed part: the units with a photo render as cards, the units without
 * one render as sheet rows with a photo request on them. The rows are a
 * separate KV key rather than an extra field on the snapshot because the
 * snapshot is streamed straight to every map client (lib/client/inventory-pages
 * drains it page by page) and those rows are ~13,000 objects nobody on the map
 * asks for.
 *
 * Written by the same daily job, from the same read, so the two keys are always
 * the same catalogue: a unit is either a card or a row, never both, never
 * neither.
 */
export const SHEET_KV_KEY = 'inventory/sheet.json';

/** One row of the sheet: what a person scans, and nothing that identifies anyone. */
export interface SheetUnitRow {
  id: string;
  code: string | null;
  compound: string | null;
  area: number | null;
  beds: number | null;
  bath: number | null;
  /** Total for a sale, monthly for a rent; 0 means no recorded price. */
  price: number;
  currency: string | null;
  type: string | null;
  deal: 'rent' | 'sale';
  finishing: string | null;
  status: string | null;
  updatedAt: string | null;
}

export interface SheetPayload {
  generatedAt: string;
  count: number;
  rows: SheetUnitRow[];
}

const SHEET_TTL_MS = 10 * 60 * 1000;
let sheetCache: { at: number; payload: SheetPayload } | null = null;
let sheetInFlight: Promise<SheetPayload | null> | null = null;

/**
 * Read the sheet catalogue. Null when the key is absent (local dev, a job that
 * has not run since this shipped, a missing binding) — the caller then says the
 * sheet part is unavailable instead of pretending the inventory has no
 * photo-less units.
 */
export async function readSheetJson(): Promise<SheetPayload | null> {
  if (sheetCache && Date.now() - sheetCache.at < SHEET_TTL_MS) return sheetCache.payload;
  if (sheetInFlight) return sheetInFlight;

  const run = (async (): Promise<SheetPayload | null> => {
    const kv = await getKv();
    if (!kv) return null;
    try {
      const stored = await kv.getWithMetadata(SHEET_KV_KEY, 'stream');
      if (!stored.value) return null;
      const text = new TextDecoder().decode(await inflate(stored.value));
      const parsed = JSON.parse(text) as SheetPayload;
      if (!Array.isArray(parsed?.rows)) return null;
      const entry = {
        at: Date.now(),
        payload: { ...parsed, count: parsed.rows.length, generatedAt: String(parsed.generatedAt ?? '') },
      };
      sheetCache = entry;
      return entry.payload;
    } catch {
      return null;
    }
  })();

  sheetInFlight = run;
  try {
    return await run;
  } finally {
    if (sheetInFlight === run) sheetInFlight = null;
  }
}
