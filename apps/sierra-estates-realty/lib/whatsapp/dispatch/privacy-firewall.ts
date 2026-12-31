/**
 * Privacy firewall for every outbound dispatch message.
 *
 * WHY: a unit card leaves the building to a client's phone, where it can be
 * forwarded, screenshotted and searched. The owner's phone and name must never
 * be in it — the agency is the only party a client may contact. So the card is
 * built from a fixed field list (never a spread of the unit row), the owner's
 * own values are then scrubbed out of the finished text as a second pass, and
 * the official footer is stamped on last.
 */

import {
  SIERRA_PUBLIC_PHONE_DISPLAY,
  SIERRA_PUBLIC_SITE,
  collectSensitiveOwnerTokens,
  redactOwnerContactFromText,
} from '@/lib/openclaw/direct-owner-firewall';
import type { DispatchUnit } from '@/lib/whatsapp/dispatch/types';

/** The exact footer every dispatch message ends with. */
export const OFFICIAL_DISPATCH_FOOTER = `Sierra Estates | ${SIERRA_PUBLIC_PHONE_DISPLAY} | ${SIERRA_PUBLIC_SITE} | info@sierra-estates.net`;

export const DISPATCH_FOOTER_EMAIL = 'info@sierra-estates.net';

export class OwnerPrivacyLeakError extends Error {
  readonly code = 'owner_privacy_leak';
  constructor(readonly leaked: string[]) {
    super(`Outbound message still carried owner contact: ${leaked.join(', ')}`);
    this.name = 'OwnerPrivacyLeakError';
  }
}

/** Owner key spellings that must not survive even as an empty label. */
const OWNER_KEY_RE = /\b(?:Owner_Phone|owner_phone|Owner_Name|owner_name|ownerPhone|ownerName)\b\s*[:=]?/gi;

function formatPrice(unit: DispatchUnit): string {
  const price = Number(unit.price ?? 0);
  if (!Number.isFinite(price) || price <= 0) return 'Price on request';
  const currency = String(unit.currency ?? 'EGP').toUpperCase();
  return `${price.toLocaleString('en-US')} ${currency}`;
}

function formatDeal(unit: DispatchUnit): string {
  const raw = String(unit.dealType ?? '').toLowerCase();
  return raw.includes('rent') ? 'For Rent' : 'For Sale';
}

function formatSpecs(unit: DispatchUnit): string {
  const parts: string[] = [];
  const bedrooms = Number(unit.bedrooms ?? 0);
  if (Number.isFinite(bedrooms) && bedrooms > 0) {
    parts.push(bedrooms === 1 ? '1 bedroom' : `${bedrooms} bedrooms`);
  }
  const area = Number(unit.areaSqm ?? 0);
  if (Number.isFinite(area) && area > 0) parts.push(`${area} m2`);
  return parts.join(' | ');
}

/**
 * Build the client-facing card. Only these fields are read from the unit, so an
 * owner column can never ride along by accident.
 */
export function buildUnitCard(unit: DispatchUnit, clientName?: string | null): string {
  const lines: string[] = [];
  const greeting = String(clientName ?? '').trim();
  if (greeting) lines.push(`Hello ${greeting},`);
  lines.push(`Sierra Estates | Unit ${unit.unitCode}`);

  const type = String(unit.propertyType ?? '').trim();
  const compound = String(unit.compound ?? '').trim();
  const headline = [type, formatDeal(unit), compound ? `in ${compound}` : ''].filter(Boolean).join(' ');
  if (headline) lines.push(headline);

  const specs = formatSpecs(unit);
  if (specs) lines.push(specs);
  lines.push(formatPrice(unit));

  const photoCount = Array.isArray(unit.photos) ? unit.photos.length : 0;
  if (photoCount > 0) lines.push(`${photoCount} verified photo${photoCount === 1 ? '' : 's'} attached`);

  return lines.join('\n');
}

/**
 * Scrub a finished message: the owner's own numbers and names out, owner key
 * labels out, the official footer in exactly once.
 */
export function sanitizeOutboundMessage(text: string, unit?: DispatchUnit): string {
  const sensitive = unit ? collectSensitiveOwnerTokens(unit as never) : { phones: [], names: [] };

  let body = String(text ?? '');
  // Defence in depth: a card built from the wrong source may still carry the label.
  body = body.replace(OWNER_KEY_RE, ' ');
  body = redactOwnerContactFromText(body, sensitive.phones, sensitive.names);
  body = body
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // The footer is stamped here, not by callers, so no message can be built without it.
  if (!body.includes(OFFICIAL_DISPATCH_FOOTER)) {
    body = `${body}\n\n${OFFICIAL_DISPATCH_FOOTER}`;
  }
  return body;
}

/**
 * Fail-closed check run on the exact bytes about to be sent. Returns the leak
 * tokens instead of a boolean so a failure names what leaked.
 */
export function findOwnerLeaks(text: string, unit?: DispatchUnit): string[] {
  const sensitive = unit ? collectSensitiveOwnerTokens(unit as never) : { phones: [], names: [] };
  const leaks: string[] = [];
  const body = String(text ?? '');

  const digitsOnly = body.replace(/\D/g, '');
  for (const phone of sensitive.phones) {
    const digits = String(phone).replace(/\D/g, '');
    if (digits.length < 8) continue;
    const tail = digits.slice(-10);
    if (tail.length === 10 && digitsOnly.includes(tail)) leaks.push(`owner_phone:${tail}`);
  }
  for (const name of sensitive.names) {
    const trimmed = String(name).trim();
    if (trimmed.length < 3) continue;
    if (/ahmed\s*fawzy|أحمد\s*فوزي|sierra\s*estates/i.test(trimmed)) continue;
    if (new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(body)) {
      leaks.push(`owner_name:${trimmed}`);
    }
  }
  if (OWNER_KEY_RE.test(body)) {
    OWNER_KEY_RE.lastIndex = 0;
    leaks.push('owner_key_label');
  }
  OWNER_KEY_RE.lastIndex = 0;

  if (!body.includes(OFFICIAL_DISPATCH_FOOTER)) leaks.push('missing_official_footer');
  return leaks;
}

/** Throw when a message would leak. Called immediately before every send. */
export function assertNoOwnerLeak(text: string, unit?: DispatchUnit): void {
  const leaks = findOwnerLeaks(text, unit);
  if (leaks.length > 0) throw new OwnerPrivacyLeakError(leaks);
}
