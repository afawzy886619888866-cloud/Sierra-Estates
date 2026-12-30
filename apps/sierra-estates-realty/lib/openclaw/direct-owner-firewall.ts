/**
 * STRICT DIRECT OWNER FIREWALL for Sierra Estates (OpenClaw COO + Leila).
 *
 * NON-NEGOTIABLE PRIVACY POLICY:
 * - Public contact is ONLY Ahmed Fawzy / Sierra Estates (`+20 113 389 2192` / `sierra-estates.net`).
 * - Whenever a matched unit is `Direct Owner` (or ambiguous/unknown — fail-closed),
 *   NEVER expose `Owner_Phone`, owner name, or direct owner contact in the official
 *   broker WhatsApp group or to any external broker or client.
 * - Direct peer-to-peer intro is permitted ONLY when BOTH sides are explicitly
 *   verified Brokers (`unitParty === 'broker'` AND `requesterParty === 'broker'`).
 */

import { classifyParty, type UnitParty } from '@/lib/inventory/party';

export const SIERRA_PUBLIC_PHONE_LOCAL = '01133892192';
export const SIERRA_PUBLIC_PHONE_DISPLAY = '+20 113 389 2192';
export const SIERRA_PUBLIC_PHONE_E164 = '+201133892192';
export const SIERRA_PUBLIC_SITE = 'sierra-estates.net';
export const SIERRA_PUBLIC_ADVISOR_EN = 'Ahmed Fawzy (Sierra Estates)';
export const SIERRA_PUBLIC_ADVISOR_AR = 'أحمد فوزي';
export const OFFICIAL_BROKER_GROUP_URL = 'https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i';

export interface FirewallListingInput {
  id?: string;
  code?: string;
  unit_code?: string;
  compound?: string;
  location?: string;
  property_type?: string;
  propertyType?: string;
  deal_type?: string;
  dealType?: string;
  mode?: string;
  price?: number | null;
  area_sqm?: number | null;
  areaSqm?: number | null;
  bedrooms?: number | null;
  status?: string;
  publish_status?: string;
  publishStatus?: string;
  owner_type?: string | null;
  ownerType?: string | null;
  advertiser_type?: string | null;
  advertiserType?: string | null;
  source_channel?: string | null;
  sourceChannel?: string | null;
  owner_phone?: string | null;
  Owner_Phone?: string | null;
  ownerPhone?: string | null;
  owner_name?: string | null;
  Owner_Name?: string | null;
  ownerName?: string | null;
  broker_phone?: string | null;
  brokerPhone?: string | null;
  broker_name?: string | null;
  brokerName?: string | null;
  mobile?: string | null;
  contact_info?: string | null;
  directContact?: string | null;
  images?: unknown[];
  photos?: unknown[];
  raw_data?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface FirewallProtectedUnit {
  id: string;
  code: string;
  compound: string;
  dealType: 'rent' | 'sale';
  propertyType: string;
  price: number;
  areaSqm: number | null;
  bedrooms: number | null;
  unitParty: UnitParty;
  isDirectOwner: boolean;
  firewallApplied: boolean;
  directPeerIntroAllowed: boolean;
  routedContactName: string;
  routedContactPhone: string;
  routedContactWebsite: string;
  peerBrokerContact?: {
    brokerName: string;
    brokerPhone: string;
  };
  /** Explicitly never populated for Direct Owner or public surfaces. */
  ownerPhoneRedacted: true;
}

/**
 * Determine whether a unit belongs to a Direct Owner.
 * Fail-closed: `'owner'` AND `'unknown'` are treated as Direct Owner so an
 * unlabelled owner listing can NEVER leak to a broker or public chat.
 */
export function resolveUnitParty(unit: FirewallListingInput): UnitParty {
  const rawData = unit.raw_data && typeof unit.raw_data === 'object' ? unit.raw_data : {};
  return classifyParty(
    unit.owner_type,
    unit.ownerType,
    unit.advertiser_type,
    unit.advertiserType,
    unit.source_channel,
    unit.sourceChannel,
    rawData.owner_type,
    rawData.advertiser_type,
    rawData.source_channel,
  );
}

export function isDirectOwnerUnit(unit: FirewallListingInput): boolean {
  return resolveUnitParty(unit) !== 'broker';
}

/** Extract all sensitive owner contact strings from a raw listing record for defense-in-depth scrubbing. */
export function collectSensitiveOwnerTokens(unit: FirewallListingInput): {
  phones: string[];
  names: string[];
} {
  const rawData = unit.raw_data && typeof unit.raw_data === 'object' ? unit.raw_data : {};
  const phones = [
    unit.owner_phone,
    unit.Owner_Phone,
    unit.ownerPhone,
    unit.mobile,
    unit.contact_info,
    unit.directContact,
    rawData.owner_phone,
    rawData.Owner_Phone,
    rawData.mobile,
  ]
    .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
    .filter((v) => v.length >= 8 && !v.replace(/\D/g, '').endsWith('1133892192'));

  const names = [unit.owner_name, unit.Owner_Name, unit.ownerName, rawData.owner_name, rawData.Owner_Name]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter((v) => v.length >= 2);

  return {
    phones: Array.from(new Set(phones)),
    names: Array.from(new Set(names)),
  };
}

/**
 * Scrub any sensitive owner phone numbers (across E.164, local 01x, spaced,
 * dashed, or bare-digit spellings) and optional owner names from outgoing text.
 */
export function redactOwnerContactFromText(
  text: string,
  forbiddenPhones: string[],
  forbiddenOwnerNames: string[] = [],
): string {
  let output = String(text || '');

  for (const rawPhone of forbiddenPhones) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (digits.length < 8 || digits.endsWith('1133892192')) continue;

    const tail10 = digits.slice(-10);
    const local11 = tail10.startsWith('1') ? `0${tail10}` : digits;
    const e164 = tail10.startsWith('1') ? `+20${tail10}` : `+${digits}`;

    for (const exact of [rawPhone, digits, `+${digits}`, local11, tail10, e164]) {
      if (exact && exact.length >= 8) {
        output = output.split(exact).join(SIERRA_PUBLIC_PHONE_DISPLAY);
      }
    }

    // Also catch spaced/dashed spellings of the same 10-digit tail
    if (tail10.length === 10) {
      const spacedRegex = new RegExp(
        `(?:\\+?20[\\s.-]*|0)?${tail10.split('').join('[\\s.-]*')}`,
        'g',
      );
      output = output.replace(spacedRegex, SIERRA_PUBLIC_PHONE_DISPLAY);
    }
  }

  for (const ownerName of forbiddenOwnerNames) {
    const trimmed = String(ownerName || '').trim();
    if (trimmed.length < 3) continue;
    if (/ahmed\s*fawzy|أحمد\s*فوزي|sierra\s*estates/i.test(trimmed)) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    output = output.replace(new RegExp(escaped, 'gi'), SIERRA_PUBLIC_ADVISOR_EN);
  }

  return output;
}

/**
 * Apply the Strict Direct Owner Firewall to a listing before surfacing it to a
 * client, public page, or B2B broker / WhatsApp broker group.
 */
export function applyDirectOwnerFirewall(
  unit: FirewallListingInput,
  context: {
    audience: 'public_client' | 'broker_group' | 'broker_dm';
    requesterParty: 'client' | 'broker';
  },
): FirewallProtectedUnit {
  const unitParty = resolveUnitParty(unit);
  const directOwner = unitParty !== 'broker';

  // Direct peer-to-peer intro ONLY when BOTH sides are explicitly verified brokers
  // AND the unit is NOT a Direct Owner unit AND audience is broker-to-broker.
  const canPeerBrokerIntro =
    !directOwner &&
    unitParty === 'broker' &&
    context.requesterParty === 'broker' &&
    (context.audience === 'broker_group' || context.audience === 'broker_dm');

  const rawBrokerPhone = String(unit.broker_phone ?? unit.brokerPhone ?? '').trim();
  const rawBrokerName = String(unit.broker_name ?? unit.brokerName ?? 'Partner Broker').trim();

  const dealRaw = String(unit.deal_type ?? unit.dealType ?? unit.mode ?? 'sale').toLowerCase();
  const dealType: 'rent' | 'sale' = dealRaw.includes('rent') ? 'rent' : 'sale';

  const base: FirewallProtectedUnit = {
    id: String(unit.id ?? ''),
    code: String(unit.code ?? unit.unit_code ?? unit.id ?? 'N/A'),
    compound: String(unit.compound ?? unit.location ?? 'New Cairo'),
    dealType,
    propertyType: String(unit.property_type ?? unit.propertyType ?? 'apartment'),
    price: Number(unit.price ?? 0) || 0,
    areaSqm: unit.area_sqm != null ? Number(unit.area_sqm) || null : unit.areaSqm != null ? Number(unit.areaSqm) || null : null,
    bedrooms: unit.bedrooms != null ? Number(unit.bedrooms) || null : null,
    unitParty,
    isDirectOwner: directOwner,
    firewallApplied: directOwner || !canPeerBrokerIntro,
    directPeerIntroAllowed: Boolean(canPeerBrokerIntro && rawBrokerPhone),
    routedContactName: SIERRA_PUBLIC_ADVISOR_EN,
    routedContactPhone: SIERRA_PUBLIC_PHONE_DISPLAY,
    routedContactWebsite: SIERRA_PUBLIC_SITE,
    ownerPhoneRedacted: true,
  };

  if (canPeerBrokerIntro && rawBrokerPhone) {
    base.peerBrokerContact = {
      brokerName: rawBrokerName,
      brokerPhone: rawBrokerPhone,
    };
  }

  return base;
}
