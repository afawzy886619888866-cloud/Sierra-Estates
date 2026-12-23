import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { getSupabase } from '@sierra-estates/db';
import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import { mediansFromRows, scoreOf } from '@/lib/inventory/score-listing';
import {
  CONCIERGE_CONTACT_NAME,
  CONCIERGE_PHONE,
  CONCIERGE_WA_LINK,
  redactOwnerCsv,
  scrubOwnerContactText,
} from '@/lib/server/owner-privacy';
import { logger } from '@/lib/logger';

/**
 * ONE COMPOUND, ONE SHEET (owner instruction 2026-12-18, 3:41pm).
 *
 * The site carries only the units that are available now and have photos.
 * Everything else stays in the database and is served on demand: the client
 * names a compound, and this returns that compound's units as an Excel sheet.
 * If they then ask for photos, that is /api/inventory/request-photos, which
 * already exists and is not duplicated here.
 *
 * WHAT IS IN THE SHEET (corrected 2026-12-23)
 *   THE SUPERSET OF THE SITE, not a copy of it. The site carries only the
 *   units that are available now AND have photos; this sheet carries the
 *   compound's available-now units WHETHER OR NOT THEY PUBLISHED and whether
 *   or not they have a photo. It used to filter on publish_status
 *   'PUBLISHABLE' — the site's own gate — which made the file the same rows as
 *   the site in another format: a row refused for a missing contact, a low
 *   quality score or a stale verification was in neither place, and the sheet
 *   implemented nothing. The Missing column now also carries the publish
 *   status when the row is not published, so the file says why each row is
 *   where it is. A Photos column says how many real photo URLs each row has,
 *   so the client can see what is photographed and what needs requesting.
 *
 * WHAT IS NOT IN IT
 *   Owner and broker contact details. This route never selects those columns,
 *   and every free-text cell goes through the same owner-contact scrubber the
 *   public export uses, so a phone number typed into a title cannot leak.
 *   Nothing is invented: an empty cell is an empty cell.
 *
 * COMPOUND MATCHING
 *   Case-insensitive, on compound OR location_area, because the live labels are
 *   dirty (measured 2026-12-18: "New Cairo", "new-cairo" and "New Cairo
 *   (General)" are the same place). A partial name is accepted on purpose so
 *   "mivida" finds "Mivida" and "Mevida"; the sheet states which pattern it
 *   matched so nobody mistakes a substring result for an exact one.
 */

const PAGE = 1000;
/** A compound is hundreds of units, not tens of thousands. Past this the
 *  request is not a compound sheet and the route fails loudly instead of
 *  silently truncating a client's inventory. */
const MAX_ROWS = 10_000;

const SELECT =
  'ref_id,code,sbr_code,title,compound,location_area,city,property_type,deal_type,price,price_currency,area_sqm,bedrooms,bathrooms,finishing_type,status,images,img,updated_at,source_channel,publish_status,publish_to_client';

interface SheetRow {
  ref_id?: string | null;
  code?: string | null;
  sbr_code?: string | null;
  title?: string | null;
  compound?: string | null;
  location_area?: string | null;
  city?: string | null;
  property_type?: string | null;
  deal_type?: string | null;
  price?: number | null;
  price_currency?: string | null;
  area_sqm?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  finishing_type?: string | null;
  status?: string | null;
  images?: unknown;
  img?: unknown;
  updated_at?: string | null;
  source_channel?: string | null;
  publish_status?: string | null;
  publish_to_client?: boolean | null;
}

const HEADERS = [
  'Code',
  'Title',
  'Compound',
  'Zone',
  'PropertyType',
  'DealType',
  'Price',
  'Currency',
  'AreaSqm',
  'Bedrooms',
  'Bathrooms',
  'Finishing',
  'Photos',
  // WHAT THIS ROW IS MISSING (owner instruction 2026-12-18: "honest about what
  // is missing on each row rather than dropping it"). A row with no price or no
  // photo is kept and labelled, never filtered out of the file.
  'Missing',
  'Status',
  'UpdatedAt',
] as const;

/** Spreadsheet-safe text: never let a cell be executed as a formula. */
function safeCell(value: unknown): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  const raw = String(value);
  const guarded = /^[\s]*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return scrubOwnerContactText(guarded);
}

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'compound';
}

function photoCount(row: SheetRow): number {
  return listingPhotoLinks(row.img, row.images).length;
}

/** What a row is missing, named the way the client sees it. The completeness
 *  rule is the owner's own field list minus phone (the public export carries no
 *  phone): price, area, bedrooms, compound, photos. */
function missingSheetFields(row: SheetRow): string[] {
  const missing: string[] = [];
  if (!(Number(row.price) > 0)) missing.push('price');
  if (!(Number(row.area_sqm) > 0)) missing.push('area');
  if (!(Number(row.bedrooms) > 0)) missing.push('bedrooms');
  if (!String(row.compound ?? '').trim()) missing.push('compound');
  if (photoCount(row) === 0) missing.push('photos');
  // WHY THIS ROW IS NOT ON THE SITE. The sheet is the superset, so a row the
  // publish gate holds back is still in the file and says so here instead of
  // being silently absent from both places.
  const publishStatus = String(row.publish_status ?? '').trim();
  if (publishStatus !== 'PUBLISHABLE') {
    missing.push(publishStatus ? `not published (${publishStatus})` : 'not published');
  }
  return missing;
}

async function readCompoundRows(compound: string): Promise<{ rows: SheetRow[]; complete: boolean }> {
  const supabase = getSupabase();
  // PostgREST's `or` syntax treats commas and parentheses as its own grammar, so
  // a compound called "New Cairo (General)" would break the filter. Two plain
  // reads, merged here, have no grammar to break.
  const pattern = `%${compound.replace(/[%,()*]/g, ' ').replace(/\s+/g, ' ').trim()}%`;
  const rows: SheetRow[] = [];
  const seen = new Set<string>();
  let complete = true;

  for (const column of ['compound', 'location_area'] as const) {
    let columnComplete = false;
    for (let page = 0; page * PAGE < MAX_ROWS; page++) {
      const from = page * PAGE;
      const { data, error } = await supabase
        .from('listings')
        .select(SELECT)
        // PUBLISH GATE: the same two predicates every public surface serves from.
        .in('status', ['active', 'available'])
        .ilike(column, pattern)
        // STABLE PAGES (2026-12-22). This ordered by updated_at, a column the
        // ingest pipeline rewrites constantly: rows move between pages while the
        // read is walking them, so a row lands on two pages (and is dropped by
        // the dedupe) while another is skipped entirely. Measured on Mivida:
        // 1,263 rows on one call, 1,231 on the next, same compound, minutes
        // apart. Ordering by the immutable id makes every page boundary stable;
        // the newest-first presentation is applied after the read.
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);

      if (error) {
        // ONE RETRY, THEN FAIL LOUDLY (2026-12-22). A single failed page used to
        // turn the whole client download into a 503: measured that evening,
        // Madinaty answered 503 on one call and 200 with 1,079 rows on the next,
        // and Mivida failed once in six. A retry rides out a saturated database;
        // a second failure still fails, because a short sheet is worse than none.
        const retry = await supabase
          .from('listings')
          .select(SELECT)
          .in('status', ['active', 'available'])
          .ilike(column, pattern)
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1);
        if (retry.error) throw new Error(retry.error.message);
        const rawRetry = (Array.isArray(retry.data) ? retry.data : []) as SheetRow[];
        const retryBatch = rawRetry.filter(
          (row) => (row as { publish_to_client?: unknown }).publish_to_client !== false,
        );
        for (const row of retryBatch) {
          const key = String(row.code || row.ref_id || row.sbr_code || '').trim().toUpperCase();
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          rows.push(row);
        }
        if (rawRetry.length < PAGE) {
          columnComplete = true;
          break;
        }
        continue;
      }
      // STAFF MODERATION (2026-12-22): a row switched off for clients is not in
      // a client file either. The sheet is a public surface; the flag applies.
      const rawBatch = (Array.isArray(data) ? data : []) as SheetRow[];
      const batch = rawBatch.filter(
        (row) => (row as { publish_to_client?: unknown }).publish_to_client !== false,
      );
      for (const row of batch) {
        const key = String(row.code || row.ref_id || row.sbr_code || '').trim().toUpperCase();
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        rows.push(row);
      }
      if (rawBatch.length < PAGE) {
        columnComplete = true;
        break;
      }
    }
    if (!columnComplete) complete = false;
  }

  // Presentation order: newest first, the same order the client saw before —
  // but computed over a complete, stable read instead of a moving one.
  rows.sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));

  return { rows, complete };
}

function buildWorkbook(compound: string, rows: SheetRow[], complete: boolean): ArrayBuffer {
  const sheetRows: Array<Array<string | number>> = [HEADERS as unknown as string[]];
  for (const row of rows) {
    sheetRows.push([
      safeCell(row.code || row.ref_id || row.sbr_code),
      safeCell(row.title),
      safeCell(row.compound),
      safeCell(row.location_area || row.city),
      safeCell(row.property_type),
      safeCell(row.deal_type),
      safeCell(row.price ?? ''),
      safeCell(row.price_currency || ''),
      safeCell(row.area_sqm ?? ''),
      safeCell(row.bedrooms ?? ''),
      safeCell(row.bathrooms ?? ''),
      safeCell(row.finishing_type),
      photoCount(row),
      safeCell(missingSheetFields(row).join(', ') || 'none'),
      safeCell(row.status),
      safeCell(row.updated_at),
    ]);
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!cols'] = [
    { wch: 14 }, { wch: 44 }, { wch: 24 }, { wch: 18 }, { wch: 14 },
    { wch: 10 }, { wch: 14 }, { wch: 9 }, { wch: 10 }, { wch: 9 },
    { wch: 10 }, { wch: 14 }, { wch: 8 }, { wch: 22 }, { wch: 10 }, { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Units');

  // The second sheet is the honest footer: what this file is, what it is not,
  // and how to ask for the photos the Photos column shows as 0.
  const withPhotos = rows.filter((row) => photoCount(row) > 0).length;
  const published = rows.filter((row) => String(row.publish_status ?? '') === 'PUBLISHABLE').length;
  // ON THE SITE IS NOT THE SAME AS PASSED THE GATE. The site also needs a real
  // photo, so a row can be publish-gated and still have no page. The two lines
  // are separate for that reason: a file that called all 846 of Mivida's gated
  // rows "on the site" would be wrong about 830 of them.
  const onSite = rows.filter(
    (row) => String(row.publish_status ?? '') === 'PUBLISHABLE' && photoCount(row) > 0,
  ).length;
  const notes: Array<Array<string | number>> = [
    ['Compound', compound],
    ['Units in this sheet', rows.length],
    ['With photos on file', withPhotos],
    ['Passed the publish gate', published],
    ['Did not pass the gate (the reason is in the Missing column)', rows.length - published],
    ['On the public site (gate passed and photographed)', onSite],
    ['Without photos (request them)', rows.length - withPhotos],
    ['Read complete', complete ? 'yes' : 'no — the read stopped at the row cap, ask us for the rest'],
    ['Source', 'Sierra Estates live inventory — every available-now unit of this compound, published or not'],
    ['Contact details', 'Owner and broker contacts are not published in this file'],
    ['Missing column', 'Names what each row is missing (price, area, bedrooms, compound, photos) and, when the row did not pass the publish gate, the status that held it back. A row is never dropped for being incomplete.'],
    ['Request photos', `${CONCIERGE_CONTACT_NAME} · ${CONCIERGE_PHONE} · ${CONCIERGE_WA_LINK}`],
    ['Note', 'Availability and photos are confirmed with an advisor before any decision.'],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(notes), 'About this sheet');

  // `type: 'array'` returns an ArrayBuffer, which is a valid Response body on
  // both runtimes. `type: 'buffer'` returns a Node Buffer, and a Buffer is NOT
  // assignable to BodyInit under this app's type-check (TS2345 at the return
  // below) even though it is a Uint8Array at runtime — the CI failure on
  // 2026-12-18. Casting to Buffer was the mistake; asking for an ArrayBuffer
  // is the fix, not a cast.
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
}

function buildCsv(rows: SheetRow[]): string {
  const lines: string[] = [HEADERS.join(',')];
  const escape = (value: unknown): string => {
    const raw = String(safeCell(value));
    return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
  };
  for (const row of rows) {
    lines.push(
      [
        row.code || row.ref_id || row.sbr_code,
        row.title,
        row.compound,
        row.location_area || row.city,
        row.property_type,
        row.deal_type,
        row.price,
        row.price_currency,
        row.area_sqm,
        row.bedrooms,
        row.bathrooms,
        row.finishing_type,
        photoCount(row),
        missingSheetFields(row).join(', ') || 'none',
        row.status,
        row.updated_at,
      ]
        .map(escape)
        .join(','),
    );
  }
  // Same doctrine as the master export: a free-text phone is scrubbed, not shown.
  return redactOwnerCsv(`${lines.join('\n')}\n`);
}

/** GET /api/inventory/sheets/compound?name=<compound>&format=xlsx|csv|json */
export async function serveCompoundInventorySheet(request: NextRequest): Promise<NextResponse> {
  const params = new URL(request.url).searchParams;
  const compound = (params.get('name') || params.get('compound') || '').trim();
  const rawFormat = (params.get('format') || 'xlsx').toLowerCase();
  const format = rawFormat === 'csv' ? 'csv' : rawFormat === 'json' ? 'json' : 'xlsx';

  if (!compound) {
    return NextResponse.json(
      { error: 'compound_required', detail: 'Pass ?name=<compound> so the sheet is one compound, not the catalogue.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const { rows, complete } = await readCompoundRows(compound);

    if (rows.length === 0) {
      // An empty workbook would look like a sold-out compound. Say what happened.
      return NextResponse.json(
        {
          error: 'no_units_for_compound',
          compound,
          detail: 'No publishable units match that compound right now. Ask an advisor rather than assuming it is sold out.',
          contact: CONCIERGE_PHONE,
        },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const filename = `sierra-estates-${slug(compound)}-${new Date().toISOString().slice(0, 10)}`;
    const headers: Record<string, string> = {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=60, s-maxage=300',
      'X-Inventory-Source': 'supabase',
      'X-Inventory-Compound': compound,
      'X-Inventory-Rows': String(rows.length),
      'X-Inventory-Complete': complete ? 'true' : 'false',
      'X-Inventory-With-Photos': String(rows.filter((row) => photoCount(row) > 0).length),
    };

    if (format === 'json') {
      // The on-screen sheet. Same rows as the file, plus what each row is
      // missing and the three request actions the client can take on it
      // (owner instruction 2026-12-18 4:33pm: request the photos, request an
      // appointment, request contact with the responsible person). The action
      // URLs point at the routes that already own those jobs — nothing is
      // invented here, and a row with nothing missing still gets them.
      // THE SCORE (owner instruction 2026-12-19). Read-only display: it adds a
      // column and changes no order. This sheet holds the WHOLE compound, so the
      // medians behind the value points are computed from exactly the rows the
      // reader is looking at - the same population the ranking builds its
      // medians from.
      const medians = mediansFromRows(rows);
      const scoreFor = (row: SheetRow) =>
        scoreOf(
          {
            price: row.price ?? null,
            area_sqm: row.area_sqm ?? null,
            compound: row.compound ?? null,
            location_area: row.location_area ?? null,
            city: row.city ?? null,
            deal_type: row.deal_type ?? null,
            images: row.images,
            img: row.img,
            source_channel: row.source_channel ?? null,
            updated_at: row.updated_at ?? null,
          },
          medians,
        );

      const scores = rows.map(scoreFor);
      return NextResponse.json(
        {
          compound,
          rows: rows.length,
          complete,
          withPhotos: rows.filter((row) => photoCount(row) > 0).length,
          units: rows.map((row, i) => ({
            code: String(row.code || row.ref_id || row.sbr_code || ''),
            title: scrubOwnerContactText(row.title ?? ''),
            compound: row.compound ?? '',
            zone: row.location_area || row.city || '',
            type: row.property_type ?? '',
            dealType: row.deal_type ?? '',
            price: row.price ?? null,
            currency: row.price_currency ?? null,
            area: row.area_sqm ?? null,
            beds: row.bedrooms ?? null,
            baths: row.bathrooms ?? null,
            finishing: row.finishing_type ?? '',
            photos: photoCount(row),
            status: row.status ?? '',
            updatedAt: row.updated_at ?? '',
            missing: missingSheetFields(row),
            score: scores[i].score,
            scoreFlags: scores[i].flags,
            thinSample: scores[i].thinSample,
            actions: {
              photos: '/api/inventory/request-photos',
              appointment: '/api/viewing-requests',
              contact: '/api/inquiries',
            },
          })),
        },
        { status: 200, headers: { ...headers, 'Content-Type': 'application/json' } },
      );
    }

    if (format === 'csv') {
      return new NextResponse(buildCsv(rows), {
        status: 200,
        headers: {
          ...headers,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}.csv"`,
        },
      });
    }

    return new NextResponse(buildWorkbook(compound, rows, complete), {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}.xlsx"`,
      },
    });
  } catch (err) {
    logger.error('[inventory-sheets-compound] failed', { error: (err as Error).message });
    return NextResponse.json(
      { error: 'sheet_unavailable', detail: 'The sheet could not be built just now. Try again, or ask an advisor.', contact: CONCIERGE_PHONE },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
