/**
 * Shared Google-Sheet reader for the inventory pipeline.
 *
 * Reads the Master_Inventory tab through the repo's authenticated, read-only
 * Sheets client (service account), validates the header contract, drops every
 * designated contact and private workflow columns BEFORE normalization, and returns public-safe
 * `InventoryUnit[]`.
 *
 * FAIL CLOSED: if private auth is not configured, the API call fails, the tab
 * is empty, or the headers do not match the contract, this returns null. There
 * is deliberately NO anonymous gviz/CSV fallback (that required the sheet to be
 * link-readable by anyone) and callers must never present a database or
 * snapshot fallback as "current sheet data".
 */
import { resolveLocation } from '@/lib/inventory/gazetteer';
import { normalizeRows } from '@/lib/inventory/normalize';
import type { InventoryUnit } from '@/lib/inventory/types';
import {
  createSheets,
  loadGoogleServiceAccount,
  SHEETS_READONLY_SCOPE,
} from '@/lib/server/google-sheets-rest';
import {
  MASTER_RANGE,
  MasterSchemaError,
  cellText,
  resolveMasterColumns,
  type MasterHeader,
} from '@/lib/services/master-sheet-schema';
import { logger } from '@/lib/logger';
import sierraConfig from '../../../../config/sierra.config.json';

export const SHEET_ID = sierraConfig.master.workbookId;

/**
 * Allow-list of columns that may reach normalization. Contact Name, Phone,
 * Phone (Last 7), Owner_Phone, Sourced_By, Source_Group_Name and the photo and
 * feedback columns are never passed to normalization. Free-text descriptions and
 * private contact dates are excluded too, rather than trusting a phone scrub.
 */
const PUBLIC_COLUMNS: readonly MasterHeader[] = [
  'Unit Code',
  'Deal Type',
  'Compound',
  'Price (EGP)',
  'Area (m²)',
  'Bedrooms',
  'Bathrooms',
  'Furnishing',
  'Availability',
];

/**
 * Pure transform (exported for tests): header-validated sheet values →
 * public-safe units. Throws MasterSchemaError on a contract violation.
 */
export function unitsFromSheetValues(values: unknown[][]): InventoryUnit[] {
  if (!Array.isArray(values) || values.length < 2) return [];
  const { cols } = resolveMasterColumns(values[0] as unknown[]);
  const records = values.slice(1).filter((row) => {
    // Never invent a public identity or publish unconfirmed availability.
    const code = cellText(row[cols['Unit Code']]);
    const availability = cellText(row[cols['Availability']]).toLowerCase();
    return Boolean(code) && ['available', 'متاح', 'متاحة'].includes(availability);
  }).map((row) => {
    const rec: Record<string, unknown> = {};
    for (const h of PUBLIC_COLUMNS) {
      const idx = cols[h];
      if (idx >= 0) rec[h] = cellText((row as unknown[])[idx]);
    }
    return rec;
  });
  return normalizeRows(records, { resolveLocation });
}

/**
 * Read + normalize the sheet. Returns null on any failure so callers can
 * degrade honestly (and say the live sheet is unavailable).
 */
export async function fetchSheetUnits(
  _opts: { revalidate?: number; timeoutMs?: number } = {},
): Promise<InventoryUnit[] | null> {
  try {
    const credentials = loadGoogleServiceAccount({ tag: 'InventorySheet' });
    if (!credentials) {
      logger.warn('[fetchSheetUnits] No service-account credentials; refusing anonymous sheet access.');
      return null;
    }
    const sheets = createSheets(credentials, SHEETS_READONLY_SCOPE);
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: MASTER_RANGE,
    });
    const values = res?.data?.values as unknown[][] | undefined;
    if (!values || values.length < 2) return null;
    const units = unitsFromSheetValues(values);
    return units.length ? units : null;
  } catch (err) {
    if (err instanceof MasterSchemaError) {
      logger.error(`[fetchSheetUnits] ${err.message}`);
    } else {
      logger.warn(`[fetchSheetUnits] Private sheet read failed: ${(err as Error)?.message ?? 'unknown error'}`);
    }
    return null;
  }
}
