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
 * HIS ORDERS ARE DATA. `brain/decisions.jsonl` is append-only, one JSON object
 * per line. The brain renders it; the build job refuses a diff that removes or
 * rewrites an existing line. He never edits the brain — he states an intent,
 * an agent appends the line, and the artefact follows.
 *
 * Usage:  node scripts/brain/build.mjs [--check]
 *           --check   render and compare, write nothing (CI no-op guard)
 * Exit:   0 all sources read · 1 at least one source unreadable
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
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
    return { ok: false, byName: new Map(), error: 'no GITHUB_TOKEN/GITHUB_REPOSITORY in this environment' };
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/runs?per_page=100`, {
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return { ok: false, byName: new Map(), error: `HTTP ${res.status}` };
    const body = await res.json();
    const byName = new Map();
    for (const run of body.workflow_runs ?? []) {
      const seen = byName.get(run.name);
      if (!seen || new Date(run.created_at) > new Date(seen.created_at)) byName.set(run.name, run);
    }
    return { ok: true, byName, error: null };
  } catch (err) {
    return { ok: false, byName: new Map(), error: err instanceof Error ? err.message : String(err) };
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
async function sectionJobs() {
  const registry = read('apps/sierra-estates-realty/lib/server/automation-jobs.ts') || '';
  const jobs = [];
  const re =
    /\{\s*name:\s*'([^']+)',\s*window:\s*'([^']*)',\s*dedupeHours:\s*(\d+),\s*description:\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(registry))) {
    jobs.push({ name: m[1], window: m[2], dedupeHours: Number(m[3]), description: m[4] });
  }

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
      note: `registry read from the tree: ${jobs.length} jobs; run history could not be read`,
      tablesRead: false,
      items: jobs.map((job) => ({
        name: job.name,
        window: job.window,
        dedupeHours: job.dedupeHours,
        description: job.description,
        runs: null,
        successRate: null,
        lastRun: null,
      })),
    };
  }

  const byJob = new Map();
  for (const row of runs.rows) {
    const entry = byJob.get(row.job) ?? { runs: 0, ok: 0, failed: 0, last: null, lastError: null };
    entry.runs += 1;
    if (row.status === 'success') entry.ok += 1;
    if (row.status === 'failed') entry.failed += 1;
    if (!entry.last || new Date(row.started_at) > new Date(entry.last)) {
      entry.last = row.started_at;
      entry.lastError = row.error ?? null;
    }
    byJob.set(row.job, entry);
  }

  const items = jobs.map((job) => {
    const hist = byJob.get(job.name) ?? { runs: 0, ok: 0, failed: 0, last: null, lastError: null };
    const rate = hist.runs ? Math.round((hist.ok / hist.runs) * 100) : null;
    return {
      name: job.name,
      window: job.window,
      dedupeHours: job.dedupeHours,
      description: job.description,
      runs: hist.runs,
      successRate: rate,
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
    tablesRead: true,
    items,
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
      items: parsed,
    };
  }

  const items = parsed.map((w) => {
    const last = deliveries.byName.get(w.name) ?? null;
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
    items,
  };
}

/** 5. Routes that touch production — a scan of the tree, not a runtime fact. */
function sectionRoutes() {
  const base = path.join(APP, 'app', 'api');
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
    source: `a scan of apps/sierra-estates-realty/app/api/**/route.ts at ${git('rev-parse --short HEAD', 'unknown')}`,
    note: `${routes.length} API routes; ${writers.length} write`,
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
    items: newest.map((name) => ({
      migration: name,
      mirrored: !missingMirror.includes(name),
      applied: ledger.ok ? applied.has(name) : null,
    })),
  };
}

/** 7. Decisions — append-only data, rendered, never edited by the generator. */
function sectionDecisions() {
  const raw = read('brain/decisions.jsonl');
  if (raw === null) {
    return {
      id: 'decisions',
      title: 'Decisions and orders',
      kind: 'measured',
      status: 'unreadable',
      source: 'brain/decisions.jsonl (missing)',
      error: 'brain/decisions.jsonl does not exist',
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
  return {
    id: 'decisions',
    title: 'Decisions and orders',
    kind: 'measured',
    status: bad.length ? 'unreadable' : 'ok',
    source: `brain/decisions.jsonl · ${items.length} lines`,
    error: bad.length ? bad.join('; ') : null,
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
  return {
    id: 'defects',
    title: 'Known defects',
    kind: 'measured',
    status: bad.length ? 'unreadable' : 'ok',
    source: `brain/known-defects.jsonl · ${items.length} lines`,
    error: bad.length ? bad.join('; ') : null,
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
    source: 'brain/decisions.jsonl, lines carrying blocked_on',
    items: blocked.map((d) => ({ at: d.at, order: d.order, blocked_on: d.blocked_on, ref: d.ref ?? null })),
  };
}

/* ───────────────────────────── rendering ───────────────────────────── */

function renderMarkdown(sections, meta) {
  const out = [];
  out.push('# The brain');
  out.push('');
  out.push('> Generated. Nobody types this file. Rebuilt from the system by `scripts/brain/build.mjs`');
  out.push('> and committed by `.github/workflows/brain.yml`. To change it, append a line to');
  out.push('> `brain/decisions.jsonl` and run the rebuild — do not edit this file.');
  out.push('');
  out.push(`- **Rebuilt:** ${meta.generatedAt}`);
  out.push(`- **Commit:** \`${meta.sourceCommit}\`${meta.sourceSubject ? ` — ${meta.sourceSubject}` : ''}`);
  out.push(`- **Sources:** ${meta.sourcesOk} of ${meta.sourcesTotal} read${meta.sourcesOk < meta.sourcesTotal ? ' — **some could not be read, see the sections marked UNREADABLE**' : ''}`);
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
    out.push(...renderItems(section));
    out.push('');
  }
  return out.join('\n');
}

function renderItems(section) {
  const items = section.items ?? [];
  if (!items.length) return ['_Nothing recorded._'];

  switch (section.id) {
    case 'jobs':
      return [
        '| job | window | dedupe | runs | success | last run |',
        '| --- | --- | --- | --- | --- | --- |',
        ...items.map(
          (j) =>
            `| \`${j.name}\` | ${j.window ?? '—'} | ${j.dedupeHours ? `${j.dedupeHours} h` : '—'} | ${
              j.runs === null ? 'unreadable' : j.runs
            } | ${j.successRate === null || j.successRate === undefined ? '—' : `${j.successRate}%`} | ${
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
  const routes = sectionRoutes();
  const schema = await sectionSchema();
  const decisions = sectionDecisions();
  const sections = [
    sectionSummary(),
    jobs,
    workflows,
    agents,
    routes,
    schema,
    decisions,
    sectionDefects(),
    sectionBlocked(decisions),
  ];

  const sourcesTotal = sections.length;
  const sourcesOk = sections.filter((s) => s.status === 'ok').length;
  const meta = {
    generatedAt: READ_AT,
    sourceCommit: git('rev-parse HEAD', 'unknown'),
    sourceCommitShort: git('rev-parse --short HEAD', 'unknown'),
    sourceSubject: git('log -1 --pretty=%s', ''),
    sourcesOk,
    sourcesTotal,
    generator: 'scripts/brain/build.mjs',
  };

  const markdown = renderMarkdown(sections, meta);
  const mdPath = path.join(ROOT, 'BRAIN.md');

  if (CHECK_ONLY) {
    const currentMd = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '';
    const same = currentMd === markdown;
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
  console.log(`brain: wrote BRAIN.md (${markdown.split('\n').length} lines)`);

  // Rule 1: a file that tells the truth is still a failed run when a source is missing.
  process.exit(unreadable.length ? 1 : 0);
}

main().catch((err) => {
  console.error('brain: build failed —', err instanceof Error ? err.stack : String(err));
  process.exit(2);
});
