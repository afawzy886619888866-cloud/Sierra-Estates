/**
 * The market benchmark, as something a price check can call.
 *
 * WHAT THIS IS. 1,731 listings read from 84 live pages on 2026-12-22, counted
 * only when a listing's own location line names the compound, deduplicated, and
 * published as an average only where at least five listings survived. The data
 * lives in `ops/research/market-benchmark-2026-12-22.json` with its sheet and
 * its method.
 *
 * WHAT IT NEVER DOES. It never returns a number for a bucket with fewer than
 * five listings, never invents a source that was not fetched (Dubizzle answers
 * 403 to a plain fetch and is absent from the data on purpose), and never
 * returns a price without the date it was measured and the n behind it.
 *
 * Pure on purpose: the data is passed in, so the same function runs in the app,
 * in a script, and in the guard against fixtures.
 */

export interface BenchmarkRow {
  compound: string;
  unit_type: string;
  deal: 'sale' | 'rent';
  n: number;
  avg_egp: number;
  median_egp: number;
  min_egp: number;
  max_egp: number;
  median_size_m2: number | null;
  median_egp_per_m2: number | null;
  sources: Record<string, number>;
  book_units: number | null;
  pages: string[];
}

export interface BenchmarkData {
  benchmark: string;
  as_of: string;
  market: string;
  currency: string;
  min_sample: number;
  compounds: string[];
  rows: BenchmarkRow[];
  /** Buckets that did not reach the minimum sample. Never published as averages. */
  thin: BenchmarkRow[];
  area_rows?: unknown;
  dropped?: Record<string, number>;
  pages_read?: number;
  pages_rejected?: number;
}

export interface BenchmarkQuery {
  compound: string;
  unitType: string;
  deal: 'sale' | 'rent';
}

export interface BenchmarkHit {
  ok: true;
  compound: string;
  unitType: string;
  deal: 'sale' | 'rent';
  currency: string;
  medianEgp: number;
  avgEgp: number;
  minEgp: number;
  maxEgp: number;
  medianSizeM2: number | null;
  medianEgpPerM2: number | null;
  n: number;
  asOf: string;
  minSample: number;
  sources: Record<string, number>;
  pages: string[];
  /** True when the top of the range is five times the bottom; quote the median. */
  wideRange: boolean;
}

export interface BenchmarkRefusal {
  ok: false;
  reason: 'thin_bucket' | 'no_bucket' | 'unknown_compound';
  /** What to tell a person, in one sentence. */
  detail: string;
  asOf: string;
  n?: number;
  minSample: number;
  /** The compounds or buckets that do exist, so the caller does not guess. */
  known?: string[];
}

const norm = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[\u0640\u064b-\u0652]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();

/** Every compound the benchmark covers, in the order the data lists them. */
export function benchmarkCompounds(data: BenchmarkData): string[] {
  return [...data.compounds];
}

/** Every bucket one compound publishes, so a caller can see what exists. */
export function benchmarkBuckets(data: BenchmarkData, compound: string): string[] {
  const key = norm(compound);
  return data.rows
    .filter((row) => norm(row.compound) === key)
    .map((row) => `${row.unit_type} / ${row.deal}`);
}

/**
 * One lookup. Returns the number with its date and its n, or a refusal that
 * says why there is no number.
 */
export function lookupBenchmark(data: BenchmarkData, query: BenchmarkQuery): BenchmarkHit | BenchmarkRefusal {
  const compoundKey = norm(query.compound);
  const unitKey = norm(query.unitType);
  const known = benchmarkCompounds(data);

  const compoundRows = data.rows.filter((row) => norm(row.compound) === compoundKey);
  if (!compoundRows.length) {
    return {
      ok: false,
      reason: 'unknown_compound',
      detail: `"${query.compound}" is not a compound this benchmark covers.`,
      asOf: data.as_of,
      minSample: data.min_sample,
      known,
    };
  }

  const row = compoundRows.find((r) => norm(r.unit_type) === unitKey && r.deal === query.deal);
  if (row) {
    return {
      ok: true,
      compound: row.compound,
      unitType: row.unit_type,
      deal: row.deal,
      currency: data.currency,
      medianEgp: row.median_egp,
      avgEgp: row.avg_egp,
      minEgp: row.min_egp,
      maxEgp: row.max_egp,
      medianSizeM2: row.median_size_m2,
      medianEgpPerM2: row.median_egp_per_m2,
      n: row.n,
      asOf: data.as_of,
      minSample: data.min_sample,
      sources: row.sources,
      pages: row.pages,
      wideRange: row.min_egp > 0 && row.max_egp >= row.min_egp * 5,
    };
  }

  // A bucket that exists but did not reach the minimum sample. Its numbers are
  // in the file, and they are not an average: they are a sample too small to
  // quote. This is the rule the data came with.
  const thin = data.thin.find(
    (r) => norm(r.compound) === compoundKey && norm(r.unit_type) === unitKey && r.deal === query.deal,
  );
  if (thin) {
    return {
      ok: false,
      reason: 'thin_bucket',
      detail: `${thin.compound} ${thin.unit_type} ${query.deal} has n=${thin.n}, below the minimum of ${data.min_sample}, so no average is published.`,
      asOf: data.as_of,
      n: thin.n,
      minSample: data.min_sample,
    };
  }

  return {
    ok: false,
    reason: 'no_bucket',
    detail: `${compoundRows[0].compound} publishes no ${query.unitType} ${query.deal} bucket.`,
    asOf: data.as_of,
    minSample: data.min_sample,
    known: benchmarkBuckets(data, query.compound),
  };
}

/** The sentence a person gets. One line, with the date and the n in it. */
export function describeBenchmark(result: BenchmarkHit | BenchmarkRefusal): string {
  if (!result.ok) return result.detail;
  const money = (value: number) => `${Math.round(value).toLocaleString('en-US')} ${result.currency}`;
  const sources = Object.entries(result.sources)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ');
  const wide = result.wideRange ? ' Range is wide (top is 5x the bottom); quote the median.' : '';
  return `${result.compound} ${result.unitType} ${result.deal}: median ${money(result.medianEgp)} (n=${result.n}, as of ${result.asOf}, ${sources}).${wide}`;
}
