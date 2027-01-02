import { NextRequest, NextResponse } from 'next/server';
import { COMPOUNDS_HEATMAP_DATA } from '@/lib/services/compounds-heatmap-data';

type HeatmapRow = (typeof COMPOUNDS_HEATMAP_DATA)[number];

/**
 * Mean of one column over the rows this response returns, or null when it
 * returns none. Until 2027-01-02 the two summary figures were written into the
 * route (12.5 and 75850) and answered the same for every filter; now they say
 * what the rows shown say. They are still figures from a table nobody measures.
 */
function meanOf(rows: HeatmapRow[], pick: (row: HeatmapRow) => number, digits: number): number | null {
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, row) => sum + pick(row), 0);
  return Number((total / rows.length).toFixed(digits));
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const zoneFilter = searchParams.get('zone');
  const minYield = parseFloat(searchParams.get('minYield') || '0');

  let results = [...COMPOUNDS_HEATMAP_DATA];

  if (zoneFilter && zoneFilter !== 'all') {
    results = results.filter(c => c.zone.toLowerCase().includes(zoneFilter.toLowerCase()));
  }

  if (minYield > 0) {
    results = results.filter(c => c.rentalCapRate >= minYield);
  }

  return NextResponse.json({
    success: true,
    // No job, feed or query in this repository produces or updates a figure in
    // this table, so the answer says what it is: a reference table, not a
    // measurement. The admin's heatmap presented it as live benchmarks until
    // 2027-01-02 (RULES.md R29).
    source: 'reference-table',
    measured: false,
    totalCompounds: results.length,
    averageMarketCapRate: meanOf(results, c => c.rentalCapRate, 1),
    averagePricePerSqm: meanOf(results, c => c.avgPricePerSqm, 0),
    compounds: results,
  });
}
