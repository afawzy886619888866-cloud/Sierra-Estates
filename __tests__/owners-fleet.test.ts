/**
 * The owner fleet: the roster is the permission, and these tests hold it to
 * that.
 *
 * Three things are worth testing here and nothing else:
 *
 *   1. Every endpoint the roster grants a owner exists as a real route that
 *      exports that method. A roster that promises a route nobody built is
 *      exactly the "documented, not real" failure this whole directory exists
 *      to avoid.
 *   2. The client refuses what the roster does not grant, and refuses anything
 *      that is not a GET.
 *   3. The inventory job's arithmetic is checked against fixed rows, so a
 *      change in grouping shows up as a failing test and not as a number that
 *      drifts quietly in the morning brief.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, it, expect } from 'vitest';

import { loadRoster, EXPECTED_OWNER_IDS, AUTH_CLASSES } from '../ops/owners/lib/roster.mjs';
import { createOwnerClient, NEEDS_KEY } from '../ops/owners/lib/api.mjs';
import {
  groupServedUnits,
  groupBySyncSource,
  run as runCatalogueJob,
  render as renderCatalogueJob,
} from '../ops/owners/jobs/catalogue-by-source.mjs';
import { JOBS, findJob, listJobs } from '../ops/owners/jobs/index.mjs';

const ROOT = path.resolve(__dirname, '..');
const API_DIR = path.join(ROOT, 'apps', 'sierra-estates-realty', 'app', '(en)', 'api');

const roster = loadRoster(ROOT);

function routeFileFor(routePath: string): string {
  const relative = routePath.replace(/^\/api/, '');
  return path.join(API_DIR, relative, 'route.ts');
}

describe('the roster', () => {
  it('names all seven owners, in order', () => {
    expect(roster.order).toEqual(EXPECTED_OWNER_IDS);
  });

  it('marks every owner read only', () => {
    for (const id of EXPECTED_OWNER_IDS) {
      const owner = roster.owners.get(id);
      expect(owner, id).toBeTruthy();
      expect(owner.apiAccess.read_only, id).toBe(true);
    }
  });

  it('only uses auth classes that exist in the app', () => {
    for (const id of EXPECTED_OWNER_IDS) {
      const owner = roster.owners.get(id);
      for (const cls of Object.keys(owner.apiAccess)) {
        if (cls === 'read_only' || cls === 'not_available') continue;
        expect(AUTH_CLASSES, `${id}.${cls}`).toContain(cls);
      }
    }
  });

  it('grants only endpoints that exist and export that method', () => {
    const problems: string[] = [];
    for (const id of EXPECTED_OWNER_IDS) {
      const owner = roster.owners.get(id);
      for (const endpoint of owner.endpoints) {
        const file = routeFileFor(endpoint.path);
        if (!fs.existsSync(file)) {
          problems.push(`${id}: ${endpoint.method} ${endpoint.path} has no route.ts`);
          continue;
        }
        const source = fs.readFileSync(file, 'utf8');
        const exported = new RegExp(`export\\s+async\\s+function\\s+${endpoint.method}\\b`).test(source);
        if (!exported) problems.push(`${id}: ${endpoint.method} ${endpoint.path} does not export ${endpoint.method}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('gives no owner a cron route, because every cron route starts work', () => {
    for (const id of EXPECTED_OWNER_IDS) {
      const owner = roster.owners.get(id);
      expect(owner.endpoints.filter((e) => e.auth === 'cron'), id).toEqual([]);
    }
  });

  it('names at least one gap per owner, so a missing route is stated not invented', () => {
    for (const id of EXPECTED_OWNER_IDS) {
      const owner = roster.owners.get(id);
      expect(owner.notAvailable.length, id).toBeGreaterThan(0);
    }
  });
});

describe('the client', () => {
  const inventory = roster.owners.get('inventory');
  const noopFetch = async () => {
    throw new Error('fetch should not have been called');
  };

  it('refuses an endpoint the roster does not grant, before any request', async () => {
    const client = createOwnerClient(inventory, {}, { fetchImpl: noopFetch });
    const result = await client.get('/api/admin/deals');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not in this owner's api_access/);
  });

  it('refuses a table the roster does not grant', async () => {
    const client = createOwnerClient(inventory, {}, { fetchImpl: noopFetch });
    const result = await client.table('leads', { select: 'id' });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not in this owner's api_access/);
  });

  it('reads a granted table when the key is present, and sends only GET', async () => {
    const calls: { url: string; method: string }[] = [];
    const fetchImpl = async (url: string, init: { method: string }) => {
      calls.push({ url, method: init.method });
      return { ok: true, json: async () => [{ id: '1', sync_source: 'manual' }] } as any;
    };
    const client = createOwnerClient(
      inventory,
      { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key' },
      { fetchImpl: fetchImpl as any },
    );
    const result = await client.table('listings', { select: 'sync_source', limit: 5 });
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe(
      'https://example.supabase.co/rest/v1/listings?select=sync_source&limit=5',
    );
  });

  it('reports a missing credential instead of calling without one', async () => {
    const client = createOwnerClient(inventory, {}, { fetchImpl: noopFetch });
    const result = await client.table('listings', { select: 'id' });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(NEEDS_KEY('SUPABASE_SERVICE_ROLE_KEY'));
  });
});

describe('the catalogue job', () => {
  const inventory = roster.owners.get('inventory');

  const feed = {
    generatedAt: '2026-12-20T00:00:00.000Z',
    source: 'supabase',
    count: 4,
    complete: true,
    segments: { total: 4, owners_buy: 1, owners_rent: 0, broker_buy: 1, broker_rent: 2, unknown: 0 },
    units: [
      { segment: 'owners_buy', mode: 'sale', tier: 1, compound: 'Mivida' },
      { segment: 'broker_buy', mode: 'sale', tier: 2, compound: 'Mivida' },
      { segment: 'broker_rent', mode: 'rent', tier: 3, compound: 'Al Rehab' },
      { segment: 'broker_rent', mode: 'rent', tier: 3, compound: 'Al Rehab' },
    ],
  };

  const stub = (payloadByPath: Record<string, any>) =>
    (async (url: string) => {
      const pathname = new URL(url).pathname;
      const payload = payloadByPath[pathname];
      if (payload == null) return { ok: false, status: 404, text: async () => 'nope' } as any;
      return { ok: true, json: async () => payload } as any;
    }) as any;

  it('groups served units by party and mode', () => {
    const grouped = groupServedUnits(feed.units);
    expect(grouped.total).toBe(4);
    expect(grouped.rows).toEqual([
      { source: 'owner', units: 1, sale: 1, rent: 0, segments: { owners_buy: 1 } },
      { source: 'broker', units: 3, sale: 1, rent: 2, segments: { broker_buy: 1, broker_rent: 2 } },
      { source: 'unattributed', units: 0, sale: 0, rent: 0, segments: {} },
    ]);
    expect(grouped.tiers).toEqual([
      ['1', 1],
      ['2', 1],
      ['3', 2],
    ]);
  });

  it('groups the whole table by sync_source', () => {
    const rows = [
      { sync_source: 'manual', publish_status: 'PUBLISHABLE' },
      { sync_source: 'manual', publish_status: 'REVIEW_REQUIRED' },
      { sync_source: 'property-finder', publish_status: 'PUBLISHABLE' },
      { sync_source: null },
    ];
    const grouped = groupBySyncSource(rows);
    expect(grouped[0]).toEqual({ source: 'manual', total: 2, publishable: 1, share: 50 });
    expect(grouped[1]).toEqual({ source: 'property-finder', total: 1, publishable: 1, share: 100 });
    expect(grouped[2]).toEqual({ source: '(null)', total: 1, publishable: 0, share: 0 });
  });

  it('prints a number only with the request it came from', async () => {
    const result = await runCatalogueJob({
      owner: inventory,
      env: {},
      fetchImpl: stub({
        '/api/inventory': feed,
        '/api/health': { telemetry: { activeProperties: 400 } },
      }),
    });
    expect(result.status).toBe('ok');
    for (const metric of result.metrics) {
      expect(metric.source, metric.key).toBeTruthy();
    }
    const served = result.metrics.find((m) => m.key === 'catalogue.served_units');
    const book = result.metrics.find((m) => m.key === 'catalogue.book_size');
    expect(served.source).toMatch(/^GET \/api\/inventory\?/);
    expect(book.source).toMatch(/^GET \/api\/health/);
    const share = result.metrics.find((m) => m.key === 'catalogue.publish_gate_share');
    expect(share.value).toBe(1);
  });

  it('keeps the page readable when one value is enormous, and says so', () => {
    const text = renderCatalogueJob({
      job: 'catalogue-by-source',
      owner: 'inventory',
      status: 'ok',
      mode: 'postgrest',
      generatedAt: new Date().toISOString(),
      metrics: [{ key: 'catalogue.listings', label: 'Listings read', value: 2, source: 'GET listings?order=id.asc' }],
      tables: [
        {
          title: 'The catalogue by source',
          source: 'GET listings (paged)',
          columns: ['sync_source', 'Listings'],
          align: ['left', 'right'],
          rows: [
            ['A'.repeat(300), '2'],
            ['manual', '1'],
          ],
          footer: ['total', '2'],
        },
      ],
      notes: [],
      trace: [],
    });
    for (const line of text.split('\n')) {
      expect(line.length).toBeLessThan(140);
    }
    expect(text).toContain('this table cut a value to 44 characters');
  });

  it('says NOT COMPUTED and prints no number when the feed cannot be read', async () => {
    const result = await runCatalogueJob({
      owner: inventory,
      env: {},
      fetchImpl: stub({}),
    });
    expect(result.status).toBe('unavailable');
    expect(result.metrics).toEqual([]);
    const text = renderCatalogueJob(result);
    expect(text).toContain('NOT COMPUTED');
    expect(text).not.toMatch(/Units the public feed serves: \d/);
  });

  it('groups the whole table by sync_source when the key is present', async () => {
    const rows = [
      { id: '1', sync_source: 'manual', publish_status: 'PUBLISHABLE', status: 'available', source_tier: 'owner' },
      { id: '2', sync_source: 'manual', publish_status: 'REVIEW_REQUIRED', status: 'active', source_tier: 'broker' },
      { id: '3', sync_source: 'property-finder', publish_status: 'PUBLISHABLE', status: 'available', source_tier: 'legacy' },
    ];
    const fetchImpl = (async (url: string) => {
      expect(url).toContain('/rest/v1/listings?');
      expect(url).toContain('select=id,sync_source,source_channel,status,publish_status,source_tier');
      return { ok: true, json: async () => rows } as any;
    }) as any;

    const result = await runCatalogueJob({
      owner: inventory,
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' },
      fetchImpl,
    });

    expect(result.status).toBe('ok');
    const listings = result.metrics.find((m) => m.key === 'catalogue.listings');
    const publishable = result.metrics.find((m) => m.key === 'catalogue.publishable');
    expect(listings.value).toBe(3);
    expect(publishable.value).toBe(2);
    expect(result.tables[0].rows).toEqual([
      ['manual', '2', '1', '50%'],
      ['property-finder', '1', '1', '100%'],
    ]);
  });

  it('drops a column the table no longer has, says which one, and reads again', async () => {
    let call = 0;
    const fetchImpl = (async () => {
      call += 1;
      if (call === 1) {
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ code: '42703', message: 'column listings.publish_status does not exist' }),
        } as any;
      }
      return {
        ok: true,
        json: async () => [
          { id: '1', sync_source: 'manual', status: 'available', source_tier: 'owner' },
        ],
      } as any;
    }) as any;

    const result = await runCatalogueJob({
      owner: inventory,
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' },
      fetchImpl,
    });

    expect(result.status).toBe('partial');
    expect(result.metrics.find((m) => m.key === 'catalogue.listings').value).toBe(1);
    const note = result.notes.find((n) => n.text.includes('publish_status'));
    expect(note).toBeTruthy();
    expect(note.text).toMatch(/has no column/);
  });

  it('reports a failed whole-table read instead of a zero', async () => {
    const result = await runCatalogueJob({
      owner: inventory,
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' },
      fetchImpl: stub({}),
    });
    expect(result.mode).toBe('postgrest');
    expect(result.status).toBe('unavailable');
    expect(result.metrics).toEqual([]);
    expect(result.notes[0].text).toMatch(/public\.listings could not be read/);
  });
});

describe('the schedule', () => {
  const workflow = fs.readFileSync(
    path.join(ROOT, '.github', 'workflows', 'agent-fleet.yml'),
    'utf8',
  );

  it('runs the inventory owner at 07:00 Africa/Cairo', () => {
    // 05:00 UTC is 07:00 in Cairo in winter, which is what the slot is for.
    expect(workflow).toContain("- cron: '0 5 * * *'");
    expect(workflow).toContain('07:00 Africa/Cairo');
  });

  it('runs that job and nothing else in that slot', () => {
    expect(workflow).toMatch(/github\.event\.schedule \}\}" = "0 5 \* \* \*" \]; then\s+TASKS="owners:inventory"/);
  });

  it('keeps owners:inventory in the explicit task allowlist', () => {
    expect(workflow).toContain('owners:inventory');
    expect(workflow).toMatch(/briefing:daily\|owners:inventory\|/);
  });

  it('leaves the other six owners off every cron', () => {
    const scheduledTasks = workflow.match(/TASKS="([^"]+)"/g) || [];
    for (const task of scheduledTasks) {
      expect(task).not.toMatch(/owners:(engines|memory|crm|admin-console|client-pages|outreach)/);
    }
  });
});

describe('the job registry', () => {
  it('has exactly one owner with a job today', () => {
    expect(Object.keys(JOBS)).toEqual(['inventory']);
  });

  it('lists the job with its title', () => {
    const jobs = listJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].owner).toBe('inventory');
    expect(jobs[0].title).toMatch(/catalogue/i);
  });

  it('refuses an owner with no jobs and an unknown job id', () => {
    expect(findJob('crm', 'anything').ok).toBe(false);
    expect(findJob('inventory', 'nope').ok).toBe(false);
  });
});
