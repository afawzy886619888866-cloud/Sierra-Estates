/** Pure review stage. Never creates IDs, reads accounts, or writes listings. */
export const SHEET_TARGET_IDENTIFIER_FIELDS = [
  'id', 'ref_id', 'code', 'unit_code', 'reference_code', 'se_code', 'sbr_code',
] as const;
type IdentifierField = (typeof SHEET_TARGET_IDENTIFIER_FIELDS)[number];
export interface SheetTargetCandidate extends Partial<Record<IdentifierField, string | null>> {
  id: string;
  compound?: string | null;
  price?: number | null;
  area_sqm?: number | null;
  deal_type?: string | null;
  /** Explicit contact fields only, not arbitrary digits mined from descriptions. */
  owner_phone?: string | null;
  broker_phone?: string | null;
}
export interface SheetTargetInput {
  sheetRow: number;
  code: string;
  compound: string;
  price: number;
  area: number;
  dealType: string;
  phone: string;
}
export interface SheetTargetReview {
  sheetRow: number;
  status: 'evidence_matched' | 'unresolved';
  targetId: string | null;
  candidateIds: string[];
  reasons: string[];
  /** A review finding is never execution authority or a concurrency guard. */
  writeApproved: false;
}
const text = (v: unknown) => String(v ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
function phone(v: unknown): string {
  const s = String(v ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s()+-]/g, '');
  if (/^01[0125]\d{8}$/.test(s)) return `20${s.slice(1)}`;
  if (/^201[0125]\d{8}$/.test(s)) return s;
  if (/^00201[0125]\d{8}$/.test(s)) return s.slice(2);
  return '';
}
function deal(v: unknown): string {
  const s = text(v);
  if (['rent', 'rental', 'إيجار', 'ايجار'].includes(s)) return 'rent';
  if (['sale', 'resale', 'بيع', 'للبيع'].includes(s)) return 'sale';
  return '';
}
/** Candidate set must be complete for every identifier namespace, not LIMIT 1. */
export function reviewSheetTargets(rows: SheetTargetInput[], candidates: SheetTargetCandidate[]): SheetTargetReview[] {
  const index = new Map<string, Map<string, SheetTargetCandidate>>();
  for (const candidate of candidates) {
    for (const field of SHEET_TARGET_IDENTIFIER_FIELDS) {
      const key = text(candidate[field]);
      if (!key) continue;
      if (!index.has(key)) index.set(key, new Map());
      index.get(key)!.set(candidate.id, candidate);
    }
  }
  const codeCounts = new Map<string, number>();
  for (const row of rows) codeCounts.set(text(row.code), (codeCounts.get(text(row.code)) ?? 0) + 1);
  return rows.map((row) => {
    const hits = [...(index.get(text(row.code))?.values() ?? [])];
    const reasons: string[] = [];
    if (!text(row.code)) reasons.push('missing_sheet_identity');
    if ((codeCounts.get(text(row.code)) ?? 0) > 1) reasons.push('duplicate_sheet_identity');
    if (hits.length !== 1) reasons.push(hits.length ? 'ambiguous_identifier' : 'no_identifier_match');
    if (hits.length === 1) {
      const target = hits[0];
      if (!text(row.compound) || text(target.compound) !== text(row.compound)) reasons.push('compound_unconfirmed');
      if (!(row.price > 0) || Number(target.price) !== row.price) reasons.push('price_unconfirmed');
      if (!(row.area > 0) || Number(target.area_sqm) !== row.area) reasons.push('area_unconfirmed');
      if (!deal(row.dealType) || deal(target.deal_type) !== deal(row.dealType)) reasons.push('deal_unconfirmed');
      const contact = phone(row.phone);
      if (!contact || ![phone(target.owner_phone), phone(target.broker_phone)].includes(contact)) reasons.push('contact_unconfirmed');
    }
    return {
      sheetRow: row.sheetRow,
      status: reasons.length ? 'unresolved' : 'evidence_matched',
      targetId: reasons.length ? null : hits[0].id,
      candidateIds: hits.map((c) => c.id).sort(), reasons, writeApproved: false,
    };
  });
}
