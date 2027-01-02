/**
 * Tests: the price-sanity gate (workflows/lib/price-sanity.js).
 *
 * Context: REH-S-2120 (650,000,000 EGP / 127 sqm) and REH-S-2227
 * (870,300,170 EGP / 103 sqm) were live on the public grid. The digits are
 * what the Master_Inventory sheet carries; nothing tested a price against its
 * area. This gate is that test, and it must stay narrow in the three ways
 * pinned below: it fires on impossible price-per-sqm, it never gates a row it
 * cannot judge (no area, or a currency that is not EGP), and every gated row
 * carries the same status_history entry the two live rows were quarantined
 * with.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  MAX_PRICE_PER_SQM_EGP,
  MARKET_MEDIAN_PRICE_PER_SQM_EGP,
  evaluatePriceSanity,
  buildGateHistoryEntry,
  priceGateAction,
} = require('../lib/price-sanity.js');

describe('price-sanity gate — verdicts', () => {
  it('gates the two rows that reached the public grid', () => {
    const a = evaluatePriceSanity({ price: 650_000_000, areaSqm: 127, currency: 'EGP' });
    const b = evaluatePriceSanity({ price: 870_300_170, areaSqm: 103, currency: 'EGP' });
    expect(a.verdict).toBe('gate');
    expect(b.verdict).toBe('gate');
    expect(a.pricePerSqm).toBe(5_118_110);
    expect(b.pricePerSqm).toBe(8_449_516);
    expect(a.reason).toContain('EGP/sqm');
    expect(a.reason).toContain('market median');
  });

  it('passes ordinary inventory, including genuinely expensive units', () => {
    // 6,000,000 EGP for 120 sqm = 50,000/sqm, at the market median.
    expect(evaluatePriceSanity({ price: 6_000_000, areaSqm: 120, currency: 'EGP' }).verdict).toBe('ok');
    // 90,000,000 EGP for 300 sqm = 300,000/sqm: expensive, still under the ceiling.
    expect(evaluatePriceSanity({ price: 90_000_000, areaSqm: 300, currency: 'EGP' }).verdict).toBe('ok');
  });

  it('fires just above the ceiling and not at it', () => {
    const at = evaluatePriceSanity({ price: MAX_PRICE_PER_SQM_EGP * 100, areaSqm: 100, currency: 'EGP' });
    const above = evaluatePriceSanity({ price: MAX_PRICE_PER_SQM_EGP * 100 + 1, areaSqm: 100, currency: 'EGP' });
    expect(at.verdict).toBe('ok');
    expect(above.verdict).toBe('gate');
  });

  it('sets the ceiling well above the measured market, not at it', () => {
    // A ceiling near the median would quarantine ordinary listings; this one
    // has to sit far enough out that it only catches impossible data.
    expect(MAX_PRICE_PER_SQM_EGP).toBeGreaterThan(MARKET_MEDIAN_PRICE_PER_SQM_EGP * 5);
  });
});

describe('price-sanity gate — rows it must NOT gate', () => {
  it('never gates a row with no area (that is a different defect)', () => {
    const v = evaluatePriceSanity({ price: 260_000_000, areaSqm: null, currency: 'EGP' });
    expect(v.verdict).toBe('unknown');
    expect(v.pricePerSqm).toBeNull();
    expect(v.reason).toContain('no usable area');
    expect(evaluatePriceSanity({ price: 260_000_000, areaSqm: 0, currency: 'EGP' }).verdict).toBe('unknown');
  });

  it('never gates a row whose currency is not EGP, or unlabeled', () => {
    expect(evaluatePriceSanity({ price: 40_000_000, areaSqm: 100, currency: 'USD' }).verdict).toBe('unknown');
    expect(evaluatePriceSanity({ price: 40_000_000, areaSqm: 100, currency: null }).verdict).toBe('unknown');
    expect(evaluatePriceSanity({ price: 40_000_000, areaSqm: 100, currency: 'USD' }).reason).toContain('not EGP');
  });

  it('never gates a row with no usable price', () => {
    expect(evaluatePriceSanity({ price: 0, areaSqm: 100, currency: 'EGP' }).verdict).toBe('unknown');
    expect(evaluatePriceSanity({ price: null, areaSqm: 100, currency: 'EGP' }).verdict).toBe('unknown');
  });
});

describe('price-sanity gate — the log entry', () => {
  it('records what changed, the price and area at the time, and why', () => {
    const entry = buildGateHistoryEntry({
      price: 650_000_000,
      areaSqm: 127,
      pricePerSqm: 5_118_110,
      at: '2026-12-18T07:22:54.210Z',
    });
    expect(entry).toMatchObject({
      at: '2026-12-18T07:22:54.210Z',
      from: 'PUBLISHABLE',
      to: 'REVIEW_REQUIRED',
      price_at_gate: 650_000_000,
      area_sqm: 127,
      price_per_sqm: 5_118_110,
    });
    expect(entry.by).toContain('price-sanity');
    expect(entry.note).toContain('650,000,000 EGP for 127 sqm');
  });

  it('omits the from-state for a row that was never published', () => {
    const entry = buildGateHistoryEntry({ price: 900_000_000, areaSqm: 100, from: null });
    expect(entry.from).toBeUndefined();
    expect(entry.to).toBe('REVIEW_REQUIRED');
  });
});

describe('price-sanity gate — what the import does with a hit', () => {
  it('demotes a live row whose price just changed to an impossible one', () => {
    // This is how the two Al Rehab rows stayed on the map: the sheet kept
    // re-asserting a bad price and the sync never touched publish_status.
    expect(priceGateAction({ verdict: 'gate', isLive: true, priceChanged: true })).toBe('demote');
  });

  it('only lists a live row whose impossible price did not change in this run', () => {
    // The existing backlog (172 rows today) is one decision for the owner,
    // not a side effect of a nightly sync.
    expect(priceGateAction({ verdict: 'gate', isLive: true, priceChanged: false })).toBe('list');
  });

  it('demotes the backlog only when the sweep is explicitly switched on', () => {
    expect(priceGateAction({ verdict: 'gate', isLive: true, priceChanged: false, sweepExisting: true })).toBe('demote');
  });

  it('never touches a row that passes the gate or is not live', () => {
    expect(priceGateAction({ verdict: 'ok', isLive: true, priceChanged: true })).toBe('none');
    expect(priceGateAction({ verdict: 'unknown', isLive: true, priceChanged: true })).toBe('none');
    expect(priceGateAction({ verdict: 'gate', isLive: false, priceChanged: true })).toBe('none');
  });
});

/**
 * One rule, one place. The gate exists in three surfaces — this module, the
 * database trigger that mirrors it, and the app's public read paths — and the
 * bug that made this test necessary was drift: the detail route and the grid
 * feed never asked the question at all, so 168 PUBLISHABLE rows kept serving
 * prices above the ceiling behind a working link.
 */
describe('price-sanity gate — the ceiling lives in one place', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const repoRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

  it('the database trigger carries the same ceiling as this module', () => {
    const sql = fs.readFileSync(
      path.join(repoRoot, 'supabase/migrations/20261218_071_publish_price_sanity_gate.sql'),
      'utf8',
    );
    const match = /ceiling\s+constant\s+numeric\s*:=\s*([0-9_]+)/i.exec(sql);
    expect(match, 'the trigger must declare its ceiling').not.toBeNull();
    expect(Number(match![1].replace(/_/g, ''))).toBe(MAX_PRICE_PER_SQM_EGP);
  });

  it('every app-side caller asks the one shared rule', () => {
    const root = path.join(repoRoot, 'apps/sierra-estates-realty');
    const adapter = 'lib/server/price-sanity.ts';
    const callers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.name === 'node_modules' || entry.name === '.next') continue;
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (rel === adapter) continue;
          // 2026-12-27: the public read paths ask one entry point,
          // isPriceRefused(), which applies the ceiling AND the rent floor.
          // Both names count as asking the shared rule; a surface that carries
          // its own copy of either number is still the drift this catches.
          if (/(?:isPriceImpossible|isPriceRefused)\s*\(/.test(fs.readFileSync(full, 'utf8'))) callers.push(rel);
        }
      }
    };
    walk(root);
    // The detail route and the grid feed are the two public read paths; both
    // must reach the rule through the adapter, never with their own copy.
    expect(callers.sort()).toEqual([
      'app/(en)/api/inventory/route.ts',
      // 2026-12-22: the count must equal the pages that exist, so it applies the
      // same gate. Without it the count said 337 while every one of the 336
      // sitemap URLs answered 200.
      'app/(en)/api/listings/count/route.ts',
      'app/(en)/api/listings/route.ts',
      'app/(en)/api/listings/spatial/route.ts',
      // 2026-12-22: the sitemap lists only units the site can serve, so it asks
      // the same rule rather than carrying its own ceiling.
      'app/(en)/sitemap.ts',
      // 2026-12-26: the browse page reads the catalogue through this query, so
      // it asks the same rule instead of filtering after the fact.
      'lib/server/properties-query.ts',
      'lib/server/public-listing-detail.ts',
    ]);
    const adapterSource = fs.readFileSync(path.join(root, adapter), 'utf8');
    expect(adapterSource).toContain("from '../../../../workflows/lib/price-sanity.js'");
    // The rent floor (R32) is read from the module that declares it, never
    // re-typed here or at a call site.
    expect(adapterSource).toContain('isRentBelowFloor');
    expect(/\b500[_,]?000\b/.test(adapterSource)).toBe(false);
  });

  it('judges the row that is live right now: 700,000,000 EGP for 38 sqm', () => {
    const verdict = evaluatePriceSanity({ price: 700_000_000, areaSqm: 38, currency: 'EGP' });
    expect(verdict.verdict).toBe('gate');
    expect(verdict.pricePerSqm).toBe(18_421_053);
  });
});
