/**
 * One benchmark lookup, from the command line.
 *
 *   node --experimental-strip-types scripts/market-benchmark-lookup.mjs Mivida Apartment sale
 *   node --experimental-strip-types scripts/market-benchmark-lookup.mjs --list
 *
 * Reads ops/research/market-benchmark-2026-12-22.json and prints the sentence a
 * price check would show: the median, the n behind it, the date it was measured,
 * and the sources. A bucket below the minimum sample prints the refusal, never a
 * number, because a thin bucket is not an average.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { benchmarkCompounds, describeBenchmark, lookupBenchmark } from '../apps/sierra-estates-realty/lib/server/research/market-benchmark.ts';

const here = dirname(fileURLToPath(import.meta.url));
const dataPath = join(here, '..', 'ops', 'research', 'market-benchmark-2026-12-22.json');
const data = JSON.parse(readFileSync(dataPath, 'utf8'));

const args = process.argv.slice(2);
if (!args.length || args.includes('--help')) {
  console.log('usage: market-benchmark-lookup.mjs <compound> <unitType> <sale|rent> | --list');
  process.exit(2);
}
if (args.includes('--list')) {
  for (const compound of benchmarkCompounds(data)) {
    const buckets = data.rows.filter((r) => r.compound === compound).map((r) => `${r.unit_type}/${r.deal} n=${r.n}`);
    console.log(`${compound}: ${buckets.join(', ')}`);
  }
  console.log(`as of ${data.as_of}, minimum sample ${data.min_sample}, ${data.rows.length} published buckets, ${data.thin.length} thin buckets not published`);
  process.exit(0);
}

const [compound, unitType, deal] = args;
if (!compound || !unitType || !deal) {
  console.error('need <compound> <unitType> <sale|rent>');
  process.exit(2);
}
const result = lookupBenchmark(data, { compound, unitType, deal: String(deal).toLowerCase() === 'rent' ? 'rent' : 'sale' });
console.log(describeBenchmark(result));
if (result.ok) {
  console.log(`  pages: ${result.pages.join(', ')}`);
} else if (result.known?.length) {
  console.log(`  known: ${result.known.join(', ')}`);
}
process.exit(result.ok ? 0 : 1);
