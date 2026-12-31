/**
 * Phase 11 (automation unification) — the single source of truth for what
 * scheduled work exists and how it is grouped.
 *
 * Scheduling topology (2026-12-24 — Cloudflare Cron Triggers):
 *
 *   · Cloudflare Cron Triggers (apps/sierra-estates-realty/wrangler.jsonc)
 *     are the CANONICAL scheduler: five triggers next to the Worker itself
 *     fire the dispatcher windows and single jobs defined here (night 02:10 ·
 *     morning 06:10 · whatsapp hourly 10:10-17:10 inside the Cairo send
 *     window · timers at :25 every 3 h · sync-leads 10:10 · reminders every
 *     15 minutes, all UTC — the mapping lives in lib/server/cron-dispatch.ts
 *     and the pair is asserted by __tests__/cron-dispatch.test.ts, so a
 *     trigger cannot exist without a job).
 *
 *   · The router trigger also carries the schedules of the GitHub-runner
 *     workflows the Worker cannot host: inventory-sync 03:20,
 *     memory-consolidation 03:35, inventory-snapshot 03:40 and the daily
 *     brief 06:05, each dispatched through GITHUB_DISPATCH_TOKEN. No
 *     dispatcher job is scheduled by GitHub cron anymore: the workflows that
 *     still carried one (tasks-reminders, whatsapp-outreach, inventory-sync,
 *     memory-consolidation, brain-brief) have their cron lines commented and
 *     keep workflow_dispatch.
 *
 *   · GitHub Actions (.github/workflows/automations.yml) is the MANUAL
 *     EMERGENCY trigger with a dispatch matrix over every job — plus CI.
 *     The GitHub-native schedules that remain (brain.yml, codeql.yml,
 *     protection-check.yml, mutation-log-guard.yml and runner-side probes
 *     like stack-health and docs-rag-eval) are work that can only happen
 *     inside GitHub, not dispatcher jobs.
 *
 *   · All schedulers call the same dispatcher, so jobs must be idempotent
 *     AND the dispatcher applies a per-job `dedupeHours` guard: when a fresh
 *     success exists in `automation_runs`, the second invocation of the day
 *     records an honest `skipped` run instead of doing the work twice.
 *
 * `apply-migrations` is deliberately in NO window and NOT on any schedule:
 * DDL moves from the migration ledger only as a deliberate act (GHA manual
 * dispatch or the dedicated cron route), never as routine daily work.
 */

export type AutomationWindowName = 'night' | 'morning';

/**
 * What "this job did something" means, in the job's own terms (2026-12-24).
 *
 * WHY THIS EXISTS. whatsapp-dispatch recorded a success at 17:10 on 2026-12-24
 * while creating zero queue rows and sending zero messages, because the gateway
 * answered. The job's definition of success was "the route answered", not "the
 * work happened", and a green light that means "the HTTP call came back" is the
 * one failure mode nobody notices: it is a dashboard of successes over a system
 * that is not doing anything.
 *
 * So a job that can count what it moved declares the count here, and the
 * dispatcher reads it out of the job's own response. Zero is not success: it is
 * recorded `skipped` with the reason and the counts, which is a distinct state a
 * reader can see. A job whose zero is genuinely a failure (`zeroIsFailure`) is
 * recorded `failed`.
 *
 * `counts` are dot paths into the response body. A declared path that is absent
 * from the body is a failure of the job's own contract, and is recorded as one:
 * silently falling back to "success" is exactly the lie this replaces.
 */
export interface AutomationWork {
    /** Dot paths into the job's JSON body that count what moved. */
    counts: readonly string[];
    /** Zero is a failure for this job, not an idle queue. */
    zeroIsFailure?: boolean;
    /** What a zero means when it is legitimate, for the ledger line a person reads. */
    idleReason?: string;
}

export interface AutomationJob {
    /** Canonical job name — matches the /api/cron/<name> route directory. */
    name: string;
    /** Which dispatcher window includes this job (night rides the router's 02:10 slot, morning the 06:10 one; null = a router slot of its own or manual only). */
    window: AutomationWindowName | null;
    /** Skip execution when a success fresher than this exists (dual-scheduler dedupe). */
    dedupeHours: number;
    /** Human context, surfaced in 404 listings and run records. */
    description: string;
    /**
     * The job hands its work to something outside this Worker (R16 dispatches
     * research-sweep.yml). The dispatcher then answers as soon as the handoff
     * is accepted and writes its own run row after the response, not before it:
     * on 2026-12-22 the isolate was killed while writing that row, so a
     * dispatch that had landed still answered 503 and the caller recorded a
     * failed automation. The job's real outcome is written by the run itself.
     */
    fireAndForget?: boolean;
    /**
     * The workflow the dispatcher asks for when this job is fire-and-forget,
     * e.g. 'research-sweep.yml' (2026-12-22).
     *
     * The dispatcher POSTs GitHub's workflow-dispatch endpoint itself rather
     * than importing the job's route: in-process the route's module graph and
     * the dispatcher's own work share one invocation's budget (Cloudflare 1102),
     * and a fetch to our own hostname from inside a request answers 522. The
     * route stays for a deliberate manual call.
     */
    handoffWorkflow?: string;
    /**
     * How long the dispatcher waits for this job before it stops waiting, in ms.
     *
     * Default is the dispatcher's 45 s. Some jobs legitimately run for minutes,
     * and a deadline shorter than the job is not a guard: the dispatcher records
     * a failure and returns while the job runs on to completion with nobody
     * recording that it finished. llm-catalog-refresh was observed at 183 s
     * (2026-12-22), which is four times the default. Set this from an observed
     * duration, never from a guess.
     */
    deadlineMs?: number;
    /**
     * How often this job is supposed to record a row, in minutes.
     *
     * Read by the staleness guard (lib/server/job-expectations.ts) to turn "this
     * did not run" into a ledger row. It lives here, next to the job, so a job
     * cannot be scheduled in one place and expected in another. A job with no
     * value is deliberately off the clock: manual-only (apply-migrations) or
     * superseded (sync-master-sheet).
     */
    expectedEveryMinutes?: number;
    /** Plain-English schedule, for the alarm text. */
    scheduleNote?: string;
    /**
     * The counts that make this job's run a success rather than an answer.
     * A job without one still records success on a 2xx, so add it wherever the
     * body carries a number that moved.
     */
    work?: AutomationWork;
}

export const AUTOMATION_JOBS: readonly AutomationJob[] = [
    {
        name: 'maintenance',
        work: { counts: ['flaggedCount', 'sweptCount', 'expiredQueueJobs'], idleReason: 'nothing was stale to sweep or expire' },
        window: 'night',
        dedupeHours: 6, // 6h of a 24h cadence: collapses a late fallback fire, cannot swallow tomorrow's run (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'night window, daily 02:10 UTC',
        description: 'Portfolio hygiene audit — calls flag_stale_listings() and logs the activity feed entry.',
    },
    {
        name: 'expire-reservations',
        work: { counts: ['expiredCount'], idleReason: 'no reservation reached its hold limit' },
        window: 'night',
        dedupeHours: 6, // 6h of a 24h cadence (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'night window, daily 02:10 UTC',
        description: 'Releases unit reservations whose hold window has elapsed.',
    },
    {
        name: 'expire-photo-requests',
        // examinedCount as well as expiredCount: the run record then says what the
        // sweep looked at, so a zero is a fact about the table rather than a
        // silence that could equally be a broken query.
        work: { counts: ['examinedCount', 'expiredCount'], idleReason: 'no photo request reached the end of its wait' },
        window: 'night',
        dedupeHours: 0.75, // 45m of a 3h cadence, the same trade lead-timers makes (R38)
        expectedEveryMinutes: 180,
        scheduleNote: '3-hourly, 25 */3',
        description: 'Moves photo requests that got no reply from waiting to no_answer. Silence is not an answer.',
    },
    {
        name: 'lead-timers',
        work: { counts: ['created', 'flippedOverdue'], idleReason: 'no lead was due' },
        window: 'night',
        dedupeHours: 0.75, // 45m of a 3h cadence: covers the 35-minute fallback fire, cannot swallow the next slot (R38)
        expectedEveryMinutes: 180,
        scheduleNote: '3-hourly, 25 */3',
        description: 'Phase 10 timers — flips overdue followups and drafts SLA followups for stale leads.',
    },
    {
        name: 'check-availability-sla',
        work: { counts: ['expiredUnitsCount', 'updatedSessions'], idleReason: 'no session or match needed settling' },
        window: 'night',
        dedupeHours: 0.75, // 45m of a 3h cadence: same fallback coverage, quarter cap (R38)
        expectedEveryMinutes: 180,
        scheduleNote: '3-hourly, 25 */3',
        description: 'Availability SLA monitor — sweeps verification sessions (1h SLA) and settles client_matches verify rows (migration 062).',
    },
    {
        // The queue's own worker (migration 108, docs/queue-executor.md).
        //
        // WHY IT IS HERE (2026-12-22): it was added to the 15-minute slot in
        // cron-dispatch.ts and NOT to this registry, so the dispatcher answered
        // 404 unknown-job for it on every fire and the slot's per-job line said
        // queue-executor:FAILED in a Worker log nobody reads. A job that is
        // scheduled somewhere must be registered everywhere, or the only trace of
        // it is an absence.
        //
        // dedupeHours 0 on purpose: this is a pump, not a daily job. A dedupe
        // guard would skip it for hours after one success, which is the opposite
        // of what a 15-minute worker is for. It costs nothing when it is off: the
        // route answers 200 with a reason and the ledger records that.
        name: 'queue-executor',
        work: { counts: ['ran'], idleReason: 'the queue had nothing ready, or the executor is switched off' },
        window: null,
        dedupeHours: 0,
        expectedEveryMinutes: 15,
        scheduleNote: 'rides the 15-minute slot; inert unless both switches are on',
        deadlineMs: 60_000,
        description:
            'Claims ONE ready work_queue row and works its next action through the free-provider router, closing it with the answer as evidence. Off by default: queue_executor_state.enabled plus QUEUE_EXECUTOR_ENABLED, with a per-item token cap and daily caps.',
    },
    {
        name: 'sync-listings',
        work: { counts: ['summary.imported', 'summary.updated'], idleReason: 'no listing changed upstream' },
        window: 'morning',
        dedupeHours: 6, // 6h of a 24h cadence (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'morning window, daily 06:10 UTC',
        description: 'Property Finder ingestion into the listings table.',
    },
    {
        name: 'sync-master-sheet',
        // 2026-12-20: moved out of the morning window. The canonical pipeline
        // is .github/workflows/inventory-sync.yml (scripts/inventory/
        // sync-master-sheet.mjs), which authenticates to Google with Workload
        // Identity Federation and needs no key.
        //
        // 2026-12-23: the route no longer reads the sheet itself. It read it
        // in-process with a private service-account key the Worker cannot hold,
        // so every call answered 502 and the fix we asked the owner for was a
        // credential that must not exist. The route now asks the workflow to run
        // (lib/server/dispatch-workflow.ts), so a manual call works and still
        // leaves one writer.
        //
        // 2026-12-24: the clock moved to the Cloudflare router's 03:20 slot,
        // which dispatches the workflow (cron-dispatch.ts) the same way it
        // dispatches the 03:40 snapshot. The workflow's own GitHub cron line
        // is commented out; this registry row stays manual-only as before.
        window: null,
        dedupeHours: 0, // manual-only and superseded: a deliberate dispatch must run, and 20h was a window with no cadence at all (R38)
        description: 'Master spreadsheet sync. One writer: the Inventory Sync workflow (Workload Identity Federation, no key), scheduled daily 03:20 UTC by the Cloudflare router. This job hands a manual call off to it and never reads the sheet itself.',
    },
    {
        name: 'sync-leads',
        work: { counts: ['summary.created', 'summary.updated'], idleReason: 'no lead changed upstream' },
        window: 'morning',
        dedupeHours: 6, // 6h of a 24h cadence: was 8h, above the quarter cap (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'morning window 06:10 and 10:10 UTC',
        description: 'Lead sources sync (CRM alignment). The 06:10 morning window and the router\'s 10:10 slot both dedupe against this job.',
    },
    {
        name: 'whatsapp-dispatch',
        work: { counts: ['sent'], idleReason: 'nothing was approved and inside the window to send' },
        window: null,
        dedupeHours: 0.5,
        expectedEveryMinutes: 1440,
        scheduleNote: 'hourly 10:10-17:10 UTC',
        description: 'Drains queued WhatsApp bot replies inside the Africa/Cairo outreach window (hourly via the Cloudflare 10 10-17 trigger).',
    },
    {
        name: 'tasks-reminders',
        work: { counts: ['summary.sent'], idleReason: 'no reminder was due' },
        window: null,
        dedupeHours: 0,
        expectedEveryMinutes: 15,
        scheduleNote: 'every 15 minutes, */15',
        description: 'Staff task reminders — sweeps public.followups for rows whose remind_at has passed and sends the assignee exactly one Telegram message (dry run unless TASKS_REMINDERS_LIVE=true). Scheduled every 15 minutes by the Cloudflare */15 Cron Trigger; .github/workflows/tasks-reminders.yml is dispatch-only.',
    },
    {
        name: 'apply-migrations',
        work: { counts: ['appliedNow'], idleReason: 'no migration was pending' },
        window: null,
        dedupeHours: 0,
        description: 'Applies pending migration-ledger files. Deliberately unscheduled — manual dispatch only.',
    },
    {
        name: 'llm-catalog-refresh',
        work: { counts: ['totalModels'], idleReason: 'no provider returned a catalog' },
        window: null,
        dedupeHours: 0.75, // 45m of a 3h cadence: a run observed at 183s, so the window is only for the double fire (R38)
        expectedEveryMinutes: 180,
        scheduleNote: '3-hourly, 25 */3',
        // Observed at 183 s on 2026-12-22 while probing every enabled provider;
        // the default 45 s abandoned it mid-run and recorded a failure for a job
        // that then finished its work.
        deadlineMs: 240_000,
        // HANDED TO A RUNNER (2026-12-30), for the reason ingest-tiers was.
        // The refresh costs about four subrequests per enabled provider - the
        // probe, the health write, often a default-model write, and the awaited
        // heartbeat - and it has no budget in the loop and no reserve for its
        // own ledger row, so on the free plan's 50-subrequest invocation it
        // cannot stop before the ceiling; the ceiling stops it. The isolate is
        // killed mid-job, the row is never closed, and the sweep closes it as
        // `{"killed":true}`. The liveness guard found exactly that on
        // 2026-12-30: no success for 4.6 h, newest row killed, last success
        // 01:25Z. The route stays for a deliberate manual call; this is the
        // scheduled path now.
        fireAndForget: true,
        handoffWorkflow: 'llm-catalog-refresh.yml',
        description: 'freellmapi integration: probes GET /models on every enabled free-LLM provider, stores discovered catalog + health (dispatched via the 25 */3 automations window or Admin → LLM Router). Handed to .github/workflows/llm-catalog-refresh.yml since 2026-12-30.',
    },
    {
        name: 'price-index',
        work: { counts: ['totalCompounds'], zeroIsFailure: true },
        window: null,
        dedupeHours: 6,
        expectedEveryMinutes: 43200,
        scheduleNote: 'monthly, 1st 04:15 UTC',
        description: 'Monthly Sierra Price Index snapshot (1st of the month, 04:15 UTC). The monthly cadence lives in the schedule; dedupe only guards dispatch races — recordMonthlySnapshot upserts per YYYY-MM period, so a re-run is idempotent.',
    },
    {
        name: 'client-matches',
        work: { counts: ['queued', 'requestsTouched'], idleReason: 'no active client request' },
        window: 'morning',
        dedupeHours: 6, // 6h of a 24h cadence (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'morning window, daily 06:10 UTC',
        // Per-client matching plus verification pings. Successful runs are
        // about 11 s, but this is the job that was killed at the ten-minute mark
        // on 12-18, so it gets room before the dispatcher gives up on it.
        deadlineMs: 120_000,
        description: 'Daily client matching: queues top matches for active client requests into client_matches (migration 061), then dispatches owner-availability verification pings for pending rows through the WhatsApp queue (migration 062, bounded 25/run).',
    },
    {
        name: 'ingest-tiers',
        work: { counts: ['totals.written', 'totals.merged'], idleReason: 'no unit was written or merged' },
        window: null,
        // 2 h, not 12 (2026-12-22). The job has ONE scheduled slot a day, the
        // router's 02:05, and a 12-hour guard lets any run after 14:05 the
        // previous day eat that slot. That is exactly what happened: the 02:05
        // fire on 22 Dec recorded
        //   {"reason":"recent_success","within_hours":12}
        // because a hand-run had succeeded at 22:36 on 21 Dec, 3 h 29 m before.
        // The day's only scheduled ingest did no work, the row said `skipped`,
        // and nothing alarmed. The guard exists to stop two clocks firing at
        // once, which is a minutes-scale race, not a half-day one.
        dedupeHours: 2,
        expectedEveryMinutes: 1440,
        scheduleNote: 'daily 02:05 and 10:40 UTC via the router',
        // The slowest successful run in the ledger is 22 s, but a run fetches
        // up to 1,666 Property Finder ads and a slow upstream is normal. Two
        // minutes is headroom, not a target.
        //
        // 2026-12-28: it never fitted in the Worker. A run spends the free
        // plan's ~50 subrequests on dedupe paging, source fetches and per-row
        // writes, and the isolate was killed before it could close its own
        // ledger row - the sweep then closed it as `{"killed":true}` and the job
        // had not succeeded since 2026-12-26T02:05Z. So it is handed to a runner
        // now, the way memory-consolidation and research-sweep already are. The
        // route stays for a deliberate manual call; it is not the scheduled path.
        fireAndForget: true,
        handoffWorkflow: 'ingest-tiers.yml',
        deadlineMs: 120_000,
        description: '3-tier unit ingestion (migration 065): owner workflow first, then the newest Property Finder ads, then the best 50 broker units scored against the compound AVM — every tier deduped against the ones before it. Runs at 02:05 UTC, before the night window, so the other syncs read a deduped inventory.',
    },
    {
        name: 'memory-consolidation',
        work: { counts: ['entryCount'], idleReason: 'no memory entry to consolidate' },
        window: null,
        dedupeHours: 6, // 6h of a 24h cadence: 12h was half the interval, the ratio that swallowed the ingest slot (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'daily 03:35 UTC via the Cloudflare router',
        description: 'Super Broker Memory growth pass: distills the period\'s entries into a digest + durable insights (LLM-routed via the free-provider router when enabled, stats-only otherwise). The Cloudflare router\'s 03:35 slot dispatches the consolidation workflow (it needs a runner\'s time budget), and Admin → Super Broker Memory runs it on demand.',
    },
    {
        // R16. Free capacity that is idle is spent on the business: owner units
        // first, then competitors, an operating method, marketing. It rides the
        // existing 3-hourly slot next to lead-timers and the catalog refresh —
        // no new trigger, no new secret. dedupeHours 6 is two fires of that
        // slot, so the job runs about four times a day and a retry inside the
        // window collapses into an honest skip.
        name: 'research-sweep',
        // 2026-12-25: it declares the counter it already computes. Without one,
        // R46 closed every green sweep as `no_evidence`, which is deliberately
        // not life, so the staleness guard called a working job dead and would
        // have gone on doing so for ever. `findings` is the number the run
        // prints ("findings 6") and now carries in its outcome post; a run that
        // finds nothing still counts, because the counter exists and says zero.
        work: { counts: ['findings'], idleReason: 'nothing new cleared the quality gates' },
        window: null,
        dedupeHours: 6,
        expectedEveryMinutes: 360,
        scheduleNote: '3-hourly slot, deduped to 6h',
        fireAndForget: true,
        handoffWorkflow: 'research-sweep.yml',
        description: 'Idle research (R16): owner units first, then competitors, operating method, marketing. Free providers only, findings to unified_memory key research_latest, bullets to Telegram once a day.',
    },
    {
        // 2026-12-22 (his question at 02:30: three bots, 58 tasks undone). The
        // queue is the missing piece, and this job is its pump: it takes back the
        // claims whose lease ran out and says out loud when work is ready and
        // nobody holds it. It does NOT start work — a claim belongs to a named
        // worker that will report back, and the pump inventing one would be the
        // same silence in a new place.
        //
        // It rides the 15-minute Cloudflare slot that already fires
        // tasks-reminders (cron-dispatch.ts), so the queue costs no new Cron
        // Trigger, no new secret and no second clock. dedupeHours 0 because the
        // job is idempotent and cheap: a lease sweep that runs twice sweeps
        // nothing the second time.
        name: 'work-queue',
        work: { counts: ['released', 'stopped'], idleReason: 'no claim had expired and no item was stalled' },
        window: null,
        dedupeHours: 0,
        expectedEveryMinutes: 15,
        scheduleNote: 'every 15 minutes, */15',
        description: 'Work queue pump: returns expired claims to the queue, stops an item whose claims keep dying (worker_died), and reports "ready but nobody holding it" from work_queue_board (migration 098).',
    },
    {
        name: 'client-followup',
        // 2026-12-24: this said ['considered'], and `considered` in the response is
        // an object of three numbers ({leads, requests, units}), not a count. The
        // dispatcher's readWork() accepts a number or a boolean, so it read null,
        // called the body unreadable, and recorded the job as failed twice an hour
        // while the plan was being built and stored: two queue rows, one closing as
        // the other opened. The number that means the job did work is what it
        // planned (counts.planned), not how many clients it looked at - a run that
        // considered forty clients and planned nothing did no work, and must read
        // as a skip with its idleReason, not as a success.
        work: { counts: ['counts.planned'], idleReason: 'no client needed a plan' },
        window: null,
        // Once a day is the point. The hourly WhatsApp fire carries it, and the
        // dedupe guard collapses every later fire that day into an honest skip.
        dedupeHours: 6, // 6h of a 24h cadence: the plan is proposals only, and a late fire must not skip the day (R38)
        expectedEveryMinutes: 1440,
        scheduleNote: 'once a day via the hourly slot',
        description: 'Daily client follow-up plan (owner order 2026-12-20): reads the leads and /request clients, matches each to a published unit with a real photo and price, drafts the one message, and leaves every row in /admin/client-followup waiting for approval. Plans only — it never sends, and Hermes is served approved rows only.',
    },
];

export function getAutomationJob(name: string): AutomationJob | undefined {
    return AUTOMATION_JOBS.find((job) => job.name === name);
}

export function listAutomationWindowJobs(window: AutomationWindowName): AutomationJob[] {
    return AUTOMATION_JOBS.filter((job) => job.window === window);
}

export function listAutomationJobNames(): string[] {
    return AUTOMATION_JOBS.map((job) => job.name);
}

export function listAutomationWindowNames(): AutomationWindowName[] {
    return Array.from(new Set(AUTOMATION_JOBS.map((job) => job.window).filter((w): w is AutomationWindowName => w !== null)));
}

export type DispatchTarget =
    | { kind: 'window'; window: AutomationWindowName; jobs: AutomationJob[] }
    | { kind: 'job'; job: AutomationJob };

/**
 * Resolve a dispatcher path segment into either a window group or a single
 * job. Returns null for unknown targets so the route can answer with an
 * honest 404 that lists everything that exists.
 */
export function resolveDispatchTarget(target: string): DispatchTarget | null {
    if (target === 'night' || target === 'morning') {
        return { kind: 'window', window: target, jobs: listAutomationWindowJobs(target) };
    }
    const job = getAutomationJob(target);
    return job ? { kind: 'job', job } : null;
}
