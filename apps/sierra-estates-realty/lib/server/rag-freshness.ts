/**
 * SIERRA ESTATES 3.0 — RAG FRESHNESS DECAY (flywheel P1-A, pure logic, no I/O)
 *
 * Vector similarity is the primary relevance signal; this module decays it by
 * inventory staleness so a months-old listing no longer outranks a freshly
 * verified one at near-equal similarity. Applied app-side on the rows returned
 * by match_listings_gemini (migration 055 appends `updated_at`) — the DB-side
 * ranking SQL is untouched, and the golden harness keeps measuring RAW vector
 * quality (lib/server/rag-harness.ts), so the rag:check gate semantics are
 * unchanged.
 *
 * Contract:
 *  - half-life 14 days: source-verified 2 weeks ago → factor 0.5;
 *  - floor 0.25: stale rows still surface (better an old match than none);
 *  - unknown freshness → 0.75 (visible penalty, documented, never silently
 *    boosted to 1);
 *  - stable tie-break on the original similarity order.
 */

export const FRESHNESS_HALF_LIFE_DAYS = 14;
export const MIN_FRESHNESS_FACTOR = 0.25;
export const UNKNOWN_FRESHNESS_FACTOR = 0.75;

const DAY_MS = 86_400_000;

/**
 * Exponential decay factor (0.25..1) for a listing's freshness timestamp.
 * Verified within the last 24h counts as fully fresh (factor 1). Invalid /
 * missing timestamps decay to UNKNOWN_FRESHNESS_FACTOR.
 */
export function freshnessFactor(
  updatedAt: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!updatedAt) return UNKNOWN_FRESHNESS_FACTOR;
  const thenMs = Date.parse(updatedAt);
  if (!Number.isFinite(thenMs)) return UNKNOWN_FRESHNESS_FACTOR;
  const ageDays = Math.max(0, (nowMs - thenMs) / DAY_MS);
  if (ageDays < 1) return 1;
  const factor = Math.pow(0.5, ageDays / FRESHNESS_HALF_LIFE_DAYS);
  return Math.max(MIN_FRESHNESS_FACTOR, Math.min(1, factor));
}

export interface FreshnessScored {
  similarity: number;
  updatedAt?: string | null;
}

export type FreshnessReranked<T> = T & {
  /** 0.25..1 decay factor applied to this row (null updatedAt → 0.75). */
  freshnessFactor: number;
  /** similarity × freshnessFactor — the re-rank key. */
  freshnessWeighted: number;
};

/**
 * Re-rank retrieval rows by similarity decayed by freshness. Stable: rows with
 * equal weighted scores keep their original (similarity) order. Returns new
 * arrays — inputs are never mutated.
 */
export function applyFreshnessRerank<T extends FreshnessScored>(
  rows: T[],
  nowMs: number = Date.now(),
): FreshnessReranked<T>[] {
  const scored = rows.map((row, index) => {
    const factor = freshnessFactor(row.updatedAt, nowMs);
    return {
      ...row,
      freshnessFactor: Number(factor.toFixed(4)),
      freshnessWeighted: Number((row.similarity * factor).toFixed(4)),
      __index: index,
    };
  });
  return scored
    .sort(
      (a, b) =>
        b.freshnessWeighted - a.freshnessWeighted || a.__index - b.__index,
    )
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    .map(({ __index, ...rest }) => rest as FreshnessReranked<T>);
}
