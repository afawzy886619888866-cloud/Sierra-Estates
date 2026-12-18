import { MONEY_UNKNOWN, formatMoney } from '../format/money';

export const PUBLIC_SITE_ORIGIN = 'https://sierra-estates.net';

export interface ShareableUnit {
  id: string;
  reference?: string | null;
  compound?: string | null;
  area?: string | null;
  zone?: string | null;
  type?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  sqm?: number | null;
  price?: number | null;
  currency?: string | null;
  mode?: string | null;
  finishing?: string | null;
  furnishing?: string | null;
}

/**
 * Builds the canonical public unit URL on sierra-estates.net.
 * Uses the deterministic listing reference/code when available, falling back to id.
 */
export function buildUnitPublicUrl(
  unit: Pick<ShareableUnit, 'id' | 'reference'>,
  origin = PUBLIC_SITE_ORIGIN,
): string {
  const slug = String(unit.reference || unit.id || '').trim();
  const base = origin.replace(/\/+$/, '');
  return slug ? `${base}/property/${encodeURIComponent(slug)}` : `${base}/properties`;
}

/**
 * Builds a clean, bilingual share message containing unit specs, Western-digit price,
 * reference code, and the public unit URL (never exposing owner contact data).
 */
export function buildUnitShareText(
  unit: ShareableUnit,
  lang: 'ar' | 'en' = 'ar',
  url?: string,
): string {
  const targetUrl = url || buildUnitPublicUrl(unit);
  const formattedPrice = formatMoney(unit.price, unit.currency || 'EGP');
  const priceLine =
    formattedPrice === MONEY_UNKNOWN
      ? lang === 'ar'
        ? 'السعر عند الطلب'
        : 'Price on request'
      : formattedPrice;

  const place = unit.compound || unit.area || unit.zone || (lang === 'ar' ? 'التجمع الخامس' : 'New Cairo');
  const unitType = unit.type || (lang === 'ar' ? 'وحدة عقارية' : 'Property');
  const isRent = String(unit.mode || '').toLowerCase() === 'rent';
  const modeLabel = lang === 'ar' ? (isRent ? 'للإيجار' : 'للبيع') : isRent ? 'For Rent' : 'For Sale';

  const specs: string[] = [];
  if (typeof unit.bedrooms === 'number' && unit.bedrooms > 0) {
    specs.push(lang === 'ar' ? `${unit.bedrooms} غرف` : `${unit.bedrooms} Beds`);
  }
  if (typeof unit.bathrooms === 'number' && unit.bathrooms > 0) {
    specs.push(lang === 'ar' ? `${unit.bathrooms} حمام` : `${unit.bathrooms} Baths`);
  }
  if (typeof unit.sqm === 'number' && unit.sqm > 0) {
    specs.push(lang === 'ar' ? `${unit.sqm} م²` : `${unit.sqm} m²`);
  }
  if (unit.finishing) specs.push(unit.finishing);
  if (unit.furnishing) specs.push(unit.furnishing);

  const ref = unit.reference || unit.id;
  if (lang === 'ar') {
    const lines = [
      `Sierra Estates — ${unitType} ${modeLabel} في ${place}`,
      specs.length ? specs.join(' · ') : null,
      `السعر: ${priceLine}${isRent && formattedPrice !== MONEY_UNKNOWN ? ' / شهرياً' : ''}`,
      ref ? `كود الوحدة: ${ref}` : null,
      `التفاصيل والصور كاملة: ${targetUrl}`,
    ].filter(Boolean);
    return lines.join('\n');
  }

  const lines = [
    `Sierra Estates — ${unitType} ${modeLabel} in ${place}`,
    specs.length ? specs.join(' · ') : null,
    `Price: ${priceLine}${isRent && formattedPrice !== MONEY_UNKNOWN ? ' / month' : ''}`,
    ref ? `Ref: ${ref}` : null,
    `Full details & photos: ${targetUrl}`,
  ].filter(Boolean);
  return lines.join('\n');
}

/** Opens WhatsApp prefilled with unit details and the direct public unit link. */
export function buildWhatsAppShareUrl(
  unit: ShareableUnit,
  lang: 'ar' | 'en' = 'ar',
  origin = PUBLIC_SITE_ORIGIN,
): string {
  const url = buildUnitPublicUrl(unit, origin);
  const text = buildUnitShareText(unit, lang, url);
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Opens Facebook's share dialog pointing at the unit's OpenGraph-enabled page. */
export function buildFacebookShareUrl(
  unit: Pick<ShareableUnit, 'id' | 'reference'>,
  origin = PUBLIC_SITE_ORIGIN,
): string {
  const url = buildUnitPublicUrl(unit, origin);
  return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
}
