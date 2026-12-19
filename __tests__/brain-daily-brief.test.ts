/**
 * The daily brief's honesty contract, as tests.
 *
 * The brief is allowed to be incomplete. It is not allowed to print a number it
 * cannot source, and it is not allowed to print a number where the data is
 * missing. These tests pin exactly that, plus the snapshot store that makes
 * "what changed since yesterday" possible.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createReader, NEEDS_KEY } from '../ops/brain/lib/sources.mjs';
import { buildAreaIndex, PRIORITY_ZONE_NAMES, UNRESOLVED } from '../ops/brain/lib/areas.mjs';
import {
  diffSnapshots,
  readPreviousSnapshot,
  snapshotPath,
  writeSnapshot,
} from '../ops/brain/lib/snapshot.mjs';
import { SECTIONS } from '../ops/brain/sections/index.mjs';
import adverts, { INSTRUMENTATION } from '../ops/brain/sections/adverts.mjs';
import { createSupabaseStub, briefFixtures } from './helpers/brain-supabase-stub.mjs';
import { renderBrief } from '../ops/brain/daily-brief.mjs';

const COMPOUNDS = [
  { name: 'Hyde Park', zone: '5th Settlement' },
  { name: 'Mivida', zone: '5th Settlement' },
  { name: 'Villette', zone: '5th Settlement' },
  { name: 'New Cairo', zone: 'New Cairo' },
  { name: 'Taj City', zone: 'New Cairo' },
  { name: 'Al Rehab', zone: 'Rehab' },
];

describe('read-only source layer', () => {
  it('refuses to read a table without a service key instead of returning zero', async () => {
    // A fetch that would explode if it were ever called: the keyless reader must
    // not even try the network.
    const reader = createReader(
      { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
      { fetchImpl: () => { throw new Error('network should not be touched'); } },
    );
    expect(reader.mode).toBe('public');

    const counted = await reader.count('leads', { filter: 'status=eq.new' });
    expect(counted.ok).toBe(false);
    expect(counted.error).toBe(NEEDS_KEY);

    const rows = await reader.rows('owner_outreach_log', { select: 'phone' });
    expect(rows.ok).toBe(false);
    expect(rows.error).toBe(NEEDS_KEY);
    // The distinction that matters: a failure is never a count of 0.
    expect(counted).not.toHaveProperty('count');
  });

  it('uses the supabase mode only when both url and key are present', () => {
    expect(createReader({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '' }).mode).toBe('public');
    expect(createReader({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' }).mode).toBe('supabase');
  });
});

describe('area resolution', () => {
  const index = buildAreaIndex(COMPOUNDS);

  it('resolves a compound straight from the compounds table', () => {
    expect(index.resolve('Hyde Park')).toMatchObject({ compound: 'Hyde Park', zone: '5th Settlement' });
  });

  it('resolves listing free text through the repo gazetteer, not a second list', () => {
    expect(index.resolve('new-cairo')).toMatchObject({ zone: 'New Cairo' });
    expect(index.resolve('Villette Sodic')).toMatchObject({ compound: 'Villette' });
    // A name that is also an area name is read as the area: the table files the
    // compound "New Cairo" under zone "5th Settlement", so trusting the compound
    // would put the whole city-wide bucket in Fifth Settlement.
    expect(index.resolve('New Cairo (General)')).toMatchObject({ zone: 'New Cairo', compound: null });
  });

  it('treats a value that names an area as the area', () => {
    expect(index.resolve('5th Settlement')).toMatchObject({ zone: '5th Settlement', compound: null });
    expect(index.resolve('New Cairo')).toMatchObject({ zone: 'New Cairo', compound: null });
  });

  it('leaves an unknown value unresolved instead of folding it into a neighbour', () => {
    const placed = index.resolve('3 beds');
    expect(placed.zone).toBeNull();
    expect(placed.how).toBe(UNRESOLVED);
  });

  it('orders the owner\'s two areas first', () => {
    const zones = index.orderedZones();
    expect(zones.slice(0, 2)).toEqual(PRIORITY_ZONE_NAMES);
    expect(zones).toContain('Rehab');
  });
});

describe('snapshot store (yesterday\'s numbers)', () => {
  const dir = path.join(os.tmpdir(), `brain-snapshot-${process.pid}`);

  it('writes, reads back, and diffs only metrics present in both runs', async () => {
    await fs.rm(dir, { recursive: true, force: true });

    await writeSnapshot(dir, {
      version: 1,
      date: '2026-12-18',
      generated_at: '2026-12-18T05:00:00.000Z',
      source_mode: 'public',
      metrics: { 'inventory.sellable_units': 4000, 'owner.sends_24h': 10 },
    });
    await writeSnapshot(dir, {
      version: 1,
      date: '2026-12-19',
      generated_at: '2026-12-19T05:00:00.000Z',
      source_mode: 'public',
      metrics: { 'inventory.sellable_units': 4270, 'demand.leads_in_24h': 7 },
    });

    const previous = await readPreviousSnapshot(dir, '2026-12-19');
    expect(previous?.date).toBe('2026-12-18');

    const today = JSON.parse(await fs.readFile(snapshotPath(dir, '2026-12-19'), 'utf8'));
    const deltas = diffSnapshots(previous, today);

    // 4,000 → 4,270 is comparable; the lead count has no baseline, so it has no
    // delta rather than a made-up "+7 vs nothing".
    expect(deltas).toEqual([
      { key: 'inventory.sellable_units', before: 4000, after: 4270, delta: 270 },
    ]);
  });

  it('reports no previous snapshot on a first run', async () => {
    const empty = path.join(os.tmpdir(), `brain-snapshot-empty-${process.pid}`);
    await fs.rm(empty, { recursive: true, force: true });
    expect(await readPreviousSnapshot(empty, '2026-12-19')).toBeNull();
    expect(diffSnapshots(null, { metrics: { a: 1 } })).toEqual([]);
  });
});

describe('the sections keep the contract', () => {
  const keyless = createReader(
    { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
    { fetchImpl: () => { throw new Error('network should not be touched'); } },
  );
  const areas = buildAreaIndex(COMPOUNDS);
  const ctx = { reader: keyless, areas, now: new Date('2026-12-19T05:00:00Z'), date: '2026-12-19', tz: 'Africa/Cairo' };

  it('registers every section with an id, a title and the tables it needs', () => {
    for (const section of SECTIONS) {
      expect(section.id).toBeTruthy();
      expect(section.title).toBeTruthy();
      expect(Array.isArray(section.needs)).toBe(true);
    }
  });

  it('never emits a metric without a value and a printed source', async () => {
    for (const section of SECTIONS) {
      const result = await section.run(ctx);
      for (const metric of result.metrics || []) {
        expect(metric.key, `${section.id} metric key`).toBeTruthy();
        expect(typeof metric.value, `${section.id} ${metric.key} value`).toBe('number');
        expect(metric.prov, `${section.id} ${metric.key} provenance`).toBeTruthy();
        expect(String(metric.prov).length).toBeGreaterThan(8);
      }
    }
  });

  it('says why it cannot compute a section instead of printing a zero', async () => {
    for (const section of SECTIONS) {
      const result = await section.run(ctx);
      if (result.status === 'unavailable') {
        expect(result.metrics).toHaveLength(0);
        expect((result.notes || []).join(' ')).toMatch(/NOT COMPUTED/);
      }
    }
  });

  it('leaves the advert section empty and names the instrumentation it needs', async () => {
    const result = await adverts.run(ctx);
    expect(result.metrics).toEqual([]);
    expect(result.notes.join(' ')).toMatch(/nothing in the system records advert performance/i);
    expect(INSTRUMENTATION.length).toBeGreaterThanOrEqual(4);
    expect(INSTRUMENTATION.join(' ')).toMatch(/ad_metrics_daily/);
    expect(INSTRUMENTATION.join(' ')).toMatch(/ad_campaign_id/);
  });
});

describe('supabase mode against a stubbed PostgREST', () => {
  /**
   * The production path, exercised end to end. Fixture rows (see
   * helpers/brain-supabase-stub.mjs) are shaped so every metric is a distinct
   * number: if the queries or the arithmetic drift, these numbers stop matching.
   */
  const stub = createSupabaseStub(briefFixtures());
  const reader = createReader(
    { SUPABASE_URL: 'https://stub.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key' },
    { fetchImpl: stub.fetchImpl },
  );
  const ctx = {
    reader,
    areas: buildAreaIndex(briefFixtures().compounds),
    now: new Date(),
    date: '2026-12-19',
    tz: 'Africa/Cairo',
  };

  const metricMap = async (id: string) => {
    const section = SECTIONS.find((s) => s.id === id)!;
    const result = await section.run(ctx);
    return {
      result,
      get: (key: string) => (result.metrics || []).find((m) => m.key === key)?.value,
    };
  };

  it('reads the canonical tables rather than the public feed', () => {
    expect(reader.mode).toBe('supabase');
  });

  it('counts real sends only, ignoring dry runs', async () => {
    const { result, get } = await metricMap('owner-outreach');
    expect(result.status).toBe('ok');
    expect(get('owner.sends_24h')).toBe(12); // 15 rows, 3 of them dry_run
    expect(get('owner.contacted_total')).toBe(40);
    expect(get('owner.contacted_7d')).toBe(12);
  });

  it('counts an owner as having replied only when we had contacted that number', async () => {
    const { get } = await metricMap('owner-outreach');
    expect(get('owner.replied_7d')).toBe(2); // the third inbound sender was never contacted
    expect(get('owner.reply_rate_7d')).toBe(16.7);
    expect(get('owner.units_in_24h')).toBe(2);
    expect(get('owner.units_published_7d')).toBe(1);
    expect(get('owner.units_awaiting_7d')).toBe(2);
  });

  it('keeps the three intake tables separate and reads status, not guesswork', async () => {
    const { result, get } = await metricMap('client-demand');
    expect(result.status).toBe('ok');
    expect(get('demand.leads_in_24h')).toBe(7);
    expect(get('demand.leads_answered_24h')).toBe(2);
    expect(get('demand.leads_waiting_24h')).toBe(5);
    expect(get('demand.leads_backlog')).toBe(8);
    expect(get('demand.client_requests_24h')).toBe(2);
    expect(get('demand.client_requests_waiting_24h')).toBe(1);
    expect(get('demand.client_requests_backlog')).toBe(2);
    expect(get('demand.inquiries_24h')).toBe(1);
  });

  it('excludes unsellable rows from supply and keeps unresolved compounds separate', async () => {
    const { result, get } = await metricMap('inventory');
    expect(result.status).toBe('ok');
    expect(get('inventory.sellable_units')).toBe(8); // 9 archived rows are not supply
    expect(get('inventory.unresolved_units')).toBe(1);
    expect(get('inventory.demand_30d')).toBe(13);
  });

  it('ranks the shortage by gap, biggest first', async () => {
    const { result } = await metricMap('inventory');
    const shortage = (result.tables || []).find((t) => /Shortage/.test(t.title))!;
    expect(shortage.rows.map((r: any) => [r.zone, r.gap])).toEqual([
      ['New Cairo', 3],
      ['5th Settlement', 2],
      ['Rehab', 1],
    ]);
  });

  it('prints the owner\'s two areas first in the supply table', async () => {
    const { result } = await metricMap('inventory');
    const supply = (result.tables || []).find((t) => /Supply by area/.test(t.title))!;
    expect(supply.rows.slice(0, 2).map((r: any) => r.zone)).toEqual(['5th Settlement', 'New Cairo']);
  });
});

describe('rendering', () => {
  const base = {
    date: '2026-12-19',
    generatedAt: new Date('2026-12-19T05:00:00Z'),
    reader: { mode: 'public' },
    previous: null,
    deltas: [],
    areas: { ok: true, compoundCount: 6, orderedZones: () => ['5th Settlement', 'New Cairo'] },
  };

  it('prints no number for a section that could not be computed', async () => {
    const text = renderBrief({
      ...base,
      sections: [
        {
          id: 'x',
          title: 'Broken section',
          status: 'unavailable',
          // A null value is what a caller passes when it has nothing to print.
          metrics: [{ key: 'a.b', label: 'Something', value: null, prov: 'never read' }],
          tables: [],
          notes: ['NOT COMPUTED — the table was not read.'],
        },
      ],
    });
    expect(text).toContain('NOT COMPUTED');
    expect(text).not.toContain('Something:');
  });

  it('prints a computed zero, because that is a real answer', async () => {
    const text = renderBrief({
      ...base,
      sections: [
        {
          id: 'y',
          title: 'Real zero',
          status: 'ok',
          metrics: [{ key: 'a.c', label: 'Nobody replied', value: 0, prov: 'owner_inbound_events count, 7d' }],
          tables: [],
          notes: [],
        },
      ],
    });
    expect(text).toContain('Nobody replied: 0');
    expect(text).toContain('[owner_inbound_events count, 7d]');
  });
});
