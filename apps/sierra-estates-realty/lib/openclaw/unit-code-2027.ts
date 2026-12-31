/**
 * OpenClaw Re-Export of Sierra 2027 Unit Coder + Public Content Template Helpers.
 *
 * Enforces the Solo-Operator Privacy Firewall across ALL public templates
 * (WhatsApp, Facebook Arabic, Property Finder <=50-char Arabic title):
 *   - ALWAYS shows: `Sierra Estates` + `+20 113 389 2192` + `sierra-estates.net`
 *   - NEVER exposes `Owner_Phone` or owner name under any circumstance.
 */

export * from '../../../../packages/agents/src/unit-code-2027';

import {
  generateSierra2027UnitCode,
  type UnitCurrency,
  type UnitFurnishingCode,
} from '../../../../packages/agents/src/unit-code-2027';
import {
  SIERRA_PUBLIC_PHONE_DISPLAY,
  SIERRA_PUBLIC_SITE,
  applyDirectOwnerFirewall,
  collectSensitiveOwnerTokens,
  redactOwnerContactFromText,
  type FirewallListingInput,
} from '@/lib/openclaw/direct-owner-firewall';

export const PUBLIC_BRAND_NAME = 'Sierra Estates';
export const PROPERTY_FINDER_MAX_TITLE_CHARS = 50;

export interface PublicTemplateUnitInput extends FirewallListingInput {
  furnishing?: string | null;
  currency?: UnitCurrency | string | null;
  notes?: string | null;
  description?: string | null;
  existingCodes?: readonly string[];
}

export interface PropertyFinderTemplateOutput {
  title: string;
  description: string;
  contactName: typeof PUBLIC_BRAND_NAME;
  contactPhone: typeof SIERRA_PUBLIC_PHONE_DISPLAY;
  website: typeof SIERRA_PUBLIC_SITE;
}

export interface PublicListingTemplatesBundle {
  unitCode: string;
  whatsapp: string;
  facebookArabic: string;
  propertyFinderTitle: string;
  propertyFinder: PropertyFinderTemplateOutput;
}

const FURNISHING_LABEL_AR: Record<UnitFurnishingCode, string> = {
  F: 'مفروش بالكامل',
  S: 'نصف مفروش',
  K: 'بالمطبخ',
  U: 'غير مفروش',
};

const PROPERTY_TYPE_AR_MAP: Array<{ pattern: RegExp; ar: string }> = [
  { pattern: /standalone|فيلا\s*مستقل/i, ar: 'فيلا مستقلة' },
  { pattern: /twin\s*house|توين/i, ar: 'توين هاوس' },
  { pattern: /town\s*house|تاون/i, ar: 'تاون هاوس' },
  { pattern: /villa|فيلا/i, ar: 'فيلا' },
  { pattern: /penthouse|بنتهاوس|روف/i, ar: 'بنتهاوس' },
  { pattern: /duplex|دوبلكس/i, ar: 'دوبلكس' },
  { pattern: /studio|استوديو|ستوديو/i, ar: 'استوديو' },
  { pattern: /chalet|شاليه/i, ar: 'شاليه' },
  { pattern: /office|مكتب/i, ar: 'مكتب إداري' },
  { pattern: /clinic|عيادة/i, ar: 'عيادة' },
  { pattern: /apartment|شقة|شقه/i, ar: 'شقة' },
];

function toArabicPropertyType(rawType: string | null | undefined, bedroomsToken: string): string {
  if (bedroomsToken === '0') return 'استوديو';
  const text = String(rawType ?? '').trim();
  for (const item of PROPERTY_TYPE_AR_MAP) {
    if (item.pattern.test(text)) return item.ar;
  }
  return text || 'وحدة سكنية';
}

function resolveOrGenerate2027Code(unit: PublicTemplateUnitInput): {
  code: string;
  mode: 'rent' | 'sale';
  bedroomsToken: string;
  furnishingCode: UnitFurnishingCode;
  priceFormatted: string;
} {
  const generated = generateSierra2027UnitCode({
    mode: unit.deal_type ?? unit.dealType ?? unit.mode ?? undefined,
    compound: String(unit.compound ?? unit.location ?? ''),
    bedrooms: unit.bedrooms,
    furnishing: unit.furnishing ?? null,
    price: unit.price ?? 0,
    currency: unit.currency ?? null,
    rawText: [unit.property_type, unit.propertyType, unit.description, unit.notes].filter(Boolean).join(' '),
    existingCodes: unit.existingCodes,
  });

  const existingCode = String(unit.code ?? unit.unit_code ?? '').trim();
  const useExisting = /^SE27[RS]-/i.test(existingCode);

  return {
    code: useExisting ? existingCode : generated.code,
    mode: generated.mode,
    bedroomsToken: generated.bedroomsToken,
    furnishingCode: generated.furnishingCode,
    priceFormatted: generated.price.formatted,
  };
}

/**
 * Property Finder Arabic Title — strictly <= 50 characters, zero Owner_Phone / owner name.
 */
export function buildPropertyFinderArabicTitle(unit: PublicTemplateUnitInput): string {
  const safe = applyDirectOwnerFirewall(unit, {
    audience: 'public_client',
    requesterParty: 'client',
  });
  const sensitive = collectSensitiveOwnerTokens(unit);
  const coded = resolveOrGenerate2027Code(unit);

  const typeAr = toArabicPropertyType(safe.propertyType, coded.bedroomsToken);
  const dealAr = coded.mode === 'rent' ? 'للإيجار' : 'للبيع';
  const compoundLabel = safe.compound.trim();
  const bedsPart = coded.bedroomsToken === '0' ? '' : `${coded.bedroomsToken} غرف`;
  const areaPart = safe.areaSqm ? `${safe.areaSqm}م` : '';

  const candidates = [
    [typeAr, bedsPart, areaPart, dealAr, compoundLabel ? `في ${compoundLabel}` : ''].filter(Boolean).join(' '),
    [typeAr, bedsPart, dealAr, compoundLabel ? `في ${compoundLabel}` : ''].filter(Boolean).join(' '),
    [typeAr, dealAr, compoundLabel].filter(Boolean).join(' '),
    [typeAr, dealAr].filter(Boolean).join(' '),
  ];

  let chosen = candidates.find((c) => c.length <= PROPERTY_FINDER_MAX_TITLE_CHARS) ?? candidates[candidates.length - 1];
  chosen = redactOwnerContactFromText(chosen, sensitive.phones, sensitive.names).trim();

  if (chosen.length > PROPERTY_FINDER_MAX_TITLE_CHARS) {
    chosen = chosen.slice(0, PROPERTY_FINDER_MAX_TITLE_CHARS).trim();
  }
  return chosen;
}

/**
 * WhatsApp Public Marketing Card — Solo-Operator Privacy Firewall enforced.
 */
export function buildWhatsAppListingTemplate(unit: PublicTemplateUnitInput): string {
  const safe = applyDirectOwnerFirewall(unit, {
    audience: 'public_client',
    requesterParty: 'client',
  });
  const sensitive = collectSensitiveOwnerTokens(unit);
  const coded = resolveOrGenerate2027Code(unit);

  const dealLabelAr = coded.mode === 'rent' ? 'للإيجار' : 'للبيع';
  const typeAr = toArabicPropertyType(safe.propertyType, coded.bedroomsToken);
  const furnAr = FURNISHING_LABEL_AR[coded.furnishingCode];
  const bedsLine = coded.bedroomsToken === '0' ? 'استوديو' : `${coded.bedroomsToken} غرف نوم`;
  const areaLine = safe.areaSqm ? ` | المساحة: ${safe.areaSqm} م²` : '';
  const priceLine = coded.priceFormatted !== '0' ? coded.priceFormatted : 'السعر عند الطلب';

  const raw = [
    `🏡 ${PUBLIC_BRAND_NAME} | كود الوحدة: ${coded.code}`,
    `📍 ${typeAr} ${dealLabelAr}${safe.compound ? ` — ${safe.compound}` : ''}`,
    `🛏️ ${bedsLine} | ${furnAr}${areaLine}`,
    `💰 السعر: ${priceLine}`,
    `📞 للتواصل والمعاينة عبر ${PUBLIC_BRAND_NAME}: ${SIERRA_PUBLIC_PHONE_DISPLAY}`,
    `🌐 ${SIERRA_PUBLIC_SITE}`,
  ].join('\n');

  return redactOwnerContactFromText(raw, sensitive.phones, sensitive.names);
}

/**
 * Facebook Arabic Marketing Post — Solo-Operator Privacy Firewall enforced.
 */
export function buildFacebookArabicListingTemplate(unit: PublicTemplateUnitInput): string {
  const safe = applyDirectOwnerFirewall(unit, {
    audience: 'public_client',
    requesterParty: 'client',
  });
  const sensitive = collectSensitiveOwnerTokens(unit);
  const coded = resolveOrGenerate2027Code(unit);

  const dealLabelAr = coded.mode === 'rent' ? 'للإيجار' : 'للبيع';
  const typeAr = toArabicPropertyType(safe.propertyType, coded.bedroomsToken);
  const furnAr = FURNISHING_LABEL_AR[coded.furnishingCode];
  const bedsLine = coded.bedroomsToken === '0' ? 'استوديو' : `${coded.bedroomsToken} غرف`;
  const areaLine = safe.areaSqm ? `📐 المساحة: ${safe.areaSqm} متر مربع` : '';
  const priceLine = coded.priceFormatted !== '0' ? coded.priceFormatted : 'السعر عند التواصل';
  const noteSnippet = typeof unit.notes === 'string' && unit.notes.trim() ? `✨ ملاحظات: ${unit.notes.trim()}` : '';

  const raw = [
    `✨ فرصة مميزة من ${PUBLIC_BRAND_NAME} — ${typeAr} ${dealLabelAr}${safe.compound ? ` في ${safe.compound}` : ''}`,
    `🔖 كود الوحدة: ${coded.code}`,
    `🛏️ التقسيم: ${bedsLine} | حالة الفرش: ${furnAr}`,
    areaLine,
    `💰 السعر المطلوب: ${priceLine}`,
    noteSnippet,
    `📲 للحجز والمعاينة المباشرة تواصل مع ${PUBLIC_BRAND_NAME}:`,
    `📞 واتساب / اتصال: ${SIERRA_PUBLIC_PHONE_DISPLAY}`,
    `🌐 الموقع الرسمي: ${SIERRA_PUBLIC_SITE}`,
    `#SierraEstates #القاهرة_الجديدة #التجمع_الخامس`,
  ]
    .filter(Boolean)
    .join('\n');

  return redactOwnerContactFromText(raw, sensitive.phones, sensitive.names);
}

/**
 * Property Finder Listing Template — Arabic title strictly <= 50 chars + redacted description.
 */
export function buildPropertyFinderListingTemplate(unit: PublicTemplateUnitInput): PropertyFinderTemplateOutput {
  const safe = applyDirectOwnerFirewall(unit, {
    audience: 'public_client',
    requesterParty: 'client',
  });
  const sensitive = collectSensitiveOwnerTokens(unit);
  const coded = resolveOrGenerate2027Code(unit);

  const title = buildPropertyFinderArabicTitle(unit);
  const furnAr = FURNISHING_LABEL_AR[coded.furnishingCode];
  const rawDescription = [
    `${title} (كود: ${coded.code}).`,
    `حالة الفرش: ${furnAr}${safe.areaSqm ? ` | المساحة: ${safe.areaSqm} م²` : ''}.`,
    `السعر: ${coded.priceFormatted !== '0' ? coded.priceFormatted : 'عند الطلب'}.`,
    `متاح عبر ${PUBLIC_BRAND_NAME} — للتواصل: ${SIERRA_PUBLIC_PHONE_DISPLAY} | ${SIERRA_PUBLIC_SITE}.`,
  ].join('\n');

  return {
    title,
    description: redactOwnerContactFromText(rawDescription, sensitive.phones, sensitive.names),
    contactName: PUBLIC_BRAND_NAME,
    contactPhone: SIERRA_PUBLIC_PHONE_DISPLAY,
    website: SIERRA_PUBLIC_SITE,
  };
}

/** Generate all public marketing templates at once with firewall guaranteed. */
export function buildAllPublicListingTemplates(unit: PublicTemplateUnitInput): PublicListingTemplatesBundle {
  const coded = resolveOrGenerate2027Code(unit);
  const propertyFinder = buildPropertyFinderListingTemplate(unit);
  return {
    unitCode: coded.code,
    whatsapp: buildWhatsAppListingTemplate(unit),
    facebookArabic: buildFacebookArabicListingTemplate(unit),
    propertyFinderTitle: propertyFinder.title,
    propertyFinder,
  };
}
