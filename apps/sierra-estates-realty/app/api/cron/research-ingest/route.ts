/**
 * CRON: GET /api/cron/research-ingest — the sweep's findings enter the pipeline.
 *
 * WHY THIS ROUTE EXISTS. A sweep that finds a unit and stops at a review file
 * has not done the job. The unit has to reach inventory the way every other
 * unit does, get a code, and turn into work somebody can clear.
 *
 * IT IS NOT A SECOND DOOR. The findings are presented as a `TierSource`
 * (lib/inventory/sweep-source.ts) and written by the same `runIngestion` the
 * three-tier ingest uses: same dedupe, same code minting, same
 * `publish_status = REVIEW_REQUIRED`. There is no direct insert into
 * `listings` here and there must never be one.
 *
 * WHAT THE ROW SAYS ABOUT ITSELF. These are advertisements read from Property
 * Finder's "from owner" feed, not verified owner supply, so the row carries
 * `source_channel = r16-owner-sweep` and `raw_data.advertiser = advertisement`.
 * The admin shows it; nothing counts it as owner supply.
 *
 * IT CANNOT PUBLISH. `runIngestion` writes REVIEW_REQUIRED, and the publish gate
 * still wants a real photo and a contact. A row from here is queue work, not
 * inventory: it does not move the map, the public site or the counts.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`.
 */
import { NextRequest, NextResponse } from 'next/server';
import { runIngestion } from '@sierra-estates/inventory-pipeline';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';
import { MemoryService } from '@/lib/services/memory-service';
import { createSupabaseStorePort } from '@/lib/inventory/tier-pipeline';
import { createResearchSweepSource, findingsToUnits, type SweepFinding } from '@/lib/inventory/sweep-source';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const emptySource = (name: string) => ({
  name,
  async fetch() {
    return [];
  },
});

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const rows = await MemoryService.recallUnified({ agentId: 'analytics', keyPrefix: 'research_latest', limit: 1 }).catch(
    () => [],
  );
  const value = rows[0]?.value as { run_at?: string; findings?: SweepFinding[]; pending?: SweepFinding[] } | undefined;
  // BOTH, because the sweep carries findings forward: `findings` is what this
  // run found, `pending` is what has not been digested yet. Reading only
  // `findings` ingested nothing on 2026-12-22 at 18:34Z, when the two owner
  // units were sitting in `pending` and `findings` was three non-unit rows.
  const findings = [
    ...(Array.isArray(value?.findings) ? value.findings : []),
    ...(Array.isArray(value?.pending) ? value.pending : []),
  ];
  const runAt = String(value?.run_at ?? new Date().toISOString());

  const units = findingsToUnits(findings, runAt);
  if (!units.length) {
    return NextResponse.json({ success: true, ingested: 0, reason: 'no owner-unit finding carries a source URL and a price' });
  }

  try {
    const report = await runIngestion({
      owners: emptySource('owner'),
      propertyFinder: createResearchSweepSource(findings, runAt),
      brokers: emptySource('broker'),
      store: createSupabaseStorePort(),
      mode: 'live',
      trigger: 'research-ingest',
    });
    const written = report.tiers.property_finder.written;
    logger.info('[RESEARCH_INGEST] findings through the pipeline', {
      offered: units.length,
      written,
      merged: report.tiers.property_finder.merged,
      skipped: report.tiers.property_finder.skippedLowerTier,
    });
    return NextResponse.json({
      success: !report.failed,
      runAt,
      offered: units.length,
      written,
      merged: report.tiers.property_finder.merged,
      skipped: report.tiers.property_finder.skippedLowerTier,
      unfingerprintable: report.tiers.property_finder.skippedUnfingerprintable,
      warnings: report.warnings.slice(0, 5),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[RESEARCH_INGEST] failed', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
