#!/usr/bin/env node
/**
 * The brain — one file, always generated.
 *
 * WHY THIS EXISTS. A hand-written description of a running system is wrong
 * within a week, and a wrong description is worse than none because people
 * trust it. So nobody types this file. A job rebuilds it from the system
 * itself — the dispatcher registry, the run ledger, the workflow files, the
 * agent tree, the routes on disk, the migration chain, the decisions log — and
 * writes what is true at this commit.
 *
 * TWO RULES, ENFORCED HERE:
 *
 *   1. Never fail silently into a stale file. Every section carries its own
 *      source status and read time. A source that cannot be read is rendered
 *      as UNREADABLE with the error, the file is still written so the artefact
 *      tells the truth, and this process exits non-zero so the run is red.
 *   2. Measured is not described. Anything queryable is rendered from the
 *      query and marked `measured`. A model may only write the one-line
 *      summary at the top of a section, and those lines are prefixed
 *      `> summary:` so a reader can tell which lines were counted and which
 *      were described.
 *
 * IT CARRIES ITS OWN DATE. The first block of the file is a stamp: when this
 * build ran in Cairo time, which commit it describes, and what changed since
 * the last published brain. Nobody types that stamp - a stamp a person has to
 * remember to edit is wrong within a week, and a wrong date is worse than no
 * date because it gets trusted. `--check` compares the content and ignores the
 * stamp, so a rebuild that changed nothing is still a no-op.
 *
 * HIS ORDERS ARE DATA. `brain/decisions/*.json` holds one JSON object per file
 * (append-only). The brain renders them; the build job refuses a diff that removes or
 * rewrites an existing decision. He never edits the brain — he states an intent,
 * an agent adds a decision file, and the artefact follows.
 *
 * Usage:  node scripts/brain/build.mjs [--check]
 *           --check   render and compare, write nothing (CI no-op guard)
 * Exit:   0 all sources read · 1 at least one source unreadable
 */

import { decisionsAsJsonl } from './decisions.mjs';
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const APP = path.join(ROOT, 'apps', 'sierra-estates-realty');
const CHECK_ONLY = process.argv.includes('--check');
const NOW = new Date();
const READ_AT = NOW.toISOString().replace(/\.\d{3}Z$/, 'Z');

/* ─────────────────────────── small helpers ─────────────────────────── */

function read(relPath) {
  const full = path.join(ROOT, relPath);
  return existsSync(full) ? readFileSync(full, 'utf8') : null;
}

function list(relPath, filter = () => true) {
  const full = path.join(ROOT, relPath);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter(filter)
    .sort();
}

function git(cmd, fallback = null) {
  try {
    return execSync(`git ${cmd}`, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return fallback;
  }
}

function ago(iso) {
  if (!iso) return 'never';
  const ms = NOW.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'unknown';
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/* ─────────────────────────── the database ──────────────────────────── */
/*
 * PostgREST, read-only. Credentials come from the environment the runner
 * provides (the same NEXT_PUBLIC and SUPABASE pair the deploy uses). When they
 * are absent the section is UNREADABLE — which is a true statement about the
 * run, not a reason to print an empty table.
 */
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  '';

async function db(table, query = '') {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return { ok: false, rows: [], error: 'no Supabase credentials in this environment' };
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: 'count=exact',
        Range: '0-999',
      },
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300).replace(/\s+/g, ' ');
      return { ok: false, rows: [], error: `HTTP ${res.status}: ${text}` };
    }
    const rows = await res.json();
    return { ok: true, rows: Array.isArray(rows) ? rows : [], error: null };
  } catch (err) {
    return { ok: false, rows: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/* ─────────────────────── the GitHub API (optional) ──────────────────── */

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const GITHUB_REPO = process.env.GITHUB_REPOSITORY || '';

async function workflowDeliveries() {
  if (!GITHUB_TOKEN || !GITHUB_REPO) {
    return { ok: false, byName: new Map(), byPath: new Map(), error: 'no GITHUB_TOKEN/GITHUB_REPOSITORY in this environment' };
  }
  const headers = { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' };
  try {
    const [runsRes, wfRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/runs?per_page=100`, { headers }),
      fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows?per_page=100`, { headers }),
    ]);
    if (!runsRes.ok) {
      return { ok: false, byName: new Map(), byPath: new Map(), error: `HTTP ${runsRes.status}` };
    }
    const runsBody = await runsRes.json();
    const byName = new Map();
    const byPath = new Map();
    const recordRun = (run) => {
      if (!run) return;
      const seenName = byName.get(run.name);
      if (!seenName || new Date(run.created_at) > new Date(seenName.created_at)) byName.set(run.name, run);
      if (run.path) {
        const seenPath = byPath.get(run.path);
        if (!seenPath || new Date(run.created_at) > new Date(seenPath.created_at)) byPath.set(run.path, run);
      }
    };
    for (const run of runsBody.workflow_runs ?? []) recordRun(run);

    // A single runs?per_page=100 page is dominated by high-frequency workflows
    // (CI, brain rebuilds), leaving low-frequency workflows as "never seen".
    // Query the latest run per missing workflow directly so all workflows report accurately.
    if (wfRes.ok) {
      const wfBody = await wfRes.json();
      const missing = (wfBody.workflows ?? []).filter(
        (wf) => wf.id && !byPath.has(wf.path) && !byName.has(wf.name),
      );
      const BATCH = 10;
      for (let i = 0; i < missing.length; i += BATCH) {
        const slice = missing.slice(i, i + BATCH);
        await Promise.all(
          slice.map(async (wf) => {
            try {
              const res = await fetch(
                `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${wf.id}/runs?per_page=1`,
                { headers },
              );
              if (!res.ok) return;
              const data = await res.json();
              const latest = data.workflow_runs?.[0];
              if (latest) {
                if (!latest.path && wf.path) latest.path = wf.path;
                recordRun(latest);
              }
            } catch {
              // Individual workflow lookup failure falls back to never seen.
            }
          }),
        );
      }
    }

    return { ok: true, byName, byPath, error: null };
  } catch (err) {
    return { ok: false, byName: new Map(), byPath: new Map(), error: err instanceof Error ? err.message : String(err) };
  }
}

/* ───────────────────────────── sections ────────────────────────────── */

/** 1. What this system is — the only line a model may write. */
function sectionSummary() {
  return {
    id: 'summary',
    title: 'What this system is',
    kind: 'summarised',
    status: 'ok',
    source: 'a fixed sentence, revised by hand only when the shape of the product changes',
    lines: [
      'Sierra Estates is a single Next.js application on Cloudflare Workers over one Supabase Postgres database, driven by a dispatcher of scheduled jobs and a fleet of agents, with WhatsApp, Telegram, Sheets and Property Finder as intake surfaces and the admin console as the only place a human acts.',
    ],
  };
}

/** 2. Dispatcher jobs — registry from code, history from automation_runs. */
/**
 * The dispatcher registry, read from its own source.
 *
 * WHY THIS IS NOT A REGEX OVER THE WHOLE FILE (2026-12-24). It was, and it
 * demanded `name`, `window`, `dedupeHours: <integer>` and `description` adjacent
 * and in that order. The registry then grew a decimal dedupe window (0.75 h, a
 * 45-minute guard on a 3-hour cadence), a comment between every pair of fields,
 * `expectedEveryMinutes` and `scheduleNote`, and a job whose window is `null`.
 * The regex matched NOTHING, and the section rendered "Nothing recorded." while
 * the file it reads held 19 jobs. Sources read was 9 of 9 that night: the count
 * of sources says nothing about whether their parsers matched.
 *
 * So: each object literal inside AUTOMATION_JOBS is read on its own, and each
 * field is looked for wherever it appears in that object. The shape of the
 * source is not the contract; the fields are. `records` is how many objects the
 * array holds, so a section that parses none of them can say so instead of
 * rendering an empty table that reads as "there are none".
 */
function parseJobRegistry(src) {
  // Find the ASSIGNMENT, not the first bracket after the name: the declaration
  // is `AUTOMATION_JOBS: readonly AutomationJob[] = [`, and taking the first
  // '[' landed on the `[]` of the type annotation, so the "array" was empty and
  // the parser reported 0 of 0 - the same empty section in a new costume.
  const decl = /AUTOMATION_JOBS\s*:[^=]*=\s*\[/.exec(src);
  if (!decl) return { jobs: [], records: 0 };
  const start = decl.index + decl[0].length - 1;

  // The array literal, by bracket depth, so a ']' inside a description cannot
  // end it early.
  let depth = 0;
  let end = -1;
  for (let i = start; i < src.length; i += 1) {
    if (src[i] === '[') depth += 1;
    else if (src[i] === ']') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) return { jobs: [], records: 0 };
  const body = src.slice(start, end + 1);

  // Each top-level object literal in the array, by brace depth.
  const blocks = [];
  depth = 0;
  let blockStart = -1;
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '{') {
      if (depth === 0) blockStart = i;
      depth += 1;
    } else if (body[i] === '}') {
      depth -= 1;
      if (depth === 0 && blockStart >= 0) {
        blocks.push(body.slice(blockStart, i + 1));
        blockStart = -1;
      }
    }
  }

  const str = (block, field) => {
    const m = new RegExp(`${field}:\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(block);
    return m ? m[1].replace(/\\'/g, "'") : null;
  };
  const num = (block, field) => {
    const m = new RegExp(`${field}:\\s*(-?[0-9.]+)`).exec(block);
    return m ? Number(m[1]) : null;
  };

  const jobs = [];
  for (const block of blocks) {
    const name = str(block, 'name');
    if (!name) continue;
    const window = /window:\s*null/.test(block) ? null : str(block, 'window');
    jobs.push({
      name,
      window,
      dedupeHours: num(block, 'dedupeHours'),
      expectedEveryMinutes: num(block, 'expectedEveryMinutes'),
      description: str(block, 'description'),
    });
  }
  return { jobs, records: blocks.length };
}

/** How a cadence reads in a table cell. */
function cadence(minutes) {
  if (minutes === null || minutes === undefined) return 'manual only';
  if (minutes % 1440 === 0) return `every ${minutes / 1440} d`;
  if (minutes % 60 === 0) return `every ${minutes / 60} h`;
  return `every ${minutes} min`;
}

async function sectionJobs() {
  const registry = read('apps/sierra-estates-realty/lib/server/automation-jobs.ts') || '';
  const { jobs, records } = parseJobRegistry(registry);

  const runs = await db(
    'automation_runs',
    'select=job,status,started_at,finished_at,error&order=started_at.desc&limit=500',
  );

  if (!runs.ok) {
    return {
      id: 'jobs',
      title: 'Dispatcher jobs',
      kind: 'measured',
      status: 'unreadable',
      source: 'lib/server/automation-jobs.ts (read) · automation_runs (UNREADABLE)',
      error: runs.error,
      note: `registry read from the tree: ${jobs.length} of ${records} job records; run history could not be read`,
      tablesRead: false,
      sourceRecords: records,
      matchedRecords: jobs.length,
      items: jobs.map((job) => ({
        name: job.name,
        window: job.window,
        dedupeHours: job.dedupeHours,
        expectedEveryMinutes: job.expectedEveryMinutes,
        description: job.description,
        runs: null,
        successRate: null,
        skipped: null,
        failed: null,
        lastRun: null,
      })),
    };
  }

  const byJob = new Map();
  for (const row of runs.rows) {
    const entry = byJob.get(row.job) ?? { runs: 0, ok: 0, skipped: 0, failed: 0, last: null, lastError: null };
    entry.runs += 1;
    if (row.status === 'success') entry.ok += 1;
    if (row.status === 'skipped') entry.skipped += 1;
    if (row.status === 'failed') entry.failed += 1;
    if (!entry.last || new Date(row.started_at) > new Date(entry.last)) {
      entry.last = row.started_at;
      entry.lastError = row.error ?? null;
    }
    byJob.set(row.job, entry);
  }

  const items = jobs.map((job) => {
    const hist = byJob.get(job.name) ?? { runs: 0, ok: 0, skipped: 0, failed: 0, last: null, lastError: null };
    const rate = hist.runs ? Math.round((hist.ok / hist.runs) * 100) : null;
    return {
      name: job.name,
      window: job.window,
      dedupeHours: job.dedupeHours,
      expectedEveryMinutes: job.expectedEveryMinutes,
      description: job.description,
      runs: hist.runs,
      successRate: rate,
      skipped: hist.skipped,
      failed: hist.failed,
      lastRun: hist.last,
      lastError: hist.lastError,
    };
  });

  return {
    id: 'jobs',
    title: 'Dispatcher jobs',
    kind: 'measured',
    status: 'ok',
    source: `lib/server/automation-jobs.ts · automation_runs (last ${runs.rows.length} rows, read ${READ_AT})`,
    note: `${jobs.length} of ${records} job records parsed from the registry`,
    tablesRead: true,
    sourceRecords: records,
    matchedRecords: jobs.length,
    items,
  };
}


/**
 * Research — what R16's idle budget actually brought back.
 *
 * WHY THIS SECTION EXISTS. R16 says an idle free budget goes looking for owner
 * units, a competitor, an operating method, a marketing angle, and that a
 * finding lands somewhere a person reads. Until 2026-12-27 that "somewhere" was
 * a `unified_memory` row and a Telegram digest: the ledger was write-only for
 * anyone reading the brain, and the rule's own Fix paragraph claimed a Research
 * section here that the generator never rendered. A rule whose output nobody
 * can read is a rule that cannot be checked.
 *
 * WHAT IT SHOWS. The last run: its status, the rungs it walked and what each
 * one did, and every finding with the facts that make it a finding — compound,
 * size, price — beside the page it came from. A unit with no compound cannot
 * appear here because the gate drops it before it reaches the ledger.
 */
async function sectionResearch() {
  const row = await db(
    'unified_memory',
    'select=value,updated_at&agent_id=eq.analytics&key=eq.research_latest&limit=1',
  );
  if (!row.ok) {
    return {
      id: 'research',
      title: 'Research',
      kind: 'measured',
      status: 'unreadable',
      source: 'unified_memory · analytics · research_latest (UNREADABLE)',
      error: row.error,
      items: [],
      sourceRecords: 0,
    };
  }
  const value = row.rows[0]?.value ?? null;
  if (!value) {
    return {
      id: 'research',
      title: 'Research',
      kind: 'measured',
      status: 'ok',
      source: 'unified_memory · analytics · research_latest (read)',
      note: 'the sweep has not written a run yet',
      items: [],
      sourceRecords: 0,
    };
  }
  const findings = Array.isArray(value.findings) ? value.findings : [];
  const targets = Array.isArray(value.targets) ? value.targets : [];
  const dropped = value.dropped?.reasons ?? {};
  return {
    id: 'research',
    title: 'Research',
    kind: 'measured',
    status: 'ok',
    source: `unified_memory · analytics · research_latest (read ${READ_AT})`,
    note: `last run ${value.run_at ?? 'unknown'} · status ${value.status ?? 'unknown'} · provider ${value.provider ?? 'none'} · cost ${value.cost_tier ?? 'unknown'}`,
    tablesRead: true,
    sourceRecords: findings.length,
    matchedRecords: findings.length,
    run: {
      at: value.run_at ?? null,
      status: value.status ?? null,
      provider: value.provider ?? null,
      lanes: targets.map((t) => ({ id: t.id, state: t.state, findings: t.findings, fetched: t.fetched, sources: t.sources, note: t.note ?? null })),
      dropped: Object.entries(dropped).map(([reason, count]) => ({ reason, count })),
      pending: typeof value.pending_count === 'number' ? value.pending_count : null,
      bookScope: value.book_scope ?? null,
      areaScope: value.area_scope ?? null,
    },
    items: findings.map((f) => ({
      target: f.target ?? null,
      title: f.title ?? null,
      compound: f.compound ?? null,
      area: f.area ?? null,
      size: f.size_m2 ?? null,
      price: f.price_egp ?? null,
      lane: f.lane ?? f.owner_lane ?? null,
      source: f.source ?? f.source_url ?? null,
      listing: f.listing_url ?? null,
      posted: f.posted_at ?? null,
    })),
  };
}

/** 3. GitHub workflows — schedules from the tree, deliveries from the API. */
async function sectionWorkflows() {
  const files = list('.github/workflows', (f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  const parsed = [];
  for (const file of files) {
    const text = read(`.github/workflows/${file}`) || '';
    const name = (text.match(/^name:\s*(.+)$/m) || [])[1]?.trim() ?? file;
    const crons = text
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .flatMap((line) => [...line.matchAll(/-\s*cron:\s*'([^']+)'/g)].map((c) => c[1]));
    parsed.push({ file, name, crons });
  }
  const deliveries = await workflowDeliveries();

  if (!deliveries.ok) {
    return {
      id: 'workflows',
      title: 'GitHub workflows',
      kind: 'measured',
      status: 'unreadable',
      source: `.github/workflows (read) · GitHub Actions API (UNREADABLE: ${deliveries.error})`,
      error: deliveries.error,
      note: `schedules read from the tree: ${parsed.length} workflows, ${parsed.filter((w) => w.crons.length).length} with a cron`,
      sourceRecords: files.length,
      items: parsed,
    };
  }

  const items = parsed.map((w) => {
    const last = deliveries.byPath?.get(`.github/workflows/${w.file}`) ?? deliveries.byName.get(w.name) ?? null;
    return {
      name: w.name,
      file: w.file,
      crons: w.crons,
      lastRun: last?.created_at ?? null,
      lastStatus: last ? `${last.status}/${last.conclusion ?? '-'}` : 'never seen',
    };
  });

  return {
    id: 'workflows',
    title: 'GitHub workflows',
    kind: 'measured',
    status: 'ok',
    source: `.github/workflows (read) · GitHub Actions API (read ${READ_AT})`,
    sourceRecords: files.length,
    items,
  };
}

/** 4. Agents — the tree says which exist, the tables say which have run. */
async function sectionAgents() {
  const dirs = list('apps/agents', (f) => {
    if (f.startsWith('_') || f.startsWith('.')) return false;
    try {
      return statSync(path.join(ROOT, 'apps/agents', f)).isDirectory();
    } catch {
      return false;
    }
  });
  const registry = await db('agents_registry', 'select=name,status,description,last_pulse,last_error&limit=200');
  const executions = await db('agent_executions', 'select=agent_name,status,created_at&order=created_at.desc&limit=500');

  const ok = registry.ok && executions.ok;
  const lastBy = new Map();
  for (const row of executions.rows ?? []) {
    if (!lastBy.has(row.agent_name)) lastBy.set(row.agent_name, row);
  }
  const regByName = new Map((registry.rows ?? []).map((r) => [r.name, r]));

  // The tree says which agents exist as directories. The registry says which
  // agents are allowed to run, and a fleet agent is a row rather than a
  // directory. The table is the union of the two: without it, seven registered
  // agents are invisible in the one file that is supposed to list them.
  const registryOnly = [...regByName.keys()].filter((name) => !dirs.includes(name)).sort();
  const items = [...dirs, ...registryOnly].map((dir) => {
    const reg = regByName.get(dir) ?? null;
    const last = lastBy.get(dir) ?? null;
    return {
      agent: dir,
      purpose: reg?.description ?? null,
      registered: Boolean(reg),
      lastRun: last?.created_at ?? null,
      lastStatus: last?.status ?? (reg ? reg.status : 'never recorded'),
      lastError: reg?.last_error ?? null,
    };
  });

  return {
    id: 'agents',
    title: 'Agents',
    kind: 'measured',
    status: ok ? 'ok' : 'unreadable',
    source: ok
      ? `apps/agents (read) · agents_registry + agent_executions (read ${READ_AT})`
      : `apps/agents (read) · ${!registry.ok ? `agents_registry UNREADABLE: ${registry.error}` : ''}${!executions.ok ? ` agent_executions UNREADABLE: ${executions.error}` : ''}`.trim(),
    error: ok ? null : registry.error || executions.error,
    note: `${dirs.length} agent directories on disk, ${registryOnly.length} agents that are registry rows only; ${ok ? `${regByName.size} registered, ${lastBy.size} with at least one execution` : 'runtime tables unreadable'}`,
    tablesRead: ok,
    sourceRecords: dirs.length,
    items,
  };
}

/** 5. Routes that touch production — a scan of the tree, not a runtime fact. */
function sectionRoutes() {
  const base = path.join(APP, 'app', '(en)', 'api');
  const routes = [];
  const WRITE = /insertRecord|upsertRecord|updateRecord|deleteRecord|\.insert\(|\.upsert\(|\.update\(|\.delete\(/;
  const READ = /listRecords|getRecord|select=|\bfetch\(/;

  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') {
        const rel = path.relative(APP, full).split(path.sep).join('/');
        const text = readFileSync(full, 'utf8');
        routes.push({
          route: '/' + rel.replace(/^app\//, '').replace(/\/route\.ts$/, ''),
          writes: WRITE.test(text),
          reads: READ.test(text),
        });
      }
    }
  }
  walk(base);

  const writers = routes.filter((r) => r.writes);
  return {
    id: 'routes',
    title: 'Routes that touch production data',
    kind: 'measured',
    status: 'ok',
    source: `a scan of apps/sierra-estates-realty/app/(en)/api/**/route.ts at ${git('rev-parse --short HEAD', 'unknown')}`,
    note: `${routes.length} API routes; ${writers.length} write`,
    sourceRecords: routes.length,
    items: writers,
  };
}

/** 6. Schema and migrations — what exists on disk, what is applied in the ledger. */
async function sectionSchema() {
  const root = list('supabase/migrations', (f) => f.endsWith('.sql'));
  const mirror = list('apps/sierra-estates-realty/supabase/migrations', (f) => f.endsWith('.sql'));
  const missingMirror = root.filter((f) => !mirror.includes(f));
  const ledger = await db('schema_migrations', 'select=name,checksum,applied_at&order=name.desc&limit=500');

  const applied = new Set((ledger.rows ?? []).map((r) => r.name));
  const newest = root.slice(-6);

  return {
    id: 'schema',
    title: 'Schema and migrations',
    kind: 'measured',
    status: ledger.ok ? 'ok' : 'unreadable',
    source: ledger.ok
      ? `supabase/migrations (read) · schema_migrations (read ${READ_AT})`
      : `supabase/migrations (read) · schema_migrations UNREADABLE: ${ledger.error}`,
    error: ledger.ok ? null : ledger.error,
    note: `${root.length} migrations on disk, ${missingMirror.length} without an app mirror${ledger.ok ? `, ${applied.size} recorded as applied` : ''}`,
    sourceRecords: root.length,
    items: newest.map((name) => ({
      migration: name,
      mirrored: !missingMirror.includes(name),
      applied: ledger.ok ? applied.has(name) : null,
    })),
  };
}

/** 7. Decisions — append-only data, rendered, never edited by the generator. */
function sectionDecisions() {
  // One file per decision since 2026-12-24 (see scripts/brain/decisions.mjs):
  // the single append-only file conflicted on every second pull request, because
  // GitHub's merge does not run the union driver .gitattributes asked for.
  const read = decisionsAsJsonl(ROOT);
  const raw = read.ok ? read.text : null;
  if (raw === null) {
    return {
      id: 'decisions',
      title: 'Decisions and orders',
      kind: 'measured',
      status: 'unreadable',
      source: 'brain/decisions (missing)',
      error: 'brain/decisions does not exist',
      items: [],
    };
  }
  const items = [];
  const bad = [];
  raw.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const row = JSON.parse(trimmed);
      if (!row.at || !row.order) throw new Error('missing at/order');
      items.push(row);
    } catch (err) {
      bad.push(`line ${index + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const nonEmpty = raw.split('\n').filter((line) => line.trim()).length;
  return {
    id: 'decisions',
    title: 'Decisions and orders',
    kind: 'measured',
    status: bad.length ? 'unreadable' : 'ok',
    source: `brain/decisions/*.json · ${items.length} decisions`,
    error: bad.length ? bad.join('; ') : null,
    sourceRecords: nonEmpty,
    matchedRecords: items.length,
    items,
  };
}

/** 8. Known defects — a data file, append-only, rendered like the decisions. */
function sectionDefects() {
  const raw = read('brain/known-defects.jsonl');
  if (raw === null) {
    return {
      id: 'defects',
      title: 'Known defects',
      kind: 'measured',
      status: 'ok',
      source: 'brain/known-defects.jsonl (not present)',
      items: [],
    };
  }
  const items = [];
  const bad = [];
  raw.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const row = JSON.parse(trimmed);
      if (!row.defect || !row.where) throw new Error('missing defect/where');
      items.push(row);
    } catch (err) {
      bad.push(`line ${index + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  const nonEmpty = raw.split('\n').filter((line) => line.trim()).length;
  return {
    id: 'defects',
    title: 'Known defects',
    kind: 'measured',
    status: bad.length ? 'unreadable' : 'ok',
    source: `brain/known-defects.jsonl · ${items.length} lines`,
    error: bad.length ? bad.join('; ') : null,
    sourceRecords: nonEmpty,
    matchedRecords: items.length,
    items,
  };
}

/** 9. Blocked — the same file, filtered to what is waiting on someone. */
function sectionBlocked(decisions) {
  const blocked = (decisions.items ?? []).filter((d) => d.blocked_on);
  return {
    id: 'blocked',
    title: 'Blocked',
    kind: 'measured',
    status: decisions.status,
    source: 'brain/decisions/*.json, entries carrying blocked_on',
    items: blocked.map((d) => ({ at: d.at, order: d.order, blocked_on: d.blocked_on, ref: d.ref ?? null })),
  };
}

/* ───────────────────────────── the stamp ───────────────────────────── */

// Cairo is his clock. He reads this on a phone at six in the morning, and a UTC
// stamp names the wrong day for two hours every night. The digits stay Latin
// because that is how he writes: Arabic words, Latin numbers.
const CAIRO_TZ = 'Africa/Cairo';

function cairoClock(now) {
  const day = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: CAIRO_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  const time = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: CAIRO_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(now);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: CAIRO_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return {
    day,
    time,
    local: `${date} ${clock}`,
    slug: `${date.replace(/-/g, '')}-${clock.replace(':', '')}`,
  };
}

const STAMP_OPEN = '<!-- BRAIN-STAMP:START -->';
const STAMP_CLOSE = '<!-- BRAIN-STAMP:END -->';

/** The stamp is the only part of the file that moves when nothing else did. */
function stripStamp(markdown) {
  const start = markdown.indexOf(STAMP_OPEN);
  const end = markdown.indexOf(STAMP_CLOSE);
  if (start < 0 || end < start) return markdown;
  return markdown.slice(0, start) + markdown.slice(end + STAMP_CLOSE.length);
}

/** `## ` sections in order, as a title -> body map. The stamp sits above the
 *  first heading, so it never shows up here. */
function sectionsOf(markdown) {
  const map = new Map();
  if (!markdown) return map;
  let title = null;
  let buf = [];
  const flush = () => {
    if (title) map.set(title, buf.join('\n').trim());
    buf = [];
  };
  for (const line of markdown.split('\n')) {
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) {
      flush();
      title = heading[1].trim();
      continue;
    }
    if (title) buf.push(line);
  }
  flush();
  return map;
}

function bulletsIn(body) {
  return body ? (body.match(/^- /gm) ?? []).length : 0;
}

function shortSha(sha) {
  return typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : sha;
}

/**
 * What changed since the brain that is committed right now. Everything here is
 * derived - section bodies compared, decisions counted, commits between the old
 * and the new - because the alternative is a human writing a change note that
 * goes stale the first time they are tired.
 */
function changeLines(previousMarkdown, currentMarkdown, previousCommit) {
  if (!previousMarkdown) {
    return {
      ar: 'أول إصدار بالختم — مفيش نسخة سابقة أقارن بيها',
      en: 'first stamped build: there is no previous brain to compare against',
      previous: null,
    };
  }
  const before = sectionsOf(previousMarkdown);
  const after = sectionsOf(currentMarkdown);
  const added = [...after.keys()].filter((t) => !before.has(t));
  const removed = [...before.keys()].filter((t) => !after.has(t));
  const changed = [...after.keys()].filter((t) => before.has(t) && before.get(t) !== after.get(t));
  const decisionDelta =
    bulletsIn(after.get('Decisions and orders')) - bulletsIn(before.get('Decisions and orders'));
  const commits = previousCommit ? git(`rev-list --count ${previousCommit}..HEAD`, '') : '';

  const en = [];
  const ar = [];
  if (decisionDelta > 0) {
    en.push(`${decisionDelta} new decision${decisionDelta === 1 ? '' : 's'}`);
    ar.push(`${decisionDelta} قرار جديد`);
  }
  if (decisionDelta < 0) {
    en.push(`${-decisionDelta} decision${decisionDelta === -1 ? '' : 's'} removed`);
    ar.push(`${-decisionDelta} قرار اتشال`);
  }
  if (added.length) {
    en.push(`new sections: ${added.join(' · ')}`);
    ar.push(`أقسام جديدة: ${added.join(' · ')}`);
  }
  if (removed.length) {
    en.push(`sections gone: ${removed.join(' · ')}`);
    ar.push(`أقسام اتشالت: ${removed.join(' · ')}`);
  }
  if (changed.length) {
    en.push(`sections changed: ${changed.join(' · ')}`);
    ar.push(`أقسام اتغيّرت: ${changed.join(' · ')}`);
  }
  if (commits && commits !== '0') {
    en.push(`${commits} commit${commits === '1' ? '' : 's'} in the repo since then`);
    ar.push(`${commits} كوميت في الريبو من ساعتها`);
  }

  return {
    ar: ar.length ? ar.join(' · ') : 'مفيش تغيير في المحتوى — إعادة البناء دي حرّكت الساعة بس',
    en: en.length ? en.join(' · ') : 'nothing changed in the content: this rebuild only moved the clock',
    previous: {
      at: (previousMarkdown.match(/^- \*\*Rebuilt:\*\*\s*(.+)$/m) ?? [])[1] ?? null,
      commit: previousCommit ?? null,
    },
  };
}

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whole sections lifted out of a file that already owns them, so the portable
 * copy cannot drift from the original: `AGENTS.md` owns how to work here and
 * `OWNERS.md` owns the lanes. Headings are demoted one level on the way in -
 * a `## ` heading here would become a brain section, and every agent's
 * brain-read record would go stale for a paragraph that is not new state.
 */
function pullSections(relPath, titles) {
  const text = repairMojibake(read(relPath) ?? '');
  if (!text) return [];
  const lines = text.split('\n');
  const pulled = [];
  for (const title of titles) {
    let start = -1;
    let level = 6;
    for (let i = 0; i < lines.length; i += 1) {
      const heading = lines[i].match(/^(#{1,6})\s+(.+?)\s*$/);
      if (heading && heading[2].trim().toLowerCase() === title.toLowerCase()) {
        start = i;
        level = heading[1].length;
        break;
      }
    }
    if (start < 0) continue;
    const body = [];
    for (const line of lines.slice(start + 1)) {
      const heading = line.match(/^(#{1,6})\s+/);
      // A heading at the same level or above ends the section. A deeper one
      // belongs to it and stays.
      if (heading && heading[1].length <= level) break;
      body.push(line);
    }
    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    if (body.length) pulled.push({ title, source: relPath, lines: body });
  }
  return pulled;
}

/**
 * `AGENTS.md` carries six em dashes that were written on Windows and saved
 * twice-encoded, so the file literally holds the four characters that render
 * as an em dash. Copying that into a portable document hands a reader garbage,
 * so the one sequence that occurs is put back to the character it was meant to
 * be. Nothing else is touched: his words stay his words.
 */
function repairMojibake(text) {
  return text.split('ΓÇö').join('—');
}

/**
 * Claims somebody made and nobody has confirmed. Append-only like the other two
 * files, and rendered as suggestions and nothing else: his rule is that an
 * unconfirmed line must never be read back as though it were established, so
 * the only place these can appear is under a heading that says so.
 */
function suggestions() {
  const text = read('brain/suggestions.jsonl');
  if (!text) return { items: [], broken: 0 };
  const items = [];
  let broken = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.claim === 'string' && parsed.claim.trim()) {
        items.push({
          at: typeof parsed.at === 'string' ? parsed.at : '',
          by: typeof parsed.by === 'string' ? parsed.by : 'unknown',
          claim: parsed.claim.trim(),
          evidence: typeof parsed.evidence === 'string' ? parsed.evidence.trim() : '',
          ref: typeof parsed.ref === 'string' ? parsed.ref : null,
        });
      } else {
        broken += 1;
      }
    } catch {
      broken += 1;
    }
  }
  return { items, broken };
}

/**
 * The identity block from `PROJECT.md`, between its CANONICAL markers (2026-12-28).
 *
 * The brain is what an agent reads first, and until now it carried no project
 * ref, no sheet id and no tab - so the fleet could read the whole map and still
 * not know which database it describes. The facts are lifted from the file that
 * owns them, at build time, and never restated here: change PROJECT.md and this
 * follows on the next rebuild.
 */
function canonicalFacts() {
  const text = repairMojibake(read('PROJECT.md') ?? '');
  const start = text.indexOf('<!-- CANONICAL:START');
  const end = text.indexOf('<!-- CANONICAL:END -->');
  if (start === -1 || end === -1 || end < start) return [];
  const block = text.slice(start, end).replace(/<!--[\s\S]*?-->/g, '');
  return block
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
}

/** The instruction half of the export: the rules, the lanes, the checks. */
function guide() {
  return [
    ...pullSections('AGENTS.md', [
      'The rules that are not negotiable',
      'Migrations are one sequence',
      'Every pull request names its areas',
      'Ground truth',
      'Checks before you call it done',
      'Before you conclude',
      'Secret Safety',
    ]),
    ...pullSections('OWNERS.md', ['Lanes, first', 'Claims']),
  ];
}

/* ───────────────────────────── rendering ───────────────────────────── */


function renderMarkdown(sections, meta) {
  const out = [];

  // THE STAMP IS THE FIRST BLOCK. Anything above it would be the first thing a
  // reader sees and the first thing that goes stale.
  out.push(STAMP_OPEN);
  out.push(`> **آخر تحديث: ${meta.cairo.day}، الساعة ${meta.cairo.time} (توقيت القاهرة)**`);
  out.push(`> **${meta.version}** · UTC ${meta.generatedAt} · content \`${meta.contentHash}\``);
  out.push('>');
  out.push(`> **اللي اتغيّر في التحديث ده:** ${meta.change.ar}`);
  out.push(`> **What changed in this update:** ${meta.change.en}`);
  if (meta.change.previous && meta.change.previous.at) {
    out.push(
      `> **النسخة اللي قبله:** ${meta.change.previous.at}${meta.change.previous.commit ? ` · \`${shortSha(meta.change.previous.commit)}\`` : ''}`,
    );
  }
  out.push('');
  out.push(`- **Rebuilt:** ${meta.generatedAt}`);
  out.push(`- **Commit:** \`${meta.sourceCommit}\`${meta.sourceSubject ? ` — ${meta.sourceSubject}` : ''}`);
  out.push(`- **Sources:** ${meta.sourcesOk} of ${meta.sourcesTotal} read${meta.sourcesOk < meta.sourcesTotal ? ' — **some could not be read, see the sections marked UNREADABLE**' : ''}`);
  out.push(`- **Last update (Cairo):** ${meta.cairo.local}`);
  out.push(`- **Version:** \`${meta.version}\``);
  out.push(`- **Content:** \`${meta.contentHash}\``);
  out.push(`- **Unconfirmed suggestions:** ${meta.suggestions.items.length}`);
  out.push(STAMP_CLOSE);
  out.push('');

  out.push('# The brain');
  out.push('');
  out.push('> Generated. Nobody types this file. Rebuilt from the system by `scripts/brain/build.mjs`');
  out.push('> and committed by `.github/workflows/brain.yml`. To change it, append a line to');
  out.push('> `brain/decisions/*.json` and run the rebuild — do not edit this file.');
  out.push('');

  // THE MANIFEST: the paragraph set that lets an agent that has never seen this
  // repo work from this file alone. No `## ` heading on purpose - a heading here
  // would become a section, and every agent's brain-read record would go stale.
  out.push('<!-- BRAIN-MANIFEST:START -->');
  out.push(
    '**What this file is.** The brain of Sierra Estates in one file: what the system is, every lane and whether it ran, the routes that touch production data, the schema and its migrations, the decisions he has given, the known defects, and what is blocked. It is generated from the system and never typed, so it can be trusted only as far as its stamp is fresh.',
  );
  out.push('');
  out.push(
    '**How to read it.** The stamp above says when this was rebuilt, in Cairo time, what changed in that rebuild, and which commit it describes. Every `## ` section names its own `source:` - the file or query it was read from. `<!-- measured -->` means the lines under it were counted, not described. `> summary:` is the one line in a section a model wrote. A section marked UNREADABLE names the source that failed and why; the rest of the file is still true.',
  );
  out.push('');
  out.push(
    '**What is authoritative.** `brain/decisions/*.json` holds his orders, one JSON object per file: Arabic stays Arabic and English data stays English. `brain/known-defects.jsonl` holds the defect register. This file renders both; it never invents either. Anything under a heading that says it is unconfirmed is a suggestion, not a fact, and nothing below may be quoted as his.',
  );
  out.push('');
  out.push(
    '**What it is not.** No secrets, keys or tokens; no customer records. It describes the system, it is not a copy of it.',
  );
  out.push('');
  if (meta.evalsPresent) {
    out.push(
      '**The decision pipeline.** The rules of the decision pipeline and the golden set that scores them live in `evals/brain-golden/` in this repo: 56 cases, `run-eval.mjs` scores them, `verify-cases.mjs` checks them against the code. They are not repeated here.',
    );
    out.push('');
  }
  out.push(
    '**Is it current?** Compare the stamp to the clock. `node scripts/brain/build.mjs --check` exits 0 when the content matches what this commit would generate and 3 when it would change. To rebuild: `node scripts/brain/build.mjs` - it writes this file and nothing else.',
  );
  out.push('<!-- BRAIN-MANIFEST:END -->');
  out.push('');

  // THE IDENTITY. Lifted from PROJECT.md at build time, because the map is
  // useless to an agent that cannot tell which database and which sheet it maps.
  const facts = canonicalFacts();
  if (facts.length > 0) {
    out.push('## The system, in facts');
    out.push('');
    out.push('> Copied at build time from `PROJECT.md`, "The system, in facts". Change it there, never here.');
    out.push('');
    out.push(...facts);
    out.push('');
  }

  // THE INSTRUCTIONS. He wants one file he can drop into any agent as CLAUDE.md
  // or AGENTS.md: this is the half that tells a new agent how to work here. The
  // rules and the lanes are lifted from the files that own them at build time.
  out.push('<!-- BRAIN-GUIDE:START -->');
  out.push('### How to work from this file');
  out.push('');
  out.push(
    '- This is the whole brain of Sierra Estates in one document. Dropped in as `CLAUDE.md` or `AGENTS.md`, an agent that has never seen this repo can work from it: the instructions come first, the measured state comes after.',
  );
  out.push(
    '- Read the stamp, then the rules, then the state. The stamp says how current this is; if it is old, say so before you act on it.',
  );
  out.push(
    '- The rules and the lanes below are copied from `AGENTS.md` and `OWNERS.md` at build time, verbatim. They are not restated here: change those files and this one follows on the next rebuild.',
  );
  out.push(
    '- Work one lane at a time. The `## Agents` section below says which lanes exist and when each last ran; `OWNERS.md` says who claimed what.',
  );
  out.push(
    '- Branch, pull request, green CI. Nothing in this file overrides a rule in `RULES.md`, which carries the real failure behind each rule.',
  );
  out.push('');
  out.push('### Adding what you learn');
  out.push('');
  out.push(
    'If you learn something about this project that this file does not already say, add it here. Do not leave it in a conversation: the next reader has no conversation.',
  );
  out.push('');
  out.push('Three tiers. They never mix, and you always say which one you are quoting.');
  out.push('');
  out.push(
    '1. **Measured** - counted from the system at the commit in the stamp, in the `## ` sections below. You do not write these. The generator does, and they are true only until the system moves.',
  );
  out.push(
    '2. **Confirmed** - something he said. It goes in `brain/decisions/*.json`, one JSON object per file, and it renders under `## Decisions and orders`. You may add a file for a decision you heard from him, with his words and the date. You may not turn your own conclusion into an order.',
  );
  out.push(
    '3. **Suggestion** - everything else you think you have learned: a defect you suspect, a rule that looks wrong, a number you could not verify, a pattern you noticed. It goes in `brain/suggestions.jsonl`, one JSON object per line, with `at`, `by`, `claim` and `evidence`. It renders below this paragraph, marked `[unconfirmed]`.',
  );
  out.push('');
  out.push(
    '**An unconfirmed suggestion is never read back as though it were established.** When you cite something from this file, cite its tier: measured, his, or unconfirmed. If a suggestion turns out to be wrong it is removed by whoever settles it, not quietly left where the next reader will find it.',
  );
  out.push('');
  out.push(
    '**Who promotes a suggestion.** He does, and nothing promotes itself. A suggestion becomes a fact in one of two ways: he says it, and it becomes a file in `brain/decisions/*.json`; or the generator measures it, and it appears in a `## ` section. Until one of those happens it stays a suggestion, however obvious it looks.',
  );
  out.push('');
  if (meta.suggestions && meta.suggestions.items.length) {
    out.push(`### Suggestions, unconfirmed (${meta.suggestions.items.length})`);
    out.push('');
    out.push(
      '_each line below is a claim somebody made and nobody has confirmed: read it as a question, not as a fact, and never as his words_',
    );
    out.push('');
    for (const s of meta.suggestions.items) {
      const who = `${s.at ? `${s.at} · ` : ''}${s.by}`;
      const evidence = s.evidence ? ` — _evidence: ${s.evidence}_` : '';
      out.push(`- **[unconfirmed]** ${who} · ${s.claim}${evidence}${s.ref ? ` (${s.ref})` : ''}`);
    }
    out.push('');
  } else {
    out.push('_No unconfirmed suggestions at this build._');
    out.push('');
  }
  for (const section of meta.guide ?? []) {
    out.push(`### ${section.title}`);
    out.push('');
    out.push(`_copied verbatim from \`${section.source}\` at build time_`);
    out.push('');
    out.push(...section.lines);
    out.push('');
  }
  out.push('<!-- BRAIN-GUIDE:END -->');
  out.push('');

  // THE STATE. Everything below is read from the system at the commit in the
  // stamp: counted, not described. This is the half that goes stale.
  out.push(
    '**The state of the system at this commit.** Everything below is read from the system at the commit named in the stamp - counted, not described.',
  );
  out.push('');

  for (const section of sections) {
    out.push(`## ${section.title}`);
    out.push('');
    out.push(`\`source: ${section.source}\``);
    out.push('');
    if (section.status !== 'ok') {
      out.push(`**UNREADABLE at ${READ_AT}** — ${section.error ?? 'unknown error'}`);
      out.push('');
    }
    if (section.kind === 'summarised') {
      for (const line of section.lines ?? []) out.push(`> summary: ${line}`);
      out.push('');
      continue;
    }
    out.push('<!-- measured -->');
    if (section.note) out.push(`_${section.note}_`);
    if (section.note) out.push('');
    // A parser that matched SOME of what the source holds says so too: a table
    // that silently drops half the records reads exactly like a complete one.
    if (
      typeof section.matchedRecords === 'number' &&
      typeof section.sourceRecords === 'number' &&
      section.matchedRecords > 0 &&
      section.matchedRecords < section.sourceRecords
    ) {
      out.push(
        `**PARSER MATCHED ${section.matchedRecords} OF ${section.sourceRecords} records** in the source. The rest are not in the table below, which is a parser gap in \`scripts/brain/build.mjs\`, not an absence of data.`,
      );
      out.push('');
    }
    out.push(...renderItems(section));
    out.push('');
  }
  return out.join('\n');
}

function renderItems(section) {
  const items = section.items ?? [];
  if (!items.length) {
    // A PARSER THAT MATCHES NOTHING IS NOT AN EMPTY SOURCE (2026-12-24).
    // "Nothing recorded." is a true sentence about a table with no rows and a
    // false one about a file with nineteen records whose parser broke. The two
    // read identically, so the file said the dispatcher had no jobs while the
    // registry held nineteen. When the source holds records and this section
    // rendered none, say which of the two happened.
    if (section.sourceRecords > 0) {
      return [
        `**PARSER FAILED - 0 of ${section.sourceRecords} records matched.** The source holds ${section.sourceRecords} records and this section rendered none of them. That is a failure of the parser in \`scripts/brain/build.mjs\`, not an absence of data: do not read this section as "there are none".`,
      ];
    }
    return ['_Nothing recorded._'];
  }

  switch (section.id) {
    case 'jobs':
      // The skipped column is not decoration (2026-12-24). A run that answered
      // and moved nothing is recorded `skipped` with its reason, so a job that
      // has been green for months while doing nothing shows a full skipped
      // column here instead of a success rate that looks healthy.
      return [
        '| job | window | dedupe | cadence | runs | ok | skipped | failed | last run |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        ...items.map(
          (j) =>
            `| \`${j.name}\` | ${j.window ?? '—'} | ${j.dedupeHours === null || j.dedupeHours === undefined ? '—' : `${j.dedupeHours} h`} | ${cadence(j.expectedEveryMinutes)} | ${
              j.runs === null ? 'unreadable' : j.runs
            } | ${j.runs === null ? 'unreadable' : j.ok ?? (j.successRate === null || j.successRate === undefined ? '—' : `${j.successRate}%`)} | ${
              j.runs === null ? 'unreadable' : j.skipped ?? '—'
            } | ${j.runs === null ? 'unreadable' : j.failed ?? '—'} | ${
              j.runs === null ? 'unreadable' : j.lastRun ? `${j.lastRun} (${ago(j.lastRun)})` : 'never'
            } |`,
        ),
      ];
    case 'workflows':
      return [
        '| workflow | cron | last delivery | status |',
        '| --- | --- | --- | --- |',
        ...items.map(
          (w) =>
            `| ${w.name} | ${w.crons?.length ? w.crons.map((c) => `\`${c}\``).join(', ') : '—'} | ${
              section.status !== 'ok' ? 'unreadable' : w.lastRun ? `${w.lastRun} (${ago(w.lastRun)})` : 'never seen'
            } | ${section.status !== 'ok' ? 'unreadable' : w.lastStatus ?? '—'} |`,
        ),
      ];
    case 'agents':
      return [
        '| agent | what it is for | last run | status |',
        '| --- | --- | --- | --- |',
        ...items.map(
          (a) =>
            `| \`${a.agent}\` | ${a.purpose ?? (a.registered ? '—' : 'not registered — has never reported')} | ${
              a.lastRun ? `${a.lastRun} (${ago(a.lastRun)})` : section.tablesRead === false ? 'unreadable' : 'never'
            } | ${section.tablesRead === false ? 'unreadable' : a.lastStatus ?? '—'} |`,
        ),
      ];
    case 'research': {
      const run = section.run ?? {};
      const out = [];
      if (run.at) {
        out.push(
          `Last run \`${run.at}\` — status **${run.status ?? 'unknown'}** · provider \`${run.provider ?? 'none'}\`${run.pending != null ? ` · ${run.pending} finding(s) still waiting for the digest` : ''}`,
        );
        out.push('');
        out.push('| rung | pages read | findings | state | note |');
        out.push('| --- | --- | --- | --- | --- |');
        for (const lane of run.lanes ?? []) {
          out.push(
            `| ${lane.id} | ${lane.fetched}/${lane.sources} | ${lane.findings} | ${lane.state} | ${lane.note ?? '—'} |`,
          );
        }
        if (run.dropped?.length) {
          out.push('');
          out.push(`_dropped by a gate: ${run.dropped.map((d) => `${d.reason} ${d.count}`).join(' · ')}_`);
        }
        if (run.bookScope) {
          out.push('');
          out.push(`_book check: ${run.bookScope} · areas: ${run.areaScope ?? 'unknown'}_`);
        }
        out.push('');
        out.push('| compound | size | price | lane | source |');
        out.push('| --- | --- | --- | --- | --- |');
        for (const f of items) {
          const price = typeof f.price === 'number' ? `${f.price.toLocaleString('en-US')} EGP` : '—';
          const size = f.size != null ? `${f.size} m²` : '—';
          out.push(
            `| ${f.compound ?? '**no compound**'} | ${size} | ${price} | \`${f.lane ?? '—'}\` | ${f.source ? `<${f.source}>` : '—'} |`,
          );
        }
        return out;
      }
      return items.map((i) => `- ${JSON.stringify(i)}`);
    }
    case 'routes':
      return [
        '| route | writes |',
        '| --- | --- |',
        ...items.map((r) => `| \`${r.route}\` | ${r.writes ? 'yes' : 'read only'} |`),
      ];
    case 'schema':
      return [
        '| migration | mirrored in app | recorded applied |',
        '| --- | --- | --- |',
        ...items.map(
          (s) =>
            `| \`${s.migration}\` | ${s.mirrored ? 'yes' : '**no**'} | ${
              s.applied === null ? 'unreadable' : s.applied ? 'yes' : '**no**'
            } |`,
        ),
      ];
    case 'decisions':
      return items.map(
        (d) =>
          `- **${String(d.at).slice(0, 10)}** · ${d.by ?? 'unknown'} · ${d.order}${d.why ? ` — _${d.why}_` : ''}${
            d.ref ? ` (${d.ref})` : ''
          }`,
      );
    case 'defects':
      return items.map(
        (d) =>
          `- **${d.defect}** - in \`${d.where}\`${d.impact ? `. ${d.impact}` : ''}${
            d.proposed_fix ? ` _Proposed fix: ${d.proposed_fix}_` : ''
          }`,
      );
    case 'blocked':
      return items.map((b) => `- ${b.order} — **waiting on ${b.blocked_on}**${b.ref ? ` (${b.ref})` : ''}`);
    default:
      return items.map((i) => `- ${JSON.stringify(i)}`);
  }
}

/* ──────────────────────────────── main ─────────────────────────────── */

async function main() {
  const jobs = await sectionJobs();
  const workflows = await sectionWorkflows();
  const agents = await sectionAgents();
  const research = await sectionResearch();
  const routes = sectionRoutes();
  const schema = await sectionSchema();
  const decisions = sectionDecisions();
  const sections = [
    sectionSummary(),
    jobs,
    workflows,
    agents,
    research,
    routes,
    schema,
    decisions,
    sectionDefects(),
    sectionBlocked(decisions),
  ];

  const sourcesTotal = sections.length;
  const sourcesOk = sections.filter((s) => s.status === 'ok').length;
  // The brain that is committed right now is the baseline for "what changed".
  // On CI that is the last published rebuild; locally it is whatever HEAD holds.
  const previousMarkdown = git('show HEAD:BRAIN.md', '') || '';
  const previousCommit =
    (previousMarkdown.match(/^- \*\*Commit:\*\*\s*`([0-9a-f]{7,40})`/m) ?? [])[1] ?? null;

  const cairo = cairoClock(NOW);
  const meta = {
    generatedAt: READ_AT,
    sourceCommit: git('rev-parse HEAD', 'unknown'),
    sourceCommitShort: git('rev-parse --short HEAD', 'unknown'),
    sourceSubject: git('log -1 --pretty=%s', ''),
    sourcesOk,
    sourcesTotal,
    generator: 'scripts/brain/build.mjs',
    cairo,
    evalsPresent: existsSync(path.join(ROOT, 'evals', 'brain-golden')),
    guide: guide(),
    suggestions: suggestions(),
  };

  // Two passes: render once to learn what the content is, hash it, then render
  // the stamp that names it. The version is content-addressed, so two rebuilds
  // that changed nothing share a version and differ only in the clock.
  const draft = renderMarkdown(sections, {
    ...meta,
    version: 'draft',
    contentHash: 'draft',
    change: { ar: '', en: '', previous: null },
  });
  const contentHash = createHash('sha256').update(stripStamp(draft)).digest('hex').slice(0, 8);
  const change = changeLines(previousMarkdown, draft, previousCommit);
  const markdown = renderMarkdown(sections, {
    ...meta,
    contentHash,
    change,
    version: `brain-${cairo.slug}-${contentHash}`,
  });
  const mdPath = path.join(ROOT, 'BRAIN.md');

  if (CHECK_ONLY) {
    const currentMd = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '';
    // The stamp moves on every run by design, so it is not part of "current".
    const same = stripStamp(currentMd) === stripStamp(markdown);
    console.log(same ? 'brain: up to date' : 'brain: would change');
    process.exit(same ? 0 : 3);
  }

  // ONE ARTEFACT. BRAIN.md is the only file this writes; the app imports it as
  // raw text at build time and derives its own structure in memory. A second
  // committed copy would be a second thing to drift.
  writeFileSync(mdPath, markdown);

  const unreadable = sections.filter((s) => s.status !== 'ok');
  console.log(`brain: ${sourcesOk}/${sourcesTotal} sources read`);
  for (const s of unreadable) console.log(`  UNREADABLE ${s.id}: ${s.error ?? 'unknown'}`);
  console.log(`brain: wrote BRAIN.md (${markdown.split('\n').length} lines) · ${cairo.local} Cairo · ${change.en}`);

  // Rule 1: a file that tells the truth is still a failed run when a source is missing.
  process.exit(unreadable.length ? 1 : 0);
}

main().catch((err) => {
  console.error('brain: build failed —', err instanceof Error ? err.stack : String(err));
  process.exit(2);
});
