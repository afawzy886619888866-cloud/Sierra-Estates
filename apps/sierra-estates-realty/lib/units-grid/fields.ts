/**
 * THE WORKING GRID'S FIELD CONTRACT — shared by the page, the routes and the tests.
 *
 * Owner instruction 2026-12-18 (Telegram anchor 170206259): the sheet stops
 * being where the work happens. The admin gets a grid over public.listings that
 * he and the agents edit, and every change is visible as it happens.
 *
 * This file is deliberately plain TypeScript with no server imports, because
 * the browser needs the same labels and the same rules the API enforces. A
 * field the page offers and the API refuses (or the reverse) would be exactly
 * the kind of silent mismatch this feature exists to end.
 *
 * THE RULE FOR WHAT IS EDITABLE
 *   A field is editable on day one only when a wrong value is (a) visible in
 *   the grid itself, (b) cheap to correct with another edit, and (c) not the
 *   input to an automated decision that would keep acting on the bad value
 *   after the cell is fixed. That is why the list is short:
 *
 *   • price, area_sqm, bedrooms, bathrooms, property_type, deal_type, status,
 *     publish_status, price_currency — the facts a person reads off a listing
 *     and corrects by hand. Two of them (price, area_sqm) and price_currency
 *     also feed the publish gate, which is enforced in the database: a blocked
 *     edit comes back with the gate's own reason and is shown on the row.
 *
 *   • NOT editable here: code / reference_code (deterministic unit identity,
 *     re-minted by nothing and referenced by owners and brokers), compound and
 *     developer (they feed dedupe fingerprints and matching, so a typo
 *     silently re-files a unit), owner_name / owner_phone / broker_* (personal
 *     contact data, and writes there reach outreach), verified_by / verified_at
 *     (the publish gate's human escape hatch — it must stay a deliberate act,
 *     not a cell someone can tab into), raw_data and the embeddings.
 *
 * The same list lives in supabase/migrations/20261218_073_listing_change_log.sql
 * (apply_listing_edit). Change both together.
 */

export type GridFieldKind = 'money' | 'number' | 'int' | 'text' | 'enum';

export interface GridFieldSpec {
  key: GridFieldKey;
  /** Column label, Arabic and English. */
  label: { ar: string; en: string };
  kind: GridFieldKind;
  /** Allowed values for kind === 'enum'. */
  options?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
  /** True when the publish gate judges this field. Surfaced in the UI. */
  gateRelevant?: boolean;
  /** One line, shown as the cell's title, on why this field is editable. */
  why: { ar: string; en: string };
}

export const GRID_FIELD_KEYS = [
  'price',
  'area_sqm',
  'bedrooms',
  'bathrooms',
  'property_type',
  'deal_type',
  'status',
  'publish_status',
  'price_currency',
] as const;

export type GridFieldKey = (typeof GRID_FIELD_KEYS)[number];

/** Status vocabulary the deployed CHECK constraint accepts (supabase/schema.sql). */
export const LISTING_STATUSES = [
  'active',
  'available',
  'pending',
  'reserved',
  'sold',
  'rented',
  'off-market',
  'draft',
  'archived',
  'Pending Review',
] as const;

/** Publish-gate vocabulary (lib/server/canonical-numbers.ts). */
export const PUBLISH_STATUSES = [
  'PUBLISHABLE',
  'REVIEW_REQUIRED',
  'DRAFT',
  'ARCHIVED_EXTERNAL',
] as const;

export const DEAL_TYPES = ['sale', 'rent', 'resale', 'primary'] as const;
export const PRICE_CURRENCIES = ['EGP', 'USD', 'EUR'] as const;

export const EDITABLE_FIELDS: Readonly<Record<GridFieldKey, GridFieldSpec>> = {
  price: {
    key: 'price',
    label: { ar: 'السعر', en: 'Price' },
    kind: 'money',
    min: 1,
    max: 1_000_000_000_000,
    gateRelevant: true,
    why: {
      ar: 'السعر بيتقري من الوحدة ويتصلح بالعين. ومحكوم ببوابة النشر في الداتا.',
      en: 'A price is read off the unit and corrected by eye. The publish gate judges it.',
    },
  },
  area_sqm: {
    key: 'area_sqm',
    label: { ar: 'المساحة (م²)', en: 'Area (m²)' },
    kind: 'number',
    min: 1,
    max: 100_000,
    gateRelevant: true,
    why: {
      ar: 'المساحة بتتصلح كتير وبتدخل في حساب سعر المتر اللي البوابة بتحكم بيه.',
      en: 'Area is corrected often and feeds the price-per-m² the gate judges.',
    },
  },
  bedrooms: {
    key: 'bedrooms',
    label: { ar: 'غرف النوم', en: 'Bedrooms' },
    kind: 'int',
    min: 0,
    max: 50,
    why: { ar: 'رقم صغير بيتقري ويتصلح.', en: 'A small number, read and corrected.' },
  },
  bathrooms: {
    key: 'bathrooms',
    label: { ar: 'الحمامات', en: 'Bathrooms' },
    kind: 'int',
    min: 0,
    max: 50,
    why: { ar: 'رقم صغير بيتقري ويتصلح.', en: 'A small number, read and corrected.' },
  },
  property_type: {
    key: 'property_type',
    label: { ar: 'النوع', en: 'Type' },
    kind: 'text',
    maxLength: 80,
    why: {
      ar: 'وصف الوحدة، مش هويتها. التصحيح مش بيغيّر كود الوحدة ولا الدمج.',
      en: 'What the unit is, not which unit it is. Fixing it changes no code and no dedupe key.',
    },
  },
  deal_type: {
    key: 'deal_type',
    label: { ar: 'نوع العرض', en: 'Deal' },
    kind: 'enum',
    options: DEAL_TYPES,
    why: { ar: 'إيجار ولا ريسيل — قيمة من قايمة ثابتة.', en: 'Rent or resale — a fixed list.' },
  },
  status: {
    key: 'status',
    label: { ar: 'الحالة', en: 'Status' },
    kind: 'enum',
    options: LISTING_STATUSES,
    why: {
      ar: 'حالة الوحدة في التشغيل (متاحة، محجوزة، بيعت) وبيدوّر عليها الفريق كل يوم.',
      en: 'The unit’s operating state (available, reserved, sold) — the team works off it daily.',
    },
  },
  publish_status: {
    key: 'publish_status',
    label: { ar: 'النشر', en: 'Publish' },
    kind: 'enum',
    options: PUBLISH_STATUSES,
    gateRelevant: true,
    why: {
      ar: 'بيوصل للجمهور، فمحكوم ببوابة السعر في الداتا: لو التعديل كسرها السبب بيظهر على الصف.',
      en: 'It reaches the public site, so the database price gate judges it: a blocked edit shows its reason on the row.',
    },
  },
  price_currency: {
    key: 'price_currency',
    label: { ar: 'العملة', en: 'Currency' },
    kind: 'enum',
    options: PRICE_CURRENCIES,
    gateRelevant: true,
    why: {
      ar: 'البوابة بتحكم على EGP بس؛ العملة جزء من الحكم.',
      en: 'The gate only judges EGP; the currency is part of that judgement.',
    },
  },
};

/** The columns the grid shows — the ones that matter, not all 27. */
export interface GridColumn {
  key: string;
  label: { ar: string; en: string };
  /** 'text' | 'money' | 'number' | 'int' | 'date' | 'publish' */
  kind: GridFieldKind | 'date' | 'publish';
  /** True when the cell opens an editor. */
  editable: boolean;
  align?: 'start' | 'end';
}

export const GRID_COLUMNS: readonly GridColumn[] = [
  { key: 'code', label: { ar: 'المرجع', en: 'Reference' }, kind: 'text', editable: false },
  { key: 'compound', label: { ar: 'الكومباوند', en: 'Compound' }, kind: 'text', editable: false },
  { key: 'property_type', label: EDITABLE_FIELDS.property_type.label, kind: 'text', editable: true },
  { key: 'deal_type', label: EDITABLE_FIELDS.deal_type.label, kind: 'enum' as GridFieldKind, editable: true },
  { key: 'bedrooms', label: EDITABLE_FIELDS.bedrooms.label, kind: 'int', editable: true, align: 'end' },
  { key: 'area_sqm', label: EDITABLE_FIELDS.area_sqm.label, kind: 'number', editable: true, align: 'end' },
  { key: 'price', label: EDITABLE_FIELDS.price.label, kind: 'money', editable: true, align: 'end' },
  { key: 'price_per_sqm', label: { ar: 'سعر المتر', en: 'EGP/m²' }, kind: 'money', editable: false, align: 'end' },
  { key: 'publish_status', label: EDITABLE_FIELDS.publish_status.label, kind: 'publish', editable: true },
  { key: 'status', label: EDITABLE_FIELDS.status.label, kind: 'enum' as GridFieldKind, editable: true },
  { key: 'source_channel', label: { ar: 'المصدر', en: 'Source' }, kind: 'text', editable: false },
  { key: 'updated_at', label: { ar: 'آخر تعديل', en: 'Updated' }, kind: 'date', editable: false, align: 'end' },
];

/** Columns read from the database for the grid. Keep in step with GRID_COLUMNS. */
export const GRID_SELECT = [
  'id',
  'code',
  'reference_code',
  'compound',
  'location_area',
  'property_type',
  'deal_type',
  'bedrooms',
  'bathrooms',
  'area_sqm',
  'price',
  'price_currency',
  'status',
  'publish_status',
  'source_channel',
  'verified_by',
  'verified_at',
  'updated_at',
] as const;

export function isEditableField(key: unknown): key is GridFieldKey {
  return typeof key === 'string' && (GRID_FIELD_KEYS as readonly string[]).includes(key);
}

export interface FieldValidation {
  ok: boolean;
  /** Normalised value to write (string, or null to clear). */
  value?: string | null;
  /** Human reason, Arabic and English, when ok === false. */
  reason?: { ar: string; en: string };
}

const fail = (ar: string, en: string): FieldValidation => ({ ok: false, reason: { ar, en } });

/**
 * Validate one cell value against its field spec.
 *
 * Returns the value as the text form the database write uses, so the caller
 * never has to re-derive it. A blank string clears a nullable field; the two
 * fields the schema requires a value for (price, area_sqm) refuse it.
 */
export function validateFieldValue(field: GridFieldKey, raw: unknown): FieldValidation {
  const spec = EDITABLE_FIELDS[field];
  if (!spec) return fail('حقل غير معروف', 'Unknown field');

  const text = raw === null || raw === undefined ? '' : String(raw).trim();

  if (spec.kind === 'enum') {
    if (!text) return fail('اختار قيمة من القايمة', 'Pick a value from the list');
    const match = (spec.options ?? []).find((option) => option.toLowerCase() === text.toLowerCase());
    if (!match) {
      return fail(
        `القيمة "${text}" مش من القايمة المسموحة`,
        `"${text}" is not one of the allowed values`,
      );
    }
    return { ok: true, value: match };
  }

  if (spec.kind === 'money' || spec.kind === 'number' || spec.kind === 'int') {
    if (!text) {
      return spec.key === 'price' || spec.key === 'area_sqm'
        ? fail('الحقل ده مش ينفع يفضل فاضي', 'This field cannot be empty')
        : { ok: true, value: null };
    }
    // Accept "1,250,000" and Arabic-Indic digits: both are how the numbers are
    // read off a sheet, and refusing them would push the person back to Excel.
    const normalized = text
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[,٬\s]/g, '');
    const num = Number(normalized);
    if (!Number.isFinite(num)) return fail('مش رقم', 'Not a number');
    if (spec.kind === 'int' && !Number.isInteger(num)) return fail('لازم رقم صحيح', 'Must be a whole number');
    if (spec.min !== undefined && num < spec.min) {
      return fail(`أقل من ${spec.min}`, `Below the minimum of ${spec.min}`);
    }
    if (spec.max !== undefined && num > spec.max) {
      return fail(`أكبر من ${spec.max}`, `Above the maximum of ${spec.max}`);
    }
    return { ok: true, value: String(num) };
  }

  // text
  if (!text) return fail('القيمة فاضية', 'Empty value');
  if (spec.maxLength && text.length > spec.maxLength) {
    return fail(`أطول من ${spec.maxLength} حرف`, `Longer than ${spec.maxLength} characters`);
  }
  return { ok: true, value: text };
}

/**
 * MONEY IS ALWAYS WESTERN DIGITS, in Arabic and in English.
 *
 * Console-wide rule (2026-12-18): he prices from these screens, and Arabic-Indic
 * numerals next to Latin unit codes are hard to scan and easy to misread. Counts
 * and dates keep the reader's own numerals; money never does.
 *
 * The same rule as lib/format.ts (en-US), which the rest of the console uses.
 * When lib/format/money.ts lands, this becomes an import of it — the shape is
 * deliberately the same: no decimals, comma separators, no currency symbol.
 */
export function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(value));
}

/** Price per m², or null when either side is missing. Same arithmetic as the gate. */
export function pricePerSqm(price: unknown, areaSqm: unknown): number | null {
  const p = Number(price);
  const a = Number(areaSqm);
  if (!Number.isFinite(p) || !Number.isFinite(a) || a <= 0) return null;
  return p / a;
}

/** The gate's own ceiling, kept in step with the trigger and workflows/lib/price-sanity.js. */
export const PRICE_PER_SQM_CEILING_EGP = 500_000;

/** True when this row would be refused by the publish gate if it became publishable. */
export function wouldBreakPriceGate(row: {
  publish_status?: unknown;
  price?: unknown;
  area_sqm?: unknown;
  price_currency?: unknown;
  verified_by?: unknown;
  verified_at?: unknown;
}): boolean {
  if (String(row.publish_status ?? '') !== 'PUBLISHABLE') return false;
  if (row.verified_at) return false;
  if (row.verified_by && String(row.verified_by).trim() !== '') return false;
  const price = Number(row.price);
  const area = Number(row.area_sqm);
  if (!Number.isFinite(price) || !Number.isFinite(area) || price <= 0 || area <= 0) return false;
  if (String(row.price_currency ?? '').toUpperCase() !== 'EGP') return false;
  return price / area > PRICE_PER_SQM_CEILING_EGP;
}
