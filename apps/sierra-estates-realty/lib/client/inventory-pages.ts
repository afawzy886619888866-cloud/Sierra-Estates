import type { InventoryUnit } from '@/lib/inventory/types';
export interface InventoryProgress {
  units: InventoryUnit[];
  count: number;
  complete: boolean;
  /** 'snapshot' when the daily KV snapshot answered, 'supabase' when the
   *  paged live feed did — never silently relabelled. */
  source: 'supabase' | 'snapshot';
  generatedAt: string;
  snapshotConsistent: false;
  error?: string;
}
export class InventoryTraversalError extends Error {
  constructor(public partial: InventoryProgress, public resume: () => Promise<InventoryProgress>) { super(partial.error || 'Inventory load incomplete'); }
}
interface Page { schemaVersion: number; source: string; units: InventoryUnit[]; generatedAt: string; nextCursor: string | null; traversalComplete: boolean; snapshotConsistent: false }
const INVENTORY_CLIENT_TTL_MS = 60 * 1000;
const inventoryResultCache = new Map<string, { result: InventoryProgress; expiresAt: number }>();
const inventoryLoadCache = new Map<string, Promise<InventoryProgress>>();

export function clearInventoryPageCache(): void {
  inventoryResultCache.clear();
  inventoryLoadCache.clear();
  // The snapshot is a second cache in front of the pager: a bust that leaves it
  // in place would re-serve exactly the rows the caller is trying to refresh.
  snapshotCache = null;
  snapshotInFlight = null;
}

export async function loadInventoryPages(query = '', options: { onProgress?: (progress: InventoryProgress) => void; signal?: AbortSignal; fetcher?: typeof fetch; forceRefresh?: boolean } = {}): Promise<InventoryProgress> {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  // Legacy widget limit is a display limit, NOT a server scan cap. Drain first,
  // sort/dedup globally, then display the documented subset.
  params.delete('limit'); params.delete('cursor'); params.set('pageSize', '50');
  const cacheable = !options.fetcher;
  const cacheKey = params.toString();
  if (cacheable && !options.forceRefresh) {
    const cached = inventoryResultCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      options.onProgress?.(cached.result);
      return cached.result;
    }
    const inFlight = inventoryLoadCache.get(cacheKey);
    if (inFlight) return inFlight;
  }
  const seen = new Map<string, InventoryUnit>();
  const visited = new Set<string>();
  const seenIds = new Set<string>();
  let cursor: string | null = null;
  let generatedAt = '';
  const state = (complete: boolean, error?: string): InventoryProgress => ({ units: [...seen.values()].sort((a,b) => Number(Boolean(b.hasPhoto)) - Number(Boolean(a.hasPhoto)) || (b.price || 0) - (a.price || 0)), count: seen.size, complete, source: 'supabase', generatedAt, snapshotConsistent: false, ...(error ? { error } : {}) });
  const run = async (): Promise<InventoryProgress> => {
    for (;;) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const pageParams = new URLSearchParams(params);
      if (cursor) pageParams.set('cursor', cursor);
      let page: Page | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await (options.fetcher ?? fetch)(`/api/inventory/v2?${pageParams}`, { signal: options.signal });
          if (!response.ok) throw new Error(`Inventory page HTTP ${response.status}`);
          const text = await response.text();
          const expected = response.headers.get('X-Inventory-Body-Bytes');
          if (expected !== null && (!/^\d+$/.test(expected) || new TextEncoder().encode(text).byteLength !== Number(expected))) throw new Error('Incomplete inventory response bytes');
          const candidate = JSON.parse(text);
          if (expected !== null && candidate.endOfPage !== 'inventory-v2-complete') throw new Error('Missing inventory end marker');
          if (candidate.schemaVersion !== 2 || candidate.source !== 'supabase' || !Array.isArray(candidate.units) || candidate.units.length > 200 || candidate.units.some((u: unknown) => !u || typeof u !== 'object' || typeof (u as InventoryUnit).id !== 'string' || ((u as InventoryUnit).code != null && typeof (u as InventoryUnit).code !== 'string')) || typeof candidate.traversalComplete !== 'boolean' || !(candidate.nextCursor === null || typeof candidate.nextCursor === 'string') || candidate.traversalComplete !== (candidate.nextCursor === null) || candidate.snapshotConsistent !== false) throw new Error('Invalid inventory page');
          page = candidate; break;
        } catch (error) {
          if (options.signal?.aborted) throw error;
          if (attempt === 1) {
            const partial = state(false, 'Inventory is incomplete. Retry to continue.');
            options.onProgress?.(partial);
            throw new InventoryTraversalError(partial, run);
          }
        }
      }
      if (!page) throw new Error('Inventory page unavailable');
      if (page.nextCursor && (visited.has(page.nextCursor) || page.nextCursor === cursor)) throw new InventoryTraversalError(state(false, 'Repeated inventory cursor'), run);
      for (const unit of page.units) {
        const key = String(unit.code || unit.id || '').trim().toUpperCase();
        if (!unit.id || !key) continue;
        // Stable id traversal, same case-insensitive code dedup across pages.
        if (!seen.has(key) && !seenIds.has(unit.id)) { seen.set(key, unit); seenIds.add(unit.id); }
      }
      generatedAt = page.generatedAt;
      cursor = page.nextCursor;
      if (cursor) visited.add(cursor);
      const progress = state(page.traversalComplete);
      options.onProgress?.(progress);
      if (page.traversalComplete) return progress;
      // A filtered page can contain zero units but still have a next cursor.
    }
  };
  const execute = async (): Promise<InventoryProgress> => {
    // DAILY SNAPSHOT FIRST (2026-12-18). An unfiltered read is ONE request
    // against a gzipped KV object instead of a 296-page drain of the live feed
    // (14,779 rows / 13.1 MB from Supabase per visit, measured 2026-12-17).
    // Every unfiltered consumer comes through here — /properties,
    // AvailableUnits, ListingNetMap, the home page map, the admin views — so the
    // snapshot is reached by the pages that actually 503, not only by the API.
    // Filtered queries (compound/mode/segment) still use the live pager, because
    // the snapshot is the whole catalogue.
    if (!options.fetcher) {
      const filters = new URLSearchParams(params);
      filters.delete('pageSize');
      if ([...filters.keys()].length === 0) {
        const snapshot = await loadInventorySnapshot(options.signal ?? undefined, Boolean(options.forceRefresh));
        if (snapshot) {
          options.onProgress?.(snapshot);
          if (cacheable) inventoryResultCache.set(cacheKey, { result: snapshot, expiresAt: Date.now() + INVENTORY_CLIENT_TTL_MS });
          return snapshot;
        }
      }
    }
    const result = await run();
    if (cacheable && result.complete) {
      inventoryResultCache.set(cacheKey, {
        result,
        expiresAt: Date.now() + INVENTORY_CLIENT_TTL_MS,
      });
    }
    return result;
  };

  if (cacheable) {
    const promise = execute();
    inventoryLoadCache.set(cacheKey, promise);
    const clearInFlight = () => {
      if (inventoryLoadCache.get(cacheKey) === promise) {
        inventoryLoadCache.delete(cacheKey);
      }
    };
    void promise.then(clearInFlight, clearInFlight);
    return promise;
  }
  return execute();
}
/**
 * DAILY SNAPSHOT (2026-12-17, free-tier egress fix).
 *
 * The unfiltered feed is served as one KV-backed object instead of a 296-page
 * drain. Measured 2026-12-17: one drained traversal read 14,779 rows /
 * 13,107,661 bytes from Supabase, which is the whole 5 GB free allowance at
 * ~34 visits a day; the snapshot costs one request and no database read.
 *
 * Filtered callers (compound/mode/segment) still use the paged live feed:
 * the snapshot is the whole catalogue, so honouring a filter means either
 * filtering 14,779 rows client-side or reading a page server-side, and the
 * live pager already does the latter correctly. Falls through silently when
 * no snapshot exists yet (503) or the fetch fails.
 */
const SNAPSHOT_URL = '/api/inventory/snapshot';
const SNAPSHOT_CLIENT_TTL_MS = 60 * 1000;
/** A snapshot that has not arrived by now is not going to be a better answer
 *  than the paged feed. The body is 13 MB and streamed with no Content-Length,
 *  so a connection that stalls mid-transfer never rejects: without this the
 *  page sat at "0 results · still loading" indefinitely (reported 2026-12-19). */
const SNAPSHOT_TIMEOUT_MS = 20 * 1000;
let snapshotCache: { result: InventoryProgress; expiresAt: number } | null = null;
let snapshotInFlight: Promise<InventoryProgress | null> | null = null;

async function loadInventorySnapshot(signal?: AbortSignal, forceRefresh = false): Promise<InventoryProgress | null> {
  if (!forceRefresh && snapshotCache && snapshotCache.expiresAt > Date.now()) return snapshotCache.result;
  if (!forceRefresh && snapshotInFlight) return snapshotInFlight;
  const run = (async (): Promise<InventoryProgress | null> => {
  // Own controller so the timeout and the caller's unmount both end the read,
  // and the catch below can tell a timeout (fall back to the pager) from an
  // unmount (also just falls through).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SNAPSHOT_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });
  try {
    const response = await fetch(SNAPSHOT_URL, { signal: controller.signal });
    if (!response.ok) return null;
    const payload = await response.json() as { units?: InventoryUnit[]; generatedAt?: string; count?: number; complete?: boolean; source?: string };
    if (payload.source !== 'snapshot' || payload.complete !== true || !Array.isArray(payload.units) || payload.units.length === 0 ||
        payload.count !== payload.units.length || !payload.generatedAt || !Number.isFinite(Date.parse(payload.generatedAt)) ||
        payload.units.some((unit) => !unit || typeof unit.id !== 'string' || !unit.id)) return null;
    const result: InventoryProgress = {
      units: payload.units,
      count: payload.units.length,
      complete: true,
      source: 'snapshot',
      generatedAt: payload.generatedAt ?? '',
      snapshotConsistent: false,
    };
    snapshotCache = { result, expiresAt: Date.now() + SNAPSHOT_CLIENT_TTL_MS };
    return result;
  } catch {
    // No snapshot, offline, timed out or aborted: the live pager is the fallback.
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
  })();
  if (!forceRefresh) {
    snapshotInFlight = run;
    void run.finally(() => { if (snapshotInFlight === run) snapshotInFlight = null; });
  }
  return run;
}

/** Compatibility response for legacy widgets. Counts explicitly describe a
 * completed traversal; the caller's limit applies only after draining. */
export async function fetchInventoryResponse(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'https://inventory.invalid');
  const limit = Number(url.searchParams.get('limit') || 0);
  // Client-only flag (never sent to the server): also return slim comparables from the FULL drained set.
  const wantComps = url.searchParams.get('comps') === '1';
  url.searchParams.delete('comps');
  // loadInventoryPages answers unfiltered reads from the snapshot and filtered
  // ones from the live pager, so every consumer gets the same behaviour.
  const data = await loadInventoryPages(url.search, { signal: init?.signal ?? undefined });
  const units = Number.isInteger(limit) && limit > 0 ? data.units.slice(0, limit) : data.units;
  const compoundCounts: Record<string, number> = {};
  const compoundSheetCounts: Record<string, number> = {};
  const segments: Record<string, number> = {total: data.count, owners_rent:0,owners_buy:0,broker_rent:0,broker_buy:0,unknown:0};
  for (const u of data.units) { const key = u.compound || u.location || 'Unknown'; if (!u.hasPhoto) compoundSheetCounts[key] = (compoundSheetCounts[key] || 0) + 1; const segment = u.segment && u.segment in segments ? u.segment : 'unknown'; segments[segment]++; }
  for (const u of units) { const key = u.compound || u.location || 'Unknown'; compoundCounts[key] = (compoundCounts[key] || 0) + 1; }
  const comps = wantComps ? data.units.map((u) => { const x = u as unknown as Record<string, unknown>; return { cmp: String(x.compound || x.location || ''), type: String(x.propertyType || x.type || ''), area: Number(x.area || 0), price: Number(x.price || x.price_egp || 0), mode: String(x.mode || 'sale') }; }).filter((c) => c.cmp && c.area > 0 && c.price > 0) : undefined;
  return new Response(JSON.stringify({ ...data, ...(comps ? { comps } : {}), units, count: units.length, compoundCounts, compoundSheetCounts, segments, observedUniqueTotal: data.count, subset: units.length < data.count }), { headers: { 'Content-Type': 'application/json' } });
}
