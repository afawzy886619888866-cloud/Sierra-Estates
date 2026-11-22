import { soulRemember } from '../memory/broker-soul';
import { toAsciiDigits } from '../utils/phone';

/**
 * SIERRA ESTATES 3.0 — RAG ZERO-HIT SIGNAL CAPTURE (flywheel step 1)
 *
 * Every deterministic/AI retrieval that returns nothing (or an unusable
 * result) is remembered in the Super Broker Memory spine
 * (`broker_memory_entries`, migration 054) so the Manager Agent can harvest
 * real market demand signals and turn them into gazetteer aliases, golden
 * eval scenarios, or inventory sourcing tasks — instead of losing the
 * question forever.
 *
 * Privacy lock (SECURITY.md): query text may contain caller phone numbers —
 * they are masked before persistence, and metadata never receives raw
 * contact fields. Honest failure: capture is best-effort, never throws, and
 * never fabricates retrieval results.
 */

/** Mask anything that looks like an Egyptian phone number (01x… / +20x…, Arabic-Indic digits included). */
export function scrubQueryText(raw: string): string {
  const ascii = toAsciiDigits(raw ?? '');
  return ascii
    .replace(/(?:\+?20|0)?1[0125]\d{8,9}/g, '[phone]')
    .replace(/\b1[0125]\d{8}\b/g, '[phone]')
    .trim();
}

export interface ZeroHitSignal {
  /** Free-text query / lead criteria (PII is scrubbed before persistence). */
  queryText: string;
  /** Retrieval surface, e.g. 'rag-inventory-service' | 'matching-engine'. */
  surface: string;
  /** Structured non-PII filters used by the retrieval (compound/type/budget…). */
  filters?: Record<string, unknown>;
  /** Similarity or score of the best row, when the hit was merely low-confidence. */
  topSimilarity?: number | null;
  /** Why this was captured: 'zero-hit' (nothing matched) or 'db-unreachable'. */
  reason?: 'zero-hit' | 'db-unreachable' | 'low-confidence';
}

/**
 * Persist a zero-hit / low-confidence retrieval signal into the Soul spine.
 * Idempotent via broker_memory_entries.dedupe_key. Never throws.
 */
export async function captureZeroHitQuery(signal: ZeroHitSignal): Promise<{ ok: boolean; id?: number }> {
  try {
    const queryText = scrubQueryText(signal.queryText ?? '');
    if (!queryText) return { ok: false };

    const content =
      `Zero-hit retrieval on ${signal.surface}` +
      `${signal.reason && signal.reason !== 'zero-hit' ? ` (${signal.reason})` : ''}` +
      `: "${queryText}"` +
      (signal.topSimilarity != null ? ` [top similarity ${signal.topSimilarity}]` : '') +
      (signal.filters && Object.keys(signal.filters).length > 0
        ? ` — filters: ${JSON.stringify(scrubFilters(signal.filters))}`
        : '');

    const result = await soulRemember({
      agent: 'rag-zero-hit',
      kind: 'observation',
      scope: 'global',
      subject: `rag-zero-hit:${signal.surface}`,
      content,
      metadata: {
        surface: signal.surface,
        reason: signal.reason ?? 'zero-hit',
        topSimilarity: signal.topSimilarity ?? null,
        filters: signal.filters ? scrubFilters(signal.filters) : {},
      },
      importance: 2,
      confidence: 0.9,
      source: `rag:${signal.surface}`,
    });
    return { ok: result.ok, id: result.id };
  } catch {
    // Signal capture must never break the retrieval path it observes.
    return { ok: false };
  }
}

/** Defense-in-depth: strip contact-shaped fields from structured filters. */
function scrubFilters(filters: Record<string, unknown>): Record<string, unknown> {
  const blockedKeys = new Set(['phone', 'contactphone', 'contact_phone', 'ownerphone', 'owner_phone', 'brokerphone', 'broker_phone', 'email', 'name', 'fullname', 'full_name']);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    const k = key.toLowerCase().replace(/[\s_-]/g, '');
    if (blockedKeys.has(k)) continue;
    out[key] = typeof value === 'string' ? scrubQueryText(value) : value;
  }
  return out;
}
