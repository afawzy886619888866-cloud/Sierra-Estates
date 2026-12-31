/* Types for unit-code.js (the 2027 code engine).
 * The .js file is a UMD module so the same source runs in the browser and on the
 * server. This declaration is what TypeScript sees when core.ts imports it.
 */
export interface DeriveInput {
  oldCode?: string;
  dealType?: string;
  compound?: string;
  compoundToken?: string;
  price?: string;
  bedrooms?: string;
  furnishing?: string;
  description?: string;
}

export interface CodeSegment {
  key: string;
  label: string;
  value: string;
  note: string;
}

export interface CodeIssue {
  field: string;
  level: "block" | "warn";
  message: string;
}

export interface DeriveResult {
  code: string | null;
  provisional: string;
  seq: number | null;
  segments: CodeSegment[];
  issues: CodeIssue[];
  ok: boolean;
}

export interface SequenceRegistry {
  byOldCode: Record<string, { group: string; seq: number }>;
  usedByGroup?: Record<string, number[]>;
}

export interface DeriveOptions {
  compoundMap?: Record<string, string>;
  registry?: SequenceRegistry;
}

declare const UnitCode: {
  FURNISHING: Array<{ letter: string; label: string; test: RegExp[] }>;
  parsePrice(raw: unknown): number | null;
  compactPrice(n: number): string | null;
  normalizeFurnishing(raw: unknown): string | null;
  normalizeDeal(raw: unknown): "R" | "S" | null;
  parseRooms(raw: unknown): number | null;
  deriveCode(input: DeriveInput, opts?: DeriveOptions): DeriveResult;
  assignSeq(oldCode: string, group: string, registry: SequenceRegistry): number;
  pad2(n: number): string;
};

export default UnitCode;
