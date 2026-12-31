/**
 * The outbound privacy firewall.
 *
 * WHY (2026-12-31): a matched unit reaches a client through Leila, through a
 * brochure, through a public code link. What must never travel with it is the
 * owner's side of the deal: their phone number, their name, and any private note
 * written for us. `redactOwnerPhonesFromText` already handled phone shapes; this
 * is the guard for everything else, in one place, so every outbound path can call
 * the same function instead of each remembering its own rules.
 *
 * Contract:
 *   sanitizeOutboundText(text, context)  → the text with owner PII replaced
 *   findOwnerPii(text, context)          → the violations that survived, for a
 *                                          caller that must refuse to send
 *
 * Both are pure. Neither logs the values it removes: a redaction that prints what
 * it redacted has published it.
 */

/** The public line every owner-side number is replaced with. */
export const PUBLIC_CONTACT_PHONE = '+201133892192';
/** How an owner is referred to once their name is removed. */
export const OWNER_PLACEHOLDER_AR = 'مالك الوحدة';
export const OWNER_PLACEHOLDER_EN = 'the owner';

export interface OutboundPrivacyContext {
  /** Owner phone numbers as they appear in the source row, any format. */
  ownerPhones?: string[];
  /** Owner names as they appear in the source row. */
  ownerNames?: string[];
  /** Free-text notes written for internal use only. */
  privateNotes?: string[];
}

const PHONE_SHAPE = /(?:\+?20|0020|0)?[\s-]?1[0125](?:[\s-]?\d){8}/g;

const digitsOf = (value: string) => String(value || '').replace(/\D/g, '');

/** Every spelling of one phone number that could reach a message. */
export function phoneVariants(rawPhone: string): string[] {
  const digits = digitsOf(rawPhone);
  if (digits.length < 9) return [];
  const tail10 = digits.slice(-10);
  return Array.from(new Set([String(rawPhone), digits, `+${digits}`, `0${tail10}`, tail10])).filter(
    (v) => v && v.length >= 9,
  );
}

/**
 * Remove owner phones, owner names and private notes from outbound text.
 *
 * A name is only replaced when it is long enough to be a name and not a common
 * word, and the replacement keeps the sentence readable. A private note is removed
 * whole, including its punctuation, because a half-quoted note is still the note.
 */
export function sanitizeOutboundText(text: string, context: OutboundPrivacyContext = {}): string {
  let out = String(text || '');

  for (const phone of context.ownerPhones ?? []) {
    for (const variant of phoneVariants(phone)) {
      out = out.split(variant).join(PUBLIC_CONTACT_PHONE);
    }
  }
  // Any phone-shaped run that is not the public line is owner-side.
  out = out.replace(PHONE_SHAPE, (match) =>
    digitsOf(match).endsWith(digitsOf(PUBLIC_CONTACT_PHONE)) ? match : PUBLIC_CONTACT_PHONE,
  );

  for (const name of context.ownerNames ?? []) {
    const clean = String(name || '').trim();
    if (clean.length < 3 || /^(owner|المالك|مالك)$/i.test(clean)) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), OWNER_PLACEHOLDER_AR);
  }

  for (const note of context.privateNotes ?? []) {
    const clean = String(note || '').trim();
    if (clean.length < 8) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '');
  }

  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

export interface OwnerPiiViolation {
  kind: 'owner_phone' | 'owner_name' | 'private_note';
  /** The kind and where it was found - never the value itself. */
  detail: string;
}

/**
 * What is still leaking. Callers that must refuse to send use this; a test uses
 * it to prove the firewall covers what it claims to.
 */
export function findOwnerPii(text: string, context: OutboundPrivacyContext = {}): OwnerPiiViolation[] {
  const haystack = String(text || '');
  const violations: OwnerPiiViolation[] = [];

  const publicDigits = digitsOf(PUBLIC_CONTACT_PHONE);
  for (const match of haystack.matchAll(PHONE_SHAPE)) {
    if (!digitsOf(match[0]).endsWith(publicDigits)) {
      violations.push({ kind: 'owner_phone', detail: 'a phone-shaped number that is not the public line' });
      break;
    }
  }

  for (const phone of context.ownerPhones ?? []) {
    if (phoneVariants(phone).some((variant) => haystack.includes(variant))) {
      violations.push({ kind: 'owner_phone', detail: 'an owner phone from the source row' });
      break;
    }
  }

  for (const name of context.ownerNames ?? []) {
    const clean = String(name || '').trim();
    if (clean.length < 3 || /^(owner|المالك|مالك)$/i.test(clean)) continue;
    if (new RegExp(clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(haystack)) {
      violations.push({ kind: 'owner_name', detail: 'an owner name from the source row' });
      break;
    }
  }

  for (const note of context.privateNotes ?? []) {
    const clean = String(note || '').trim();
    if (clean.length < 8) continue;
    if (haystack.toLowerCase().includes(clean.toLowerCase())) {
      violations.push({ kind: 'private_note', detail: 'an internal note' });
      break;
    }
  }

  // One entry per kind is what a caller needs to refuse a send; repeating the
  // same kind for each spelling of one number tells them nothing extra.
  const seen = new Set<string>();
  return violations.filter((v) => (seen.has(v.kind) ? false : (seen.add(v.kind), true)));
}

/** True when the text is safe to send as-is. */
export function isSafeToSend(text: string, context: OutboundPrivacyContext = {}): boolean {
  return findOwnerPii(text, context).length === 0;
}
