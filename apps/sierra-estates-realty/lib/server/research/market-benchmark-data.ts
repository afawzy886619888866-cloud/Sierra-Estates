/**
 * The benchmark data, bound to the lookup, for anything inside the app.
 *
 * A price check should call `marketBenchmark({ compound, unitType, deal })` and
 * render `describeBenchmark(...)` or its fields. The number always arrives with
 * the date it was measured and the n behind it, and a bucket below the minimum
 * sample arrives as a refusal rather than an average.
 *
 * The file is the source of truth: `ops/research/market-benchmark-2026-12-22.json`.
 * When a newer benchmark lands, add it and point this import at it. Do not edit
 * the numbers here or anywhere else.
 */
import data from '../../../../../ops/research/market-benchmark-2026-12-22.json';
import {
  benchmarkFlag,
  lookupBenchmark,
  type BenchmarkData,
  type BenchmarkFlag,
  type BenchmarkFlagQuery,
  type BenchmarkQuery,
  type BenchmarkHit,
  type BenchmarkRefusal,
} from './market-benchmark';

export const MARKET_BENCHMARK = data as unknown as BenchmarkData;

/** One lookup against the benchmark that shipped with this build. */
export function marketBenchmark(query: BenchmarkQuery): BenchmarkHit | BenchmarkRefusal {
  return lookupBenchmark(MARKET_BENCHMARK, query);
}

/** The sentence to show beside a unit's price, or null when there is nothing to say. */
export function marketBenchmarkFlag(query: BenchmarkFlagQuery): BenchmarkFlag | null {
  return benchmarkFlag(MARKET_BENCHMARK, query);
}
