import { describe, expect, it } from 'vitest';
import { bucketsFor } from '../dedupe';
import {
  BROKER_TOP_N,
  canOverride,
  mergeByTier,
  normalizeUnit,
  pricePerSqm,
  resolveDuplicate,
  runIngestion,
  scoreBrokerCandidate,
  selectTopBrokerUnits,
  sortNewestFirst,
  tierRankOf,
  type ExistingRow,
  type IngestionReport,
  type PipelineDeps,
  type PipelineUnit,
  type StorePort,
} from '../index';

const owner = {
  compound: 'Hyde Park',
  propertyType: 'villa',
  bedrooms: 5,
  bathrooms: 6,
  areaSqm: 450,
  price: 35_000_000,
  ownerName: 'Ahmed Owner',
  ownerPhone: '01001234567',
  title: 'Standalone villa in Hyde Park',
  images: ['https://cdn.example.com/a.jpg'],
  publishedAt: '2026-12-10T08:00:00.000Z',
};

const pfCopy = {
  ...owner,
  ownerName: null,
  ownerPhone: null,
  externalId: 'pf-100291',
  publishedAt: '2026-12-08T08:00:00.000Z',
};

const brokerCopy = {
  ...owner,
  ownerPhone: null,
  brokerPhone: '01001234567',
  externalId: 'brk-1',
};

function makeStore(initial: ExistingRow[] = []): StorePort & {
  inserted: Array<{ unit: PipelineUnit; tier: string }>;
  updated: Array<{ id: string; patch: Record<string, unknown> }>;
  runs: IngestionReport[];
} {
  const state = {
    inserted: [] as Array<{ unit: PipelineUnit; tier: string }>,
    updated: [] as Array<{ id: string; patch: Record<string, unknown> }>,
    runs: [] as IngestionReport[],
  };
  let counter = 0;
  const store: StorePort = {
    async loadExisting() {
      return initial;
    },
    async insert(unit, tier) {
      counter += 1;
      const id = `new-${counter}`;
      state.inserted.push({ unit, tier });
      const row: ExistingRow = {
        id,
        sourceTier: tier as ExistingRow['sourceTier'],
        compound: unit.compound ?? null,
        propertyType: unit.propertyType ?? unit.unitType ?? null,
        bedrooms: unit.bedrooms ?? null,
        areaSqm: unit.areaSqm ?? null,
        price: unit.price ?? null,
        ownerPhone: unit.ownerPhone ?? unit.brokerPhone ?? null,
      };
      initial.push(row);
      return id;
    },
    async update(id, patch) {
      state.updated.push({ id, patch });
    },
    async startRun() {
      return 'run-1';
    },
    async finishRun(_id, report) {
      state.runs.push(report);
    },
  };
  return Object.assign(store, state);
}

function deps(overrides: Partial<PipelineDeps> = {}): PipelineDeps {
  const store = overrides.store ?? makeStore();
  return {
    owners: { name: 'owners', fetch: async () => [owner] },
    propertyFinder: { name: 'pf', fetch: async () => [pfCopy] },
    brokers: { name: 'brokers', fetch: async () => [brokerCopy] },
    store,
    mode: 'dry_run',
    ...overrides,
    // keep the same store instance even when only sources are overridden
    ...(overrides.store ? {} : { store }),
  };
}

describe('tier precedence', () => {
  it('ranks owner above property_finder above broker_top_50', () => {
    expect(tierRankOf('owner')).toBe(1);
    expect(tierRankOf('property_finder')).toBe(2);
    expect(tierRankOf('broker_top_50')).toBe(3);
    expect(tierRankOf('legacy')).toBe(4);
  });

  it('lets a higher tier override, never a lower one', () => {
    expect(canOverride('owner', 'property_finder')).toBe(true);
    expect(canOverride('owner', 'broker_top_50')).toBe(true);
    expect(canOverride('property_finder', 'owner')).toBe(false);
    expect(canOverride('broker_top_50', 'property_finder')).toBe(false);
    expect(canOverride('owner', 'owner')).toBe(false);
  });

  it('throws on an unknown tier instead of ranking it silently', () => {
    expect(() => tierRankOf('brokers' as never)).toThrow(/Unknown source_tier/);
  });
});

describe('mergeByTier', () => {
  it('takes fields from the higher tier and fills gaps from the lower one', () => {
    const merged = mergeByTier(
      { sourceTier: 'owner', title: 'Owner title', images: [], price: 1 },
      { sourceTier: 'property_finder', title: 'PF title', images: ['a.jpg'], price: 2 },
    );
    expect(merged.tier).toBe('owner');
    expect(merged.overridden).toBe(true);
    expect(merged.merged.title).toBe('Owner title');
    expect(merged.merged.price).toBe(1);
    // the owner sent no photos, so the PF photos survive
    expect(merged.merged.images).toEqual(['a.jpg']);
  });

  it('does not let an empty high-tier field erase real data', () => {
    const merged = mergeByTier(
      { sourceTier: 'owner', price: 0 },
      { sourceTier: 'broker_top_50', price: 5_000_000 },
    );
    expect(merged.merged.price).toBe(5_000_000);
  });
});

describe('broker scoring', () => {
  const benchmarks = { 'hyde park': 70_000 };

  it('scores a unit priced below its compound benchmark highest', () => {
    const cheap = scoreBrokerCandidate(
      {
        compound: 'Hyde Park',
        propertyType: 'villa',
        bedrooms: 5,
        areaSqm: 450,
        price: 27_000_000, // 60k / m² vs 70k benchmark
        ownerPhone: '01001234567',
        images: ['a', 'b', 'c'],
        floorNumber: 2,
        finishingType: 'fully finished',
      },
      benchmarks,
    );
    expect(cheap.disqualified).toBeNull();
    expect(cheap.valueScore).toBe(100);
    expect(cheap.score).toBeGreaterThan(80);
    expect(cheap.benchmarkDeltaPct).toBeLessThan(0);
  });

  it('ranks down a unit priced far above the benchmark', () => {
    const expensive = scoreBrokerCandidate(
      {
        compound: 'Hyde Park',
        propertyType: 'villa',
        bedrooms: 5,
        areaSqm: 450,
        price: 45_000_000, // 100k / m²
        ownerPhone: '01001234567',
        images: ['a', 'b', 'c'],
        floorNumber: 2,
        finishingType: 'fully finished',
      },
      benchmarks,
    );
    expect(expensive.valueScore).toBeLessThan(50);
    expect(expensive.score).toBeLessThan(
      scoreBrokerCandidate(
        {
          compound: 'Hyde Park',
          propertyType: 'villa',
          bedrooms: 5,
          areaSqm: 450,
          price: 27_000_000,
          ownerPhone: '01001234567',
          images: ['a', 'b', 'c'],
          floorNumber: 2,
          finishingType: 'fully finished',
        },
        benchmarks,
      ).score,
    );
  });

  it('uses a neutral value score when the compound has no benchmark', () => {
    const scored = scoreBrokerCandidate(
      { compound: 'Unknown Compound', areaSqm: 100, price: 5_000_000 },
      benchmarks,
    );
    expect(scored.valueScore).toBe(50);
    expect(scored.benchmarkPricePerSqm).toBeNull();
  });

  it('disqualifies a unit with no price or no area instead of inventing a score', () => {
    const scored = scoreBrokerCandidate(
      { compound: 'Hyde Park', areaSqm: 450, price: 0 },
      benchmarks,
    );
    expect(scored.disqualified).toBe('price');
    expect(scored.score).toBe(0);
  });

  it('scores completeness — photos, floor, finishing and phone all count', () => {
    const full = scoreBrokerCandidate(
      {
        compound: 'Hyde Park',
        areaSqm: 450,
        price: 30_000_000,
        bedrooms: 5,
        ownerPhone: '01001234567',
        images: ['a', 'b', 'c'],
        floorNumber: 1,
        finishingType: 'core and shell',
      },
      benchmarks,
    );
    const bare = scoreBrokerCandidate(
      { compound: 'Hyde Park', areaSqm: 450, price: 30_000_000, bedrooms: 5 },
      benchmarks,
    );
    expect(full.completenessScore).toBeGreaterThan(bare.completenessScore);
    expect(full.missing).toHaveLength(0);
    expect(bare.missing).toEqual(expect.arrayContaining(['phone', 'photos', 'floor', 'finishing']));
  });

  it('keeps only the top 50 and reports the rest as rejected by the cap', () => {
    const pool = Array.from({ length: 70 }, (_, i) => ({
      compound: 'Hyde Park',
      propertyType: 'villa',
      bedrooms: 5,
      areaSqm: 400 + i,
      price: 20_000_000 + i * 1_000_000,
      ownerPhone: `01001234${String(i).padStart(2, '0')}`,
      images: ['a', 'b', 'c'],
      floorNumber: 1,
      finishingType: 'finished',
    }));
    const { selected, rejected } = selectTopBrokerUnits(pool, benchmarks, BROKER_TOP_N);
    expect(selected).toHaveLength(50);
    expect(rejected).toHaveLength(20);
    expect(selected[0].rank).toBe(1);
    // cheapest per m² wins a score tie, and ranks ascend
    expect(selected[0].score.score).toBeGreaterThanOrEqual(selected[49].score.score);
  });

  it('is deterministic — the same pool yields the same selection', () => {
    const pool = Array.from({ length: 60 }, (_, i) => ({
      compound: 'Mivida',
      propertyType: 'apartment',
      bedrooms: 3,
      areaSqm: 150 + i,
      price: 5_000_000 + i * 100_000,
      ownerPhone: `01001234${String(i).padStart(2, '0')}`,
      images: ['a'],
    }));
    const a = selectTopBrokerUnits(pool, {}, 10).selected.map((r) => r.candidate.ownerPhone);
    const b = selectTopBrokerUnits(pool, {}, 10).selected.map((r) => r.candidate.ownerPhone);
    expect(a).toEqual(b);
  });
});

describe('sortNewestFirst / pricePerSqm', () => {
  it('orders by publish date, newest first, with undated rows last', () => {
    const sorted = sortNewestFirst([
      { publishedAt: '2026-12-01T00:00:00.000Z' },
      { publishedAt: '2026-12-11T00:00:00.000Z' },
      { publishedAt: null },
    ] as PipelineUnit[]);
    expect(sorted[0].publishedAt).toBe('2026-12-11T00:00:00.000Z');
    expect(sorted[2].publishedAt).toBeNull();
  });

  it('computes price per m² and guards division by zero', () => {
    expect(pricePerSqm({ price: 8_000_000, areaSqm: 200 } as PipelineUnit)).toBe(40_000);
    expect(pricePerSqm({ price: 8_000_000, areaSqm: 0 } as PipelineUnit)).toBe(0);
  });
});

describe('runIngestion', () => {
  it('inserts the owner unit first and skips the PF/broker copies of the same unit', async () => {
    const store = makeStore();
    const report = await runIngestion({ ...deps({ store }), mode: 'dry_run' });

    expect(report.tiers.owner.fetched).toBe(1);
    expect(report.tiers.owner.written).toBe(1);
    expect(report.tiers.property_finder.skippedLowerTier).toBe(1);
    expect(report.tiers.property_finder.written).toBe(0);
    expect(report.tiers.broker.skippedLowerTier).toBe(1);
    expect(report.totals.written).toBe(1);
    expect(report.overrides).toHaveLength(0);
  });

  it('lets an owner submission override an existing lower-tier row', async () => {
    const existing: ExistingRow[] = [
      {
        id: 'existing-pf',
        sourceTier: 'property_finder',
        compound: 'Hyde Park',
        propertyType: 'villa',
        bedrooms: 5,
        areaSqm: 450,
        price: 35_000_000,
        ownerPhone: null,
      },
    ];
    const store = makeStore(existing);
    const report = await runIngestion({ ...deps({ store }), mode: 'dry_run' });

    expect(report.tiers.owner.merged).toBe(1);
    expect(report.overrides).toEqual([
      { id: 'existing-pf', from: 'property_finder', compound: 'Hyde Park' },
    ]);
  });

  it('writes the override patch in live mode, including the tier re-tag', async () => {
    const existing: ExistingRow[] = [
      {
        id: 'existing-broker',
        sourceTier: 'broker_top_50',
        compound: 'Hyde Park',
        propertyType: 'villa',
        bedrooms: 5,
        areaSqm: 450,
        price: 35_000_000,
        ownerPhone: '01001234567',
      },
    ];
    const store = makeStore(existing);
    await runIngestion({ ...deps({ store }), mode: 'live' });

    expect(store.updated).toHaveLength(1);
    const patch = store.updated[0].patch;
    expect(patch.source_tier).toBe('owner');
    expect(patch.source_tier_rank).toBe(1);
    expect(patch.owner_name).toBe('Ahmed Owner');
    expect(patch.tier_overridden_at).toBeTruthy();
  });

  it('never writes during a dry run', async () => {
    const store = makeStore();
    await runIngestion({ ...deps({ store }), mode: 'dry_run' });
    expect(store.inserted).toHaveLength(0);
    expect(store.updated).toHaveLength(0);
    expect(store.runs).toHaveLength(0);
  });

  it('records the run ledger in live mode', async () => {
    const store = makeStore();
    await runIngestion({ ...deps({ store }), mode: 'live', trigger: 'cron' });
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0].mode).toBe('live');
    expect(store.runs[0].tiers.owner.fetched).toBe(1);
  });

  it('keeps going when one tier fails to fetch', async () => {
    const store = makeStore();
    const report = await runIngestion({
      ...deps({ store }),
      owners: {
        name: 'owners',
        fetch: async () => {
          throw new Error('supabase unreachable');
        },
      },
    });
    expect(report.tiers.owner.errors).toBe(1);
    expect(report.warnings.join(' ')).toMatch(/supabase unreachable/);
    expect(report.tiers.property_finder.fetched).toBe(1);
  });

  it('counts the rows a self-capping source considered, not only the survivors', async () => {
    // The broker source reads the whole pool and hands over the survivors, so
    // its `fetch()` length is not the tier's fetch. Without the source's own
    // counts the ledger would record a pool of 60 rows and a cap that rejected
    // almost nothing, which reads as "the pool is tiny" rather than "50 of
    // 1,476 made it".
    const store = makeStore();
    const report = await runIngestion({
      ...deps({ store }),
      brokers: {
        name: 'brokers',
        fetch: async () => [brokerCopy],
        lastStats: () => ({ considered: 1476, selected: 60, pages: 3 }),
      },
    });

    expect(report.tiers.broker.fetched).toBe(1476);
    // 1,476 considered minus the one row the pipeline kept.
    expect(report.tiers.broker.rejectedByCap).toBe(1475);
  });

  it('leaves the broker counts alone when the source reports nothing', async () => {
    const store = makeStore();
    const report = await runIngestion({ ...deps({ store }), mode: 'dry_run' });

    expect(report.tiers.broker.fetched).toBe(1);
    expect(report.tiers.broker.rejectedByCap).toBe(0);
  });

  it('skips a row that cannot be fingerprinted instead of guessing', async () => {
    const store = makeStore();
    const report = await runIngestion({
      ...deps({ store }),
      owners: {
        name: 'owners',
        fetch: async () => [{ ...owner, areaSqm: null, price: null }],
      },
    });
    expect(report.skipped[0].reason).toBe('missing_compound_area_or_price');
    expect(report.tiers.owner.written).toBe(0);
  });
});

describe('batched writes', () => {
  it('writes a tier\'s new rows in one call instead of one per row', async () => {
    const inserts: string[][] = [];
    const store = makeStore();
    const batched = {
      ...store,
      insertMany: async (units: unknown[]) => {
        inserts.push(units.map((u) => (u as { externalId?: string }).externalId ?? 'x'));
        return units.map((_, i) => `id-${i}`);
      },
    };
    const owners = [
      { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 200, price: 9_000_000, ownerPhone: '01000000001' },
      { ...owner, externalId: 'own-2', compound: 'Madinaty', areaSqm: 150, price: 4_000_000, ownerPhone: '01000000002' },
      { ...owner, externalId: 'own-3', compound: 'Rehab', areaSqm: 180, price: 5_000_000, ownerPhone: '01000000003' },
    ];

    const report = await runIngestion({
      ...deps({ store: batched as never }),
      mode: 'live',
      owners: { name: 'owners', fetch: async () => owners },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toEqual(['own-1', 'own-2', 'own-3']);
    expect(report.tiers.owner.written).toBe(3);
    expect(report.tiers.owner.errors).toBe(0);
  });

  it('still merges two units for the same property in one tier', async () => {
    const updates: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const store = makeStore();
    const batched = {
      ...store,
      insertMany: async () => ['real-1'],
      update: async (id: string, patch: Record<string, unknown>) => {
        updates.push({ id, patch });
      },
    };
    const owners = [
      { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 200, price: 9_000_000, ownerPhone: '01000000009' },
      { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 200, price: 9_000_000, ownerPhone: '01000000009', title: 'corrected' },
    ];

    const report = await runIngestion({
      ...deps({ store: batched as never }),
      mode: 'live',
      owners: { name: 'owners', fetch: async () => owners },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    // One row written, the second merged into it, and the merge applied to the
    // REAL id rather than the provisional one the index held during the flush.
    expect(report.tiers.owner.written).toBe(1);
    expect(report.tiers.owner.merged).toBe(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('real-1');
  });

  it('partitions a rejected batch: the bad row is refused and named, the rest are written', async () => {
    // Production, 2026-12-22 17:05Z: a 69-row batch that Postgres refused took
    // 47 of the invocation's 77 subrequests in the writes phase, because the
    // retry was one call per row, and the run then died at finishRun with no
    // ledger row. The retry halves instead, so a bad row costs O(log n) calls
    // and every other row is still written in batches.
    const calls: number[] = [];
    const store = makeStore();
    const partlyBad = {
      ...store,
      insertMany: async (units: Array<{ externalId?: string }>) => {
        calls.push(units.length);
        if (units.some((u) => u.externalId === 'bad')) {
          throw new Error('new row for relation "listings" violates check constraint "ck_price"');
        }
        return units.map((u) => `id-${u.externalId}`);
      },
    };

    const report = await runIngestion({
      ...deps({ store: partlyBad as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          { ...owner, externalId: 'a', ownerPhone: '01000000011' },
          { ...owner, externalId: 'bad', compound: 'Rehab', ownerPhone: '01000000012' },
          { ...owner, externalId: 'c', compound: 'Madinaty', ownerPhone: '01000000013' },
          { ...owner, externalId: 'd', compound: 'Rehab', areaSqm: 190, ownerPhone: '01000000014' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    // Three good rows written, one refused and named with the database's reason.
    expect(report.tiers.owner.written).toBe(3);
    expect(report.tiers.owner.errors).toBe(1);
    expect(report.warnings.join(' ')).toMatch(/partitioning/);
    expect(report.warnings.join(' ')).toMatch(/insert failed for bad — .*ck_price/);
    // Bounded: four rows cannot cost four calls plus a batch. One batch, then
    // halves - well under the per-row shape this replaced.
    // Bounded, and bounded logarithmically: one batch, then the halves, then the
    // quarters until the bad row is alone. Seven calls for four rows is the
    // shape, not a regression - the win is at production size, where 69 rows with
    // 23 bad ones cost at most the 12-call cap instead of 69.
    expect(calls.length).toBeLessThanOrEqual(7);
  });

  it('counts the rows that still fail when the per-row retry fails too', async () => {
    const store = makeStore();
    const failing = {
      ...store,
      insert: async () => {
        throw new Error('insert failed: duplicate key');
      },
      insertMany: async () => {
        throw new Error('duplicate key value violates unique constraint');
      },
    };

    const report = await runIngestion({
      ...deps({ store: failing as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          { ...owner, externalId: 'a', ownerPhone: '01000000011' },
          { ...owner, externalId: 'b', compound: 'Rehab', ownerPhone: '01000000012' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    expect(report.tiers.owner.errors).toBe(2);
    expect(report.tiers.owner.written).toBe(0);
    expect(report.warnings.join(' ')).toMatch(/insert failed for a/);
  });
});

describe('batched updates', () => {
  it('applies a tier\'s patches in one call instead of one per row', async () => {
    const batchedPatches: Array<Array<{ id: string }>> = [];
    let singleUpdates = 0;
    const store = makeStore();
    const batched = {
      ...store,
      // Both units already exist in the index, so both merge instead of insert.
      loadExisting: async () => [
        { id: 'row-1', sourceTier: 'owner' as const, compound: 'Hyde Park', propertyType: 'villa', bedrooms: 5, areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
        { id: 'row-2', sourceTier: 'owner' as const, compound: 'Madinaty', propertyType: 'villa', bedrooms: 4, areaSqm: 300, price: 12_000_000, ownerPhone: '01001234568' },
      ],
      update: async () => {
        singleUpdates += 1;
      },
      updateMany: async (patches: Array<{ id: string }>) => {
        batchedPatches.push(patches);
        return patches.length;
      },
    };

    const report = await runIngestion({
      ...deps({ store: batched as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 451, price: 35_000_000, ownerPhone: '01001234567' },
          { ...owner, externalId: 'own-2', compound: 'Hyde Park', areaSqm: 452, price: 35_000_000, ownerPhone: '01001234567' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    // areaSqm sits inside the 3% match tolerance (both still resolve to row-1)
    // but differs from the stored 450, so the sameIdentity skip does not treat
    // them as unchanged and both reach the batch write this test exercises.
    expect(report.tiers.owner.merged).toBe(2);
    expect(singleUpdates).toBe(0);
    expect(batchedPatches).toHaveLength(1);
    // Both units resolve to row-1, so the batch carries ONE patch for it: the
    // second write would have made the database report fewer affected rows than
    // patches sent, and that reads as a failed batch - which sent every patch
    // back through the row-by-row fallback on 2026-12-21 (28 write subrequests
    // for 44 rows, then a dead invocation at finishRun).
    expect(batchedPatches[0]).toHaveLength(1);
    expect(batchedPatches[0][0]).toMatchObject({ id: 'row-1' });
  });

  it('skips a re-read whose comparable fields are all identical (the looks-comparison feature)', async () => {
    const batchedPatches: Array<Array<{ id: string }>> = [];
    const store = makeStore();
    const unchanged = {
      ...store,
      loadExisting: async () => [
        { id: 'row-1', sourceTier: 'owner' as const, compound: 'Hyde Park', propertyType: 'villa', bedrooms: 5, areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
      ],
      update: async () => {},
      updateMany: async (patches: Array<{ id: string }>) => {
        batchedPatches.push(patches);
        return patches.length;
      },
    };

    const report = await runIngestion({
      ...deps({ store: unchanged as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          // Identical to the stored row on every comparable field: the re-read
          // carries nothing new, so nothing is written (skippedDuplicate).
          { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    expect(report.tiers.owner.merged).toBe(0);
    expect(report.tiers.owner.skippedDuplicate).toBe(1);
    expect(batchedPatches).toHaveLength(0);
  });

  it('merges the patches for one row into the single write it sends', async () => {
    const batchedPatches: Array<Array<{ id: string; patch: Record<string, unknown> }>> = [];
    const store = makeStore();
    const batched = {
      ...store,
      loadExisting: async () => [
        { id: 'row-1', sourceTier: 'owner' as const, compound: 'Hyde Park', propertyType: 'villa', bedrooms: 5, areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
      ],
      update: async () => {},
      updateMany: async (patches: Array<{ id: string; patch: Record<string, unknown> }>) => {
        batchedPatches.push(patches);
        return patches.length;
      },
    };

    await runIngestion({
      ...deps({ store: batched as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
          { ...owner, externalId: 'own-2', compound: 'Hyde Park', areaSqm: 460, price: 36_000_000, ownerPhone: '01001234567' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    expect(batchedPatches).toHaveLength(1);
    expect(batchedPatches[0]).toHaveLength(1);
    // The later patch wins field by field, and the earlier one is not lost.
    expect(batchedPatches[0][0].patch).toMatchObject({ compound: 'Hyde Park', area_sqm: 460, price: 36_000_000 });
  });

  it('retries a failed patch batch row by row', async () => {
    let singleUpdates = 0;
    const store = makeStore();
    const failing = {
      ...store,
      loadExisting: async () => [
        { id: 'row-1', sourceTier: 'owner' as const, compound: 'Hyde Park', propertyType: 'villa', bedrooms: 5, areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
      ],
      update: async () => {
        singleUpdates += 1;
      },
      updateMany: async () => {
        throw new Error('function public.rpc_apply_listing_patches(jsonb) does not exist');
      },
    };

    const report = await runIngestion({
      ...deps({ store: failing as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 451, price: 35_000_000, ownerPhone: '01001234567' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    // areaSqm differs from the stored row, so the refresh is real and reaches
    // the batch write this test exercises.
    expect(singleUpdates).toBe(1);
    expect(report.warnings.join(' ')).toMatch(/batched update failed for 1 row\(s\), retrying row by row/);
  });
});

describe('dedupe by code', () => {
  it('merges a unit whose code already exists instead of inserting it again', async () => {
    const store = makeStore();
    let inserted = 0;
    const coded = {
      ...store,
      insert: async () => {
        inserted += 1;
        return 'new-id';
      },
      // The row exists with a DIFFERENT fingerprint - which is exactly the case
      // that used to become a duplicate-code insert failure.
      loadExisting: async () => [
        {
          id: 'row-1',
          code: 'own-1',
          sourceTier: 'broker_top_50' as const,
          compound: 'Hyde Park',
          propertyType: 'villa',
          bedrooms: 5,
          areaSqm: 450,
          price: 35_000_000,
          ownerPhone: '01009999999',
        },
      ],
      update: async () => {},
      updateMany: async (patches: unknown[]) => patches.length,
    };

    const report = await runIngestion({
      ...deps({ store: coded as never }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [
          { ...owner, externalId: 'own-1', compound: 'Madinaty', areaSqm: 120, price: 3_000_000, ownerPhone: '01001234567' },
        ],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    expect(inserted).toBe(0);
    expect(report.tiers.owner.merged).toBe(1);
    expect(report.tiers.owner.written).toBe(0);
  });

  it('still inserts a unit whose code is new', async () => {
    const store = makeStore();
    const report = await runIngestion({
      ...deps({ store }),
      mode: 'live',
      owners: {
        name: 'owners',
        fetch: async () => [{ ...owner, externalId: 'brand-new', ownerPhone: '01007777777' }],
      },
      propertyFinder: { name: 'pf', fetch: async () => [] },
      brokers: { name: 'brokers', fetch: async () => [] },
    });

    expect(report.tiers.owner.written).toBe(1);
    expect(report.tiers.owner.merged).toBe(0);
  });
});

describe('resolveDuplicate', () => {
  it('returns the highest-tier match when several rows match', () => {
    const rows: ExistingRow[] = [
      {
        id: 'broker-row',
        sourceTier: 'broker_top_50',
        compound: 'Hyde Park',
        propertyType: 'villa',
        bedrooms: 5,
        areaSqm: 450,
        price: 35_000_000,
        ownerPhone: '01001234567',
      },
      {
        id: 'owner-row',
        sourceTier: 'owner',
        compound: 'Hyde Park',
        propertyType: 'villa',
        bedrooms: 5,
        areaSqm: 450,
        price: 35_000_000,
        ownerPhone: '01001234567',
      },
    ];
    const realIndex = new Map<string, ExistingRow[]>();
    for (const row of rows) {
      for (const bucket of bucketsFor(row)) {
        realIndex.set(bucket, [...(realIndex.get(bucket) ?? []), row]);
      }
    }
    const match = resolveDuplicate(owner as PipelineUnit, realIndex);
    expect(match.row?.id).toBe('owner-row');
  });
});

describe('normalizeUnit', () => {
  it('parses every field from a raw source row without inventing values', () => {
    const unit = normalizeUnit({
      compound: 'Mivida',
      propertyType: 'apartment',
      bedrooms: '3',
      bathrooms: '2',
      areaSqm: '195 m²',
      price: '14,500,000',
      dealType: 'sale',
      images: ['a.jpg', '', 'b.jpg'],
    });
    expect(unit.bedrooms).toBe(3);
    expect(unit.bathrooms).toBe(2);
    expect(unit.areaSqm).toBe(195);
    expect(unit.price).toBe(14_500_000);
    expect(unit.dealType).toBe('sale');
    expect(unit.images).toEqual(['a.jpg', 'b.jpg']);
    expect(unit.ownerPhone).toBeNull();
  });
});

describe('R15 — a report that cannot be reconciled with its inputs is a failed run', () => {
  it('marks the run failed when the batch reports fewer applied rows than patches sent', async () => {
    // 2026-12-21: `updateMany` returned "0 of 42 applied", the pipeline ignored
    // the number, fell back to per-row updates against the same missing ids, and
    // the run finished `success` with HTTP 200 having written nothing. A short
    // count is not a hint; it is the failure.
    const store = makeStore();
    const shortStore = {
      ...store,
      loadExisting: async () => [
        { id: 'row-1', sourceTier: 'owner' as const, compound: 'Hyde Park', propertyType: 'villa', bedrooms: 5, areaSqm: 450, price: 35_000_000, ownerPhone: '01001234567' },
      ],
      updateMany: async () => 0,
      update: async (id: string) => {
        throw new Error(`update ${id} matched no row`);
      },
    };

    await expect(
      runIngestion({
        ...deps({ store: shortStore as never }),
        mode: 'live',
        owners: {
          name: 'owners',
          fetch: async () => [
            { ...owner, externalId: 'own-1', compound: 'Hyde Park', areaSqm: 451, price: 35_000_000, ownerPhone: '01001234567' },
          ],
        },
        propertyFinder: { name: 'pf', fetch: async () => [] },
        brokers: { name: 'brokers', fetch: async () => [] },
      }),
    ).resolves.toMatchObject({ failed: true });
  });
});
