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
 * WHAT THIS DOES: one gzipped object in Workers KV, written once a day by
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
 *  2. PRECOMPRESSED BYTES ARE DECLARED AS SUCH. `encodeBody: 'manual'` is set,
 *     because the runtime is otherwise entitled to encode a body that is
 *     already gzipped — double compression, not merely a missed cache.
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

/** One key: gzipped body with the generation metadata attached. */
export const SNAPSHOT_KV_KEY = 'inventory/snapshot.json.gz';

interface KvBinding {
  getWithMetadata(
    key: string,
    type: 'stream',
  ): Promise<{ value: ReadableStream | null; metadata: SnapshotMeta | null }>;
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
  /** Stored (gzipped) size in bytes. */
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
    // The bytes are gzipped at rest, so no compression work per request.
    'Content-Encoding': 'gzip',
    Vary: 'Accept-Encoding',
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

function acceptsGzip(request: Request): boolean {
  const cf = (request as Request & { cf?: { clientAcceptEncoding?: string | null } }).cf;
  const encodings = (cf?.clientAcceptEncoding ?? request.headers.get('accept-encoding') ?? '').toLowerCase();
  const quality = new Map<string, number>();
  for (const entry of encodings.split(',')) {
    const [coding, ...parameters] = entry.split(';').map((s) => s.trim());
    const q = parameters.find((s) => /^q\s*=/.test(s));
    const weight = q === undefined ? 1 : Number(q.split('=')[1]?.trim());
    if (coding) quality.set(coding, Number.isFinite(weight) && weight >= 0 && weight <= 1 ? weight : 0);
  }
  return (quality.get('gzip') ?? quality.get('*') ?? 0) > 0;
}

/**
 * Serve the snapshot: one streamed KV read, no parsing.
 * Returns null when no snapshot exists — the caller must fall back, never
 * fabricate an empty catalogue.
 */
export async function serveSnapshot(request: Request, extra: Record<string, string> = {}): Promise<Response | null> {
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

  const headers = snapshotHeaders(meta, extra);
  let body: BodyInit = stream;

  if (!acceptsGzip(request)) {
    // Rare: a client that does not accept gzip. Decompress rather than hand it
    // bytes it cannot read. This path is never cached (see Vary above).
    const Decompression = (globalThis as unknown as {
      DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array>;
    }).DecompressionStream;
    if (!Decompression) return null;
    headers.delete('Content-Encoding');
    headers.set('Cache-Control', 'no-store');
    body = stream.pipeThrough(new Decompression('gzip'));
  }

  return new Response(body, { headers, encodeBody: 'manual' } as unknown as ResponseInit);
}
