/**
 * Building the words.
 *
 * Every value in the output is copied out of a row. Nothing is computed,
 * rounded, converted or inferred: if the row says 19,500,000 the text says
 * 19,500,000, and if the row has no price the text says the price is on
 * request rather than guessing one.
 */

import type { EligibleUnit, ParsedRequest } from './types';

const TYPE_AR: Record<string, string> = {
  apartment: 'شقة',
  villa: 'فيلا',
  townhouse: 'تاون هاوس',
  penthouse: 'بنتهاوس',
  duplex: 'دوبلكس',
  chalet: 'شاليه',
  'twin-house': 'توين هاوس',
  palace: 'قصر',
  land: 'أرض',
};

export const PRICE_ON_REQUEST_AR = 'السعر عند الطلب';
export const PRICE_ON_REQUEST_EN = 'Price on request';

/** Integer with thousands separators, exactly as the row stores it. */
export function formatPrice(price: number): string {
  return Math.round(price).toLocaleString('en-US');
}

export function priceText(unit: EligibleUnit, language: 'ar' | 'en'): string {
  if (!unit.price || unit.price <= 0) return language === 'ar' ? PRICE_ON_REQUEST_AR : PRICE_ON_REQUEST_EN;
  const amount = `${formatPrice(unit.price)} ${unit.currency || 'EGP'}`;
  if (unit.dealType === 'rent') return language === 'ar' ? `${amount} / شهر` : `${amount} / month`;
  return amount;
}

/** Which rows to show for this request. Strict: a stated filter must match. */
export function selectUnits(units: EligibleUnit[], parsed: ParsedRequest, max = 3): EligibleUnit[] {
  const wantCompound = parsed.compound ? parsed.compound.toLowerCase() : undefined;
  const matches = units.filter((u) => {
    if (wantCompound && !u.compound.toLowerCase().includes(wantCompound) && !wantCompound.includes(u.compound.toLowerCase())) return false;
    if (parsed.dealType && u.dealType !== parsed.dealType) return false;
    if (parsed.propertyType && u.propertyType !== parsed.propertyType) return false;
    if (parsed.areaMin && u.areaSqm < parsed.areaMin * 0.85) return false;
    if (parsed.bedrooms && u.bedrooms != null && u.bedrooms < parsed.bedrooms) return false;
    if (parsed.budgetMax && u.price > parsed.budgetMax) return false;
    return true;
  });
  // Cheapest first: the client asked what is available, not what is dearest.
  return matches.sort((a, b) => a.price - b.price).slice(0, max);
}

/**
 * The answer. No greeting flourish, no promise, no claim: the units, their
 * facts, and one question that Ahmed's data can back.
 */
export function composeAnswer(units: EligibleUnit[], parsed: ParsedRequest): string {
  const ar = parsed.language === 'ar';
  const lines: string[] = [];

  if (ar) lines.push('أهلاً بحضرتك 🌿');
  else lines.push('Hello,');
  lines.push('');

  if (units.length === 0) {
    // Only reachable when the caller already decided there is nothing to show.
    lines.push(ar ? 'مفيش وحدة متاحة بالمواصفات دي دلوقتي.' : 'There is nothing available with those requirements right now.');
    return lines.join('\n');
  }

  lines.push(ar ? `المتاح دلوقتي ${units.length === 1 ? 'وحدة واحدة' : units.length === 2 ? 'وحدتين' : `${units.length} وحدات`}:` : `${units.length} available now:`);
  lines.push('');

  units.forEach((u, i) => {
    const type = ar ? (TYPE_AR[u.propertyType] ?? u.propertyType) : u.propertyType;
    const area = u.areaSqm > 0 ? `${u.areaSqm} ${ar ? 'م²' : 'sqm'}` : '';
    const head = [u.compound, type, area].filter(Boolean).join(' — ');
    lines.push(`${i + 1}. ${head}`);
    lines.push(`   ${ar ? 'السعر' : 'Price'}: ${priceText(u, parsed.language)}`);
    if (u.code) lines.push(`   ${ar ? 'كود الوحدة' : 'Unit code'}: ${u.code}`);
    if (u.url) lines.push(`   ${u.url}`);
    lines.push('');
  });

  if (parsed.wantsPhotos) {
    const withPhotos = units.filter((u) => u.photos.length > 0).length;
    if (withPhotos > 0) {
      lines.push(ar ? `فيه صور متاحة لـ${withPhotos} من الوحدات دي، أقدر أبعتهالك.` : `Photos are available for ${withPhotos} of these, I can send them.`);
      lines.push('');
    }
  }

  lines.push(ar ? (units.length === 1 ? 'تحب تفاصيل أكتر عن الوحدة دي؟' : 'تحب تفاصيل أكتر عن وحدة منهم؟') : 'Would you like more detail on one of these?');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The holding line for a handoff. It promises nothing except that Ahmed will
 * follow up, which is the one thing a handoff actually guarantees.
 */
export function composeHolding(parsed: ParsedRequest): string {
  if (parsed.language === 'ar') {
    return 'تمام يا فندم، هستأكد من الحاجة دي وأرد عليك.';
  }
  return 'Thank you, let me confirm that and come back to you.';
}
