/**
 * Tests: the Cloudflare Cron Trigger bridge (lib/server/cron-dispatch.ts).
 *
 * Context: GitHub delivered 4 of 96 fires of the 15-minute reminders cron and
 * none of the daily snapshot cron on 2026-12-18. The fix moves the scheduling
 * to Cloudflare Cron Triggers, which call the existing dispatcher. What must
 * hold: the cron expressions in wrangler.jsonc match the mapping here, each
 * fire calls the dispatcher with the CRON_SECRET the jobs already expect, a
 * dispatcher failure is reported rather than swallowed, and the snapshot cron
 * skips honestly when its GitHub token is not configured instead of failing.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CRON_DISPATCH_BASE,
  JOBS_BY_CRON,
  ROUTED_JOBS,
  ROUTER_CRON,
  SNAPSHOT_CRON,
  SNAPSHOT_TARGET,
  BRAIN_TARGET,
  INVENTORY_SYNC_TARGET,
  LIVENESS_JOB,
  MEMORY_CONSOLIDATION_TARGET,
  SUNDAY_LIST_TARGET,
  TASKS_CRON,
  dispatchBrainWorkflow,
  dispatchCronJob,
  dispatchJobLiveness,
  dispatchSnapshotWorkflow,
  jobForCron,
  runScheduledCron,
} from '../lib/server/cron-dispatch';

const ENV = { CRON_SECRET: 'cron-s3cret' };

function okResponse(status = 200) {
  return { ok: true, status, text: async () => '' } as unknown as Response;
}

function badResponse(status: number, body = 'boom') {
  return { ok: false, status, text: async () => body } as unknown as Response;
}

describe('cron → job mapping', () => {
  it('maps the 15-minute cron to tasks-reminders, then the work queue pump, then the executor', () => {
    // 2026-12-22: the queue pump rides this slot instead of taking a sixth
    // trigger the free plan does not have. The reminders stay the primary job.
    // The executor is third for the same reason: it claims one row a fire, and a
    // new Cron Trigger for it would be a trigger the plan does not have.
    expect(jobForCron('*/15 * * * *')).toMatchObject({
      job: 'tasks-reminders',
      jobs: ['tasks-reminders', 'work-queue', 'queue-executor'],
    });
  });

  it('maps the hourly window cron to whatsapp-dispatch', () => {
    expect(jobForCron('10 10-17 * * *')).toMatchObject({ job: 'whatsapp-dispatch' });
  });

  it('maps the 3-hourly slot to the timers, the availability SLA, the catalog refresh and the idle research', () => {
    expect(jobForCron('25 */3 * * *')).toMatchObject({
      job: 'lead-timers',
      jobs: ['lead-timers', 'check-availability-sla', 'llm-catalog-refresh', 'research-sweep', 'expire-photo-requests'],
    });
  });

  it('calls the dispatcher once per job a fire owns, in order', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return okResponse();
    }) as unknown as typeof fetch;
    const result = await dispatchCronJob('25 */3 * * *', ENV, fetchImpl);
    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      `${CRON_DISPATCH_BASE}/api/cron/dispatch/lead-timers`,
      `${CRON_DISPATCH_BASE}/api/cron/dispatch/check-availability-sla`,
      `${CRON_DISPATCH_BASE}/api/cron/dispatch/llm-catalog-refresh`,
      `${CRON_DISPATCH_BASE}/api/cron/dispatch/research-sweep`,
      `${CRON_DISPATCH_BASE}/api/cron/dispatch/expire-photo-requests`,
    ]);
  });

  it('returns null for an expression it does not own', () => {
    expect(jobForCron('0 0 * * *')).toBeNull();
  });

  it('declares exactly the five triggers the plan allows, and no others', () => {
    const raw = readFileSync(join(__dirname, '..', 'wrangler.jsonc'), 'utf8');
    const declared = new Set(
      [...raw.matchAll(/"([0-9*/,\-\s]+)"/g)].map((m) => m[1].trim()).filter((s) => s.split(' ').length === 5),
    );
    expect(declared.size).toBe(5);
    // Every trigger is either a mapped expression or the router.
    for (const expression of declared) {
      expect(Object.keys(JOBS_BY_CRON).includes(expression) || expression === ROUTER_CRON).toBe(true);
    }
  });

  it('matches the cron expressions declared in wrangler.jsonc', () => {
    // The config and this mapping are the same contract; drift here means a
    // trigger that fires and dispatches nothing.
    const raw = readFileSync(join(__dirname, '..', 'wrangler.jsonc'), 'utf8');
    const crons = [...raw.matchAll(/"([0-9*/,\-\s]+)"/g)]
      .map((m) => m[1].trim())
      .filter((s) => s.split(' ').length === 5);
    const declared = new Set(crons);
    for (const expression of Object.keys(JOBS_BY_CRON)) {
      expect(declared.has(expression)).toBe(true);
    }
    expect(declared.has(ROUTER_CRON)).toBe(true);
  });
});

describe('dispatching a cron fire', () => {
  it('calls the dispatcher with the bearer the jobs already expect', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return okResponse(200);
    }) as unknown as typeof fetch;

    const result = await dispatchCronJob('*/15 * * * *', ENV, fakeFetch);

    // `job` is the slot's primary job, not the last one it ran, so a log line
    // always points at the same name for the same trigger.
    expect(result).toMatchObject({ ok: true, job: 'tasks-reminders', status: 200 });
    expect(calls).toHaveLength(3);
    expect(calls[0].url).toBe(`${CRON_DISPATCH_BASE}/api/cron/dispatch/tasks-reminders`);
    expect(calls[1].url).toBe(`${CRON_DISPATCH_BASE}/api/cron/dispatch/work-queue`);
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer cron-s3cret');
    expect((calls[0].init.headers as Record<string, string>)['x-cron-source']).toBe('cloudflare-cron');
  });

  it('reports a dispatcher failure instead of swallowing it', async () => {
    const fakeFetch = (async () => badResponse(500, 'job exploded')) as unknown as typeof fetch;
    const result = await dispatchCronJob('10 10-17 * * *', ENV, fakeFetch);
    expect(result.ok).toBe(false);
    expect(result.job).toBe('whatsapp-dispatch');
    expect(result.status).toBe(500);
    expect(result.error).toContain('job exploded');
  });

  it('runs every job in the slot even after one fails, and names the failures', async () => {
    // 2026-12-22: a failure used to end the loop. At 03:25 llm-catalog-refresh
    // failed and research-sweep was never dispatched, with nothing recording the
    // skip. A broken job has to be loud, not a blocker.
    const called: string[] = [];
    const fakeFetch = (async (url: string) => {
      const job = String(url).split('/').pop()!;
      called.push(job);
      return job === 'llm-catalog-refresh' ? badResponse(500, 'catalog exploded') : okResponse(200);
    }) as unknown as typeof fetch;

    const result = await dispatchCronJob('25 */3 * * *', ENV, fakeFetch);

    expect(called).toEqual(['lead-timers', 'check-availability-sla', 'llm-catalog-refresh', 'research-sweep', 'expire-photo-requests']);
    expect(result.ok).toBe(false);
    expect(result.failed).toEqual(['llm-catalog-refresh']);
    expect(result.results?.map((r) => `${r.job}:${r.ok}`)).toEqual([
      'lead-timers:true',
      'check-availability-sla:true',
      'llm-catalog-refresh:false',
      'research-sweep:true',
      'expire-photo-requests:true',
    ]);
  });

  it('refuses to call anything when the secret is missing', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return okResponse();
    }) as unknown as typeof fetch;
    const result = await dispatchCronJob('*/15 * * * *', {}, fakeFetch);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('CRON_SECRET');
    expect(called).toBe(false);
  });

  it('reports a network failure rather than throwing out of the handler', async () => {
    const fakeFetch = (async () => {
      throw new Error('connection reset');
    }) as unknown as typeof fetch;
    const result = await dispatchCronJob('*/15 * * * *', ENV, fakeFetch);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('connection reset');
  });
});

describe('every trigger has a job', () => {
  it('resolves each declared cron to at least one job', async () => {
    // The whole point of the mapping: a trigger that fires and dispatches
    // nothing is a schedule that lies. Checked through runScheduledCron, not
    // through the table, so the reader of the table is exercised too.
    const raw = readFileSync(join(__dirname, '..', 'wrangler.jsonc'), 'utf8');
    const declared = new Set(
      [...raw.matchAll(/"([0-9*/,\-\s]+)"/g)].map((m) => m[1].trim()).filter((s) => s.split(' ').length === 5),
    );
    expect(declared.size).toBe(5);

    // Collected, then asserted once: jest's expect takes one argument (R45), and
    // an empty list names the trigger that dispatched nothing in the diff itself.
    const dispatchedNothing: string[] = [];
    for (const expression of declared) {
      const called: string[] = [];
      const fakeFetch = (async (url: string) => {
        called.push(String(url));
        return okResponse(200);
      }) as unknown as typeof fetch;
      // A fire time that the router maps, so a router trigger is not skipped.
      await runScheduledCron(expression, { CRON_SECRET: 'cron-s3cret', GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, new Date('2026-12-25T03:20:00Z'));
      if (called.length === 0) dispatchedNothing.push(expression);
    }
    expect(dispatchedNothing).toEqual([]);
  });

  it('names the watcher as its own job in the fire it rides', () => {
    expect(TASKS_CRON).toBe('*/15 * * * *');
    expect(LIVENESS_JOB).toBe('job-liveness');
    expect(jobForCron(TASKS_CRON)).not.toBeNull();
  });
});

describe('the job watcher rides the Worker schedule', () => {
  it('runs on the :00 fire of the 15-minute trigger, after the queue jobs', async () => {
    // 2026-12-25: job-liveness was the last hourly schedule on GitHub's cron and
    // GitHub delivered none of five consecutive fires, so the guard that
    // reports silence had gone silent. It moves next to the thing it watches.
    const called: string[] = [];
    const fakeFetch = (async (url: string) => {
      called.push(String(url));
      return okResponse(200);
    }) as unknown as typeof fetch;

    const result = await runScheduledCron(TASKS_CRON, ENV, fakeFetch, new Date('2026-12-25T07:00:00Z'));

    expect(called.map((url) => url.split('/').pop())).toEqual([
      'tasks-reminders',
      'work-queue',
      'queue-executor',
      'job-liveness',
    ]);
    expect(called[3]).toBe(`${CRON_DISPATCH_BASE}/api/cron/job-liveness`);
    expect(result).toMatchObject({ ok: true, job: 'tasks-reminders' });
  });

  it('leaves the other three fires of the hour exactly as they were', async () => {
    for (const minute of [15, 30, 45]) {
      const called: string[] = [];
      const fakeFetch = (async (url: string) => {
        called.push(String(url));
        return okResponse(200);
      }) as unknown as typeof fetch;
      const result = await runScheduledCron(
        TASKS_CRON,
        ENV,
        fakeFetch,
        new Date(`2026-12-25T07:${String(minute).padStart(2, '0')}:00Z`),
      );
      expect(called.map((url) => url.split('/').pop())).toEqual(['tasks-reminders', 'work-queue', 'queue-executor']);
      expect(result.ok).toBe(true);
    }
  });

  it('turns the fire red when a job is silent, and still ran every other job', async () => {
    // A 503 here is the watcher answering, not a broken watcher: it is reported
    // as a failed fire with the silent job named, because a run that did nothing
    // must not report success (R6).
    const fakeFetch = (async (url: string) =>
      String(url).endsWith('/api/cron/job-liveness')
        ? badResponse(503, '{"ok":false,"silent":[{"job":"maintenance"}]}')
        : okResponse(200)) as unknown as typeof fetch;

    const result = await runScheduledCron(TASKS_CRON, ENV, fakeFetch, new Date('2026-12-25T07:00:00Z'));

    expect(result.ok).toBe(false);
    expect(result.job).toBe('tasks-reminders');
    expect(result.status).toBe(503);
    expect(result.failed).toEqual([LIVENESS_JOB]);
    expect(result.error).toContain('maintenance');
    expect(result.results?.map((entry) => `${entry.job}:${entry.ok}`)).toEqual([
      'tasks-reminders:true',
      'work-queue:true',
      'queue-executor:true',
      'job-liveness:false',
    ]);
  });

  it('fails honestly when there is no CRON_SECRET to call it with', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return okResponse(200);
    }) as unknown as typeof fetch;
    const result = await dispatchJobLiveness({}, fakeFetch);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('CRON_SECRET');
    expect(called).toBe(false);
  });
});

describe('the snapshot cron', () => {
  it('skips honestly when no GitHub token is configured', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return okResponse(204);
    }) as unknown as typeof fetch;
    const result = await dispatchSnapshotWorkflow({}, fakeFetch);
    expect(result.ok).toBe(true);
    expect(result.skipped).toContain('GITHUB_DISPATCH_TOKEN');
    expect(called).toBe(false);
  });

  it('dispatches the workflow on main when the token is present', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return okResponse(204);
    }) as unknown as typeof fetch;

    const result = await dispatchSnapshotWorkflow({ GITHUB_DISPATCH_TOKEN: 'gh-token' }, fakeFetch);

    expect(result.ok).toBe(true);
    expect(calls[0].url).toContain('/actions/workflows/inventory-snapshot.yml/dispatches');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ref: 'main' });
  });
});

describe('the router trigger', () => {
  // Fire times the trigger actually produces, in UTC. Each is a Date the test
  // hands in, so the router is exercised without waiting for a clock.
  const fire = (iso: string) => new Date(iso);

  it('routes each slot to the job the GitHub cron used to run', async () => {
    const cases: Array<[string, string]> = [
      ['2026-12-22T02:05:00Z', 'ingest-tiers'],
      ['2026-12-22T02:10:00Z', 'night'],
      ['2026-12-22T06:10:00Z', 'morning'],
      ['2026-12-22T10:10:00Z', 'sync-leads'],
    ];
    for (const [iso, job] of cases) {
      const calls: string[] = [];
      const fakeFetch = (async (url: string) => {
        calls.push(url);
        return okResponse(200);
      }) as unknown as typeof fetch;
      const result = await runScheduledCron(ROUTER_CRON, ENV, fakeFetch, fire(iso));
      expect(result.ok).toBe(true);
      expect(calls).toEqual([`${CRON_DISPATCH_BASE}/api/cron/dispatch/${job}`]);
    }
  });

  it('sends the 03:40 slot to the snapshot workflow, not the dispatcher', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return okResponse(204);
    }) as unknown as typeof fetch;
    const result = await runScheduledCron(ROUTER_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, fire('2026-12-22T03:40:00Z'));
    expect(result.ok).toBe(true);
    expect(calls[0]).toContain('api.github.com');
  });

  it('sends the 06:05 slot to the daily-brief workflow, not the dispatcher', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return okResponse(204);
    }) as unknown as typeof fetch;
    const result = await runScheduledCron(ROUTER_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, fire('2026-12-22T06:05:00Z'));
    expect(result.ok).toBe(true);
    expect(calls[0]).toContain('/actions/workflows/brain-brief.yml/dispatches');
    expect(calls[0]).not.toContain('/api/cron/dispatch/');
  });

  it('skips the daily brief honestly when no GitHub token is configured', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return okResponse(204);
    }) as unknown as typeof fetch;
    const result = await dispatchBrainWorkflow({}, fakeFetch);
    expect(result.ok).toBe(true);
    expect(result.skipped).toContain('GITHUB_DISPATCH_TOKEN');
    expect(called).toBe(false);
  });

  it('sends the 03:20 slot to the inventory-sync workflow, not the dispatcher', async () => {
    // 2026-12-24: the master-sheet sync's own GitHub cron delivered seven
    // hours late and failed 11 of 12 fires; the router slot is its schedule.
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return okResponse(204);
    }) as unknown as typeof fetch;
    const result = await runScheduledCron(ROUTER_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, fire('2026-12-24T03:20:00Z'));
    expect(result.ok).toBe(true);
    expect(calls[0]).toContain('/actions/workflows/inventory-sync.yml/dispatches');
    expect(calls[0]).not.toContain('/api/cron/dispatch/');
  });

  it('sends the 03:35 slot to the memory-consolidation workflow, not the dispatcher', async () => {
    // 2026-12-24: the consolidation runs minutes of LLM work on a runner; the
    // router's 03:35 slot asks for it, 25 minutes before the 03:40 snapshot.
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return okResponse(204);
    }) as unknown as typeof fetch;
    const result = await runScheduledCron(ROUTER_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, fire('2026-12-24T03:35:00Z'));
    expect(result.ok).toBe(true);
    expect(calls[0]).toContain('/actions/workflows/memory-consolidation.yml/dispatches');
    expect(calls[0]).not.toContain('/api/cron/dispatch/');
  });

  it('is an honest no-op in a slot that owns nothing, not an error', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return okResponse();
    }) as unknown as typeof fetch;
    // 06:40 is in the trigger's minute list but owns no job.
    const result = await runScheduledCron(ROUTER_CRON, ENV, fakeFetch, fire('2026-12-22T06:40:00Z'));
    expect(result.ok).toBe(true);
    expect(result.skipped).toContain('06:40');
    expect(called).toBe(false);
  });

  it('has a target for every slot the trigger can fire, and none for the rest', () => {
    // The trigger fires 10:05 and 03:05/03:10/02:40/06:40 as well; those are
    // deliberately unmapped, so the count of mapped slots stays fixed.
    // 10:40 added 2026-12-22: ingest-tiers' second slot, so the day has a
    // chance that does not depend on someone remembering to re-run it.
    // 03:20 and 03:35 added 2026-12-24: the inventory sync and the memory
    // consolidation moved off their own (seven-hours-late) GitHub crons.
    expect(Object.keys(ROUTED_JOBS).sort()).toEqual([
      '02:05',
      '02:10',
      '03:20',
      '03:35',
      '03:40',
      '06:00',
      '06:05',
      '06:10',
      '07:00',
      '10:10',
      '10:40',
    ]);
    expect(Object.values(ROUTED_JOBS).flat()).toContain(SNAPSHOT_TARGET);
    expect(Object.values(ROUTED_JOBS).flat()).toContain(BRAIN_TARGET);
    expect(Object.values(ROUTED_JOBS).flat()).toContain(INVENTORY_SYNC_TARGET);
    expect(Object.values(ROUTED_JOBS).flat()).toContain(MEMORY_CONSOLIDATION_TARGET);
    expect(Object.values(ROUTED_JOBS).flat()).toContain(SUNDAY_LIST_TARGET);
  });

  // 2026-12-27: the Sunday list. Its GitHub cron never delivered 09:00 Cairo,
  // so the router asks for it at the two UTC hours that are 09:00 there.
  it('sends the 06:00 and 07:00 slots to the Sunday list workflow on a Sunday', async () => {
    for (const iso of ['2026-12-27T06:00:00Z', '2026-12-27T07:00:00Z']) {
      const calls: string[] = [];
      const fakeFetch = (async (url: string) => {
        calls.push(url);
        return okResponse(204);
      }) as unknown as typeof fetch;
      const result = await runScheduledCron(ROUTER_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, fire(iso));
      expect(result.ok).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('sunday-list.yml/dispatches');
    }
  });

  it('does not ask for the Sunday list on any other day', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return okResponse(204);
    }) as unknown as typeof fetch;
    // 2026-12-22 is a Tuesday.
    const result = await runScheduledCron(ROUTER_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch, fire('2026-12-22T06:00:00Z'));
    expect(result.ok).toBe(true);
    expect(result.skipped).toContain('not Sunday');
    expect(called).toBe(false);
  });
});

describe('routing a scheduled event', () => {
  it('sends the snapshot expression to the workflow, not the dispatcher', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return okResponse(204);
    }) as unknown as typeof fetch;

    const result = await runScheduledCron(SNAPSHOT_CRON, { GITHUB_DISPATCH_TOKEN: 'gh' }, fakeFetch);
    expect(result.ok).toBe(true);
    expect(calls[0]).toContain('api.github.com');
  });

  it('sends a job expression to the dispatcher', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return okResponse(200);
    }) as unknown as typeof fetch;

    const result = await runScheduledCron('*/15 * * * *', ENV, fakeFetch);
    expect(result.ok).toBe(true);
    expect(calls[0]).toContain('/api/cron/dispatch/tasks-reminders');
  });
});
