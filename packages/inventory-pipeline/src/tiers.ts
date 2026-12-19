/**
 * Tier model for the 3-tier ingestion pipeline.
 *
 * Precedence is the whole point of the pipeline: a unit captured from a direct
 * owner always outranks the same unit found on Property Finder, which in turn
 * outranks a broker copy. The rank is a single source of truth — the database
 * CHECK constraint in migration 065 enforces the same mapping, and
 * `tierRankOf()` here keeps the application side honest.
 */

export type SourceTier = 'owner' | 'property_finder' | 'broker_top_50' | 'legacy';

export const TIER_RANK: Readonly<Record<SourceTier, number>> = {
  owner: 1,
  property_finder: 2,
  broker_top_50: 3,
  legacy: 4,
};

export const ALL_TIERS: readonly SourceTier[] = [
  'owner',
  'property_finder',
  'broker_top_50',
  'legacy',
];

/** Human label used in reports and the admin console. */
export const TIER_LABEL: Readonly<Record<SourceTier, string>> = {
  owner: 'Direct owner workflow',
  property_finder: 'Property Finder newest ads',
  broker_top_50: 'Broker best 50',
  legacy: 'Legacy / unclassified',
};

export function tierRankOf(tier: SourceTier): number {
  const rank = TIER_RANK[tier];
  if (rank === undefined) {
    throw new Error(`Unknown source_tier "${tier}" — expected one of ${ALL_TIERS.join(', ')}`);
  }
  return rank;
}

/**
 * Can `incoming` replace or enrich the fields of `existing`?
 * Strictly by rank: equal tier does not override (it is a refresh, handled
 * separately), a higher tier never loses to a lower one.
 */
export function canOverride(incoming: SourceTier, existing: SourceTier): boolean {
  return tierRankOf(incoming) < tierRankOf(existing);
}

function isEmptyValue(value: unknown): boolean {
  if (value == null) return true;
  if (value === '') return true;
  if (typeof value === 'number' && value === 0) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

/**
 * Merge two unit payloads honouring tier precedence.
 *
 * Fields are taken from the higher-tier unit. Fields the higher tier does not
 * carry (a photo array, a floor number) are filled from the lower tier so an
 * owner submission never *loses* data that a broker ad happened to have.
 */
export function mergeByTier<T extends Record<string, unknown>>(
  incoming: T,
  existing: T,
): { merged: T; tier: SourceTier; overridden: boolean } {
  const incomingTier = (incoming.sourceTier as SourceTier) ?? 'legacy';
  const existingTier = (existing.sourceTier as SourceTier) ?? 'legacy';
  const overridden = canOverride(incomingTier, existingTier);

  const higher = overridden ? incoming : existing;
  const lower = overridden ? existing : incoming;

  const merged: Record<string, unknown> = { ...lower };
  for (const [key, value] of Object.entries(higher)) {
    // An empty/zero value from the higher tier must not erase real data that
    // the lower tier captured — "owner omitted the photos" is not "the unit
    // has no photos".
    if (isEmptyValue(value)) {
      if (!isEmptyValue(lower[key])) continue;
    }
    merged[key] = value;
  }

  return {
    merged: merged as T,
    tier: overridden ? incomingTier : existingTier,
    overridden,
  };
}

/** Name of the tier a source string belongs to, for logging. */
export function describeTier(tier: SourceTier): string {
  return `${TIER_LABEL[tier]} (rank ${tierRankOf(tier)})`;
}
