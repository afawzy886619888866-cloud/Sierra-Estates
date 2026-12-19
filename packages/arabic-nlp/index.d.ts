export interface PreFilterSignals {
  hasRent: boolean;
  hasSale: boolean;
  hasDemand: boolean;
  hasSupply: boolean;
  hasBroker: boolean;
  hasOwner: boolean;
}

export interface ArabicPreFilterResult {
  mode: 'rent' | 'sale' | null;
  modeConflict: boolean;
  intent: 'demand' | 'supply';
  advertiserRole: 'owner' | 'broker' | 'unknown';
  areaSqm: number | null;
  bedrooms: number | null;
  phone: string | null;
  priceEgp: number | null;
  /** A stated rate per square metre; never a substitute for priceEgp. */
  pricePerSqm: number | null;
  confidence: number;
  needsModeConfirmation: boolean;
  autoPublishEligible: boolean;
  signals: PreFilterSignals;
}

export function normalizeDigits(input: string): string;
export function normalizeArabicText(input: string): string;
export interface PreFilterOptions {
  /**
   * Read WhatsApp export text: prices written in words, and a per-metre rate
   * kept out of priceEgp. Off by default; the live listing path is unchanged.
   */
  exportMode?: boolean;
}

export function preFilterArabicListing(rawText: string, options?: PreFilterOptions): ArabicPreFilterResult;
export function extractAreaSqm(normalizedText: string, exportMode?: boolean): number | null;
export function extractPriceEgp(
  normalizedText: string,
  mode: 'rent' | 'sale' | null,
  exportMode?: boolean,
): { priceEgp: number | null; pricePerSqm: number | null; rejectedByMode: boolean };
export function expandNumberWords(text: string): string;
