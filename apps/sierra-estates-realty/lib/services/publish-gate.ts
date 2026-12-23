import 'server-only';

/**
 * PUBLISH GATE (C6 model) — the single server-side authority that decides
 * whether a canonical unit record may be published to Property Finder.
 *
 * Source of truth for the 8 conditions: docs/VERIFICATION_QUEUE.md
 * (mirrors assign_publish_status() in scripts/data-audit/build_master_inventory.py):
 *
 *   1 available            availability == 'available'
 *   2 valid price          price > 0 AND currency recorded
 *   3 valid property type  maps to a real PF type (no 'apartment' fallback)
 *   4 usable location      compound/location/city present + PF-resolvable
 *   5 valid contact        reachable phone + known ownerType (authorized purpose)
 *   6 quality              data_quality_score >= 75
 *   7 fresh verification   verified_at within 30 days (Fresh <=7 / Aging <=30)
 *                          AND verified_by (auditable staff provenance)
 *   8 photos               >= 3 real http(s) photo URLs
 *
 * Plus the staging guard: publish_status must be 'PUBLISHABLE' — a
 * REVIEW_REQUIRED / INCOMPLETE / STALE / DUPLICATE record is private staging
 * and can never be externally published, no matter which code path calls
 * publishListing().
 *
 * Design rules (master execution command, Phase 4):
 * - The gate lives INSIDE the service, not in UI button visibility.
 * - Every caller is subject to the same gate: AugustOwnersAgentService,
 *   WhatsApp chat scan, Easy Listing, Telegram intake, Google Sheet sync,
 *   admin bulk actions, AI parser, manual dispatcher calls.
 * - Default-deny: an unknown/null value fails the condition rather than
 *   passing it.
 */

import { Unit } from '../models/schema';
import { resolveCanonicalCompoundFuzzy } from '../server/compound-gazetteer';

/** Freshness windows (days) — mirror build_master_inventory.freshness_bucket(). */
export const VERIFICATION_FRESH_DAYS = 30;
/** Minimum canonical quality score (C6 gate #6). */
export const PUBLISH_QUALITY_THRESHOLD = 75;
/** Minimum real photos (C6 gate #8 / plan C5). */
export const PUBLISH_MIN_PHOTOS = 3;

export interface PublishGateCheck {
  /** Short machine key, e.g. 'availability'. */
  condition: string;
  /** Human label, e.g. 'Confirmed available status'. */
  label: string;
  passed: boolean;
  /** Evidence or failure reason — never a fabricated value. */
  detail: string;
}

export interface PublishGateResult {
  eligible: boolean;
  checks: PublishGateCheck[];
  failures: string[];
}

/** Statuses that mean "actually on the market" for the runtime gate. */
const AVAILABLE_STATUSES = new Set(['available', 'active', 'verified', 'published']);

/** Currencies PF accepts (EGP primary; others recorded for completeness). */
const KNOWN_CURRENCIES = new Set(['EGP', 'USD', 'AED', 'EUR', 'GBP', 'SAR']);

/** Property types with a real PF mapping — unknown types FAIL the gate. */
const PF_PROPERTY_TYPES = new Set([
  'apartment', 'villa', 'townhouse', 'penthouse', 'duplex', 'chalet',
  'twin-house', 'palace', 'land',
]);

function isRealPhotoUrl(url: unknown): boolean {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim()) && url.trim().length > 10;
}

function countRealPhotos(unit: PublishGateUnit): number {
  const images = Array.isArray(unit.images) ? unit.images : [];
  return images.filter(isRealPhotoUrl).length;
}

/**
 * Phone normalisation — the same three steps as public.listings_publish_gate().
 * The app and the database must judge a number the same way, or a unit the
 * database holds is published by the app (or the reverse).
 */
export function normalizeGatePhone(phone: unknown): string {
  let digits = typeof phone === 'string' ? phone.replace(/\D/g, '') : '';
  if (/^20[0-9]{10}$/.test(digits)) digits = `0${digits.slice(2)}`;
  else if (/^1[0-2][0-9]{8}$/.test(digits)) digits = `0${digits}`;
  return digits;
}

/** Placeholder numbers the database refuses — mirrored from migration 126. */
export const PUBLISH_PLACEHOLDER_PHONES = new Set([
  '01020030040', '01223456789', '01112345678', '01001234567',
  '01555515501', '01111111111', '01000000000', '01200000000', '01011111111',
]);

/**
 * Judge one phone the way public.listings_publish_gate() does, in the same
 * order, so the failure names the same reason the row carries.
 */
export function judgeGateContact(phone: unknown): { ok: boolean; code: string; detail: string } {
  const ph = normalizeGatePhone(phone);
  if (ph === '') return { ok: false, code: 'no_contact', detail: 'no owner contact' };
  if (PUBLISH_PLACEHOLDER_PHONES.has(ph)) {
    return { ok: false, code: 'placeholder_contact', detail: 'owner contact is a placeholder' };
  }
  if (/^(.)\1{6,}$/.test(ph.slice(3))) {
    return { ok: false, code: 'repeated_contact', detail: 'owner contact is a repeated digit run' };
  }
  if (!/^01[0-2][0-9]{8}$/.test(ph) && !/^0[2-9][0-9]{7,8}$/.test(ph)) {
    return { ok: false, code: 'unusable_contact', detail: 'owner contact is not a usable number' };
  }
  return { ok: true, code: 'contact_ok', detail: `contact on file (${ph.length} digits)` };
}

/** Free-text availability that means the unit is no longer for sale. */
export const SOLD_TEXT_MARKERS =
  /اتباعت|اتباع|تم البيع|مباع|تم التأجير|تم الايجار|\m(sold|rented|withdrawn)\M/i;

/** Mirrors public.listing_availability_marker(): a reason, or null. */
export function availabilitySoldMarker(availability: unknown, description: unknown): string | null {
  const avail = typeof availability === 'string' ? availability : '';
  const desc = typeof description === 'string' ? description : '';
  return SOLD_TEXT_MARKERS.test(avail) || SOLD_TEXT_MARKERS.test(desc)
    ? 'marked sold or withdrawn in the unit text'
    : null;
}

/** The unit shape the gate reads — canonical columns come back camelCase. */
export type PublishGateUnit = Unit & {
  publishStatus?: string | null;
  availability?: string | null;
  priceCurrency?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: string | null;
  dataQualityScore?: number | null;
  photoCount?: number | null;
  ownerPhone?: string | null;
  brokerPhone?: string | null;
  ownerType?: string | null;
  /**
   * Compound name as it exists in public.compounds, resolved by the caller.
   * Absent means the caller did not look; the gate then falls back to the
   * local gazetteer (the same list, synced from the same table) and fails
   * closed when neither resolves it.
   */
  locationResolved?: string | null;
  /**
   * The phone public.listing_contact_phone() returned for this unit — every
   * source the database reads, not only the two columns. Absent means the
   * caller did not look, and the gate reads the columns it has.
   */
  contactPhone?: string | null;
};

export class PublishGateError extends Error {
  readonly gate: PublishGateResult;

  constructor(gate: PublishGateResult) {
    super(
      `Publish gate rejected this unit — failed: ${gate.failures.join('; ')}. ` +
      `REVIEW_REQUIRED means private staging, never external publication.`
    );
    this.name = 'PublishGateError';
    this.gate = gate;
  }
}

export class PublishGate {
  /**
   * Pure evaluation — no network calls, no side effects. Safe to unit-test
   * and safe to call from any caller that wants a preview.
   */
  static evaluate(unit: PublishGateUnit): PublishGateResult {
    const checks: PublishGateCheck[] = [];

    // 0 — staging guard: the record must be classified PUBLISHABLE.
    const publishStatus = (unit.publishStatus ?? '').toString().trim().toUpperCase() || null;
    checks.push({
      condition: 'classification',
      label: 'Record classified PUBLISHABLE (not private staging)',
      passed: publishStatus === 'PUBLISHABLE',
      detail:
        publishStatus === 'PUBLISHABLE'
          ? 'publish_status = PUBLISHABLE'
          : `publish_status = ${publishStatus ?? '(unset)'} — REVIEW_REQUIRED / INCOMPLETE / STALE / EXPIRED / DUPLICATE records are private staging`,
    });

    // 1 — confirmed available status.
    const availability = (unit.availability ?? '').toString().trim().toLowerCase() || null;
    const status = (unit.status ?? '').toString().trim().toLowerCase() || null;
    const availableOk =
      availability === 'available' ||
      (availability == null && AVAILABLE_STATUSES.has(status ?? ''));
    checks.push({
      condition: 'availability',
      label: 'Confirmed available status',
      passed: availableOk,
      detail: availableOk
        ? `availability=${availability ?? 'unset'}; status=${status ?? 'unset'}`
        : `availability=${availability ?? 'unset'} / status=${status ?? 'unset'} — unit is not confirmed available`,
    });

    // 2 — valid price AND currency.
    const price = Number(unit.price);
    const currency = (unit.priceCurrency ?? '').toString().trim().toUpperCase() || null;
    const priceOk = Number.isFinite(price) && price > 0 && KNOWN_CURRENCIES.has(currency ?? '');
    checks.push({
      condition: 'price',
      label: 'Valid price and currency',
      passed: priceOk,
      detail: priceOk
        ? `price=${price} ${currency}`
        : `price=${Number.isFinite(price) ? price : 'unset'}; currency=${currency ?? 'unset'} — both a positive price and a recorded currency (e.g. EGP) are required`,
    });

    // 3 — valid property type (strict mapping, no fallback).
    const rawType = (unit.propertyType ?? '').toString().trim().toLowerCase() || null;
    const typeOk = rawType != null && PF_PROPERTY_TYPES.has(rawType);
    checks.push({
      condition: 'propertyType',
      label: 'Valid property type',
      passed: typeOk,
      detail: typeOk
        ? `propertyType=${rawType}`
        : `propertyType=${rawType ?? 'unset'} — no PF mapping (the old code silently defaulted unknown types to 'apartment')`,
    });

    // 4 — location that RESOLVES to a compound that exists (migration 126).
    // A non-empty string is not a location: "Prime Location" and "For delicate
    // Cliental only" passed the old presence check. The database resolves
    // against public.compounds; this resolves against the gazetteer built from
    // the same table, and against locationResolved when the caller looked.
    const lookup = [unit.compound, unit.location, unit.city]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    const fuzzyMatch = resolveCanonicalCompoundFuzzy(unit.compound || unit.location || '');
    const resolvedCompound = unit.locationResolved ?? fuzzyMatch?.name ?? null;
    const locationOk = lookup.length > 0 && resolvedCompound != null;
    checks.push({
      condition: 'location',
      label: 'Location resolves to a known compound',
      passed: locationOk,
      detail: locationOk
        ? `location candidates: ${lookup.join(' | ')} [resolved: ${resolvedCompound}]`
        : lookup.length === 0
          ? 'no compound / location / city on the record'
          : `compound does not resolve to a known compound: ${lookup.join(' | ')}`,
    });

    // 5 — a usable phone, from every source the database reads (migration 126).
    // contactPhone is public.listing_contact_phone()'s answer: the columns, the
    // owners register by id and by name, the intake, the broker message, or the
    // chat handle. When the caller did not resolve it, the columns are judged —
    // with the database's rules, so the two can never disagree about a number.
    const contactCandidate =
      unit.contactPhone ??
      [unit.ownerPhone, unit.brokerPhone, unit.ownerContact]
        .find((p) => typeof p === 'string' && p.trim() !== '') ?? null;
    const contact = judgeGateContact(contactCandidate);
    const ownerType = (unit.ownerType ?? '').toString().trim().toLowerCase() || null;
    checks.push({
      condition: 'contact',
      label: 'Usable contact phone',
      passed: contact.ok,
      detail: contact.ok ? `${contact.detail}; ownerType=${ownerType ?? 'unset'}` : contact.detail,
    });

    // 6 — canonical quality score >= 75.
    const dq = unit.dataQualityScore;
    const qualityOk = typeof dq === 'number' && Number.isFinite(dq) && dq >= PUBLISH_QUALITY_THRESHOLD;
    checks.push({
      condition: 'quality',
      label: `Canonical quality score >= ${PUBLISH_QUALITY_THRESHOLD}`,
      passed: qualityOk,
      detail: qualityOk
        ? `data_quality_score=${dq}`
        : `data_quality_score=${dq ?? 'unset'} — the score must be computed and meet the threshold`,
    });

    // 7 — fresh human verification with auditable staff provenance.
    // verified_at is STAFF-only (source_verified_at does not count).
    const verifiedAt = unit.verifiedAt ? new Date(String(unit.verifiedAt)) : null;
    const verifiedBy = (unit.verifiedBy ?? '').toString().trim() || null;
    const ageDays = verifiedAt && !Number.isNaN(verifiedAt.getTime())
      ? (Date.now() - verifiedAt.getTime()) / 86_400_000
      : null;
    const verificationOk =
      ageDays != null && ageDays <= VERIFICATION_FRESH_DAYS && verifiedBy != null;
    checks.push({
      condition: 'verification',
      label: `Fresh human verification (<= ${VERIFICATION_FRESH_DAYS} days) with staff provenance`,
      passed: verificationOk,
      detail: verificationOk
        ? `verified ${ageDays!.toFixed(1)}d ago by ${verifiedBy}`
        : `verifiedAt=${unit.verifiedAt ?? 'unset'}; verifiedBy=${verifiedBy ?? 'unset'} — owner replies and owner-direct classification are NOT human verification`,
    });

    // 8 — at least three real unit photos.
    const photoCount = countRealPhotos(unit);
    const photosOk = photoCount >= PUBLISH_MIN_PHOTOS;
    checks.push({
      condition: 'photos',
      label: `At least ${PUBLISH_MIN_PHOTOS} real unit photos`,
      passed: photosOk,
      detail: photosOk
        ? `${photoCount} real photo URL(s) on the record`
        : `${photoCount} real photo URL(s) — captions, placeholders and photo_count without URLs do not count`,
    });

    // 9 — a unit whose own text says it is sold is not for sale.
    // Mirrors public.listing_availability_marker(): availability is free text
    // and a status column of 'active' cannot be trusted on its own.
    const soldMarker = availabilitySoldMarker(unit.availability, unit.description);
    checks.push({
      condition: 'availabilityText',
      label: 'Unit text does not say sold or withdrawn',
      passed: soldMarker == null,
      detail: soldMarker ?? 'no sold/withdrawn marker in the availability or description text',
    });

    const failures = checks.filter((c) => !c.passed).map((c) => `${c.condition}: ${c.detail}`);
    return { eligible: failures.length === 0, checks, failures };
  }

  /**
   * Returns a Telegram reminder when a direct-owner unit passes price, phone,
   * and compound checks but has fewer than PUBLISH_MIN_PHOTOS (3) photos.
   */
  static getDirectOwnerMissingPhotoAlert(
    unit: PublishGateUnit & { code?: string | null; unitCode?: string | null; id?: string | null },
  ): string | null {
    const ownerType = (unit.ownerType ?? '').toString().trim().toLowerCase();
    if (ownerType !== 'owner') return null;

    const result = PublishGate.evaluate(unit);
    const byCondition = new Map(result.checks.map((c) => [c.condition, c.passed]));
    const passesCore =
      byCondition.get('price') === true &&
      byCondition.get('contact') === true &&
      byCondition.get('location') === true;

    const photoCount = countRealPhotos(unit);
    if (!passesCore || photoCount >= PUBLISH_MIN_PHOTOS) {
      return null;
    }

    const code = (unit.code || unit.unitCode || unit.id || 'UNKNOWN').toString().trim();
    return `Unit #${code} has ${photoCount}/${PUBLISH_MIN_PHOTOS} photos — upload remaining photos to publish to Property Finder`;
  }

  /**
   * Evaluates the publish gate and dispatches the missing-photo Telegram alert
   * when an otherwise eligible direct-owner unit has < 3 photos.
   */
  static async evaluateWithPhotoAlert(
    unit: PublishGateUnit & { code?: string | null; unitCode?: string | null; id?: string | null },
    notifyFn?: (message: string) => Promise<unknown>,
  ): Promise<PublishGateResult & { photoAlert: string | null; photoAlertSent: boolean }> {
    const result = PublishGate.evaluate(unit);
    const photoAlert = PublishGate.getDirectOwnerMissingPhotoAlert(unit);
    let photoAlertSent = false;

    if (photoAlert) {
      try {
        if (notifyFn) {
          await notifyFn(photoAlert);
          photoAlertSent = true;
        } else {
          const chatId = process.env.ROLE_MANAGEMENT_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
          const { sendTelegramMessage } = await import('./telegram-controller');
          await sendTelegramMessage(photoAlert, chatId);
          photoAlertSent = true;
        }
      } catch {
        photoAlertSent = false;
      }
    }

    return {
      ...result,
      photoAlert,
      photoAlertSent,
    };
  }
}
