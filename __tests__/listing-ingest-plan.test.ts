import { describe, expect, it } from 'vitest';
import {
  createListingIngestPlan,
  summarizeListingIngestCompletion,
} from '../scripts/lib/listing-ingest-plan.mjs';

describe('listing ingest run plan', () => {
  it('disables every external/device sync in dry-run, even with live flags present', () => {
    const plan = createListingIngestPlan([
      '--dry-run',
      '--sync-db',
      '--sync-sheets',
      '--sync-map',
    ]);

    expect(plan).toEqual({
      dryRun: true,
      syncDb: false,
      syncSheets: false,
      syncMap: false,
      checkPhone: false,
      liveScrape: false,
      syncScraped: false,
    });
  });

  it('preserves the live default while honoring the explicit live-scrape skip', () => {
    const plan = createListingIngestPlan(['--skip-live-scrape']);

    expect(plan).toEqual({
      dryRun: false,
      syncDb: true,
      syncSheets: false,
      syncMap: true,
      checkPhone: true,
      liveScrape: false,
      syncScraped: true,
    });
  });

  it('does not report a successful pipeline when any requested stage fails', () => {
    const completion = summarizeListingIngestCompletion(
      createListingIngestPlan(['--sync-sheets']),
      ['Sheets sync'],
    );

    expect(completion).toEqual({
      success: false,
      exitCode: 1,
      message: 'Ingestion completed with failed stage(s): Sheets sync',
    });
  });
});
