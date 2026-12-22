/**
 * The domain fleet: seven agents, one per domain, and the rules that keep them
 * from colliding.
 *
 * These tests are the guard behind "no agent runs without a registry row" and
 * "one file, one owner". They run on every pull request, so an agent that is
 * added without a row, or a path that two agents both claim, fails CI instead
 * of being discovered later by two agents editing one file.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, it, expect } from 'vitest';

import {
  rowFor,
  validateFleet,
  rosterOwnerIds,
} from '../agents/register-fleet.mjs';

const ROOT = path.resolve(__dirname, '..');
const FLEET = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));

const ORDERED_IDS = [
  'site-frontend',
  'data-core',
  'admin-console',
  'automation',
  'whatsapp-channel',
  'listings-growth',
  'analytics',
];

const exists = (relative: string) => fs.existsSync(path.join(ROOT, relative));

describe('the fleet file', () => {
  it('holds the seven agents, in the order they were ordered', () => {
    expect(FLEET.agents.map((agent: { id: string }) => agent.id)).toEqual(ORDERED_IDS);
  });

  it('passes its own validation', () => {
    const { problems } = validateFleet(FLEET, { exists, ownerIds: rosterOwnerIds(ROOT) });
    expect(problems).toEqual([]);
  });

  it('gives every agent a role, a definition of done and an escalation rule', () => {
    for (const agent of FLEET.agents) {
      expect(agent.role, agent.id).toBeTruthy();
      expect(agent.definition_of_done.length, agent.id).toBeGreaterThan(0);
      expect(agent.escalation_rule, agent.id).toBeTruthy();
    }
  });

  it('claims only paths that exist', () => {
    for (const agent of FLEET.agents) {
      for (const claimed of agent.owned_paths) {
        expect(exists(claimed), `${agent.id}: ${claimed}`).toBe(true);
      }
    }
  });

  it('maps every agent to a roster owner, or says in a note why not', () => {
    const owners = rosterOwnerIds(ROOT);
    expect(owners.length).toBe(7);
    for (const agent of FLEET.agents) {
      if (agent.owner == null) {
        expect(agent.owner_note, agent.id).toBeTruthy();
      } else {
        expect(owners, agent.id).toContain(agent.owner);
      }
    }
  });

  it('never lets two agents claim one path, or a path inside another claim', () => {
    const claims: { agent: string; path: string }[] = [];
    for (const agent of FLEET.agents) {
      for (const claimed of agent.owned_paths) claims.push({ agent: agent.id, path: claimed });
    }
    for (let i = 0; i < claims.length; i += 1) {
      for (let j = i + 1; j < claims.length; j += 1) {
        const a = claims[i];
        const b = claims[j];
        if (a.agent === b.agent) continue;
        const inside = (outer: string, inner: string) => inner === outer || inner.startsWith(`${outer}/`);
        expect(
          inside(a.path, b.path) || inside(b.path, a.path),
          `${a.agent} (${a.path}) and ${b.agent} (${b.path})`,
        ).toBe(false);
      }
    }
  });
});

describe('the registry row', () => {
  it('carries the whole assignment under config.fleet', () => {
    const agent = FLEET.agents.find((a: { id: string }) => a.id === 'data-core');
    const row = rowFor(agent, '2026-12-20T00:00:00.000Z');
    expect(row.id).toBe('agent-data-core');
    expect(row.name).toBe('data-core');
    expect(row.description).toBe(agent.role);
    expect(row.config.fleet.role).toBe(agent.role);
    expect(row.config.fleet.owned_paths).toEqual(agent.owned_paths);
    expect(row.config.fleet.definition_of_done).toEqual(agent.definition_of_done);
    expect(row.config.fleet.escalation_rule).toBe(agent.escalation_rule);
    expect(row.config.fleet.registered_at).toBe('2026-12-20T00:00:00.000Z');
  });

  it('is deterministic, so re-registering is an upsert and not a second row', () => {
    const agent = FLEET.agents[0];
    expect(rowFor(agent, 't1').id).toBe(rowFor(agent, 't2').id);
  });
});

describe('what validation refuses', () => {
  const good = () => JSON.parse(JSON.stringify(FLEET));

  it('refuses two agents on one path', () => {
    const fleet = good();
    fleet.agents[1].owned_paths.push(fleet.agents[0].owned_paths[0]);
    const { problems } = validateFleet(fleet, { exists: () => true, ownerIds: rosterOwnerIds(ROOT) });
    expect(problems.join(' ')).toMatch(/both claim/);
  });

  it('refuses a path that is not in the repo', () => {
    const fleet = good();
    fleet.agents[0].owned_paths.push('apps/does-not-exist');
    const { problems } = validateFleet(fleet, { exists, ownerIds: rosterOwnerIds(ROOT) });
    expect(problems.join(' ')).toMatch(/not in the repo/);
  });

  it('refuses an agent with no escalation rule, and a fleet that is not seven', () => {
    const fleet = good();
    delete fleet.agents[2].escalation_rule;
    fleet.agents.pop();
    const { problems } = validateFleet(fleet, { exists: () => true, ownerIds: rosterOwnerIds(ROOT) });
    expect(problems.join(' ')).toMatch(/no escalation rule/);
    expect(problems.join(' ')).toMatch(/expected 7 agents/);
  });

  it('refuses an owner that is not in the roster', () => {
    const fleet = good();
    fleet.agents[0].owner = 'someone-else';
    const { problems } = validateFleet(fleet, { exists: () => true, ownerIds: rosterOwnerIds(ROOT) });
    expect(problems.join(' ')).toMatch(/is not in the roster/);
  });
});

describe('the registrar itself', () => {
  const source = fs.readFileSync(path.join(ROOT, 'agents', 'register-fleet.mjs'), 'utf8');

  it('writes one table and no other', () => {
    expect(source).toContain("const TABLE = 'agents_registry'");
    const tables = [...source.matchAll(/rest\/v1\/\$\{TABLE\}|'\/rest\/v1\/([a-z_]+)/g)];
    for (const match of tables) {
      if (match[1]) expect(match[1]).toBe('agents_registry');
    }
  });

  it('never deletes', () => {
    expect(source).not.toMatch(/method:\s*'DELETE'/);
    expect(source).not.toMatch(/\.delete\(/);
    // An agent that leaves the file is archived, and the code says so.
    expect(source).toContain("status: 'archived'");
  });
});
