import 'server-only';

/**
 * R16 findings as an ingest source — the same door every other unit comes in
 * through.
 *
 * WHY THIS EXISTS. A sweep that finds a unit and stops at a review file has not
 * done the job: the unit has to reach the pipeline, get a code, and appear in
 * the admin as work. What it must NOT do is invent a second way into
 * `listings`. So a finding is presented as a `TierSource`, exactly like the
 * Property Finder tier, and `runIngestion` does the rest: dedupe, code,
 * REVIEW_REQUIRED, the ledger row.
 *
 * WHAT IT SAYS ABOUT ITSELF. The sweep reads advertisements — the Property
 * Finder "from owner" feed is a filtered list of ads, not verified owner
 * supply. So the row carries `source_channel`/`sync_source` of
 * `r16-owner-sweep` and `raw_data.advertiser = 'advertisement'`, and the admin
 * shows it. A row that came from an ad is never counted as owner supply.
 *
 * WHAT IT CARRIES WITH IT. The ad's own gallery is fetched and stored
 * (`sweep-images.ts`) as `raw_data.source_images`: reference copies of the
 * advertiser's images, labelled as such, never the unit's primary photo. The
 * `images` gallery stays empty on purpose, so the publish gate still holds the
 * row until a real photo and a phone exist.
 *
 * NO CODE IS MINTED HERE. `externalId` is left unset, so `code` is NULL on
 * insert and the database's sequence trigger mints SE-{RNT|SL}-{AREA}-{SERIAL}.
 * Nothing is typed by hand and nothing is invented.
 */
import type { PipelineUnit, TierSource } from '@sierra-estates/inventory-pipeline';
import { storeSourceImages, type SourceImage } from './sweep-images';

/** The findings the sweep writes to `unified_memory` key `research_latest`. */
export interface SweepFinding {
  target?: string;
  title?: string | null;
  area?: string | null;
  compound?: string | null;
  price_egp?: number | null;
  size_m2?: number | null;
  beds?: number | null;
  source_url?: string | null;
  evidence_line?: string | null;
  fingerprint?: string | null;
}

export const SWEEP_SOURCE_CHANNEL = 'r16-owner-sweep';

/** One finding as a pipeline unit, or null when it cannot enter honestly. */
export function findingToUnit(
  finding: SweepFinding,
  runAt: string,
  sourceImages: readonly SourceImage[] = [],
): PipelineUnit | null {
  const sourceUrl = String(finding.source_url ?? '').trim();
  const compound = String(finding.compound ?? '').trim();
  const price = Number(finding.price_egp);
  const size = Number(finding.size_m2);
  if (!sourceUrl || !compound || !Number.isFinite(price) || price <= 0) return null;
  return {
    compound,
    propertyType: 'apartment',
    bedrooms: Number.isFinite(Number(finding.beds)) ? Number(finding.beds) : null,
    areaSqm: Number.isFinite(size) && size > 0 ? size : null,
    price,
    priceCurrency: 'EGP',
    dealType: 'sale',
    title: finding.title ?? null,
    description: finding.evidence_line ?? null,
    // Not the advertiser's pictures: those are reference copies on `raw_data`.
    images: [],
    sourceChannel: SWEEP_SOURCE_CHANNEL,
    syncSource: SWEEP_SOURCE_CHANNEL,
    raw: {
      advertiser: 'advertisement',
      source_url: sourceUrl,
      found_at: runAt,
      fingerprint: finding.fingerprint ?? null,
      research: 'R16 owner-unit sweep',
      source_images: sourceImages,
    },
  };
}

/** The findings that may enter the pipeline at all. */
export function findingsToUnits(
  findings: readonly SweepFinding[],
  runAt: string,
  imagesBySource: Readonly<Record<string, readonly SourceImage[]>> = {},
): PipelineUnit[] {
  const units: PipelineUnit[] = [];
  for (const finding of findings) {
    if (finding.target && finding.target !== 'owner-units') continue;
    const sourceUrl = String(finding.source_url ?? '').trim();
    const unit = findingToUnit(finding, runAt, imagesBySource[sourceUrl] ?? []);
    if (unit) units.push(unit);
  }
  return units;
}

/** A `TierSource` over one run's findings. */
export function createResearchSweepSource(findings: readonly SweepFinding[], runAt: string): TierSource {
  return {
    name: 'property_finder',
    async fetch(): Promise<PipelineUnit[]> {
      // Fetch the ad's gallery first, so the row is written with what the ad
      // showed rather than with a promise to look later.
      const imagesBySource: Record<string, SourceImage[]> = {};
      for (const finding of findings) {
        const sourceUrl = String(finding.source_url ?? '').trim();
        if (!sourceUrl || imagesBySource[sourceUrl]) continue;
        imagesBySource[sourceUrl] = await storeSourceImages(sourceUrl, sourceUrl.split('/').pop() || 'ad');
      }
      return findingsToUnits(findings, runAt, imagesBySource);
    },
  };
}
