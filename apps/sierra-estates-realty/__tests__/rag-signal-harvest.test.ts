/**
 * lib/server/rag-signal-harvest — flywheel step 2 (zero-hit demand harvest).
 *
 * Contract: parses the exact content format written by rag-zero-hit-capture;
 * aggregates canonical compound demand through the REAL gazetteer (the
 * golden-set alias 'haid bark' must resolve to Hyde Park); unresolvable
 * queries land in `unresolved` as new-alias candidates; nothing is dropped
 * silently — unparsable entries reduce `parsed` vs `total`.
 */

import {
  parseZeroHitContent,
  aggregateZeroHitSignals,
  insightContent,
} from '../lib/server/rag-signal-harvest';

function entry(content: string): { content: string } {
  return { content };
}

describe('parseZeroHitContent — capture-format parser', () => {
  it('parses the standard zero-hit format with filters', () => {
    const hit = parseZeroHitContent(
      'Zero-hit retrieval on rag-inventory-service: "haid bark 3 bedrooms" — filters: {"compound":"haid bark"}',
    );
    expect(hit).toEqual({ surface: 'rag-inventory-service', query: 'haid bark 3 bedrooms', topSimilarity: null });
  });

  it('parses the low-confidence variant with similarity', () => {
    const hit = parseZeroHitContent('Zero-hit retrieval on matching-engine: "studio bloomfields" [top similarity 0.31]');
    expect(hit?.topSimilarity).toBe(0.31);
  });

  it('returns null for foreign content instead of guessing', () => {
    expect(parseZeroHitContent('Unrelated memory entry')).toBeNull();
    expect(parseZeroHitContent('')).toBeNull();
  });
});

describe('aggregateZeroHitSignals — demand aggregation through the real gazetteer', () => {
  it('resolves the golden-set alias haid bark to Hyde Park demand', () => {
    const report = aggregateZeroHitSignals([
      entry('Zero-hit retrieval on rag-inventory-service: "flat in haid bark le sale"'),
      entry('Zero-hit retrieval on rag-inventory-service: "haid bark apartment 3 rooms"'),
      entry('Zero-hit retrieval on rag-inventory-service: "Madinaty chalet for rent"'),
    ]);

    expect(report.total).toBe(3);
    expect(report.parsed).toBe(3);
    expect(report.demandByCompound[0]).toMatchObject({ label: 'Hyde Park', count: 2 });
    expect(report.demandByCompound.map((b) => b.label)).toContain('Madinaty');
    expect(report.unresolved).toEqual([]);
  });

  it('routes queries the gazetteer cannot resolve into alias candidates', () => {
    const report = aggregateZeroHitSignals([
      entry('Zero-hit retrieval on matching-engine: "2bhk in totally unknown acres compound"'),
    ]);

    expect(report.demandByCompound).toEqual([]);
    expect(report.unresolved).toHaveLength(1);
    expect(report.unresolved[0].query).toContain('unknown acres');
  });

  it('counts unparsable entries honestly (parsed < total)', () => {
    const report = aggregateZeroHitSignals([
      entry('Zero-hit retrieval on rag-inventory-service: "Mivida garden apartment"'),
      entry('legacy entry with a different format'),
    ]);
    expect(report.total).toBe(2);
    expect(report.parsed).toBe(1);
    expect(report.demandByCompound[0].label).toBe('Mivida');
  });

  it('orders demand buckets by count descending', () => {
    const mk = (q: string) => entry(`Zero-hit retrieval on matching-engine: "${q}"`);
    const report = aggregateZeroHitSignals([
      mk('villa in Madinaty'),
      mk('Madinaty budget apartment'),
      mk('Madinaty 200 sqm'),
      mk('Mivida flat'),
    ]);
    expect(report.demandByCompound[0].label).toBe('Madinaty');
    expect(report.demandByCompound[0].count).toBe(3);
    expect(report.demandByCompound[1].count).toBe(1);
  });
});

describe('insightContent — deterministic, dedupe-friendly insight text', () => {
  it('embeds the day so a same-day re-run dedupes in the Soul spine', () => {
    const bucket = { label: 'Hyde Park', zone: 'New Cairo', count: 2, queries: ['flat in haid bark'] };
    const content = insightContent(bucket, '2026-11-22');
    expect(content).toContain('2026-11-22');
    expect(content).toContain('"Hyde Park"');
    expect(content).toContain('2 unanswered buyer question');
    expect(insightContent(bucket, '2026-11-22')).toBe(content);
  });
});
