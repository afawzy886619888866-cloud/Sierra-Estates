/**
 * SIERRA ESTATES 3.0 — ZERO-HIT SIGNAL HARVEST (flywheel step 2, pure logic, no I/O)
 *
 * Aggregates the `rag-zero-hit` observations that step 1 (lib/services/
 * rag-zero-hit-capture.ts) wrote into broker_memory_entries: parses each
 * entry, resolves the compound through the gazetteer, and produces the
 * demand report the Manager Agent acts on —
 *   demandByCompound : canonical label → how many buyers asked and got nothing
 *   aliasCandidates  : raw queries that RESOLVED through an alias (gazetteer
 *                      coverage confirmed) — nothing to add
 *   unresolved       : queries the gazetteer could NOT resolve — candidates
 *                      for new GAZETTEER keys or new inventory sourcing
 *
 * Pure: entries + resolver come in, report comes out. scripts/
 * harvest-zero-hit-signals.ts owns the I/O (Supabase read, soulRemember
 * insight writes).
 */

import { resolveLocation, type ResolvedLocation } from '@/lib/inventory/gazetteer';

export interface ZeroHitMemoryEntry {
  id?: number | string;
  content: string;
  subject?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
}

export interface ParsedZeroHit {
  surface: string;
  query: string;
  topSimilarity: number | null;
}

export interface CompoundDemand {
  label: string;
  zone: string;
  count: number;
  queries: string[];
}

export interface HarvestReport {
  total: number;
  parsed: number;
  demandByCompound: CompoundDemand[];
  aliasCandidates: ParsedZeroHit[];
  unresolved: ParsedZeroHit[];
}

const CONTENT_RE =
  /^Zero-hit retrieval on ([^:]+): "(.+?)"(?: \[top similarity ([\d.]+)\])?(?: — filters: .*)?$/;

/** Tolerant parser for the content format written by rag-zero-hit-capture.ts. */
export function parseZeroHitContent(content: string): ParsedZeroHit | null {
  const match = CONTENT_RE.exec(String(content || '').trim());
  if (!match) return null;
  const surface = match[1].trim();
  const query = match[2].trim();
  if (!surface || !query) return null;
  return {
    surface,
    query,
    topSimilarity: match[3] ? Number(match[3]) : null,
  };
}

/** True when the resolver fell back to the New Cairo centroid (unknown place). */
function isUnresolved(resolved: ResolvedLocation): boolean {
  return Boolean((resolved as { approx?: boolean }).approx);
}

/**
 * Aggregate parsed zero-hit signals into the harvest report, ordered by
 * demand (count desc, then most recent query first).
 */
export function aggregateZeroHitSignals(
  entries: ZeroHitMemoryEntry[],
  resolve: (raw: string) => ResolvedLocation = resolveLocation,
): HarvestReport {
  const report: HarvestReport = {
    total: entries.length,
    parsed: 0,
    demandByCompound: [],
    aliasCandidates: [],
    unresolved: [],
  };

  const byLabel = new Map<string, CompoundDemand>();

  for (const entry of entries) {
    const hit = parseZeroHitContent(entry?.content ?? '');
    if (!hit) continue;
    report.parsed += 1;

    const resolved = resolve(hit.query);
    if (isUnresolved(resolved)) {
      report.unresolved.push(hit);
      continue;
    }

    const label = resolved.label;
    const bucket = byLabel.get(label) ?? { label, zone: resolved.zone, count: 0, queries: [] };
    bucket.count += 1;
    bucket.queries.push(hit.query);
    byLabel.set(label, bucket);

    // Resolved (even via alias) → candidate with known canonical target.
    report.aliasCandidates.push(hit);
  }

  report.demandByCompound = Array.from(byLabel.values()).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
  return report;
}

/**
 * Deterministic insight content per demand bucket (dedupe-key friendly:
 * same label + same day → same content → soulRemember writes once).
 */
export function insightContent(bucket: CompoundDemand, dayIso: string): string {
  const first = bucket.queries[0];
  return `Zero-hit demand insight ${dayIso}: "${bucket.label}" (${bucket.zone}) — ${bucket.count} unanswered buyer question(s), e.g. "${first}". Source new inventory or confirm pricing; add missing gazetteer aliases for the unresolved variants.`;
}
