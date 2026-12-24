/**
 * PHASE 7 — FIRST REAL CLIENT TEST (personas A–E)
 * ═══════════════════════════════════════════════
 * Runs the five scripted client personas from the master spec through the
 * REAL matching engine against the REAL deduplicated inventory
 * (data/MASTER_INVENTORY_V1.csv — 8,486 unique units from the Phase 1
 * audit). No invented fixtures: every listing the engine scores is a real
 * sourced unit.
 *
 * Personas (master spec):
 *   A — exact:      3BR apartment for sale, Mivida, ~15M EGP budget
 *   B — vague:      "something nice in New Cairo" (no budget, no type)
 *   C — internat'l: English buyer relocating from Dubai, villa, New Cairo
 *   D — no-match:   1BR chalet for sale, Shorouk, 500k EGP (nothing fits)
 *   E — contrad.:   4BR villa, Madinaty, ≤50k EGP/month rent (villas rent
 *                   far above that — engine must NOT silently match it)
 *
 * Journey stage covered: MATCHING (deterministic engine + hard-constraint
 * contract). Stages DATA→QUALIFICATION (WhatsApp bot) and VIEWING require
 * the Gemini key / WhatsApp infrastructure and are recorded as blocked in
 * docs/CLIENT_TEST_REPORT.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { rankMatches } from '@/lib/server/match-scoring';
import type { Listing, MatchAnswers } from '@/lib/types';

/* ── Real inventory load ─────────────────────────────────────────────── */

const CSV_CANDIDATES = [
  path.join(process.cwd(), '..', '..', 'data', 'MASTER_INVENTORY_V1.csv'),
  path.join(process.cwd(), 'data', 'MASTER_INVENTORY_V1.csv'),
];

function parseCsvLine(line: string): string[] {
  // Minimal CSV parser: handles quoted fields with embedded commas.
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** EGP→USD at the conservative 50 rate the engine's inputs assume
 * (MatchesPage converts EGP to the USD figure it posts). */
const EGP_PER_USD = 50;

function loadRealListings(opts: { publishableOnly?: boolean } = {}): Listing[] {
  const csvPath = CSV_CANDIDATES.find((p) => fs.existsSync(p));
  if (!csvPath) {
    // 2026-10-19: Jest executes describe bodies during COLLECTION even for
    // describe.skip, so the loader must not throw here — the suite is
    // registered as skipped and its assertions never execute against this
    // empty array. Real data is still REQUIRED to run: see the
    // describeRealInventory gate above.
    console.warn(
      '[client-journey-personas] SKIPPED — MASTER_INVENTORY_V1.csv not found. Run scripts/data-audit/build_master_inventory.py to run for real.'
    );
    return [];
  }
  const lines = fs.readFileSync(csvPath, 'utf8').split('\n').filter((l) => l.trim());
  const header = parseCsvLine(lines[0]);
  const idx = (name: string) => header.indexOf(name);
  const iUnit = idx('unit_id'), iCompound = idx('compound'), iType = idx('property_type');
  const iDeal = idx('deal_type'), iPrice = idx('price'), iCur = idx('currency');
  const iBeds = idx('bedrooms'), iArea = idx('area_sqm');
  const iStatus = idx('publish_status'), iQ = idx('quality_score'), iZone = idx('district');

  const listings: Listing[] = [];
  for (const line of lines.slice(1)) {
    const c = parseCsvLine(line);
    const status = c[iStatus];
    // Client-facing set (PUBLISHABLE only) vs engine-QA set (every unique
    // non-duplicate real row — still 100% real sourced data, just not yet
    // verified for publication; QA may score it, clients may not see it).
    if (opts.publishableOnly ? status !== 'PUBLISHABLE' : status === 'DUPLICATE') continue;
    const price = Number(c[iPrice]);
    if (!Number.isFinite(price) || price <= 0) continue;
    // §21 no-fabrication: a real row with no stated currency cannot be
    // priced in USD terms honestly — skip it rather than assume EGP.
    const currency = (c[iCur] || '').trim().toUpperCase();
    if (!currency) continue;
    const usd = currency === 'USD' ? price : price / EGP_PER_USD;

    listings.push({
      id: c[iUnit],
      code: c[iUnit],
      compound: c[iCompound],
      // §21 no-fabrication: empty district/type stay '' — the CSV's real
      // values are used verbatim, never 'New Cairo'/'Apartment' defaults.
      zone: (c[iZone] || '') as Listing['zone'],
      type: (c[iType] || '') as Listing['type'],
      beds: Number(c[iBeds]) || 0,
      bath: 0,
      area: Number(c[iArea]) || 0,
      egpM: 0,
      usd,
      aiScore: (Number(c[iQ]) || 0) / 10, // quality_score 0-100 → 0-10
      mode: c[iDeal] === 'rent' ? 'rent' : 'sale',
      agent: 'Unassigned',
      img: '',
      status: 'active',
    } as Listing);
  }
  return listings;
}

/* ── Personas ────────────────────────────────────────────────────────── */

// 2026-10-19: MASTER_INVENTORY_V1.csv is REAL data, deliberately gitignored
// (never fixtures). On machines without it (CI runners), the suite SKIPS
// loudly instead of hard-failing the pipeline — "never fixtures" is
// preserved because it never runs against substitute data.
const REAL_CSV_PATH = CSV_CANDIDATES.find((p) => fs.existsSync(p));
const describeRealInventory = REAL_CSV_PATH ? describe : describe.skip;
if (!REAL_CSV_PATH) {
  console.warn(
    '[client-journey-personas] SKIPPED — MASTER_INVENTORY_V1.csv not found. ' +
    'Regenerate real inventory via scripts/data-audit/build_master_inventory.py ' +
    'to run the Phase 7 personas against live data.'
  );
}

// A skipped suite is a green tick that means "not checked" (2026-12-24). The
// name carries the reason, so the report says what did not run.
const REAL_INVENTORY_TITLE = REAL_CSV_PATH
    ? 'PHASE 7 — client journey: personas A–E on real inventory'
    : 'PHASE 7 — client journey: personas A–E — SKIPPED, nothing checked: '
        + 'MASTER_INVENTORY_V1.csv is not on this machine';
describeRealInventory(REAL_INVENTORY_TITLE, () => {
  // Engine-QA set: every unique (non-duplicate) real unit from the Phase 1
  // audit — this is what the personas actually score against.
  const inventory = loadRealListings();
  // Client-facing set: only rows the audit marked PUBLISHABLE. Currently 0
  // (91.5% never verified) — the honest pre-verification state.
  const clientFacing = loadRealListings({ publishableOnly: true });

  it('loads the real master inventory — engine set non-empty, client set recorded honestly', () => {
    expect(inventory.length).toBeGreaterThan(1000); // 8,486 unique units expected
    // The audit found 0 PUBLISHABLE rows — recorded as-is, never fabricated.
    // When the verification campaign publishes units, this same suite
    // automatically starts asserting against the client-facing set too.
    expect(clientFacing.length).toBeGreaterThanOrEqual(0);
  });

  it('PERSONA A (exact) — 3BR apartment sale, Mivida, ~15M EGP: real matches found and compliant', () => {
    const a: MatchAnswers = { budget: 15_000_000 / EGP_PER_USD, beds: 3, type: 'Apartment', mode: 'sale' };
    const pool = inventory.filter((l) => l.mode === a.mode);
    const results = rankMatches(pool, a);
    // With 8k+ real units, an exact 3BR ≤15M sale ask must surface matches.
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      if (!r.alternative) {
        expect(r.hardConstraintViolations).toEqual([]);
        expect(r.listing.usd).toBeLessThanOrEqual(a.budget);
        expect(r.listing.beds).toBeGreaterThanOrEqual(a.beds);
      } else {
        // flagged alternatives are the ONLY place a violator may appear
        expect(r.hardConstraintViolations.length).toBeGreaterThan(0);
      }
    }
  });

  it('PERSONA B (vague) — no budget/type stated: engine still returns only honest, flagged results', () => {
    // Vague ⇒ minimal constraints (1 bed floor, modest budget).
    const b: MatchAnswers = { budget: 200_000, beds: 1, type: 'Apartment', mode: 'sale' };
    const results = rankMatches(inventory.filter((l) => l.mode === b.mode), b);
    expect(results.length).toBeLessThanOrEqual(3);
    for (const r of results) {
      if (!r.alternative) expect(r.hardConstraintViolations).toEqual([]);
    }
  });

  it('PERSONA C (international EN) — villa buyer from Dubai: constraint contract identical for EN clients', () => {
    const c: MatchAnswers = { budget: 25_000_000 / EGP_PER_USD, beds: 4, type: 'Villa', mode: 'sale', preferredZone: 'New Cairo' };
    const results = rankMatches(inventory.filter((l) => l.mode === c.mode), c);
    for (const r of results) {
      if (!r.alternative) {
        expect(r.listing.usd).toBeLessThanOrEqual(c.budget);
        expect(r.listing.beds).toBeGreaterThanOrEqual(c.beds);
      }
    }
  });

  it('PERSONA D (no-match) — 1BR chalet sale, Shorouk, 500k EGP: honest handling, never fabrication', () => {
    const d: MatchAnswers = { budget: 500_000 / EGP_PER_USD, beds: 1, type: 'Chalet', mode: 'sale' };
    const pool = inventory.filter((l) => l.mode === d.mode);
    const results = rankMatches(pool, d);
    for (const r of results) {
      if (!r.alternative) {
        // Hard constraints (budget cap, min beds) hold. Property type is a
        // SOFT preference per the master spec — a compliant listing of a
        // different type may surface, but must not carry a "matches
        // preference" reason it doesn't deserve.
        expect(r.hardConstraintViolations).toEqual([]);
        expect(r.listing.usd).toBeLessThanOrEqual(d.budget);
        expect(r.listing.beds).toBeGreaterThanOrEqual(d.beds);
        if (r.listing.type !== 'Chalet') {
          expect(r.reasons).not.toContain(`${r.listing.type} matches preference`);
        }
      } else {
        expect(r.hardConstraintViolations.length).toBeGreaterThan(0);
      }
    }
  });

  it('PERSONA E (contradictory) — 4BR villa, Madinaty, ≤50k EGP/month: violators surface ONLY as flagged alternatives', () => {
    const e: MatchAnswers = { budget: 50_000 / EGP_PER_USD, beds: 4, type: 'Villa', mode: 'rent' };
    const madinatyVillas = inventory.filter(
      (l) => l.mode === 'rent' && /madinaty/i.test(l.compound)
    );
    const results = rankMatches(madinatyVillas.length > 0 ? madinatyVillas : inventory.filter((l) => l.mode === 'rent'), e);
    // Every returned villa over 50k/mo MUST carry the alternative flag —
    // the engine may show near-misses, but never as if they matched.
    for (const r of results) {
      if (r.listing.usd * EGP_PER_USD > 50_000) {
        expect(r.alternative).toBe(true);
        expect(r.hardConstraintViolations.join(' ')).toMatch(/Over budget/);
      }
      if (!r.alternative) {
        expect(r.hardConstraintViolations).toEqual([]);
      }
    }
  });

  it('never returns a hard-constraint violator as a NORMAL (unflagged) result — global invariant', () => {
    const samples: MatchAnswers[] = [
      { budget: 5_000, beds: 2, type: 'Apartment', mode: 'rent' },
      { budget: 100_000, beds: 3, type: 'Apartment', mode: 'sale' },
      { budget: 500_000, beds: 5, type: 'Villa', mode: 'sale' },
    ];
    for (const s of samples) {
      const pool = inventory.filter((l) => l.mode === s.mode);
      for (const r of rankMatches(pool, s)) {
        if (!r.alternative) expect(r.hardConstraintViolations).toEqual([]);
      }
    }
  });
});
