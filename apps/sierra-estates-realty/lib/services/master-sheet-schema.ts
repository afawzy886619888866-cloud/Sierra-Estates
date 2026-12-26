/**
 * Master_Inventory header contract.
 *
 * The sync used to find columns with loose regexes and fall back to hardcoded
 * column positions. On the live sheet the phone column is "Phone" (not matched
 * by the old mobile/Arabic aliases), so the positional fallback (index 4) read
 * "Price (EGP)" as the owner phone. This module resolves columns by EXACT
 * header name only and fails closed: a missing or duplicated required header
 * aborts the sync before anything is written. There is no positional fallback.
 */

import sierraConfig from '../../../../config/sierra.config.json';

/**
 * Workbook, tab and gid come from config/sierra.config.json — the one place they
 * are written down (config/README.md). The old tab-gid default belonged to the
 * ARCHIVE workbook's Master_Inventory: a reader that resolved it got the wrong
 * workbook's rows or "gid not found".
 */
export const MASTER_TAB_NAME = sierraConfig.master.tabName;
export const MASTER_TAB_GID_DEFAULT = String(sierraConfig.master.tabGid);
export const MASTER_SHEET_ID_DEFAULT = sierraConfig.master.workbookId;
/** A1 range for the Sheets API: explicit tab, never "the first tab". */
export const MASTER_RANGE = `'${MASTER_TAB_NAME}'!${sierraConfig.master.columnRange}`;

/** Live schema, in order (25 columns). */
export const MASTER_HEADERS = [
  'Unit Code',
  'Advertiser Type',
  'Deal Type',
  'Compound',
  'Price (EGP)',
  'Area (m²)',
  'Bedrooms',
  'Bathrooms',
  'Floor',
  'Finishing',
  'Furnishing',
  'Contact Name',
  'Phone',
  'Phone (Last 7)',
  'Availability',
  'Description',
  'Photo URLs',
  'Duplicates Merged',
  'Last_Contact_Date',
  'Next_Available_Date',
  'Feedback_Status',
  'Sourced_By',
  'Source_Group_Name',
  'Market',
  'Owner_Phone',
] as const;

export type MasterHeader = (typeof MASTER_HEADERS)[number];

/** Without these the sync cannot identify, price or contact-attribute a unit. */
export const REQUIRED_HEADERS: readonly MasterHeader[] = [
  'Unit Code',
  'Deal Type',
  'Compound',
  'Price (EGP)',
  'Area (m²)',
  'Phone',
  'Availability',
];

export class MasterSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MasterSchemaError';
  }
}

/** Cell → text. Sheets can hand back numbers (unformatted values), null, or text. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return String(v).trim();
}

function normHeader(h: unknown): string {
  return cellText(h)
    .normalize('NFKC')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export type ColumnMap = Record<MasterHeader, number | -1>;

export interface ResolvedColumns {
  cols: ColumnMap;
  /** Expected headers that are absent (never required ones: those throw). */
  missingOptional: MasterHeader[];
  /** Headers in the sheet that are not part of the contract (informational). */
  extra: string[];
}

export function resolveMasterColumns(headerRow: unknown[]): ResolvedColumns {
  const seen = new Map<string, number[]>();
  headerRow.forEach((h, i) => {
    const k = normHeader(h);
    if (!k) return;
    seen.set(k, [...(seen.get(k) ?? []), i]);
  });

  const cols = {} as ColumnMap;
  const missingOptional: MasterHeader[] = [];
  const problems: string[] = [];

  for (const name of MASTER_HEADERS) {
    const hits = seen.get(normHeader(name)) ?? [];
    if (hits.length > 1) {
      // Ambiguous: refuse to guess which duplicate carries the data.
      problems.push(`ambiguous header "${name}" at columns ${hits.map((i) => i + 1).join(', ')}`);
      cols[name] = -1;
    } else if (hits.length === 1) {
      cols[name] = hits[0];
    } else {
      cols[name] = -1;
      if (REQUIRED_HEADERS.includes(name)) problems.push(`missing required header "${name}"`);
      else missingOptional.push(name);
    }
  }

  if (problems.length) {
    throw new MasterSchemaError(
      `Master_Inventory header validation failed (${problems.join('; ')}). Nothing was written.`,
    );
  }

  const known = new Set(MASTER_HEADERS.map(normHeader));
  const extra = headerRow.map(cellText).filter((h) => h && !known.has(normHeader(h)));
  return { cols, missingOptional, extra };
}
