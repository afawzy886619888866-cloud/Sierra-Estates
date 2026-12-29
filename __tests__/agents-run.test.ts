/**
 * The runner: the one thing that turns a registry row into a run.
 *
 * The order is "no agent runs without a registry row" and "evidence that it
 * actually ran, not a log". These tests pin the mechanics behind both: the
 * refusal when the row is missing, the declared job list, the shape of the
 * execution row, and the fact that a job writes only inside its own agent's
 * paths. They run on every pull request, so a runner that stops refusing, or an
 * agent that starts writing into another agent's path, fails CI.
 */

import fs from 'node:fs';
import path from 'node:path';

import { parse as parseYaml } from 'yaml';

import { describe, it, expect } from 'vitest';

import {
  JOBS,
  loadFleet,
  resolveAgent,
  executionRow,
  reportBody,
  registryRow,
  stampOf,
} from '../agents/run-agent.mjs';

const ROOT = path.resolve(__dirname, '..');
const FLEET = loadFleet(ROOT);
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'agent-run.yml'), 'utf8');

const jsonResponse = (body: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  text: async () => JSON.stringify(body),
});

describe('the declared jobs', () => {
  it('names an agent that exists in the fleet', () => {
    for (const agentId of Object.keys(JOBS)) {
      expect(FLEET.agents.map((a: { id: string }) => a.id)).toContain(agentId);
    }
  });

  it('writes only inside the paths that agent claims', () => {
    for (const [agentId, tasks] of Object.entries(JOBS)) {
      const agent = FLEET.agents.find((a: { id: string }) => a.id === agentId)!;
      for (const job of Object.values(tasks as Record<string, { writes: string }>)) {
        const owns = (agent.owned_paths as string[]).some(
          (p) => job.writes === p || job.writes.startsWith(`${p}/`),
        );
        expect(owns, `${agentId} writes ${job.writes}, which it does not own`).toBe(true);
      }
    }
  });

  it('runs a command that is in the repo', () => {
    for (const tasks of Object.values(JOBS)) {
      for (const job of Object.values(tasks as Record<string, { command: string[] }>)) {
        expect(fs.existsSync(path.join(ROOT, job.command[0]))).toBe(true);
      }
    }
  });
});

describe('resolveAgent', () => {
  it('resolves the analytics agent on its one declared task', () => {
    const result = resolveAgent(FLEET, 'analytics', 'catalogue-by-source');
    expect(result.ok).toBe(true);
  });

  it('refuses an agent that is not in the fleet file', () => {
    const result = resolveAgent(FLEET, 'not-an-agent', 'catalogue-by-source');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('Nothing ran');
  });

  it('refuses a task the agent has not declared', () => {
    const result = resolveAgent(FLEET, 'analytics', 'rm -rf everything');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('no task');
  });

  it('declares at least one job for every agent in the fleet', () => {
    for (const agent of FLEET.agents as Array<{ id: string }>) {
      expect(Object.keys(JOBS[agent.id as keyof typeof JOBS] ?? {}).length).toBeGreaterThan(0);
    }
  });

  it('refuses an agent with no declared task at all', () => {
    const fleet = {
      ...FLEET,
      agents: [...FLEET.agents, { id: 'unassigned-agent', owned_paths: ['ops'] }],
    };
    const result = resolveAgent(fleet, 'unassigned-agent', 'anything');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('declares no task');
  });

  it('refuses a job that would write outside the agent paths', () => {
    const fleet = JSON.parse(JSON.stringify(FLEET));
    const analytics = fleet.agents.find((a: { id: string }) => a.id === 'analytics');
    analytics.owned_paths = ['ops'];
    const result = resolveAgent(fleet, 'analytics', 'catalogue-by-source');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('does not own');
  });
});

describe('the execution row', () => {
  it('carries exactly the columns the table has', () => {
    const row = executionRow({
      agentId: 'analytics',
      taskId: 'catalogue-by-source',
      status: 'success',
      input: { registry_row: 'agent-analytics' },
      output: { artifact: 'docs/kpi-reports/x.md' },
      latencyMs: 1234.6,
    });
    expect(Object.keys(row).sort()).toEqual(
      ['agent_name', 'input_payload', 'latency_ms', 'output_payload', 'status', 'task_name'].sort(),
    );
    expect(row.agent_name).toBe('analytics');
    expect(row.latency_ms).toBe(1235);
  });

  it('records a failed run as failed, never as success', () => {
    const row = executionRow({
      agentId: 'analytics',
      taskId: 'catalogue-by-source',
      status: 'failed',
      input: {},
      output: { exit_code: 1 },
      latencyMs: -5,
    });
    expect(row.status).toBe('failed');
    expect(row.latency_ms).toBe(0);
  });
});

describe('the report', () => {
  it('prints the command, the exit and the output, so a number can be traced', () => {
    const body = reportBody({
      agent: { id: 'analytics' },
      job: { title: 'Every listing, counted', why: 'because' },
      jobId: 'catalogue-by-source',
      registryId: 'agent-analytics',
      command: ['node', 'ops/owners/run.mjs', 'inventory', 'catalogue-by-source'],
      startedAt: '2026-12-20T15:00:00.000Z',
      exitCode: 0,
      stdout: 'source | listings\npropertyfinder | 412',
      stderr: '',
    });
    expect(body).toContain('node ops/owners/run.mjs inventory catalogue-by-source');
    expect(body).toContain('Exit: 0');
    expect(body).toContain('propertyfinder | 412');
    expect(body).toContain('Not typed by a person');
  });
});

describe('the registry row is the permission', () => {
  const conn = { url: 'https://example.test', key: 'service-role-key-not-a-real-one' };

  it('returns the row when the agent is registered', async () => {
    const row = await registryRow(conn, 'analytics', async () =>
      jsonResponse([{ id: 'agent-analytics', name: 'analytics', status: 'idle' }]),
    );
    expect(row?.id).toBe('agent-analytics');
  });

  it('returns nothing when the agent has no row, which stops the run', async () => {
    const row = await registryRow(conn, 'analytics', async () => jsonResponse([]));
    expect(row).toBeNull();
  });

  it('throws when the registry cannot be read, instead of guessing', async () => {
    await expect(
      registryRow(conn, 'analytics', async () => jsonResponse({ message: 'boom' }, false)),
    ).rejects.toThrow(/HTTP 500/);
  });

  it('asks for the row by the fleet id convention', async () => {
    let asked = '';
    await registryRow(conn, 'analytics', async (url: string) => {
      asked = String(url);
      return jsonResponse([]);
    });
    expect(asked).toContain('id=eq.agent-analytics');
  });
});

describe('the workflow that calls the runner', () => {
  // A workflow that does not parse never runs, and GitHub reports it as a failed
  // run with no jobs rather than as a syntax error you would notice in review.
  it('is valid YAML, so the runner can actually be called', () => {
    const parsed = parseYaml(WORKFLOW) as { jobs?: Record<string, unknown> };
    expect(Object.keys(parsed.jobs ?? {})).toContain('run');
  });

  it('runs only when dispatched, never on a schedule', () => {
    expect(WORKFLOW).toContain('workflow_dispatch:');
    expect(WORKFLOW).not.toContain('schedule:');
  });

  it('calls the runner and declares its permissions', () => {
    expect(WORKFLOW).toContain('node agents/run-agent.mjs');
    expect(WORKFLOW).toContain('permissions:');
  });

  it('opens or updates a lane-tagged pull request for the report instead of pushing directly to protected main', () => {
    // Protected main refuses direct pushes (GH006 since 2026-12-24). Like
    // brain.yml, agent-run pushes from a fresh clone with DISPATCH_TOKEN and
    // opens/updates a PR carrying valid Lane: fleet / Owner: headers so
    // required checks attach and auto-merge lands it cleanly.
    expect(WORKFLOW).not.toContain('git push origin HEAD:main');
    expect(WORKFLOW).toContain('DISPATCH_TOKEN');
    expect(WORKFLOW).toContain('gh pr create');
    expect(WORKFLOW).toContain('pull-requests: write');
    expect(WORKFLOW).toContain('Lane: fleet');
    expect(WORKFLOW).toContain('./.github/actions/report-outcome');
  });

  it('runs the lane guard inside the runner, before the job starts', () => {
    const runner = fs.readFileSync(path.join(ROOT, 'agents', 'run-agent.mjs'), 'utf8');
    expect(runner).toContain("from './check-lane.mjs'");
    expect(runner).toContain('checkLane({');
    const guardAt = runner.indexOf('checkLane({');
    const runAt = runner.indexOf('spawnSync(');
    expect(guardAt).toBeGreaterThan(0);
    expect(runAt).toBeGreaterThan(guardAt);
  });
});

describe('the stamp on the report file', () => {
  it('is the day the run happened', () => {
    expect(stampOf(new Date('2026-12-20T15:00:00.000Z'))).toBe('2026-12-20');
  });
});
