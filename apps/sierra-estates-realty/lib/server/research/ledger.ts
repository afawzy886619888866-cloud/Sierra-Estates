/**
 * R16 — where a run's findings live.
 *
 * Two keys in `unified_memory`, and nothing else: no table, no migration, no
 * new secret. `research_latest` is what a person reads (the Brain build's
 * Research section and the digest are both built from it), and `research_seen`
 * is the ledger of fingerprints already reported, capped at 2,000 — the last
 * ~200 runs, which is more history than a repost cycle on these sites.
 *
 * The agent id is `analytics`, because the ladder's numbers are that lane's
 * work (agents/fleet.json). The category is `research`, so a later recall can
 * ask for every research row without knowing the keys.
 */
import { MemoryService } from '@/lib/services/memory-service';
import type { Finding, SweepResult } from './core';

export const RESEARCH_AGENT = 'analytics';
export const RESEARCH_CATEGORY = 'research';
export const LATEST_KEY = 'research_latest';
export const SEEN_KEY = 'research_seen';
export const SEEN_LIMIT = 2000;
export const LATEST_TTL_SECONDS = 60 * 60 * 24 * 30;
export const SEEN_TTL_SECONDS = 60 * 60 * 24 * 180;

export interface ResearchLatestValue {
  run_at: string;
  status: string;
  cost_tier: 'free-$0';
  provider: string | null;
  targets: SweepResult['targets'];
  fetched: SweepResult['fetched'];
  findings: Finding[];
  dropped: SweepResult['dropped'];
  book_scope: string;
  /** Where the area vocabulary came from: the compounds table, or the ladder alone. */
  area_scope?: string;
  /** Why the run threw, when it did. A crash with no row is not a record. */
  error?: string;
  lane?: string;
  last_digest_at?: string | null;
  delivered?: boolean;
  /**
   * The last 40 run stamps. The Brain build counts "runs in 7 days" from this,
   * because the row is an upsert: one key, one row, no history. Forty stamps is
   * ten days at the sweep's four-a-day cadence.
   */
  recent_runs?: string[];
}

/** How many run stamps the ledger keeps. */
export const RECENT_RUNS_LIMIT = 40;

/** Fingerprints an earlier run already reported. Empty on a first run. */
export async function loadSeen(): Promise<Set<string>> {
  const rows = await MemoryService.recallUnified({
    agentId: RESEARCH_AGENT,
    keyPrefix: SEEN_KEY,
    limit: 1,
  }).catch(() => []);
  const value = rows[0]?.value as { fingerprints?: unknown } | undefined;
  const list = Array.isArray(value?.fingerprints) ? (value!.fingerprints as unknown[]) : [];
  return new Set(list.filter((f): f is string => typeof f === 'string'));
}

/** Keep the newest `SEEN_LIMIT` fingerprints; oldest fall off the front. */
export async function saveSeen(seen: Set<string>): Promise<void> {
  const fingerprints = Array.from(seen).slice(-SEEN_LIMIT);
  await MemoryService.rememberUnified({
    agentId: RESEARCH_AGENT,
    category: RESEARCH_CATEGORY,
    key: SEEN_KEY,
    source: '/api/cron/research-sweep',
    ttlSeconds: SEEN_TTL_SECONDS,
    value: { fingerprints, count: fingerprints.length, updated_at: new Date().toISOString() },
  }).catch(() => undefined);
}

export async function loadLatest(): Promise<ResearchLatestValue | null> {
  const rows = await MemoryService.recallUnified({
    agentId: RESEARCH_AGENT,
    keyPrefix: LATEST_KEY,
    limit: 1,
  }).catch(() => []);
  // `recallUnified` types `value` as Record<string, unknown>; the row is this
  // shape because this module is the only writer of the key. Two hops because
  // the two types do not overlap enough for a direct assertion.
  const value = rows[0]?.value as unknown as ResearchLatestValue | undefined;
  return value ?? null;
}

export async function saveLatest(value: ResearchLatestValue): Promise<boolean> {
  const result = await MemoryService.rememberUnified({
    agentId: RESEARCH_AGENT,
    category: RESEARCH_CATEGORY,
    key: LATEST_KEY,
    source: '/api/cron/research-sweep',
    ttlSeconds: LATEST_TTL_SECONDS,
    value: value as unknown as Record<string, unknown>,
  }).catch(() => ({ ok: false }));
  return Boolean(result && result.ok);
}



export { buildDigest, cairoDay, digestDue } from './core';
