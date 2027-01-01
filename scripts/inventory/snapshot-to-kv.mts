#!/usr/bin/env tsx
/**
 * Database → Workers KV inventory snapshot (2026-12-18, v3).
 *
 * WHY THIS EXISTS
 *   One visitor visit drains /api/inventory/v2 in pages of 50: 296 PostgREST
 *   reads, 14,779 rows, 13,107,661 bytes out of Supabase (measured 2026-12-17
 *   23:18 EET). 5 GB / 13.1 MB is ~381 full traversals for the whole free
 *   allowance, and mapping those rows inside the Worker is what produces
 *   Cloudflare error 1102. This job performs that read ONCE a day, off the
 *   request path and off the Worker's CPU budget.
 *
 * WHAT IT DOES NOT DEPEND ON
 *   Not the Worker (it reads PostgREST directly), not inventory-sync (that is
 *   sheet → database), and not the service-role secret. It uses the public
 *   anon/publishable key, chosen with the same validation the deploy workflow
 *   applies, and it sends that key the way PostgREST actually accepts it.
 *
 * COMPLETENESS IS A HARD GATE
 *   The job asks PostgREST for an exact count of the same predicate, reads by
 *   keyset on id, and writes only when the rows it read equal that count
 *   exactly and exceed a floor. A short page, a failed page, a runaway loop or
 *   a count mismatch fails the run and leaves the previous KV value untouched.
 *
 * USAGE (run from apps/sierra-estates-realty so tsconfig paths resolve)
 *   npx --yes tsx@4 --tsconfig tsconfig.json ../../scripts/inventory/snapshot-to-kv.mts --out /tmp/snapshot.json.gz
 *
 *   Writes <out> (gzipped payload) and <out>.meta.json (the metadata that goes
 *   on the same KV key). It does not talk to Cloudflare at all: the workflow
 *   uploads both with `wrangler kv key put --path --metadata`, which is the
 *   documented binary-safe write with metadata attached. Keeping the upload in
 *   the workflow means the only network writes this script performs are reads.
 *
 * ENV
 *   Credentials, in the deploy workflow's order of preference:
 *     NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY
 *       (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
 *     SUPABASE_URL + SUPABASE_ANON_KEY
 */
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { mapPublicInventoryPage } from '@/lib/inventory/public-page-map';
import { toPublicUnit } from '@/lib/inventory/public-payload';
import { buildAtlasLiveData } from '@/lib/atlas/aggregate';
import { selectPublicSurface } from '@/lib/inventory/public-selection';
import { hasPublicPhoto, isClientPublished, isPublishableCode } from '@/lib/inventory/public-surface';
// R32's rent floor (2026-12-27). The snapshot is what the map, the catalogue and
// the sitemap's first branch read, so a unit the detail page refuses must not be
// in it: an 8 EGP monthly rent with a working page is the defect this keeps out.
// The rule itself is the shared constant in packages/db/lib/price-sanity.ts.
import { isRentBelowFloor } from '@/lib/inventory/rent-floor';
// THE 30-DAY CLOCK (2026-12-27). The page and the feed already refuse a unit
// whose ad is older than 30 days; the builder did not, so the catalogue and the
// map carried units whose page answers 404 - a stale count with extra steps.
// Same reader, same rule, applied to the page-backed set.
import { LISTING_FRESH_DAYS, isListingGone, listingAgeDays } from '@/lib/inventory/freshness';
// The price rule comes from the shared module, NOT from the app adapter:
// '@/lib/server/price-sanity' starts with `import 'server-only'`, which throws
// outside a React Server Component - this script is plain Node under tsx, and
// importing the adapter broke the 2026-12-26T03:40Z snapshot run at its "Build
// the snapshot" step. workflows/lib/price-sanity.js is where the rule actually
// lives; the adapter is only a typed wrapper around it.
import { evaluatePriceSanity } from '../../workflows/lib/price-sanity.js';

/** Identical to app/api/inventory/v2/route.ts — the public column set, plus the
 *  two dates the card prints and the age report reads.
 *
 *  THE 30-DAY CLOCK NEEDS ITS DATES IN THE SELECT (2026-12-30). This list is what
 *  PostgREST returns, and the mapper builds `listedAt` from `published_at` and
 *  `reconfirmedAt` from `reconfirmed_at`. Neither column was selected, so every
 *  unit arrived with `listedAt: null`, `isListingExpired` failed open exactly as
 *  it is designed to for an undated row, and the builder kept every unit the
 *  detail read refuses. The catalogue advertised 181 units while the site served
 *  about 30 of them: the same rule, evaluated on two different inputs, because
 *  one reader was never given the dates.
 *
 *  A column that a rule reads is part of that rule's contract. If the rule ever
 *  grows a third date, it belongs here in the same commit. */
const COLUMNS =
  'id,ref_id,code,sbr_code,title,title_ar,compound,location_area,city,property_type,deal_type,price,price_currency,bedrooms,bathrooms,area_sqm,status,description,description_ar,finishing_type,furnishing_status,agent_name,amenities,images,img,tag,ai_score,latitude,longitude,featured,is_hot_deal,source_channel,pf_reference_number,publish_to_client,updated_at,published_at,reconfirmed_at';

/** THE THREE COLUMNS THAT ARE ONLY EVER USED BY A SERVED UNIT (2027-01-01).
 *
 *  The job reads every publish-gated row to decide which of them the site may
 *  carry, and about 300 of ~14,800 survive that decision. Only those carry a
 *  description into the payload (capped at 200 characters below) and amenities
 *  into the card. The sheet catalogue reads thirteen named fields and none of
 *  these three; no surface filter reads any of them either.
 *
 *  So they do not belong in the read that decides membership. They are fetched
 *  in a second pass, by id, for the units that survived. Measured 2026-12-17:
 *  the whole read is 13,107,661 bytes; description alone is most of it. */
const HEAVY_COLUMNS = ['description', 'description_ar', 'amenities'] as const;
const SLIM_COLUMNS = COLUMNS
  .split(',')
  .filter((c) => !(HEAVY_COLUMNS as readonly string[]).includes(c))
  .join(',');

/** The publish gate in PostgREST syntax: the same two predicates the public
 *  endpoints serve from. */
/**
 * AVAILABLE NOW IS ONE RULE (2026-12-26). This was `status=eq.active`, while
 * lib/inventory/public-surface.ts declares the surface as status in (active,
 * available) and the property page already serves both. Two answers to one
 * question: a row stored as 'available' had a page and was absent from the
 * catalogue and the map. The predicate now matches the module.
 */
const PREDICATE = 'status=in.(active,available)&publish_status=eq.PUBLISHABLE';
const PAGE = 1000;
/** 15,000 rows today; 60 pages is 60,000 — a runaway loop fails, never loops. */
const MAX_PAGES = 60;
/** Below this the catalogue is not plausible. Refuse to overwrite a good one. */
const MIN_UNITS = 1000;
/** The public payload is a subset by design (available + photographed), so it
 *  gets its own floor: 302 units measured 2026-12-18. Below this something is
 *  broken upstream, not merely a quiet week. */
const MIN_VISIBLE_UNITS = 100;

const SNAPSHOT_KV_KEY = 'inventory/snapshot.json.gz';

/** Bytes of JSON the database actually sent, per read pass. The whole point of
 *  this job is egress, and until now the run never said what its own read cost:
 *  it logged the payload it wrote, not the bytes it pulled. */
const readBytes = { slim: 0, heavy: 0, legacy: 0 };
let readPass: 'slim' | 'heavy' | 'legacy' = 'slim';

function log(msg: string) {
  console.log(`[snapshot] ${msg}`);
}

/* ── credential selection ──────────────────────────────────────────────────
 * Mirrors .github/workflows/deploy-cloudflare.yml: a real https://<ref>.supabase.co
 * URL and a key of at least 40 characters that is not a placeholder. The
 * NEXT_PUBLIC_* set wins when valid, the legacy SUPABASE_* set is the fallback.
 * Picking one set blindly is how a stale key silently becomes a 401.
 */
interface Credentials { name: string; url: string; key: string }

function validUrl(v: string | undefined): boolean {
  if (!v) return false;
  const clean = v.replace(/\/$/, '');
  if (/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(clean)) return true;
  // Loopback only, so the job can be exercised against a local PostgREST stub.
  // Never matches anything a CI secret would contain.
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(clean);
}

function validKey(v: string | undefined): boolean {
  if (!v) return false;
  if (v.length < 40) return false;
  if (v.startsWith('sb_publishable_')) return true;
  try { return JSON.parse(Buffer.from(v.split('.')[1], 'base64url').toString('utf8')).role === 'anon'; } catch { return false; }
}

function candidates(): Credentials[] {
  const out: Credentials[] = [];
  const pairs = [
    ['primary-publishable', process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY],
    ['primary-anon', process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY],
    ['legacy-publishable', process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY],
    ['legacy-anon', process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY],
  ] as const;
  for (const [name, url, key] of pairs) {
    if (validUrl(url) && validKey(key)) out.push({ name, url: url!.replace(/\/$/, ''), key: key! });
  }
  return out;
}

/** PostgREST takes the key in `apikey` always, and in `Authorization` only
 *  when it is a JWT. New-format sb_publishable_ keys are not JWTs, and sending
 *  one as a Bearer token makes PostgREST answer 401 even though the key is
 *  valid — the same failure the deploy preflight already documents. */
function headersFor(creds: Credentials, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { apikey: creds.key, accept: 'application/json', ...extra };
  if (creds.key.startsWith('eyJ')) h.authorization = `Bearer ${creds.key}`;
  return h;
}

async function pickCredentials(): Promise<Credentials> {
  const list = candidates();
  if (list.length === 0) {
    throw new Error('no usable Supabase credential set: need a https://<ref>.supabase.co URL and a non-placeholder key of >=40 chars in either NEXT_PUBLIC_* or SUPABASE_*');
  }
  const failures: string[] = [];
  for (const creds of list) {
    try {
      const res = await fetch(`${creds.url}/rest/v1/listings?select=id&${PREDICATE}&limit=1`, {
        headers: headersFor(creds, { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' }),
      });
      if (res.ok && /\/\d+$/.test(res.headers.get('content-range') ?? '')) {
        log(`using ${creds.name} credentials (host=${new URL(creds.url).host}, key_len=${creds.key.length})`);
        return creds;
      }
      failures.push(`${creds.name}: HTTP ${res.status}`);
    } catch (err) {
      failures.push(`${creds.name}: ${(err as Error).message}`);
    }
  }
  throw new Error(`no credential set passed the REST probe (${failures.join('; ')})`);
}

async function retry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      log(`${label} failed (attempt ${i + 1}/${attempts}): ${(err as Error).message}`);
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${label} failed`);
}

/** Exact row count for the publish-gated predicate. */
async function exactCount(creds: Credentials): Promise<number> {
  const res = await fetch(`${creds.url}/rest/v1/listings?select=id&${PREDICATE}&limit=1`, {
    headers: headersFor(creds, { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' }),
  });
  if (!res.ok) throw new Error(`count query ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const range = res.headers.get('content-range') || '';
  const total = Number(range.split('/')[1]);
  if (!Number.isFinite(total) || total < 0) throw new Error(`count query returned no usable content-range (${range || 'empty'})`);
  return total;
}

/** Keyset pagination on id — deterministic, no offset drift, terminates on a
 *  short page, and fails loudly rather than looping. */
async function readAllRows(creds: Credentials, expected: number, columns: string = COLUMNS): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  const ids = new Set<string>();
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(`${creds.url}/rest/v1/listings`);
    url.searchParams.set('select', columns);
    for (const pair of PREDICATE.split('&')) {
      const [k, v] = pair.split('=');
      url.searchParams.set(k, v);
    }
    if (after) url.searchParams.set('id', `gt.${after}`);
    url.searchParams.set('order', 'id.asc');
    url.searchParams.set('limit', String(PAGE));

    const batch = await retry(`page ${page}`, async () => {
      const res = await fetch(url.toString(), { headers: headersFor(creds) });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      const text = await res.text();
      readBytes[readPass] += Buffer.byteLength(text, 'utf8');
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('non-array page');
      return data as Record<string, unknown>[];
    });

    for (const row of batch) if (typeof row.id === 'string') ids.add(row.id);
    rows.push(...batch);
    log(`page ${page}: ${batch.length} rows (${rows.length}/${expected}, ${ids.size} distinct ids)`);
    if (batch.length < PAGE) break;
    const last = batch[batch.length - 1]?.id;
    if (typeof last !== 'string' || !last) throw new Error('page full but last row has no id — cannot page safely');
    after = last;
    if (page === MAX_PAGES - 1) throw new Error(`hit the ${MAX_PAGES}-page cap without a short page`);
  }
  return rows;
}

/** The heavy columns for the units that survived the surface filters.
 *
 *  Keyset paging is unnecessary here: the list is ~300 ids and PostgREST takes
 *  them in one `in.(...)`. It is chunked anyway so a quiet week that leaves a
 *  few thousand servable units cannot produce a URL long enough to be refused.
 */
async function readHeavyRows(creds: Credentials, ids: string[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const CHUNK = 150;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const url = new URL(`${creds.url}/rest/v1/listings`);
    url.searchParams.set('select', `id,${HEAVY_COLUMNS.join(',')}`);
    url.searchParams.set('id', `in.(${chunk.join(',')})`);
    url.searchParams.set('limit', String(CHUNK));
    const batch = await retry(`heavy ${i / CHUNK}`, async () => {
      const res = await fetch(url.toString(), { headers: headersFor(creds) });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      const text = await res.text();
      readBytes.heavy += Buffer.byteLength(text, 'utf8');
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('non-array heavy page');
      return data as Record<string, unknown>[];
    });
    out.push(...batch);
  }
  return out;
}

async function readCompounds(creds: Credentials): Promise<Record<string, unknown>[]> {
  return retry('compounds', async () => {
    const res = await fetch(`${creds.url}/rest/v1/compounds?select=name,lat,lng,zone&limit=1000`, { headers: headersFor(creds) });
    if (!res.ok) throw new Error(`${res.status}`);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  });
}

function buildPayload(rows: Record<string, unknown>[], compounds: Record<string, unknown>[]) {
  const mapped = mapPublicInventoryPage(rows, compounds);
  // Same dedup the live route applies (code, case-insensitive). The counts
  // before and after this step are logged: a big drop means the source has
  // duplicate unit codes, which is a data question, not a silent subtraction.
  const seen = new Set<string>();
  const deduped = mapped.filter((u) => {
    const key = String(u.code || u.id || '').trim().toUpperCase();
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // PUBLIC VISIBILITY (owner instruction 2026-12-18, 3:41pm).
  //
  // The site carries only the units that are available now AND have a real
  // photo. Everything else stays in the database and is served on demand: the
  // client names a compound and /api/inventory/sheets/compound returns that
  // compound's units as an Excel sheet, with the photo ask on top.
  //
  // "Available now" is the same two predicates this job already reads by
  // (status = active, publish_status = PUBLISHABLE) — the row is live and
  // publish-gated. "Has a real photo" is the mapper's own hasPhoto: an https
  // photo URL in img/images that is not a stock or placeholder host, i.e. the
  // same test that decides whether the site can render the unit at all.
  //
  // Measured 2026-12-18 before this landed: 14,777 publish-gated rows, 302 with
  // a real photo, 298 of those with three or more.
  //
  // WHAT THE SNAPSHOT CARRIES (2026-12-22): the WHOLE photographed surface, not
  // the curated hundred. The site carries exactly this set — one page each, in
  // the sitemap, browsable — so the object every public surface reads has to be
  // that set, or the sitemap and the catalogue disagree again. The owner's
  // 4:35pm ranking still decides what the interface shows first, and travels as
  // `curated` on each unit.
  // WHAT THE SITE ACTUALLY SERVES (2026-12-26). Every consumer applies four
  // tests on top of the photographed set: a real photo, a URL-safe code, the
  // client switch, and a sane price (/api/listings/count, app/sitemap.ts and
  // readPublicListing all do exactly these). The payload used to carry the
  // pre-filter set and report count = units.length, which is why the snapshot
  // said 226 while the site served 225. The same four tests run here, BEFORE
  // the selection is computed, so the payload, its count, its selection
  // numbers, the catalogue, the sitemap and the home figure agree by
  // construction instead of by coincidence — and production-smoke's
  // "served must equal photographedPool" holds on the builder's own numbers.
  // Filtering first also means selectPublicSurface never ranks a row the site
  // cannot serve, so curatedOnMap counts only servable units.
  // WHY EACH ROW LEFT (2026-12-27). One lumped number cannot answer "why did the
  // count move", and inferring it from the totals is how a 43-row drop got
  // explained by a 6-row rule. Every row is attributed to the first rule it
  // fails, in this order, and the counts are logged together with the total so
  // the arithmetic closes: visible + sheet + dropped = deduped.
  type Rule = 'photo' | 'code' | 'client_switch' | 'price_ceiling' | 'rent_floor' | 'gone';
  const drops: Record<Exclude<Rule, 'photo'>, number> = {
    code: 0, client_switch: 0, price_ceiling: 0, rent_floor: 0, gone: 0,
  };
  /** Rows that carry no usable date at all. They are served (the card simply
   *  prints no date), and they are counted separately so "no date" never hides
   *  inside "not old". */
  let undatedRows = 0;
  /** Rows served whose ad is older than the re-confirmation window. Counted, not
   *  dropped: since the owner's ruling of 2026-12-30 an old ad is a prompt to
   *  re-confirm, never a reason to hide a unit the owner has not said is gone. */
  let agedServed = 0;
  const firstFailingRule = (u: unknown): Rule | null => {
    const row = u as unknown as Record<string, unknown>;
    if (!isPublishableCode(String(row.code ?? row.id ?? ''))) return 'code';
    if (!isClientPublished({ publishToClient: row.publishToClient })) return 'client_switch';
    if ((evaluatePriceSanity({
      price: (row.price as number | null) ?? null,
      areaSqm: (row.area as number | null) ?? null,
      currency: (row.priceCurrency as string | null) ?? null,
    }) as { verdict?: string }).verdict === 'gate') return 'price_ceiling';
    if (isRentBelowFloor({ price: row.price, currency: row.priceCurrency, dealType: row.dealType })) return 'rent_floor';
    // GONE, NOT OLD (owner ruling, 2026-12-30). "A unit stays available until the
    // owner tells me it is rented." A row leaves the catalogue when its own
    // status says sold, rented or withdrawn. It does NOT leave because its ad is
    // older than 30 days - that rule is what made a catalogue of 181 available
    // units serve 30 pages.
    //
    // The read predicate above already refuses anything outside the available
    // vocabulary, so this test is the second half of one sentence rather than a
    // second filter: whatever the predicate lets through is not gone, and this
    // says so in the code the reviewer reads.
    if (isListingGone(row)) return 'gone';
    //
    // The date is still read, and still travels: the card prints it, and the two
    // counters below report how many served units have no date and how many are
    // past the re-confirmation window. Both are data-quality numbers, never a
    // reason to drop a unit.
    //
    // BOTH SHAPES ARE PASSED because the mapper emits camelCase while the raw row
    // is snake_case, and a row that reaches this filter without the mapper must
    // still be dated rather than silently treated as undated.
    const age = listingAgeDays({
      publishedAt: row.listedAt,
      published_at: row.published_at,
      reconfirmedAt: row.reconfirmedAt,
      reconfirmed_at: row.reconfirmed_at,
      createdAt: row.createdAt,
      created_at: row.created_at,
    });
    if (age === null) undatedRows += 1;
    else if (age > LISTING_FRESH_DAYS) agedServed += 1;
    if (!hasPublicPhoto({ img: row.img, images: row.images })) return 'photo';
    return null;
  };

  const servable: typeof deduped = [];
  const photoOnly: typeof deduped = [];
  for (const u of deduped) {
    const rule = firstFailingRule(u);
    if (rule === null) servable.push(u);
    else if (rule === 'photo') photoOnly.push(u);
    else drops[rule] += 1;
  }
  const droppedTotal = Object.values(drops).reduce((a, b) => a + b, 0);
  if (servable.length !== deduped.length) {
    log(`surface filters: ${deduped.length} rows -> ${servable.length} visible, ${photoOnly.length} sheet (no real photo); dropped ${droppedTotal}: code ${drops.code}, client switch ${drops.client_switch}, price ceiling ${drops.price_ceiling}, rent floor ${drops.rent_floor}, gone ${drops.gone}; served undated ${undatedRows}, served past ${LISTING_FRESH_DAYS}d ${agedServed}`);
  }

  const selection = selectPublicSurface(servable as never);
  const units = selection.units as typeof deduped;
  for (const unit of units) {
    (unit as { curated?: boolean }).curated = selection.curatedIds.has(String(unit.id));
  }

  // S42 (2026-12-28): the catalogue payload carries a 200-character description
  // snippet, not the full text. The live mapper in app/api/inventory/route.ts
  // caps the same two fields, but this snapshot is built here from PostgREST
  // rows and shipped to Workers KV without passing through that mapper, so
  // without this loop the feed keeps every full description and the change saves
  // nothing on the surface that actually carries the egress. Measured before the
  // cap: 182 rows, 70,450 characters of English description and 45,528 of
  // Arabic, 162 of the 182 rows over 200. The detail endpoint keeps the whole
  // text, and the same 200 is used in both places so they cannot drift.
  const LIST_DESCRIPTION_CHARS = 200;
  const capDescription = (value: unknown): unknown => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (trimmed.length <= LIST_DESCRIPTION_CHARS) return trimmed;
    return `${trimmed.slice(0, LIST_DESCRIPTION_CHARS).trimEnd()}\u2026`;
  };
  for (const unit of units) {
    const row = unit as unknown as Record<string, unknown>;
    if ('description' in row) row.description = capDescription(row.description);
    if ('descriptionAr' in row) row.descriptionAr = capDescription(row.descriptionAr);
  }

  // Curated first, then the pager's display order, so a limited consumer (the
  // home page deck) sees the interface's own showcase before the tail.
  units.sort((a, b) =>
    Number(Boolean((b as { curated?: boolean }).curated)) - Number(Boolean((a as { curated?: boolean }).curated))
    || Number(Boolean(b.hasPhoto)) - Number(Boolean(a.hasPhoto))
    || (b.price || 0) - (a.price || 0));

  // After the pre-filter, selection.units is exactly the servable set, so the
  // payload and its own selection block cannot disagree again.
  const served = units;

  // THE SHEET CATALOGUE (owner rule, 2026-12-26): "units without a photo are
  // read like the Excel sheet, and when a client is interested in the details we
  // get a photo." The complement of `served` inside the publish-gated set: the
  // same three tests pass and the photo test is the only one that fails. Rows
  // that fail the code, client or price test stay out of both lists - those are
  // not "no photo yet", they are rows the site must not carry at all.
  // The sheet is the photo-only complement, computed in the same pass above, so
  // the two lists cannot disagree about who failed what. The 30-day clock is
  // deliberately not applied here: the sheet has no page, and its rows are the
  // leads a person asks about, not URLs a crawler follows.
  const sheetRows = photoOnly
    .map((u) => {
      const row = u as unknown as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
      return {
        id: String(row.id ?? row.code ?? ''),
        code: text(row.code),
        compound: text(row.compound) ?? text(row.location),
        area: typeof row.area === 'number' && row.area > 0 ? row.area : null,
        beds: typeof row.beds === 'number' && row.beds > 0 ? row.beds : null,
        bath: typeof row.bath === 'number' && row.bath > 0 ? row.bath : null,
        price: typeof row.price === 'number' && row.price > 0 ? row.price : 0,
        currency: text(row.priceCurrency),
        type: text(row.propertyType),
        deal: row.mode === 'rent' ? 'rent' : 'sale',
        finishing: text(row.finishing),
        status: text(row.status),
        updatedAt: text(row.updatedAt),
      };
    });

  const segments: Record<string, number> = { total: served.length, owners_rent: 0, owners_buy: 0, broker_rent: 0, broker_buy: 0, unknown: 0 };
  const compoundCounts: Record<string, number> = {};
  const compoundSheetCounts: Record<string, number> = {};
  for (const u of served) {
    const segment = u.segment && u.segment in segments ? u.segment : 'unknown';
    segments[segment]++;
    const key = u.compound || u.location || 'Unknown';
    compoundCounts[key] = (compoundCounts[key] || 0) + 1;
    if (!u.hasPhoto) compoundSheetCounts[key] = (compoundSheetCounts[key] || 0) + 1;
  }

  return { mappedCount: mapped.length, dedupedUnits: deduped, sheetRows, payload: {
    generatedAt: new Date().toISOString(),
    source: 'snapshot',
    count: served.length,
    complete: true,
    segments,
    compoundCounts,
    compoundSheetCounts,
    observedUniqueTotal: served.length,
    // Rows the site hides only because they have no real photo. Named for what
    // it is: before 2026-12-27 this number was "everything that did not make
    // the surface", which quietly bundled the code, client, price, rent-floor
    // and freshness refusals into a photo count.
    hiddenWithoutPhoto: photoOnly.length,
    /** Every row that left, attributed to the first rule it failed. The five
     *  numbers plus `hiddenWithoutPhoto` and the visible count add up to the
     *  rows read, so "why did the count move" is answered from the object
     *  itself rather than by inferring it from a total. */
    droppedByRule: { ...drops, droppedTotal },
    /** Rows served with no usable date. A number that grows is a data problem
     *  (missing published_at), not a quiet week. */
    undatedServed: undatedRows,
    /** Rows served whose ad is older than the re-confirmation window. Reported so
     *  the owner can see what wants re-confirming, without the builder taking the
     *  unit down on its own. */
    agedServed,
    selection: {
      rule: 'the whole available-with-photos surface; the map curates owner-direct first, then the best 100 of the rest',
      photographedPool: selection.poolCount,
      ownerDirect: selection.ownerCount,
      bestOfTheRest: selection.bestCount,
      curatedOnMap: selection.curatedIds.size,
      leftOutToSheet: selection.leftOut,
    },
    subset: false,
    // PUBLIC BOUNDARY (2026-12-31). This body is written to Workers KV once a
    // day and streamed back to /api/inventory without passing through the
    // route's mapper - which is why the route's own stripping did not clean the
    // endpoint that actually answers. Staff names, the sheet's raw location
    // string and the moderation switch come off here, and the pin is snapped to
    // the same ~200 m grid (lib/inventory/public-geo.ts).
    units: served.map(toPublicUnit),
  } };
}

async function main() {
  const started = Date.now();
  const creds = await pickCredentials();

  const expected = await exactCount(creds);
  log(`database says ${expected} publish-gated rows`);
  if (expected < MIN_UNITS) throw new Error(`only ${expected} rows (< ${MIN_UNITS}) — refusing to write a snapshot`);

  // TWO PASSES, ONE PAYLOAD (2027-01-01). The first read decides membership and
  // costs the slim column set; the second fetches the three heavy columns for
  // the ~300 units that survived. buildPayload is pure, so running it once on
  // the slim rows to learn which ids survived costs CPU and no bytes.
  const [rows, compounds] = await Promise.all([readAllRows(creds, expected, SLIM_COLUMNS), readCompounds(creds)]);
  const survivors = buildPayload(rows, compounds).payload.units
    .map((u) => String((u as { id?: unknown }).id ?? ''))
    .filter(Boolean);
  const heavy = await readHeavyRows(creds, survivors);
  const heavyById = new Map(heavy.map((r) => [String(r.id), r]));
  let merged = 0;
  for (const row of rows) {
    const extra = heavyById.get(String(row.id));
    if (extra) { Object.assign(row, extra); merged += 1; }
  }
  log(`two-phase read: ${rows.length} slim rows (${readBytes.slim}B) + heavy columns for ${merged}/${survivors.length} servable units (${readBytes.heavy}B) = ${readBytes.slim + readBytes.heavy}B out of the database`);

  // HARD GATE: the rows actually read must equal the count the database gave
  // for the same predicate. A partial traversal cannot pass this.
  if (rows.length !== expected) {
    throw new Error(`read ${rows.length} rows but the database says ${expected} match — partial read, keeping the previous snapshot`);
  }
  const distinctIds = new Set(rows.map((r) => String(r.id))).size;
  if (distinctIds !== rows.length) throw new Error(`read ${rows.length} rows but only ${distinctIds} distinct ids — paging overlapped`);

  const { mappedCount, dedupedUnits, sheetRows, payload } = buildPayload(rows, compounds);

  // --compare: run the OLD read as well, in the same process, against the same
  // rows, and prove the two payloads are identical. This is the gate for the
  // two-phase read: a byte-identical payload for the servable units, or the run
  // fails with the first unit and field that differ rather than two hashes and
  // a mystery. It costs one extra full traversal, so it is a probe, not the
  // daily job.
  if (process.argv.includes('--compare')) {
    readPass = 'legacy';
    const legacyRows = await readAllRows(creds, expected);
    readPass = 'slim';
    const legacy = buildPayload(legacyRows, compounds);
    const strip = (p: { units: unknown[] } & Record<string, unknown>) =>
      JSON.stringify({ ...p, generatedAt: 'fixed-for-comparison' });
    const before = strip(legacy.payload as never);
    const after = strip(payload as never);
    log(`compare: legacy_json=${before.length}B two_phase_json=${after.length}B equal=${before === after}`);
    log(`compare: read cost legacy=${readBytes.legacy}B two_phase=${readBytes.slim + readBytes.heavy}B saved=${readBytes.legacy - readBytes.slim - readBytes.heavy}B`);
    if (before !== after) {
      const lu = legacy.payload.units as Array<Record<string, unknown>>;
      const nu = payload.units as Array<Record<string, unknown>>;
      const len = Math.max(lu.length, nu.length);
      let first = -1;
      for (let i = 0; i < len; i++) {
        if (JSON.stringify(lu[i]) !== JSON.stringify(nu[i])) { first = i; break; }
      }
      if (first === -1) {
        const keys = new Set([...Object.keys(legacy.payload), ...Object.keys(payload)]);
        const differing = [...keys].filter(
          (k) => k !== 'generatedAt' && k !== 'units'
            && JSON.stringify((legacy.payload as Record<string, unknown>)[k])
              !== JSON.stringify((payload as Record<string, unknown>)[k]),
        );
        log(`compare: units identical (${lu.length}), metadata differs: ${differing.join(',') || 'none found'}`);
      } else {
        const a = lu[first] ?? {};
        const b = nu[first] ?? {};
        const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
        const fields = [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
        log(`compare: FIRST DIFF index=${first} legacy_id=${String(a.id ?? '(none)')} two_phase_id=${String(b.id ?? '(none)')} fields=${fields.join(',') || 'none found'}`);
      }
      throw new Error('compare: the two-phase read does not reproduce the payload — refusing to write a snapshot');
    }
    log('compare: identical, byte for byte, with generatedAt fixed');
  }

  // R52 (2026-12-31). The line that explains the count prints BEFORE the floor
  // gate, not after it. It sat after, so a run that refused printed one sentence
  // - "only N units have a photo (< 100)" - and nothing about the rows it had
  // read, the units without a real photo, or the rows the other rules dropped.
  // A failing gate has to carry the numbers it compared: without them the only
  // person who can read the failure is the one who already knows the answer.
  log(`rows=${rows.length}/${expected} distinct_ids=${distinctIds} mapped=${mappedCount} units_after_code_dedup=${dedupedUnits.length} visible_with_photo=${payload.units.length} sheet_rows=${sheetRows.length} (hidden: ${dedupedUnits.length - payload.units.length} without a real photo)`);
  if (payload.units.length < MIN_VISIBLE_UNITS) {
    throw new Error(
      `only ${payload.units.length} units have a photo (< ${MIN_VISIBLE_UNITS}) — refusing to publish a storefront that thin; `
        + `${dedupedUnits.length - payload.units.length} of ${dedupedUnits.length} publish-gated units have no real photo; dropped by rule ${JSON.stringify(payload.droppedByRule)}`,
    );
  }

  const json = JSON.stringify(payload);
  const plain = Buffer.from(json, 'utf8');
  const gz = gzipSync(plain, { level: 9 });
  const sha256 = createHash('sha256').update(plain).digest('hex');

  log(`json=${plain.length}B gzip=${gz.length}B (${(100 * gz.length / plain.length).toFixed(1)}%) in ${Math.round((Date.now() - started) / 1000)}s`);

  const metadata = {
    generatedAt: payload.generatedAt,
    count: payload.units.length,
    rowsRead: rows.length,
    rowsExpected: expected,
    bytes: plain.length,
    gzipBytes: gz.length,
    sha256,
    keySet: creds.name,
    source: 'postgrest',
    /** Rows the public payload leaves out because they have no real photo.
     *  They are still in the database; they are served per compound as a sheet. */
    hiddenWithoutPhoto: payload.hiddenWithoutPhoto,
    /** Rows written to inventory/sheet.json: publish-gated, no real photo, and
     *  passing the code / client / price tests. What the browse page draws as
     *  sheet rows. */
    sheetRows: sheetRows.length,
    /** The catalogue must equal the set of unit URLs that answer 200. This is the
     *  number the detail read is expected to serve, recorded next to the count so
     *  a divergence is visible in the run's own metadata instead of only on the
     *  live site (2026-12-30). */
    droppedByRule: payload.droppedByRule,
    undatedServed: payload.undatedServed,
    agedServed: payload.agedServed,
  };

  // ATLAS MODEL. /atlas used to page the whole table on every render (14,779
  // rows x 20 columns, 15 requests, 5-6.7 s measured 2026-12-18) because
  // revalidate = 900 does not hold on this deployment. The page needs one row
  // per compound, so the reduction happens here, once a day.
  //
  // BUILT FROM THE DEDUPED SET, NOT THE VISIBLE SET (2026-12-18): /atlas is a
  // market view — a median price per compound — not the list of units on offer.
  // Reducing only the 302 photographed units would compute a compound's price
  // from two or three rows and hide every compound that has no photographed
  // unit today. The inventory list stays photo-gated; the market view keeps its
  // coverage.
  const atlas = buildAtlasLiveData(dedupedUnits, payload.generatedAt);
  if (!atlas) throw new Error('atlas reduction produced no compounds — refusing to publish an empty atlas');

  const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : '/tmp/inventory-snapshot.json.gz';
  await writeFile(out, gz);
  await writeFile(`${out}.meta.json`, JSON.stringify(metadata, null, 2));
  await writeFile(`${out}.atlas.json`, JSON.stringify(atlas));
  // THE SHEET CATALOGUE. Its own key, written from the same read as the
  // snapshot, so a unit is a card or a row and never both. Plain JSON (not
  // gzipped): the reader inflates either form, and wrangler uploads a path.
  const sheet = { generatedAt: payload.generatedAt, count: sheetRows.length, rows: sheetRows };
  const sheetJson = JSON.stringify(sheet);
  await writeFile(`${out}.sheet.json`, sheetJson);
  log(`wrote ${out} (${gz.length}B), ${out}.meta.json, ${out}.atlas.json (${atlas.compounds.length} compounds, ${atlas.totalUnits} units) and ${out}.sheet.json (${sheetRows.length} rows, ${Buffer.byteLength(sheetJson)}B)`);
  log(`KV keys: ${SNAPSHOT_KV_KEY}, inventory/atlas.json and inventory/sheet.json`);
}

main().catch((err) => {
  console.error(`[snapshot] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
