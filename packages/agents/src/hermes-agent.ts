/**
 * Hermes Agent — Market Scout interface.
 *
 * WHAT THIS FILE USED TO BE, AND WHY IT IS NOT ANY MORE (22 Dec 2026)
 *
 * WARNING — READ BEFORE RECONNECTING THIS FILE.
 *
 * The numbers this class used to return were invented. Not estimated, not
 * scraped, not from a sheet: made up. Mivida 85,000 EGP/sqm, Uptown Cairo
 * 95,000, Villette SODIC 78,000, and 68,000 for any compound it did not
 * recognise. They were never in the database and no source ever produced them.
 *
 * Nothing read this file, which is the only reason it never quoted a client a
 * fiction. If you reconnect it, or copy those figures out of git history, you
 * are about to tell a client a price that never existed.
 *
 * Until today this class returned a hardcoded table of prices it had made up:
 * Mivida 85,000 EGP/sqm, Uptown Cairo 95,000, Villette SODIC 78,000, and a
 * default of 68,000 for any compound it did not recognise, each with an
 * invented rental yield and a demand trend. Nothing read it, which is the only
 * reason it never quoted a client a fiction.
 *
 * The owner's rule is that no number reaches a client unless it was read from a
 * source. A made-up price table that nothing reads is one import away from
 * being the answer to "how much is Mivida", and the next person to touch this
 * file would have had no way to know the numbers were fiction.
 *
 * So the table is gone. `analyzeCompound` returns null until there is a real
 * source behind it: `compound_sale_benchmarks` in the database (materialised,
 * rebuilt nightly by refresh_compound_benchmarks()) is where a real per-compound
 * price per square metre lives. Wiring it up is a small, separate change with
 * its own test; until then this returns nothing rather than something wrong.
 */

export interface MarketInsight {
  compound: string;
  /** Median price per square metre from compound_sale_benchmarks. Never a guess. */
  avgPriceSqm: number;
  rentalYieldPercent: number;
  demandTrend: 'HIGH' | 'STABLE' | 'EMERGING';
  recommendedStrategy: string;
  /** Where the numbers came from. Empty when there is no source. */
  source: string;
}

export class HermesAgentCore {
  private readonly name = 'Hermes-Agent';
  private readonly version = 'v3.0';

  /**
   * Market insight for one compound.
   *
   * Returns null when there is no real source for the numbers. A caller must
   * handle null by not quoting anything - which is the point: the previous
   * version always had an answer, and its answers were invented.
   */
  async analyzeCompound(_compoundName: string): Promise<MarketInsight | null> {
    return null;
  }
}

export const hermesAgent = new HermesAgentCore();
