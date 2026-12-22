#!/usr/bin/env node
/**
 * Sierra Estates, the domain fleet: the runner.
 *
 * A registry row is permission. An execution row is proof. This script is the
 * only thing that turns one into the other.
 *
 *   node agents/run-agent.mjs --agent analytics --task catalogue-by-source
 *   node agents/run-agent.mjs --agent analytics --task catalogue-by-source --dry-run
 *   node agents/run-agent.mjs --agent listings-growth --idle
 *   node agents/run-agent.mjs --list
 *
 * WHAT IT REFUSES, AND WHY
 *   - an agent that is not in agents/fleet.json;
 *   - an agent with no row in agents_registry, because "no agent runs without a
 *     registry row" is the order, and a check in prose is not a check;
 *   - an agent with no Brain read on record, because the Brain is the first thing
 *     anyone opens here and a document nothing enforces is paper:
 *     `agents/brain-guard.mjs` holds the record, the age and the reason;
 *   - a task the agent has not declared here, so nothing can run an arbitrary
 *     command under an agent's name.
 *
 * WHAT IT WRITES
 *   1. the job's output to a file the agent owns (its owned_paths), because a
 *      number nobody can open is not evidence;
 *   2. one row in agent_executions: agent_name, task_name, status,
 *      input_payload, output_payload, latency_ms. Written on failure too: a run
 *      that cannot do its work says so and stops, instead of reporting success.
 *   3. last_pulse on the registry row, after a successful run.
 *
 * --idle IS R16. An agent with no task in its lane does not sit quiet: it asks
 * the research-sweep route for the next open target in its own `when_idle`
 * lane (agents/fleet.json), and the findings land in `unified_memory` key
 * `research_latest` — the same ledger the scheduled sweep writes, so the same
 * seen-list stops the same unit being reported twice. It writes no file, so the
 * lane guard has nothing to refuse; the permission checks (registry row, Brain
 * read) are the same ones a task run goes through.
 *
 * It never deletes, and it never writes a table other than agents_registry
 * (last_pulse only) and agent_executions (append only).
 *
 * Authorised by Ahmed's order of 2026-12-20 ("prove one of them working from
 * the beginning to the end on a real change, with evidence it actually ran, not
 * a log"), relayed by main.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { checkLane } from './check-lane.mjs';
import { checkBrain, BRAIN_FILE } from './brain-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FLEET_FILE = path.join(ROOT, 'agents', 'fleet.json');
const REGISTRY = 'agents_registry';
const EXECUTIONS = 'agent_executions';

/**
 * The declared jobs. One entry per agent that can run today; adding an agent's
 * job means adding an entry here, in a pull request, in its own lane.
 *
 * `writes` must sit inside the agent's owned_paths. The runner checks that.
 */
export const JOBS = {
  'site-frontend': {
    'public-surface-audit': {
      title: 'Public site pages, components, and static assets inventory',
      why: 'Confirms every public site lane path is present and gives a measured file count before UI work starts.',
      command: ['agents/lane-audit.mjs', '--agent', 'site-frontend'],
      writes: 'apps/sierra-estates-realty/public/reports',
      file: (stamp) => `apps/sierra-estates-realty/public/reports/public-surface-audit-${stamp}.md`,
    },
  },
  'data-core': {
    'schema-and-registry-audit': {
      title: 'Supabase migrations, DB package, and fleet registry inventory',
      why: 'Confirms every data-core lane path is present and gives a measured baseline for schema and registry work.',
      command: ['agents/lane-audit.mjs', '--agent', 'data-core'],
      writes: 'agents/reports',
      file: (stamp) => `agents/reports/schema-and-registry-audit-${stamp}.md`,
    },
  },
  'admin-console': {
    'admin-surface-audit': {
      title: 'Admin screens, components, and API routes inventory',
      why: 'Confirms every admin-console lane path is present and gives a measured baseline for staff console work.',
      command: ['agents/lane-audit.mjs', '--agent', 'admin-console'],
      writes: 'apps/sierra-estates-realty/lib/admin/reports',
      file: (stamp) => `apps/sierra-estates-realty/lib/admin/reports/admin-surface-audit-${stamp}.md`,
    },
  },
  automation: {
    'workflow-dispatcher-audit': {
      title: 'Scheduled workflows, n8n templates, and dispatcher inventory',
      why: 'Confirms every automation lane path is present and gives a measured baseline for dispatcher and job work.',
      command: ['agents/lane-audit.mjs', '--agent', 'automation'],
      writes: 'automations/reports',
      file: (stamp) => `automations/reports/workflow-dispatcher-audit-${stamp}.md`,
    },
  },
  'whatsapp-channel': {
    'whatsapp-transport-audit': {
      title: 'WhatsApp gateway, scraper, and dispatch modules inventory',
      why: 'Confirms every whatsapp-channel lane path is present and gives a measured baseline for line and ingest work.',
      command: ['agents/lane-audit.mjs', '--agent', 'whatsapp-channel'],
      writes: 'packages/whatsapp-shared/reports',
      file: (stamp) => `packages/whatsapp-shared/reports/whatsapp-transport-audit-${stamp}.md`,
    },
  },
  'listings-growth': {
    'inventory-growth-audit': {
      title: 'Property Finder syndication, exchange, and ad pipeline inventory',
      why: 'Confirms every listings-growth lane path is present and gives a measured baseline for syndication work.',
      command: ['agents/lane-audit.mjs', '--agent', 'listings-growth'],
      writes: 'announcement/reports',
      file: (stamp) => `announcement/reports/inventory-growth-audit-${stamp}.md`,
    },
  },
  analytics: {
    'catalogue-by-source': {
      title: 'Every listing in production, counted by the source it came from',
      why: 'The brief needs one honest count per source before it can say anything else about the book.',
      command: ['ops/owners/run.mjs', 'inventory', 'catalogue-by-source'],
      writes: 'docs/kpi-reports',
      file: (stamp) => `docs/kpi-reports/catalogue-by-source-${stamp}.md`,
    },
  },
};

/** Read the fleet file. One place, so the runner and the registrar agree. */
export function loadFleet(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, 'agents', 'fleet.json'), 'utf8'));
}

/**
 * @returns {{ok: true, agent: object, job: object, jobId: string} | {ok: false, reason: string}}
 */
export function resolveAgent(fleet, agentId, taskId) {
  const agent = (fleet?.agents ?? []).find((a) => a.id === agentId);
  if (!agent) {
    return { ok: false, reason: `"${agentId}" is not an agent in agents/fleet.json. Nothing ran.` };
  }
  const job = JOBS[agentId]?.[taskId];
  if (!job) {
    const known = Object.keys(JOBS[agentId] ?? {});
    return {
      ok: false,
      reason: known.length
        ? `"${agentId}" has no task "${taskId}". Its tasks: ${known.join(', ')}. Nothing ran.`
        : `"${agentId}" declares no task yet, so there is nothing for it to run. Nothing ran.`,
    };
  }
  // A job writes inside its own agent's paths, or it does not run.
  const owns = (agent.owned_paths ?? []).some(
    (p) => job.writes === p || job.writes.startsWith(`${p}/`),
  );
  if (!owns) {
    return {
      ok: false,
      reason: `"${agentId}" does not own "${job.writes}", so it may not write there. Nothing ran.`,
    };
  }
  return { ok: true, agent, job, jobId: taskId };
}

/** The row that proves the run happened. Shaped like the table, nothing else. */
export function executionRow({ agentId, taskId, status, input, output, latencyMs }) {
  return {
    agent_name: agentId,
    task_name: taskId,
    status,
    input_payload: input,
    output_payload: output,
    latency_ms: Math.max(0, Math.round(latencyMs)),
  };
}

/** The report file: what was asked, what was run, and the output as it came. */
export function reportBody({ agent, job, jobId, registryId, command, startedAt, exitCode, stdout, stderr }) {
  return [
    `# ${job.title}`,
    '',
    `Agent: \`${agent.id}\` (registry row \`${registryId}\`)`,
    `Task: \`${jobId}\``,
    `Ran: ${startedAt}`,
    `Command: \`${command.join(' ')}\``,
    `Exit: ${exitCode}`,
    '',
    `Why this number matters: ${job.why}`,
    '',
    'Every number below came from the request printed with it. This job issues GET',
    'only, against production, and writes nothing back.',
    '',
    '```',
    (stdout || '').trimEnd(),
    '```',
    ...(stderr && stderr.trim() ? ['', 'Errors on stderr:', '```', stderr.trimEnd(), '```'] : []),
    '',
    `Generated by \`agents/run-agent.mjs\` for the \`${agent.id}\` agent. Not typed by a person.`,
    '',
  ].join('\n');
}

function supabase(env) {
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  return url && key ? { url, key } : null;
}

async function rest(conn, table, method, query, body, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${conn.url}/rest/v1/${table}${query}`, {
    method,
    headers: {
      apikey: conn.key,
      Authorization: `Bearer ${conn.key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'return=representation',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${table}: HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : [];
}

/** The permission check. No row, no run. */
export async function registryRow(conn, agentId, fetchImpl = globalThis.fetch) {
  const rows = await rest(
    conn,
    REGISTRY,
    'GET',
    `?select=id,name,status&id=eq.${encodeURIComponent(`agent-${agentId}`)}`,
    null,
    fetchImpl,
  );
  return rows[0] ?? null;
}

export function stampOf(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/**
 * R16 — the idle run.
 *
 * One request to the route that owns the ladder, with the agent's own targets.
 * The route is the only place that knows how to fetch, extract and gate, so an
 * idle agent and the scheduled sweep can never drift apart.
 */
async function runIdle({ agent, dryRun, conn }) {
  const lane = agent.when_idle;
  if (!lane || !Array.isArray(lane.targets) || lane.targets.length === 0) {
    console.log(`${agent.id} has no when_idle lane in agents/fleet.json, so there is nothing for it to research. Nothing ran.`);
    return 2;
  }
  const base = (process.env.SIERRA_BASE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
  const url = `${base}/api/cron/research-sweep?lane=${encodeURIComponent(agent.id)}&targets=${encodeURIComponent(lane.targets.join(','))}`;
  console.log(`${agent.id}: idle lane ${lane.targets.join(', ')} → ${url}`);
  if (dryRun) {
    console.log('dry run: nothing requested, nothing written.');
    return 0;
  }
  if (!process.env.CRON_SECRET) {
    console.log('Needs CRON_SECRET in the environment: the research route is a cron route.');
    return 2;
  }

  const startedAt = new Date();
  const started = Date.now();
  let status = 'failed';
  let output = {};
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    const body = await res.json().catch(() => ({}));
    status = res.ok && body?.success !== false ? 'success' : 'failed';
    output = {
      http_status: res.status,
      run_status: body?.status ?? null,
      findings: typeof body?.findings === 'number' ? body.findings : 0,
      dropped: body?.dropped?.count ?? null,
      provider: body?.provider ?? null,
      bullets: Array.isArray(body?.bullets) ? body.bullets : [],
      skipped: body?.skipped === true ? body?.reason ?? true : false,
    };
  } catch (err) {
    output = { error: err instanceof Error ? err.message : String(err) };
  }
  const latencyMs = Date.now() - started;

  const [execution] = await rest(
    conn,
    EXECUTIONS,
    'POST',
    '?select=id,agent_name,task_name,status,created_at',
    executionRow({
      agentId: agent.id,
      taskId: 'idle-research',
      status,
      input: {
        registry_row: `agent-${agent.id}`,
        task: 'idle-research',
        rule: 'R16',
        targets: lane.targets,
        request: url,
        commit: process.env.GITHUB_SHA ?? null,
        run: process.env.GITHUB_RUN_ID ?? null,
      },
      output,
      latencyMs,
    }),
  );

  if (status === 'success') {
    await rest(conn, REGISTRY, 'PATCH', `?id=eq.${encodeURIComponent(`agent-${agent.id}`)}`, {
      last_pulse: new Date().toISOString(),
    });
  }

  console.log(`\n${agent.id}/idle-research: ${status} in ${latencyMs}ms`);
  console.log(`execution row ${EXECUTIONS}.id = ${execution?.id ?? 'NOT WRITTEN'}`);
  if (output.skipped) console.log(`the route skipped: ${output.skipped}`);
  if (output.bullets?.length) {
    console.log('\nfindings:');
    for (const bullet of output.bullets) console.log(`• ${String(bullet).replace(/\n/g, '\n  ')}`);
  } else {
    console.log('0 new findings in this lane.');
  }
  return status === 'success' ? 0 : 1;
}

async function main(argv) {
  const args = { agent: null, task: null, dryRun: false, list: false, idle: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--agent') args.agent = argv[++i];
    else if (arg.startsWith('--agent=')) args.agent = arg.slice('--agent='.length);
    else if (arg === '--task') args.task = argv[++i];
    else if (arg.startsWith('--task=')) args.task = arg.slice('--task='.length);
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--idle') args.idle = true;
    else if (arg === '--list') args.list = true;
    else throw new Error(`unknown flag ${arg}`);
  }

  if (args.list) {
    for (const [agentId, tasks] of Object.entries(JOBS)) {
      for (const [taskId, job] of Object.entries(tasks)) {
        console.log(`${agentId}  ${taskId}  ${job.title}  → ${job.writes}`);
      }
    }
    return 0;
  }

  if (!args.agent || (!args.task && !args.idle)) {
    console.log('usage: node agents/run-agent.mjs --agent <id> --task <id> [--dry-run]');
    console.log('       node agents/run-agent.mjs --agent <id> --idle [--dry-run]');
    console.log('       node agents/run-agent.mjs --list');
    return 2;
  }

  const fleet = loadFleet();
  if (args.idle) {
    const idleAgent = (fleet?.agents ?? []).find((a) => a.id === args.agent);
    if (!idleAgent) {
      console.log(`"${args.agent}" is not an agent in agents/fleet.json. Nothing ran.`);
      return 2;
    }
    const brain = checkBrain({ agentId: idleAgent.id });
    if (!brain.ok) {
      console.log(`brain guard: ${idleAgent.id} has no Brain read on record.`);
      for (const problem of brain.problems) console.log(`  - ${problem}`);
      console.log('Nothing ran, nothing was written.');
      return 5;
    }
    const idleConn = supabase(process.env);
    if (!idleConn) {
      console.log('Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.');
      console.log('Without them the registry row cannot be checked, so nothing runs.');
      return 2;
    }
    const idleRow = await registryRow(idleConn, idleAgent.id);
    if (!idleRow) {
      console.log(`agent-${idleAgent.id} has no row in ${REGISTRY}. An agent with no row does not run.`);
      return 3;
    }
    return runIdle({ agent: idleAgent, dryRun: args.dryRun, conn: idleConn });
  }

  const resolved = resolveAgent(fleet, args.agent, args.task);
  if (!resolved.ok) {
    console.log(resolved.reason);
    return 2;
  }
  const { agent, job, jobId } = resolved;

  // The Brain before the registry row: the map is what an agent reads first,
  // and a run that never opened it is the run that does the wrong thing well.
  // No record at this commit, no run. Same shape as the row check below.
  const brain = checkBrain({ agentId: agent.id });
  if (!brain.ok) {
    console.log(`brain guard: ${agent.id} has no Brain read on record.`);
    for (const problem of brain.problems) console.log(`  - ${problem}`);
    console.log('Nothing ran, nothing was written.');
    return 5;
  }
  console.log(
    `brain: ${agent.id} has a Brain read on record - ${brain.sections.length} sections, read ${brain.ack.read_at} by ${brain.ack.by ?? 'unknown'}`,
  );

  const conn = supabase(process.env);
  if (!conn) {
    console.log('Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.');
    console.log('Without them the registry row cannot be checked, so nothing runs.');
    return 2;
  }

  const registryId = `agent-${agent.id}`;
  const row = await registryRow(conn, agent.id);
  if (!row) {
    console.log(`${registryId} has no row in ${REGISTRY}. An agent with no row does not run.`);
    console.log('Run `node agents/register-fleet.mjs --apply` first.');
    return 3;
  }
  console.log(`${registryId}: row present (status=${row.status})`);

  const stamp = stampOf();
  const outFile = job.file(stamp);

  // The lane guard runs here, before the job runs and before anything is
  // written: a report that would land outside this agent's paths is refused
  // here rather than discovered after it is committed.
  const lanes = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'lanes.json'), 'utf8'));
  const lane = checkLane({
    files: [outFile],
    body: `Lane: fleet\nOwner: ${agent.id}`,
    fleet,
    lanes,
  });
  if (lane.problems.length) {
    console.log('The lane guard refused this write:');
    for (const problem of lane.problems) console.log(`  - ${problem}`);
    console.log('Nothing ran, nothing was written.');
    return 4;
  }
  console.log(`lane guard: ${outFile} is ${agent.id}'s path, cleared to write`);
  const command = ['node', ...job.command];
  console.log(`${agent.id}/${jobId}: node ${job.command.join(' ')} → ${outFile}`);

  if (args.dryRun) {
    console.log('dry run: nothing executed, nothing written.');
    return 0;
  }

  const startedAt = new Date();
  const started = Date.now();
  const proc = spawnSync('node', job.command, { cwd: ROOT, encoding: 'utf8', env: process.env });
  const latencyMs = Date.now() - started;
  const exitCode = proc.status ?? 1;
  const status = exitCode === 0 ? 'success' : 'failed';

  const body = reportBody({
    agent,
    job,
    jobId,
    registryId,
    command,
    startedAt: startedAt.toISOString(),
    exitCode,
    stdout: proc.stdout,
    stderr: proc.stderr,
  });
  const full = path.join(ROOT, outFile);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);

  const [execution] = await rest(
    conn,
    EXECUTIONS,
    'POST',
    '?select=id,agent_name,task_name,status,created_at',
    executionRow({
      agentId: agent.id,
      taskId: jobId,
      status,
      input: {
        registry_row: registryId,
        task: jobId,
        command: command.join(' '),
        commit: process.env.GITHUB_SHA ?? null,
        run: process.env.GITHUB_RUN_ID ?? null,
        authorised_by: 'Ahmed, 2026-12-20, relayed by main',
      },
      output: { artifact: outFile, exit_code: exitCode, bytes: body.length },
      latencyMs,
    }),
  );

  if (status === 'success') {
    await rest(conn, REGISTRY, 'PATCH', `?id=eq.${encodeURIComponent(registryId)}`, {
      last_pulse: new Date().toISOString(),
    });
  }

  console.log(`\n${agent.id}/${jobId}: ${status} in ${latencyMs}ms, exit ${exitCode}`);
  console.log(`execution row ${EXECUTIONS}.id = ${execution?.id ?? 'NOT WRITTEN'}`);
  console.log(`artifact: ${outFile} (${body.length} bytes)`);
  console.log(`\n--- the job's own output ---\n${(proc.stdout || '').trimEnd()}`);
  if (proc.stderr && proc.stderr.trim()) console.log(`\n--- stderr ---\n${proc.stderr.trimEnd()}`);

  return status === 'success' ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  Promise.resolve(main(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err?.stack || String(err));
      process.exitCode = 1;
    });
}
