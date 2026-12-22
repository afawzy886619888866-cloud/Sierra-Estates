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
import ledger from '../ops/brain/sections/ledger.mjs';
import { createSupabaseStub, briefFixtures } from './helpers/brain-supabase-stub.mjs';
import { renderBrief } from '../ops/brain/daily-brief.mjs';
import { renderShortBrief, DETAIL_LINK } from '../ops/brain/short-brief.mjs';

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
    // The timer lane reads `followups` too. It failing used to be invisible:
    // the section still said ok with the line silently missing.
    expect(get('demand.ownerless_timer_due')).toBe(3);
  });

  it('excludes unsellable rows from supply and keeps unresolved compounds separate', async () => {
    const { result, get } = await metricMap('inventory');
    expect(result.status).toBe('ok');
    expect(get('inventory.sellable_units')).toBe(8); // 9 archived rows are not supply
    expect(get('inventory.unresolved_units')).toBe(1);
    expect(get('inventory.demand_30d')).toBe(13);
  });

  it('says in words that 4,270 was the public feed and the figure above is the whole book', async () => {
    const { result } = await metricMap('inventory');
    const said = (result.notes || []).join(' ');
    expect(said).toMatch(/publish-gated public feed/);
    expect(said).toMatch(/4,270/);
    expect(said).toMatch(/whole book/i);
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

/**
 * The ledger: the owner asked for a report where every claim can be opened and
 * checked (2026-12-20). These tests pin the parts that make it checkable — one
 * row per contact and per unit, a record link on each row, four totals that are
 * counts of those rows, and the audit footer that names every read.
 */
describe('the ledger section', () => {
  const recent = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();

  const tables = {
    owner_outreach_log: [
      { id: 1, phone: '201012345678', dry_run: false, sent_at: recent(20), session_name: 'line-2', message_text: 'x'.repeat(480), listing_code: 'SE-WA-1' },
      { id: 2, phone: '201099999999', dry_run: false, sent_at: recent(3), session_name: 'line-3', message_text: 'y'.repeat(200), listing_code: 'SE-WA-2' },
      // A dry run is not a contact and must never reach the ledger.
      { id: 3, phone: '201000000000', dry_run: true, sent_at: recent(2), session_name: 'line-9', message_text: 'dry' },
    ],
    whatsapp_queue: [
      { id: 'q1', recipient_phone: '01098765432', recipient_name: 'Eslam Abood', direction: 'outbound', purpose: 'general-outreach', status: 'pending', sent_at: null, created_at: recent(5), assigned_number_id: 'n1', message_body: 'hello' },
      { id: 'q2', recipient_phone: '201011112222', recipient_name: null, direction: 'outbound', purpose: 'owner-negotiation', status: 'sent', sent_at: recent(1), created_at: recent(2), assigned_number_id: null, message_body: 'hello' },
    ],
    whatsapp_numbers: [{ id: 'n1', label: 'WABA Line 1 (Primary Concierge)' }],
    owner_outreach_status: [
      { phone: '01012345678', contact_name: 'Mohamed Adel', party_type: 'owner', reply_state: 'replied', reply_last_at: '2026-12-19T00:00:00Z', last_contact_date: '2026-11-30' },
      { phone: '1099999999', contact_name: 'Marwa Mostafa', party_type: 'broker', reply_state: 'no_reply', reply_last_at: null, last_contact_date: '2026-11-30' },
    ],
    owner_outreach_claims: [{ phone: '201012345678' }, { phone: '201099999999' }],
    // The live table is empty; the ledger says so instead of implying no replies.
    owner_inbound_events: [],
    listings: [
      { id: 'u1', code: 'SE-SL-ALN-50161E', compound: 'Al Narges', property_type: 'standalone villa', price: 70000000, price_currency: 'EGP', deal_type: 'sale', created_at: recent(2), owner_name: null, owner_phone: null, sync_source: 'whatsapp-30d-harvest', source_channel: 'whatsapp_broker', status: 'pending_verification', publish_status: 'REVIEW_REQUIRED' },
      { id: 'u2', code: 'SE-RNT-MIV-CAC20D', compound: 'Mivida', property_type: 'apartment', price: 70000, price_currency: 'EGP', deal_type: 'rent', created_at: recent(1), owner_name: 'Hassan Ali', owner_phone: '201555666777', sync_source: 'whatsapp-dm', source_channel: 'owner', status: 'pending', publish_status: 'PUBLISHABLE' },
      { id: 'u3', code: 'SE-RNT-NEW-2F07BE', compound: null, property_type: 'commercial', price: null, deal_type: 'rent', created_at: recent(6), owner_name: null, owner_phone: null, sync_source: null, source_channel: null, status: 'pending', publish_status: 'REVIEW_REQUIRED' },
    ],
    owner_listing_intakes: [{ intake_code: 'OI-7', sender_phone: '201234567890', unit_id: 'u3', state: 'PUBLISHED', created_at: recent(6) }],
    broker_listings: Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, source_group: 'Rent only', status: 'parsed', created_at: recent(3) })),
  };

  const stub = createSupabaseStub(tables);
  const reader = createReader(
    { SUPABASE_URL: 'https://stub.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key' },
    { fetchImpl: stub.fetchImpl },
  );
  const ctx = { reader, areas: buildAreaIndex([]), now: new Date(), date: '2026-12-20', tz: 'Africa/Cairo' };

  it('counts a contact only when a message actually left, never a queued one', async () => {
    const result = await ledger.run(ctx);
    const byKey = new Map((result.metrics || []).map((m: { key: string; value: number }) => [m.key, m.value]));
    // two real sends in the log + one queue row with status=sent; the dry run
    // and the queued row are not contacts.
    expect(byKey.get('ledger.people_contacted_24h')).toBe(3);
    expect(byKey.get('ledger.queued_not_sent_24h')).toBe(1);
  });

  it('prints one row per contact and one per unit, each with a record link', async () => {
    const result = await ledger.run(ctx);
    const [contacts, units] = result.blocks;
    expect(contacts.lines.filter((l: string) => l.trim().startsWith('http'))).toHaveLength(4);
    expect(units.lines.filter((l: string) => l.trim().startsWith('http'))).toHaveLength(3);
    expect(contacts.lines.join('\n')).toContain('/api/admin/owner-outreach?q=201012345678');
    expect(units.lines.join('\n')).toContain('/api/admin/properties?q=SE-RNT-MIV-CAC20D&limit=1000');
  });

  it('says source not recorded instead of leaving a unit blank or guessing one', async () => {
    const result = await ledger.run(ctx);
    const units = result.blocks[1].lines.join('\n');
    // u1 has no owner and no intake: named as unknown, with the channel it came in on.
    expect(units).toContain('source not recorded');
    // u3 has no owner either, but an owner intake points at it, so it is traceable.
    expect(units).toContain('owner intake OI-7');
    const byKey = new Map((result.metrics || []).map((m: { key: string; value: number }) => [m.key, m.value]));
    expect(byKey.get('ledger.units_source_unknown_24h')).toBe(1);
  });

  it('states how the totals are counted from the rows it printed', async () => {
    const result = await ledger.run(ctx);
    expect((result.notes || []).join(' ')).toMatch(/people contacted = table 1 rows marked SENT/);
  });

  it('prints no row and no number when the tables cannot be read', async () => {
    const keyless = createReader(
      { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
      { fetchImpl: () => { throw new Error('network should not be touched'); } },
    );
    const result = await ledger.run({ ...ctx, reader: keyless });
    expect(result.status).toBe('unavailable');
    expect(result.metrics).toHaveLength(0);
    expect(result.blocks).toHaveLength(0);
    expect(result.notes.join(' ')).toMatch(/NOT COMPUTED/);
  });
});

describe('the audit footer', () => {
  it('prints every read the report performed, once, with its filter', async () => {
    const stub = createSupabaseStub({
      listings: [{ id: 'u1', compound: 'Mivida', status: 'available' }],
      owner_outreach_claims: [{ phone: '201000000001' }],
    });
    const reader = createReader(
      { SUPABASE_URL: 'https://stub.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' },
      { fetchImpl: stub.fetchImpl },
    );
    await reader.rows('listings', { select: 'id', filter: 'status=eq.available', limit: 10 });
    await reader.count('owner_outreach_claims', {});
    const text = renderBrief({
      date: '2026-12-20',
      generatedAt: new Date('2026-12-20T05:00:00Z'),
      reader,
      sections: [],
      previous: null,
      deltas: [],
      areas: { ok: true, compoundCount: 1, orderedZones: () => [] },
    });
    expect(text).toContain('AUDIT');
    expect(text).toContain('GET /rest/v1/listings?select=id&status=eq.available&limit=10 → 1 row');
    expect(text).toContain('COUNT /rest/v1/owner_outreach_claims → count 1');
    expect(text).toContain('tables read: listings, owner_outreach_claims');
  });
});

/**
 * The one-screen brief (2026-12-22).
 *
 * The owner's verdict on the long file was "it is not a brief, it is a dump".
 * These tests pin the shape he asked for: his four numbers in his order, a
 * source for every one of them, one link, and no row-level detail in the brief
 * itself. The long report keeps the rows; this one does not.
 */
describe('the one-screen brief', () => {
  const metric = (key: string, value: number) => ({ key, label: key, value, prov: `${key} prov` });
  const ledger = {
    id: 'ledger',
    title: 'The ledger — who we contacted, and what arrived',
    status: 'ok',
    metrics: [
      metric('ledger.units_received_24h', 141),
      metric('ledger.people_contacted_24h', 0),
      metric('ledger.replies_24h', 0),
      metric('ledger.queued_not_sent_24h', 4),
      metric('ledger.units_source_unknown_24h', 20),
    ],
  };
  const demand = {
    id: 'client-demand',
    title: 'Client demand',
    status: 'ok',
    metrics: [
      metric('demand.leads_in_24h', 12),
      metric('demand.leads_waiting_24h', 11),
      metric('demand.leads_backlog', 1051),
    ],
  };
  const adverts = {
    id: 'adverts',
    title: 'Adverts by area',
    status: 'unavailable',
    metrics: [],
    notes: ['NOT COMPUTED — nothing in the system records advert performance: no table carries impressions.'],
  };
  const render = (sections: any[], deltas: any[] = [], previous: any = null) =>
    renderShortBrief({ generatedAt: new Date('2026-12-22T06:06:00Z'), sections, deltas, previous });

  it('prints his four numbers, in his order', () => {
    const text = render([ledger, demand, adverts]);
    expect(text).toContain('1. 141 units received');
    expect(text).toContain('2. 0 people contacted');
    expect(text).toContain('3. 0 replied');
    expect(text).toContain('4. 1,051 leads still unanswered');
    expect(text.indexOf('units received')).toBeLessThan(text.indexOf('people contacted'));
  });

  it('says a number was not computed instead of printing a zero for it', () => {
    const text = render([demand]);
    expect(text).toContain('units received: not computed this run');
    expect(text).not.toContain('0 units received');
  });

  it('carries the source line, one link, and no row-level detail', () => {
    const text = render([ledger, demand, adverts], [], { date: '2026-12-21' });
    expect(text).toContain('Every number carries its source');
    expect(text).toContain(DETAIL_LINK);
    expect(text).toContain('adverts by area');
    expect(text.split('\n').length).toBeLessThan(20);
  });

  it('leads with the client who is waiting, ahead of our own queue', () => {
    const text = render([ledger, demand, adverts]);
    const headline = text.split('\n')[2];
    expect(headline).toContain('11 of the 12 leads');
    expect(headline).toContain('still unanswered');
  });

  it('says nothing needs him rather than inventing a concern', () => {
    const quiet = {
      id: 'ledger',
      title: 'The ledger',
      status: 'ok',
      metrics: [
        metric('ledger.units_received_24h', 0),
        metric('ledger.people_contacted_24h', 0),
        metric('ledger.replies_24h', 0),
        metric('ledger.queued_not_sent_24h', 0),
        metric('ledger.units_source_unknown_24h', 0),
      ],
    };
    expect(render([quiet])).toContain('Nothing needs you this morning.');
  });
});
