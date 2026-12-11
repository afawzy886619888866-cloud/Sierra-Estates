/** @param {string[]} args */
export function createListingIngestPlan(args) {
  const dryRun = args.includes('--dry-run');

  return {
    dryRun,
    syncDb: !dryRun,
    syncSheets: !dryRun && args.includes('--sync-sheets'),
    syncMap: !dryRun,
    checkPhone: !dryRun,
    liveScrape: !dryRun && !args.includes('--skip-live-scrape'),
    syncScraped: !dryRun,
  };
}

/**
 * @param {{ dryRun: boolean }} plan
 * @param {string[]} failedStages
 */
export function summarizeListingIngestCompletion(plan, failedStages) {
  if (failedStages.length > 0) {
    return {
      success: false,
      exitCode: 1,
      message: `Ingestion completed with failed stage(s): ${failedStages.join(', ')}`,
    };
  }

  return {
    success: true,
    exitCode: 0,
    message: plan.dryRun
      ? 'Dry-run complete. No device, live-scrape, database, map, or sheet sync was run.'
      : 'Ingestion pipeline complete! All units synced & ready.',
  };
}
