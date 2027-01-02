/**
 * THE HEATMAP SUMMARIES SAY WHAT ITS ROWS SAY (2027-01-02)
 * ─────────────────────────────────────────────────────
 * /api/analytics/compounds-heatmap answered two fixed numbers (12.5 and 75850)
 * for every filter, and the admin's heatmap presented the table as "2026 Live
 * Benchmarks" and "Real-time rental Cap Rates". No job, feed or query in this
 * repository produces a figure in that table: it was entered by hand.
 *
 * This does not make the figures true. It makes the answer say what it is: the
 * mean of the rows returned, and a table nothing measures (RULES.md R29).
 */
import { GET } from '@/app/(en)/api/analytics/compounds-heatmap/route';
import { COMPOUNDS_HEATMAP_DATA } from '@/lib/services/compounds-heatmap-data';

function call(query = '') {
  const req = new Request(`https://sierra-estates.net/api/analytics/compounds-heatmap${query}`) as never;
  return GET(req);
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe('GET /api/analytics/compounds-heatmap', () => {
  it('answers the mean of the rows it returns, not two numbers written into the route', async () => {
    const body = await (await call()).json();

    expect(body.totalCompounds).toBe(COMPOUNDS_HEATMAP_DATA.length);
    expect(body.averageMarketCapRate).toBe(Number(mean(COMPOUNDS_HEATMAP_DATA.map(c => c.rentalCapRate)).toFixed(1)));
    expect(body.averagePricePerSqm).toBe(Number(mean(COMPOUNDS_HEATMAP_DATA.map(c => c.avgPricePerSqm)).toFixed(0)));
  });

  it('follows the zone filter: the summary is the mean of the filtered rows', async () => {
    const zone = COMPOUNDS_HEATMAP_DATA[0].zone;

    const body = await (await call(`?zone=${encodeURIComponent(zone)}`)).json();

    const rows = COMPOUNDS_HEATMAP_DATA.filter(c => c.zone.toLowerCase().includes(zone.toLowerCase()));
    expect(rows.length).toBeGreaterThan(0);
    expect(body.compounds).toHaveLength(rows.length);
    expect(body.averageMarketCapRate).toBe(Number(mean(rows.map(c => c.rentalCapRate)).toFixed(1)));
  });

  it('says the figures are a reference table that nothing measures', async () => {
    const body = await (await call()).json();

    expect(body.source).toBe('reference-table');
    expect(body.measured).toBe(false);
  });

  it('a filter that matches no compound answers null summaries, not a number', async () => {
    const body = await (await call('?minYield=99')).json();

    expect(body.compounds).toEqual([]);
    expect(body.averageMarketCapRate).toBeNull();
    expect(body.averagePricePerSqm).toBeNull();
  });
});
