import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import path from 'path';
import fs from 'fs';
import snapshot from '@/lib/inventory/snapshot.json';
import { readSheetJson, readSnapshotJson } from '@/lib/server/inventory-snapshot';
import { verifyPortalRequest } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';
import { hostFileUnavailable } from '@/lib/server/host-files';
import {
  CONCIERGE_CONTACT_NAME,
  CONCIERGE_PHONE,
  CONCIERGE_WA_LINK,
  publicDescription,
  scrubOwnerContactText,
} from '@/lib/server/owner-privacy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * OWNER-PRIVACY GATE (2026-10-25):
 *
 * This route serves the master inventory as JSON/CSV/XLSX. Until now it
 * exported the committed snapshot VERBATIM — including "Owner Contact
 * Name", "Owner Phone" and "WhatsApp Direct" columns — to ANY anonymous
 * caller (verified live: 12,334 rows exposing 10,755 Egyptian owner mobile
 * numbers, no auth, CORS *). That is a publication-gate bypass: snapshot
 * rows are not publish-gated rows, and owner contact data is private by
 * the repo's own doctrine (scripts/sanitize-public-downloads.mjs replaces
 * every owner phone in public assets with the concierge number).
 *
 * Contract now:
 *   · PUBLIC callers receive the SAME doctrine-sanitized export the public
 *     workbooks follow — owner contact columns replaced with the Sierra
 *     Estates concierge contact, and any phone-like string inside free
 *     text (description) scrubbed to the concierge number.
 *   · AUTHENTICATED ADMIN callers (session cookie or secret key via
 *     verifyPortalRequest) receive the full export including owner contact
 *     columns — staff tooling is preserved.
 *   · The route never invented listing data before and still does not —
 *     this is a redaction gate, not a data change.
 */
/** A snapshot this old is not "the catalogue", it is history. */
const MAX_SNAPSHOT_AGE_DAYS = 30;

/**
 * How old the committed snapshot is, in days.
 *
 * `lib/inventory/snapshot.json` is a build artefact that only changes when
 * someone regenerates it, and it sat from 2026-10-19 to 2026-12-21 while this
 * route kept serving it as the master inventory. Serving two-month-old rows as
 * current is the exact failure this guard exists to stop: past the window the
 * route refuses and names the fix instead of quietly handing back history.
 */
export function snapshotAgeDays(generatedAt: string | undefined, now: number = Date.now()): number | null {
  const ms = Date.parse(String(generatedAt ?? ''));
  if (!Number.isFinite(ms)) return null;
  return Math.floor((now - ms) / 86_400_000);
}

/** Datasets that live on the operator's disk, and the file each one is. */
const HOST_DATASETS: Record<string, string> = {
  '9k': 'master-inventory-9k.json',
  real: 'real-listings.json',
};

/**
 * Datasets that mean the photographed surface only — the units a client sees as
 * cards, without the photo-less sheet rows.
 */
const SURFACE_ONLY_DATASETS = new Set(['owners', 'verified', '585']);

/** Thrown when a dataset exists only as a host file and this runtime has none. */
class HostDatasetMissing extends Error {
  constructor(readonly dataset: string, readonly path: string) {
    super(`dataset ${dataset} is a host file that is not present at ${path}`);
    this.name = 'HostDatasetMissing';
  }
}

/** One resolved source for the export, with the date that makes it honest. */
interface LoadedDataset {
  units: any[];
  /** When the source was produced. The staleness gate reads this, not a file on disk. */
  generatedAt: string | undefined;
  source: 'kv' | 'host' | 'committed';
}

/**
 * THE EXPORT IS THE CATALOGUE A CLIENT CAN BROWSE (owner instruction, 2026-12-26).
 *
 * The live catalogue has lived in Workers KV since the snapshot job moved
 * there: `inventory/snapshot.json` is the photographed surface the browse page
 * renders as cards, `inventory/sheet.json` is the photo-less rows it renders as
 * rows. Together they are the whole catalogue, and that is what this export
 * carries.
 *
 * This route was the last reader of the committed lib/inventory/snapshot.json,
 * a build artefact that last changed on 2026-10-19 — so it answered 503
 * inventory_snapshot_stale for 68 days while every other reader had moved to
 * KV. The committed file stays only as the fallback for a runtime where the KV
 * binding is absent, and the staleness gate still refuses it there.
 */
async function loadFromKv(surfaceOnly: boolean): Promise<LoadedDataset | null> {
  const [snapshotPayload, sheetPayload] = await Promise.all([
    readSnapshotJson(),
    surfaceOnly ? Promise.resolve(null) : readSheetJson(),
  ]);
  const units = [
    ...(Array.isArray(snapshotPayload?.units) ? snapshotPayload.units : []),
    ...(Array.isArray(sheetPayload?.rows) ? sheetPayload.rows : []),
  ];
  if (units.length === 0) return null;
  const generatedAt = snapshotPayload?.generatedAt || sheetPayload?.generatedAt || undefined;
  return { units, generatedAt, source: 'kv' };
}

function committedUnits(): any[] {
  const snapshotData = snapshot as unknown;
  return Array.isArray(snapshotData)
    ? (snapshotData as any[])
    : ((snapshotData as { units?: any[] })?.units || []);
}

async function loadDataset(datasetName: string): Promise<LoadedDataset> {
  const hostFile = HOST_DATASETS[datasetName];
  if (hostFile) {
    // A named operator dataset is that dataset or nothing. It used to fall
    // through to whichever file happened to exist — or to the embedded
    // snapshot — so asking for the 9k export could quietly return a different
    // population.
    const hostPath = path.join(process.cwd(), 'data', hostFile);
    if (!fs.existsSync(hostPath)) {
      throw new HostDatasetMissing(datasetName, hostPath);
    }
    return {
      units: JSON.parse(fs.readFileSync(hostPath, 'utf-8')),
      generatedAt: undefined,
      source: 'host',
    };
  }

  const kv = await loadFromKv(SURFACE_ONLY_DATASETS.has(datasetName));
  if (kv) return kv;

  return {
    units: committedUnits(),
    generatedAt: (snapshot as { generatedAt?: string })?.generatedAt,
    source: 'committed',
  };
}

function normalizeUnitRow(u: any) {
  const priceNum = Number(u.price || u.priceEgp || u.price_egp || 0) || 0;
  const areaNum = Number(u.area_sqm || u.areaSqm || u.area || 0) || 0;
  const bedroomsNum = Number(u.bedrooms || u.beds || 0) || 0;
  const bathroomsNum = Number(u.bathrooms || u.baths || 0) || 0;

  const dealType =
    u.mode === 'rent'
      ? 'Rent'
      : u.mode === 'resale'
      ? 'Re-sale'
      : u.operation || u.dealType || u.deal_type || u.deal || 'Sale';

  return {
    'Listing ID': u.id || u.sierraCode || u.code || '',
    'Sierra Code': u.code || u.sierraCode || u.id || '',
    'Compound / Project': u.compound || u.location || '',
    'Location': u.location || u.rawLocation || u.compound || '',
    'Unit Type': u.propertyType || u.type || u.unit_type || '',
    'Deal Type': dealType,
    'Price (EGP)': priceNum,
    'Price Formatted': u.priceLabel || u.priceFormatted || (priceNum > 0 ? `${priceNum.toLocaleString()} EGP` : 'Price on Request'),
    'Currency': u.currency || 'EGP',
    'Area (m²)': areaNum,
    'Bedrooms': bedroomsNum,
    'Bathrooms': bathroomsNum,
    'Finishing Status': u.finishing || u.finishingStatus || 'Standard',
    'Owner Contact Name': u.contactName || '',
    'Owner Phone': u.contactPhone || '',
    'WhatsApp Direct': u.whatsappDirect || '',
    'Description': u.description || '',
    'Channel Source': u.source || u.sourceGroup || u.sourceType || 'Master Inventory',
    'Owner / Broker Type': u.sourceType || 'Owner Direct',
    'Listing Status': u.statusLabel || u.status || 'Available',
    'Is New': u.isNewListing ? 'Yes' : 'No',
    'Date Added': u.listedAt || u.dateAdded || new Date().toISOString().slice(0, 10),
  };
}

/** Redact owner-identifying data for public output (concierge doctrine).
 *
 * Section D hardening (2026-10-27): free-text phones were previously
 * scrubbed from Description only — live probing found mobile-like strings
 * in OTHER string fields too (Unit Type, and numeric legacy Listing
 * ID/Sierra Code values). In the EXPORT COPY these fields are not
 * load-bearing (the DB identity is untouched; authenticated admin exports
 * keep the real values), so EVERY string field is scrubbed — maximal
 * containment for the public artifact. */
function sanitizePublicRow<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  out['Owner Contact Name'] = CONCIERGE_CONTACT_NAME;
  out['Owner Phone'] = CONCIERGE_PHONE;
  out['WhatsApp Direct'] = CONCIERGE_WA_LINK;
  for (const k of Object.keys(out)) {
    if (typeof out[k] === 'string') {
      out[k] = publicDescription(out[k] as string);
    }
  }
  return out as T;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const format = (searchParams.get('format') || 'xlsx').toLowerCase();
  const datasetParam = searchParams.get('dataset') || 'consolidated';
  const filterCompound = searchParams.get('compound')?.toLowerCase();
  const filterDealType = searchParams.get('dealType')?.toLowerCase();

  let dataset: LoadedDataset;
  try {
    dataset = await loadDataset(datasetParam);
  } catch (err) {
    if (err instanceof HostDatasetMissing) {
      return hostFileUnavailable({
        route: '/api/inventory/download',
        reads: `the "${err.dataset}" inventory export`,
        path: err.path,
        realFix:
          'serve the export from the database (or from Supabase Storage / KV) instead of a JSON file on the server disk',
      });
    }
    throw err;
  }
  let rawUnits = dataset.units;

  // ── Staleness gate: a source past the window is refused, not served. ──
  // It reads the date of the source that actually answers — the KV object the
  // nightly job writes, or the committed file when that is all there is — so
  // the guard keeps its meaning when the source moves.
  const ageDays = snapshotAgeDays(dataset.generatedAt);
  if (dataset.source !== 'host' && ageDays !== null && ageDays > MAX_SNAPSHOT_AGE_DAYS) {
    logger.error(
      `[inventory/download] refusing a ${ageDays}-day-old ${dataset.source} catalogue (dataset=${datasetParam}); the nightly inventory-snapshot job has not written a current one`,
    );
    return NextResponse.json(
      {
        error: 'inventory_snapshot_stale',
        source: dataset.source,
        generatedAt: dataset.generatedAt ?? null,
        ageDays,
        maxAgeDays: MAX_SNAPSHOT_AGE_DAYS,
        detail:
          'The catalogue this export reads is older than the allowed window, so the export would serve history as the catalogue. The nightly inventory-snapshot job writes inventory/snapshot.json and inventory/sheet.json to KV; check its last run.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // ── Owner-privacy gate: full export is admin-only. ─────────────────────
  let isStaffAdmin = false;
  try {
    const auth = await verifyPortalRequest(request);
    isStaffAdmin = auth.authenticated && auth.access === 'admin';
  } catch (err) {
    logger.warn('[inventory/download] auth check failed — treating as public:', err);
  }
  if (!isStaffAdmin && rawUnits.length) {
    logger.info(
      `[inventory/download] public/redacted export (dataset=${datasetParam}, ${rawUnits.length} rows) — owner contact data withheld`,
    );
  }

  if (filterCompound) {
    rawUnits = rawUnits.filter((u) =>
      String(u.compound || u.location || '').toLowerCase().includes(filterCompound),
    );
  }

  if (filterDealType) {
    rawUnits = rawUnits.filter((u) => {
      const d = String(u.mode || u.operation || u.dealType || u.deal_type || '').toLowerCase();
      if (filterDealType === 'rent') return d.includes('rent') || d.includes('إيجار');
      if (filterDealType === 'resale' || filterDealType === 'sale') return d.includes('resale') || d.includes('sale') || d.includes('بيع');
      return d.includes(filterDealType);
    });
  }

  let tableRows = rawUnits.map(normalizeUnitRow);
  if (!isStaffAdmin) tableRows = tableRows.map(sanitizePublicRow);

  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };

  // 1. Format JSON
  if (format === 'json') {
    return NextResponse.json(
      {
        generatedAt: new Date().toISOString(),
        // The date of the catalogue, not of this response: the export's own
        // honesty about how current it is.
        catalogueGeneratedAt: dataset.generatedAt ?? null,
        catalogueSource: dataset.source,
        dataset: datasetParam,
        count: tableRows.length,
        units: tableRows,
      },
      {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Disposition': 'inline; filename="sierra-estates-inventory.json"',
        },
      },
    );
  }

  // 2. Format CSV (Compatible with Google Sheets =IMPORTDATA and Excel Web Connector)
  if (format === 'csv') {
    const ws = XLSX.utils.json_to_sheet(tableRows);
    const csvContent = XLSX.utils.sheet_to_csv(ws);
    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'inline; filename="sierra-estates-master-inventory.csv"',
        'Cache-Control': 'public, max-age=60, s-maxage=300',
      },
    });
  }

  // 3. Format Excel Workbook (.xlsx)
  const wb = XLSX.utils.book_new();

  // Tab 1: All Units
  const wsAll = XLSX.utils.json_to_sheet(tableRows);
  XLSX.utils.book_append_sheet(wb, wsAll, 'All_Master_Units');

  // Tab 2: Sale / Resale Units
  const saleRows = tableRows.filter((r) => {
    const t = String(r['Deal Type'] || '').toLowerCase();
    return t.includes('sale') || t.includes('بيع') || t.includes('resale') || !t.includes('rent');
  });
  if (saleRows.length > 0) {
    const wsSale = XLSX.utils.json_to_sheet(saleRows);
    XLSX.utils.book_append_sheet(wb, wsSale, 'Owners_Sale_Resale');
  }

  // Tab 3: Luxury Rentals
  const rentRows = tableRows.filter((r) => {
    const t = String(r['Deal Type'] || '').toLowerCase();
    return t.includes('rent') || t.includes('إيجار') || t.includes('ايجار');
  });
  if (rentRows.length > 0) {
    const wsRent = XLSX.utils.json_to_sheet(rentRows);
    XLSX.utils.book_append_sheet(wb, wsRent, 'Luxury_Rentals');
  }

  // Tab 4: Cairo Plaza & Prime Waterfront
  const cpRows = tableRows.filter((r) => {
    const c = String(r['Compound / Project'] || '').toLowerCase();
    return c.includes('cairo plaza') || c.includes('كايرو بلازا') || c.includes('nile');
  });
  if (cpRows.length > 0) {
    const wsCp = XLSX.utils.json_to_sheet(cpRows);
    XLSX.utils.book_append_sheet(wb, wsCp, 'Cairo_Plaza_Towers');
  }

  // Tab 5: Market Intelligence & Compound Price Index
  const compoundStats = [
    { Compound: 'Mivida (Emaar)', AvgPriceSqmEGP: '115,000', YieldPercentage: '8.5%', PrimaryZones: 'Golden Square / 5th Settlement', Liquidity: 'High' },
    { Compound: 'Hyde Park New Cairo', AvgPriceSqmEGP: '75,000', YieldPercentage: '7.8%', PrimaryZones: '90th South / Park Avenue', Liquidity: 'Very High' },
    { Compound: 'Mountain View iCity', AvgPriceSqmEGP: '70,000', YieldPercentage: '8.2%', PrimaryZones: 'New Cairo Club Side', Liquidity: 'High' },
    { Compound: 'Palm Hills New Cairo', AvgPriceSqmEGP: '125,000', YieldPercentage: '9.0%', PrimaryZones: 'Golden Square Extension', Liquidity: 'Prime Luxury' },
    { Compound: 'Cairo Plaza Towers', AvgPriceSqmEGP: '145,000', YieldPercentage: '19.5%', PrimaryZones: 'Nile Corniche, Downtown', Liquidity: 'Institutional' },
    { Compound: 'Villette by SODIC', AvgPriceSqmEGP: '95,000', YieldPercentage: '8.0%', PrimaryZones: 'Golden Square', Liquidity: 'High' },
    { Compound: 'Uptown Cairo (Emaar)', AvgPriceSqmEGP: '130,000', YieldPercentage: '9.4%', PrimaryZones: 'Mokattam Hills', Liquidity: 'High' },
    { Compound: 'Madinaty & Rehab', AvgPriceSqmEGP: '50,000', YieldPercentage: '7.2%', PrimaryZones: 'East Cairo Gated', Liquidity: 'Maximum Resale' },
  ];
  const wsIndex = XLSX.utils.json_to_sheet(compoundStats);
  XLSX.utils.book_append_sheet(wb, wsIndex, 'Compound_Price_Index');

  const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });

  return new NextResponse(excelBuffer, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="sierra-estates-master-inventory.xlsx"',
    },
  });
}

