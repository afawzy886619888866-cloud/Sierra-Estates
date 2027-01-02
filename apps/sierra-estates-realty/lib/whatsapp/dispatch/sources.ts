/**
 * Where a batch comes from: the Supabase CRM, or a Google Sheet range.
 *
 * WHY a column contract: the dispatcher reads a fixed, documented set of
 * columns and ignores everything else on the row. That is what keeps an owner
 * column from being rendered by accident — it is read only so the privacy
 * firewall has something to strip, and the message builder never touches it.
 */

import type { CampaignRow, CampaignFilter } from '@/lib/whatsapp/dispatch/service';
import type { DispatchRecipient, DispatchUnit } from '@/lib/whatsapp/dispatch/types';

/** The columns a CRM row or Sheet header row must offer. Unknown columns are ignored. */
export const DISPATCH_SOURCE_COLUMNS = [
  'unit_code',
  'created_at',
  'published_at',
  'price_currency',
  'compound',
  'deal_type',
  'property_type',
  'bedrooms',
  'area_sqm',
  'price',
  'currency',
  'status',
  'month',
  'photos',
  'client_phone',
  'client_name',
] as const;

/** Owner columns are read only so the firewall can strip them. */
export const DISPATCH_OWNER_COLUMNS = ['owner_phone', 'Owner_Phone', 'owner_name', 'Owner_Name'] as const;

function splitPhotos(value: unknown): string[] {
  // listings.images is an array of URLs or of {url|src} objects; photos is often null.
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (entry && typeof entry === 'object') {
          const record = entry as Record<string, unknown>;
          return String(record.url ?? record.src ?? record.href ?? '').trim();
        }
        return String(entry ?? '').trim();
      })
      .filter(Boolean);
  }
  return String(value ?? '')
    .split(/[\n,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

/** 'YYYY-MM' from a timestamp, or the value itself when it already looks like one. */
function monthOf(value: unknown): string | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const match = /^(\d{4}-\d{2})/.exec(text);
  return match ? match[1] : null;
}

function pick(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  }
  return undefined;
}

/** One CRM/Sheet row → one unit plus the recipients named on it. */
export function mapSourceRow(row: Record<string, unknown>): CampaignRow | null {
  const unitCode = String(pick(row, 'unit_code', 'unitCode', 'code') ?? '').trim();
  if (!unitCode) return null;

  const unit: DispatchUnit = {
    unitCode,
    compound: (pick(row, 'compound', 'location') as string) ?? null,
    dealType: (pick(row, 'deal_type', 'dealType', 'mode') as string) ?? null,
    propertyType: (pick(row, 'property_type', 'propertyType', 'type') as string) ?? null,
    bedrooms: toNumber(pick(row, 'bedrooms', 'beds')),
    areaSqm: toNumber(pick(row, 'area_sqm', 'areaSqm', 'area')),
    price: toNumber(pick(row, 'price')),
    currency: (pick(row, 'price_currency', 'currency') as string) ?? null,
    status: (pick(row, 'status', 'publish_status') as string) ?? null,
    // No month column exists on public.listings/units: a unit's listing month is
    // when it was published, or when it arrived if it has not been published.
    month: monthOf(pick(row, 'month', 'listing_month', 'published_at', 'created_at')),
    photos: splitPhotos(pick(row, 'photos', 'photo_urls', 'images')),
    ownerPhone: (pick(row, 'owner_phone', 'Owner_Phone') as string) ?? null,
    ownerName: (pick(row, 'owner_name', 'Owner_Name') as string) ?? null,
  };

  const phone = String(pick(row, 'client_phone', 'clientPhone', 'phone', 'whatsapp') ?? '').trim();
  const recipients: DispatchRecipient[] = phone
    ? [{ phone, name: (pick(row, 'client_name', 'clientName', 'name') as string) ?? null }]
    : [];

  return { unit, recipients };
}

export function mapSourceRows(rows: readonly Record<string, unknown>[]): CampaignRow[] {
  return rows.map(mapSourceRow).filter((row): row is CampaignRow => row !== null);
}

/** Google Sheets values (header row + data rows) → campaign rows. */
export function mapSheetValues(values: readonly (readonly unknown[])[]): CampaignRow[] {
  if (!Array.isArray(values) || values.length < 2) return [];
  const headers = values[0].map((h: unknown) => String(h ?? '').trim());
  const rows = values.slice(1).map((cells) => {
    const record: Record<string, unknown> = {};
    headers.forEach((header: string, index: number) => {
      if (header) record[header] = cells[index];
    });
    return record;
  });
  return mapSourceRows(rows);
}

export interface SourceLoaderDeps {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

/** Read a named Google Sheet range through the Sheets API (API key, read-only). */
export async function loadSheetRange(
  params: { spreadsheetId: string; range: string } & SourceLoaderDeps,
): Promise<CampaignRow[]> {
  const env = params.env ?? process.env;
  const apiKey = String(env.GOOGLE_SHEETS_API_KEY ?? '').trim();
  const fetchImpl = params.fetchImpl ?? fetch;
  if (!apiKey) throw new Error('GOOGLE_SHEETS_API_KEY is not configured');
  if (!params.spreadsheetId || !params.range) throw new Error('spreadsheetId and range are required');

  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}/values/` +
    `${encodeURIComponent(params.range)}?key=${encodeURIComponent(apiKey)}`;
  const response = await fetchImpl(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Sheets read failed (${response.status})`);
  const body = (await response.json()) as { values?: unknown[][] };
  return mapSheetValues(body.values ?? []);
}

/**
 * Read CRM rows through the Supabase REST API with a whitelisted column list.
 * Never the formula-driven Live_Owners_* tabs: those are Sheets tabs, and this
 * reader is a table read.
 *
 * The service key is read here on purpose and declared in
 * scripts/guards/r51-service-key-baseline.json: the admin picks the rows to
 * dispatch, including unpublished units and the owner columns that exist only
 * so the privacy firewall can strip them, and none of that is visible to the
 * anon key. The read is behind admin authorization in the route, and this file
 * only ever issues a SELECT with an explicit column list.
 */
export async function loadCrmCampaign(
  params: { filter: CampaignFilter; table?: string } & SourceLoaderDeps,
): Promise<CampaignRow[]> {
  const env = params.env ?? process.env;
  const supabaseUrl = String(env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const fetchImpl = params.fetchImpl ?? fetch;
  if (!supabaseUrl || !serviceKey) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');

  const table = params.table ?? 'units';
  const columns = [...DISPATCH_SOURCE_COLUMNS, ...DISPATCH_OWNER_COLUMNS].join(',');
  const query = new URLSearchParams({ select: columns, limit: '500' });
  if (params.filter.status) query.set('status', `eq.${params.filter.status}`);
  if (params.filter.month) {
    // A month is a range over created_at, the one timestamp every row carries;
    // the row's own month (published_at, else created_at) is still what
    // filterCampaignRows compares, so the two can never disagree silently.
    const [year, month] = params.filter.month.split('-').map((part) => Number.parseInt(part, 10));
    if (Number.isFinite(year) && Number.isFinite(month)) {
      const start = new Date(Date.UTC(year, month - 1, 1));
      const end = new Date(Date.UTC(year, month, 1));
      query.set('created_at', `gte.${start.toISOString()}`);
      query.append('created_at', `lt.${end.toISOString()}`);
    }
  }

  const response = await fetchImpl(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/${table}?${query.toString()}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`CRM read failed (${response.status})`);
  return mapSourceRows((await response.json()) as Record<string, unknown>[]);
}
