/**
 * Inventory display priority.
 *
 * The owner's instruction (11 Dec 2026, Telegram, verbatim):
 *   "اعرض الكل الاولوليه الملاك المتاح - البروكرز المميزين - الباقي - بعدين من
 *    الي مش متاح الملاك"
 * i.e. show everything, ordered: owners with available units first, then
 * premium brokers, then the rest, then the unavailable units grouped by owner.
 *
 * Nothing here filters. It only decides what the reader meets first.
 *
 * "Premium broker" is the one judgement the data does not spell out: there is no
 * broker tier table. The evidence available is the row's own featured flag and a
 * premium/GEM tag, so that is what the tier uses. If the owner means a named
 * list of partner brokers instead, change `isPremiumBroker` and nothing else.
 */

export type PriorityTier = 1 | 2 | 3 | 4;

export const PRIORITY_TIER = {
  ownerAvailable: 1,
  premiumBroker: 2,
  rest: 3,
  unavailable: 4,
} as const;

export const PRIORITY_LABEL_AR: Record<PriorityTier, string> = {
  1: 'ملاك — متاح',
  2: 'بروكرز مميزين',
  3: 'الباقي',
  4: 'غير متاح — بالملاك',
};

export interface PriorityInput {
  /** InventoryUnit.segment: owners_rent / owners_buy / broker_rent / broker_buy */
  segment?: string | null;
  /** 'Owner' | 'Broker' | 'Unknown' when the row states it. */
  party?: string | null;
  tag?: string | null;
  featured?: boolean | null;
  /** listings.status or a mapped unit status. */
  status?: string | null;
  /** Raw availability text, e.g. the sheet's "Not Available". */
  availability?: string | null;
  /** True when the row is published to the public feed. */
  published?: boolean | null;
  /** listings.owner_type when present. */
  ownerType?: string | null;
  /** listings.source_channel when present. */
  sourceChannel?: string | null;
}

const UNAVAILABLE_STATUSES = new Set([
  'sold',
  'rented',
  'archived',
  'off-market',
  'off_market',
  'expired',
  'unavailable',
  'not available',
]);

const AVAILABLE_STATUSES = new Set(['active', 'available', 'published', 'verified']);

function isUnavailable(u: PriorityInput): boolean {
  const availability = String(u.availability || '').toLowerCase();
  if (/not available|not confirmed|unavailable|sold|rented|off market|off-market|غير متاح/.test(availability)) {
    return true;
  }
  const status = String(u.status || '').toLowerCase();
  if (UNAVAILABLE_STATUSES.has(status)) return true;
  if (AVAILABLE_STATUSES.has(status)) return false;
  // No status evidence: an unpublished row is not something to lead with.
  return u.published === false;
}

function isOwnerUnit(u: PriorityInput): boolean {
  const segment = String(u.segment || '').toLowerCase();
  if (segment.startsWith('owners')) return true;
  if (segment.startsWith('broker')) return false;
  if (String(u.party || '').toLowerCase() === 'owner') return true;
  if (String(u.ownerType || '').toLowerCase() === 'owner') return true;
  const channel = String(u.sourceChannel || '').toLowerCase();
  if (channel.includes('owner') || channel.includes('direct')) return true;
  return /owner direct|verified owner/i.test(String(u.tag || ''));
}

function isBrokerUnit(u: PriorityInput): boolean {
  const segment = String(u.segment || '').toLowerCase();
  if (segment.startsWith('broker')) return true;
  if (segment.startsWith('owners')) return false;
  if (String(u.party || '').toLowerCase() === 'broker') return true;
  if (String(u.ownerType || '').toLowerCase() === 'broker') return true;
  return /broker|agent|property_finder|dubizzle/i.test(String(u.sourceChannel || ''));
}

/** The only premium signal the inventory actually carries. */
function isPremiumBroker(u: PriorityInput): boolean {
  if (!isBrokerUnit(u)) return false;
  if (u.featured === true) return true;
  return /gem|premium|مميز|💎/i.test(String(u.tag || ''));
}

export function priorityTier(u: PriorityInput): PriorityTier {
  if (isUnavailable(u)) return PRIORITY_TIER.unavailable;
  if (isOwnerUnit(u)) return PRIORITY_TIER.ownerAvailable;
  if (isPremiumBroker(u)) return PRIORITY_TIER.premiumBroker;
  return PRIORITY_TIER.rest;
}

export interface PrioritySortable extends PriorityInput {
  code?: string | null;
  price?: number | null;
  hasPhoto?: boolean | null;
  /** Owner identity for the unavailable tier's grouping. */
  ownerKey?: string | null;
  /** Pre-computed tier, when the caller already classified the row. */
  tier?: PriorityTier | null;
  /** The unit score, when the caller has one. It orders INSIDE a tier and
   *  never across tiers: the tier is the owner's display grouping (11 Dec),
   *  the score decides which unit a reader meets first within it. */
  scoreBreakdown?: { score: number | null } | null;
}

/**
 * Tier first, then the qualities a reader wants inside a tier: the unit score,
 * then photographed rows before unphotographed ones, then higher price first.
 * The unavailable tier is grouped by owner so the owner's units sit together.
 *
 * The two places tier appears are not the same act (2026-12-22). In the
 * client-matching pipeline it was overruling relevance between two units
 * offered to the same client, which is why it became a tiebreak there. Here it
 * is the display grouping the owner approved on 11 Dec, and a grouping that
 * stays intact while the score orders within it is a different thing from a
 * reorder that buries the stronger unit.
 */
export function comparePriority(a: PrioritySortable, b: PrioritySortable): number {
  const ta = a.tier ?? priorityTier(a);
  const tb = b.tier ?? priorityTier(b);
  if (ta !== tb) return ta - tb;
  if (ta === PRIORITY_TIER.unavailable) {
    const oa = String(a.ownerKey || '');
    const ob = String(b.ownerKey || '');
    if (oa !== ob) {
      if (!oa) return 1;
      if (!ob) return -1;
      return oa.localeCompare(ob);
    }
  }
  // Inside a tier the score orders (decision 2026-12-22). A unit with no score
  // is not a zero: it goes after every scored unit in the same tier, and the
  // older tiebreaks below decide among units that are equal or both unscored.
  const sa = a.scoreBreakdown?.score ?? null;
  const sb = b.scoreBreakdown?.score ?? null;
  if (sa !== null && sb !== null && sa !== sb) return sb - sa;
  if (sa !== null && sb === null) return -1;
  if (sa === null && sb !== null) return 1;
  const pa = a.hasPhoto ? 1 : 0;
  const pb = b.hasPhoto ? 1 : 0;
  if (pa !== pb) return pb - pa;
  const priceA = Number(a.price) || 0;
  const priceB = Number(b.price) || 0;
  if (priceA !== priceB) return priceB - priceA;
  return String(a.code || '').localeCompare(String(b.code || ''));
}
