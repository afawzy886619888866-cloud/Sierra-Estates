/* King Master reader, read-only access to Master_Inventory.
 *
 * The sheet is fetched through Google's gviz CSV endpoint, which needs no
 * credentials for a link-shared sheet: two small reads per unit (a column
 * index, then the one row). Nothing here ever writes to the sheet.
 *
 * Runs on the server only (route handlers). The browser never sees the sheet
 * id, the owner phone columns, or the row itself.
 */
import UC from "./unit-code.js";

export const SHEET_ID = "1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY";
export const SHEET_TAB = "Master_Inventory";
const BASE = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(SHEET_TAB)}`;

type Row = Record<string, string>;

export interface KingMasterUnit {
  oldCode: string;
  advertiserType: string;
  dealType: string;
  compound: string;
  price: string;
  area: string;
  bedrooms: string;
  bathrooms: string;
  floor: string;
  finishing: string;
  furnishing: string;
  availability: string;
  description: string;
  photos: string[];
  market: string;
  compoundToken?: string;
}

export interface UnitMeta {
  source: string;
  row: number;
  fetchedAt: string;
  redacted: string[];
  scrubbedNumbers: number;
  rawDealType: string;
  rawPrice: string;
  rawBedrooms: string;
  rawFurnishing: string;
  rawArea: string;
  photoCount: number;
}

export type UnitResult =
  | { ok: true; unit: KingMasterUnit; meta: UnitMeta }
  | { ok: false; error: string };

// Column names we accept from the sheet. Everything else is dropped on the floor:
// Owner_Phone, Phone and Phone (Last 7) never leave this module.
const ALLOW = {
  code: "Unit Code",
  advertiserType: "Advertiser Type",
  dealType: "Deal Type",
  compound: "Compound",
  price: "Price (EGP)",
  area: "Area (m²)",
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  floor: "Floor",
  finishing: "Finishing",
  furnishing: "Furnishing",
  availability: "Availability",
  description: "Description",
  photos: "Photo URLs",
  market: "Market",
} as const;

const PRIVATE = ["Owner_Phone", "Phone", "Phone (Last 7)", "Contact Name"];

const TTL_INDEX = 10 * 60 * 1000;
const TTL_ROW = 5 * 60 * 1000;

const cache: {
  header: string[] | null;
  headerAt: number;
  index: Map<string, number> | null;
  indexAt: number;
  rows: Map<string, { at: number; value: UnitResult }>;
} = { header: null, headerAt: 0, index: null, indexAt: 0, rows: new Map() };

/** Minimal RFC4180 CSV parser: quoted cells, embedded commas and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

async function getCsv(range: string, fetchImpl: typeof fetch): Promise<string[][]> {
  const url = `${BASE}&range=${encodeURIComponent(range)}`;
  const res = await fetchImpl(url, { headers: { accept: "text/csv,*/*" } });
  if (!res.ok) throw new Error(`gviz ${res.status}`);
  const text = await res.text();
  if (/^\s*<!DOCTYPE html/i.test(text)) throw new Error("sheet is not readable anonymously");
  return parseCsv(text);
}

async function getHeader(fetchImpl: typeof fetch): Promise<string[]> {
  const now = Date.now();
  if (cache.header && now - cache.headerAt < TTL_INDEX) return cache.header;
  const rows = await getCsv("A1:AA1", fetchImpl);
  cache.header = rows[0] ?? [];
  cache.headerAt = now;
  return cache.header;
}

async function getIndex(fetchImpl: typeof fetch): Promise<Map<string, number>> {
  const now = Date.now();
  if (cache.index && now - cache.indexAt < TTL_INDEX) return cache.index;
  const rows = await getCsv("A:A", fetchImpl);
  const map = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    const code = (rows[i][0] ?? "").trim();
    if (!code) continue;
    if (!map.has(code)) map.set(code, i + 1); // sheet row number
  }
  cache.index = map;
  cache.indexAt = now;
  return map;
}

/** Remove anything phone-shaped that came from the sheet, including the row's own numbers. */
function scrub(text: string, secrets: string[]): { text: string; hits: number } {
  let out = String(text ?? "");
  let hits = 0;
  for (const secret of secrets) {
    if (!secret) continue;
    const digits = String(secret).replace(/\D/g, "");
    if (digits.length < 6) continue;
    const variants = [String(secret), digits, digits.slice(-7), digits.slice(-9)];
    for (const v of variants) {
      if (!v || v.length < 6) continue;
      const re = new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
      out = out.replace(re, () => {
        hits++;
        return "•••";
      });
    }
  }
  // Belt and braces: any Egyptian mobile left in free text.
  out = out.replace(/(?:\+?20[\s-]?)?0?1[0125][\s-]?\d{4}[\s-]?\d{4}/g, () => {
    hits++;
    return "•••";
  });
  return { text: out, hits };
}

function splitPhotos(raw: string): string[] {
  return String(raw ?? "")
    .split("|")
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
}

/** Read one unit from King Master. */
export async function fetchUnit(code: string, opts: { fetch?: typeof fetch } = {}): Promise<UnitResult> {
  const fetchImpl = opts.fetch ?? fetch;
  const want = String(code ?? "").trim();
  if (!want) return { ok: false, error: "no code" };

  const index = await getIndex(fetchImpl);
  const rowNum = index.get(want);
  if (!rowNum) return { ok: false, error: `الكود ${want} مش موجود في Master_Inventory` };

  const cached = cache.rows.get(want);
  if (cached && Date.now() - cached.at < TTL_ROW) return cached.value;

  const header = await getHeader(fetchImpl);
  const rows = await getCsv(`A${rowNum}:AA${rowNum}`, fetchImpl);
  const cells = rows[0] ?? [];
  const raw: Row = {};
  header.forEach((h, i) => {
    raw[h] = cells[i] == null ? "" : cells[i];
  });

  const secrets = PRIVATE.map((p) => raw[p]).filter(Boolean);
  const description = scrub(raw[ALLOW.description] ?? "", secrets);

  const unit: KingMasterUnit = {
    oldCode: String(raw[ALLOW.code] || want).trim(),
    advertiserType: raw[ALLOW.advertiserType] ?? "",
    dealType: raw[ALLOW.dealType] ?? "",
    compound: raw[ALLOW.compound] ?? "",
    price: raw[ALLOW.price] ?? "",
    area: raw[ALLOW.area] ?? "",
    bedrooms: raw[ALLOW.bedrooms] ?? "",
    bathrooms: raw[ALLOW.bathrooms] ?? "",
    floor: raw[ALLOW.floor] ?? "",
    finishing: raw[ALLOW.finishing] ?? "",
    furnishing: raw[ALLOW.furnishing] ?? "",
    availability: raw[ALLOW.availability] ?? "",
    description: description.text,
    photos: splitPhotos(raw[ALLOW.photos] ?? ""),
    market: raw[ALLOW.market] ?? "",
  };

  const result: UnitResult = {
    ok: true,
    unit,
    meta: {
      source: "King Master / Master_Inventory",
      row: rowNum,
      fetchedAt: new Date().toISOString(),
      redacted: PRIVATE.filter((p) => Boolean(raw[p])),
      scrubbedNumbers: description.hits,
      rawDealType: raw[ALLOW.dealType] ?? "",
      rawPrice: raw[ALLOW.price] ?? "",
      rawBedrooms: raw[ALLOW.bedrooms] ?? "",
      rawFurnishing: raw[ALLOW.furnishing] ?? "",
      rawArea: raw[ALLOW.area] ?? "",
      photoCount: unit.photos.length,
    },
  };
  cache.rows.set(want, { at: Date.now(), value: result });
  return result;
}

export interface Registry {
  version: number;
  scheme: string;
  byOldCode: Record<string, { group: string; seq: number }>;
}

export interface CodeResult {
  code: string | null;
  provisional: string;
  seq: number | null;
  group: string;
  usedSeqs: number[];
  segments: Array<{ key: string; label: string; value: string; note: string }>;
  issues: Array<{ field: string; level: string; message: string }>;
  ok: boolean;
}

/** Derive the 2027 code for a unit using the compound map and the sequence registry. */
export function codeFor(unit: KingMasterUnit, compoundMap: Record<string, string>, registry: Registry): CodeResult {
  const derived = UC.deriveCode(
    {
      oldCode: unit.oldCode,
      dealType: unit.dealType,
      compound: unit.compound,
      compoundToken: unit.compoundToken,
      price: unit.price,
      bedrooms: unit.bedrooms,
      furnishing: unit.furnishing,
      description: unit.description,
    },
    { compoundMap, registry }
  );

  const group = derived.code ? derived.code.replace(/-\d{2}$/, "") : derived.provisional.replace(/-\?\?$/, "");
  const used: number[] = [];
  for (const key of Object.keys(registry.byOldCode)) {
    if (registry.byOldCode[key].group === group) used.push(registry.byOldCode[key].seq);
  }
  return { ...derived, group, usedSeqs: used.sort((a, b) => a - b) };
}

export const LIMITS = {
  maxBytes: 12 * 1024 * 1024,
  types: ["image/jpeg", "image/png", "image/webp", "image/avif"],
} as const;
