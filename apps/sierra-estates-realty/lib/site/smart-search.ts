export interface SmartFilterValue {
  purpose: 'sale' | 'rent';
  compound: string;
  rooms: string;
  budget: string;
  unitType: string;
  condition: string;
}

export interface BudgetBand {
  id: string;
  labelEn: string;
  labelAr: string;
  min?: number;
  max?: number;
}

export const SALE_BUDGET_LADDER: BudgetBand[] = [
  { id: 'any', labelEn: 'Any Budget', labelAr: 'أي ميزانية' },
  { id: 'u8', labelEn: 'Under 8M EGP', labelAr: 'أقل من ٨ مليون', max: 8_000_000 },
  { id: '8-15', labelEn: '8M – 15M EGP', labelAr: '٨ – ١٥ مليون', min: 8_000_000, max: 15_000_000 },
  { id: '15-25', labelEn: '15M – 25M EGP', labelAr: '١٥ – ٢٥ مليون', min: 15_000_000, max: 25_000_000 },
  { id: '25p', labelEn: '25M+ EGP', labelAr: '+٢٥ مليون', min: 25_000_000 },
];

export const RENT_BUDGET_LADDER: BudgetBand[] = [
  { id: 'any', labelEn: 'Any Rent', labelAr: 'أي إيجار' },
  { id: 'u25', labelEn: 'Under 25K/mo', labelAr: 'أقل من ٢٥ ألف', max: 25_000 },
  { id: '25-50', labelEn: '25K – 50K/mo', labelAr: '٢٥ – ٥٠ ألف', min: 25_000, max: 50_000 },
  { id: '50-100', labelEn: '50K – 100K/mo', labelAr: '٥٠ – ١٠٠ ألف', min: 50_000, max: 100_000 },
  { id: '100p', labelEn: '100K+/mo', labelAr: '+١٠٠ ألف', min: 100_000 },
];

export const CONDITION_OPTIONS = [
  { id: '', val: '', labelEn: 'Any Finishing', en: 'Any Finishing', labelAr: 'أي تشطيب', ar: 'أي تشطيب' },
  { id: 'furnished', val: 'furnished', labelEn: 'Furnished', en: 'Furnished', labelAr: 'مفروش', ar: 'مفروش' },
  { id: 'fully', val: 'fully', labelEn: 'Fully Finished', en: 'Fully Finished', labelAr: 'تشطيب كامل', ar: 'تشطيب كامل' },
  { id: 'semi', val: 'semi', labelEn: 'Semi-Finished', en: 'Semi-Finished', labelAr: 'نصف تشطيب', ar: 'نصف تشطيب' },
  { id: 'core', val: 'core', labelEn: 'Core & Shell', en: 'Core & Shell', labelAr: 'على الطوب', ar: 'على الطوب' },
];

export function budgetBounds(
  id: string,
  ladder: BudgetBand[],
): { min?: number; max?: number } {
  const found = ladder.find((b) => b.id === id);
  return found ? { min: found.min, max: found.max } : {};
}

export function unitPriceEgp(item: {
  mode?: string;
  price?: number;
  egpM?: number;
}): number {
  const raw = Number(item.price || 0);
  if (raw > 0) return raw;
  const egpM = Number(item.egpM || 0);
  if (egpM > 0) return egpM * 1_000_000;
  return 0;
}

export function unitMatchesCondition(
  item: { finishing?: string; finishingQuality?: string; furnishing?: string },
  condition: string,
): boolean {
  if (!condition) return true;
  const val = `${item.finishing || ''} ${item.finishingQuality || ''} ${item.furnishing || ''}`.toLowerCase();
  if (!val.trim()) return true;
  if (condition === 'furnished') return val.includes('furnish') && !val.includes('unfurnish');
  if (condition === 'fully') return val.includes('full') || val.includes('super') || val.includes('lux');
  if (condition === 'semi') return val.includes('semi');
  if (condition === 'core') return val.includes('core') || val.includes('shell');
  return val.includes(condition.toLowerCase());
}
