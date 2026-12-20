#!/usr/bin/env node
/**
 * Sierra Estates, the domain fleet: register the seven agents.
 *
 * `agents/fleet.json` is the definition. This script is the only thing that
 * writes it into `agents_registry`, and it is the only writer in the repo that
 * touches that table.
 *
 *   node agents/register-fleet.mjs --check     validate, and say which agents
 *                                              have no registry row
 *   node agents/register-fleet.mjs --dry-run   print the exact rows, write nothing
 *   node agents/register-fleet.mjs --apply     upsert the rows and read them back
 *
 * WHY IT CAN ONLY DO ONE THING
 * The only table it will ever write is `agents_registry`, the only row shape is
 * the one in fleet.json, and it never deletes: an agent that leaves the file is
 * marked `archived` and left in place, because nothing is ever deleted here.
 * The credential is read from the environment and never printed.
 *
 * The write is authorised by Ahmed's order of 2026-12-20 ("register in
 * agents_registry: role, owned paths, definition of done, escalation rule"),
 * relayed by main. Every other write to production data still needs his yes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FLEET_FILE = path.join(ROOT, 'agents', 'fleet.json');
const TABLE = 'agents_registry';

/** What a registered row looks like. One place, so the test and the writer agree. */
export function rowFor(agent, now = new Date().toISOString()) {
  return {
    id: `agent-${agent.id}`,
    name: agent.id,
    description: agent.role,
    status: 'idle',
    config: {
      fleet: {
        version: 1,
        role: agent.role,
        owner: agent.owner ?? null,
        owned_paths: agent.owned_paths,
        definition_of_done: agent.definition_of_done,
        escalation_rule: agent.escalation_rule,
        registered_by: 'agents/register-fleet.mjs',
        registered_at: now,
        source: 'agents/fleet.json',
      },
    },
  };
}

/**
 * Everything that can be checked without a database.
 * @returns {{problems: string[], warnings: string[]}}
 */
export function validateFleet(fleet, { exists, ownerIds }) {
  const problems = [];
  const warnings = [];

  const agents = Array.isArray(fleet?.agents) ? fleet.agents : [];
  if (agents.length !== 7) {
    problems.push(`expected 7 agents, found ${agents.length}`);
  }

  const ids = new Set();
  const claims = [];

  for (const agent of agents) {
    const id = agent?.id;
    if (!id) {
      problems.push('an agent has no id');
      continue;
    }
    if (ids.has(id)) problems.push(`two agents share the id "${id}"`);
    ids.add(id);

    if (!agent.role) problems.push(`${id}: no role`);
    if (!Array.isArray(agent.definition_of_done) || agent.definition_of_done.length === 0) {
      problems.push(`${id}: no definition of done`);
    }
    if (!agent.escalation_rule) problems.push(`${id}: no escalation rule`);

    if (agent.owner == null) {
      if (!agent.owner_note) problems.push(`${id}: no roster owner and no note saying why`);
      else warnings.push(`${id}: no roster owner (${agent.owner_note})`);
    } else if (ownerIds && !ownerIds.includes(agent.owner)) {
      problems.push(`${id}: owner "${agent.owner}" is not in the roster`);
    }

    const paths = Array.isArray(agent.owned_paths) ? agent.owned_paths : [];
    if (paths.length === 0) problems.push(`${id}: claims no paths, so it cannot do anything`);
    for (const claimed of paths) {
      if (!exists(claimed)) problems.push(`${id}: claims "${claimed}", which is not in the repo`);
      claims.push({ agent: id, path: claimed });
    }
  }

  // One file, one owner: no path may be claimed twice, and no claimed path may
  // sit inside another agent's claimed path.
  for (let i = 0; i < claims.length; i += 1) {
    for (let j = i + 1; j < claims.length; j += 1) {
      const a = claims[i];
      const b = claims[j];
      if (a.agent === b.agent) continue;
      const inside = (outer, inner) => inner === outer || inner.startsWith(`${outer}/`);
      if (inside(a.path, b.path) || inside(b.path, a.path)) {
        problems.push(`${a.agent} and ${b.agent} both claim "${a.path}" / "${b.path}"`);
      }
    }
  }

  return { problems, warnings };
}

/** Roster owner ids, read from the owner roster so the two files cannot drift. */
export function rosterOwnerIds(root = ROOT) {
  const file = path.join(root, '.github', 'agents', 'roster.yml');
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const start = lines.findIndex((line) => /^owners:\s*$/.test(line));
  if (start < 0) return [];
  const ids = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^[a-z_]+:/.test(lines[i])) break;
    const match = /^ {2}- id: (\S+)\s*$/.exec(lines[i]);
    if (match) ids.push(match[1]);
  }
  return ids;
}

function supabase(env) {
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  return url && key ? { url, key } : null;
}

async function rest(conn, method, query, body, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${conn.url}/rest/v1/${TABLE}${query}`, {
    method,
    headers: {
      apikey: conn.key,
      Authorization: `Bearer ${conn.key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : [];
}

export async function checkRows(conn, fleet, fetchImpl) {
  const wanted = fleet.agents.map((agent) => `agent-${agent.id}`);
  const rows = await rest(
    conn,
    'GET',
    `?select=id,name,status,config&id=in.(${wanted.map((id) => `"${id}"`).join(',')})`,
    null,
    fetchImpl,
  );
  const found = new Map(rows.map((row) => [row.id, row]));
  const missing = wanted.filter((id) => !found.has(id));
  const present = wanted
    .filter((id) => found.has(id))
    .map((id) => ({ id, status: found.get(id).status, registered_at: found.get(id).config?.fleet?.registered_at }));
  return { missing, present };
}

export async function applyRows(conn, fleet, { now = new Date().toISOString(), fetchImpl = globalThis.fetch } = {}) {
  const payload = fleet.agents.map((agent) => rowFor(agent, now));
  await rest(conn, 'POST', '?on_conflict=id', payload, fetchImpl);
  const readBack = await checkRows(conn, fleet, fetchImpl);

  // Archive, never delete: a fleet row the file no longer lists is retired.
  const rows = await rest(conn, 'GET', '?select=id,status,config&limit=1000', null, fetchImpl);
  const wanted = new Set(payload.map((row) => row.id));
  const stale = rows.filter((row) => row.config?.fleet && !wanted.has(row.id) && row.status !== 'archived');
  for (const row of stale) {
    await rest(conn, 'PATCH', `?id=eq.${encodeURIComponent(row.id)}`, { status: 'archived' }, fetchImpl);
  }
  return { written: payload, readBack, archived: stale.map((row) => row.id) };
}

function main(argv) {
  const mode = argv.includes('--apply') ? 'apply' : argv.includes('--dry-run') ? 'dry-run' : 'check';
  const fleet = JSON.parse(fs.readFileSync(FLEET_FILE, 'utf8'));
  const { problems, warnings } = validateFleet(fleet, {
    exists: (relative) => fs.existsSync(path.join(ROOT, relative)),
    ownerIds: rosterOwnerIds(ROOT),
  });

  console.log(`agents/fleet.json: ${fleet.agents.length} agents, mode ${mode}`);
  for (const warning of warnings) console.log(`  note: ${warning}`);
  for (const problem of problems) console.log(`  PROBLEM: ${problem}`);

  if (problems.length) {
    console.log('\nThe file does not describe a fleet that can be registered. Nothing was written.');
    return 1;
  }

  if (mode === 'dry-run') {
    console.log('\nRows that --apply would upsert:');
    for (const row of fleet.agents.map((agent) => rowFor(agent))) {
      console.log(`  ${row.id}  status=${row.status}  paths=${row.config.fleet.owned_paths.length}`);
    }
    return 0;
  }

  const conn = supabase(process.env);
  if (!conn) {
    console.log('\nRow check skipped: needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.');
    console.log('The file is valid. Whether every agent has a row was not checked.');
    return mode === 'apply' ? 2 : 0;
  }

  const run = async () => {
    if (mode === 'apply') {
      const result = await applyRows(conn, fleet);
      console.log('\nRegistered:');
      for (const row of result.written) {
        console.log(`  ${row.id}  status=${row.status}  paths=${row.config.fleet.owned_paths.length}`);
      }
      console.log(`\nRead back from ${TABLE}: ${result.readBack.present.length} present, ${result.readBack.missing.length} missing`);
      if (result.readBack.missing.length) {
        console.log(`  MISSING: ${result.readBack.missing.join(', ')}`);
      }
      if (result.archived.length) {
        console.log(`  archived (still present, never deleted): ${result.archived.join(', ')}`);
      }
      return result.readBack.missing.length ? 1 : 0;
    }

    const { missing, present } = await checkRows(conn, fleet);
    console.log(`\nRows in ${TABLE}: ${present.length} of ${fleet.agents.length} present`);
    for (const row of present) console.log(`  ${row.id}  status=${row.status}  registered_at=${row.registered_at ?? '-'}`);
    if (missing.length) {
      console.log(`  MISSING: ${missing.join(', ')}`);
      return 1;
    }
    return 0;
  };

  return run();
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
