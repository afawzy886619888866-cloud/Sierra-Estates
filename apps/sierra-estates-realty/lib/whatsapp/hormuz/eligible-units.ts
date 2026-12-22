import 'server-only';

/**
 * The only door Hormuz is allowed to read inventory through.
 *
 * Two layers, and a row has to pass both:
 *
 *   1. The database's own gate. `listings.publish_gate` is written on every
 *      row by the zz_listings_auto_publish trigger (22 Dec 2026) as
 *      {eligible, reasons[], checked_at}. If the column is present, eligible
 *      must be exactly true.
 *   2. A mirror of that gate in code (./gate.ts), for rows written before the
 *      column existed.
 *
 * The reason this file exists at all: the live reply path today reads
 * `listings` filtered on status alone (lib/services/rag-inventory-service.ts),
 * so it can quote a REVIEW_REQUIRED row that has no photo and a placeholder
 * price. That is the difference between answering from inventory and
 * answering from a pile.
 */

import { listRecords } from '@sierra-estates/db';
import type { EligibleUnit } from './types';
import { passesMirrorGate, toEligibleUnit, type ListingRow } from './gate';
import { marketBenchmarkFlag } from '@/lib/server/research/market-benchmark-data';

/**
 * Read the eligible set. Bounded: Hormuz answers a question, it does not
 * export the book.
 */
export async function readEligibleUnits(limit = 400): Promise<EligibleUnit[]> {
  const rows = await listRecords<ListingRow>('listings', {
    where: [
      { column: 'status', value: 'active' },
      { column: 'publish_status', value: 'PUBLISHABLE' },
    ],
    limit,
  }).catch(() => [] as ListingRow[]);

  const seenCodes = new Set<string>();
  const out: EligibleUnit[] = [];

  for (const row of rows) {
    // The database's gate is the authority. When a row carries a verdict, that
    // verdict decides: the mirror below is only for rows the column has not
    // reached yet. It is not a second opinion to overrule the trigger with.
    const gate = row.publish_gate as { eligible?: boolean } | null | undefined;
    if (gate && typeof gate.eligible === 'boolean') {
      if (gate.eligible !== true) continue;
    } else {
      // The benchmark rides along as an advisory flag: it is recorded beside the
      // other reasons and never blocks. A thin bucket produces no flag at all.
      const benchmark = marketBenchmarkFlag({
        compound: row.compound ?? row.location ?? null,
        unitType: row.property_type ?? null,
        deal: row.deal_type ?? null,
        price: row.price ?? null,
      });
      const mirror = passesMirrorGate(row, { benchmark: benchmark?.sentence ?? null });
      if (!mirror.ok) continue;
    }

    const code = String(row.code ?? '').trim();
    // Two rows sharing a code is a defect; quote neither until it is fixed.
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);

    out.push(toEligibleUnit(row));
  }

  return out;
}
