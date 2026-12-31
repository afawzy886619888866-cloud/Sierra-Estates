#!/usr/bin/env node
/**
 * The lane declaration a pull request body must carry, derived from the files the
 * pull request actually touches.
 *
 * WHY (2026-12-31): the lane guard (`agents/check-lane.mjs`) is right to demand a
 * `Lane:` line, and three pull requests in one night were red because a script
 * opened them with a body that had none. Fixing those bodies by hand fixes one
 * pull request each; the fix belongs in the thing that writes the body. This is
 * that thing, in one place, so every generator declares the same way instead of
 * each inventing its own line.
 *
 *   git diff --name-only origin/main...my-branch | node scripts/lane-declaration.mjs
 *   → Lane: fleet
 *     Owner: automation
 *
 * Rules, all read from agents/fleet.json:
 *   - no domain path touched  → the sync lane (anti-gravity), Owner: automation
 *   - exactly one owner       → fleet, Owner: that agent
 *   - two or more owners      → fleet, Owner: the first, and a warning on stderr.
 *     The guard will then fail on the other owners' paths, which is correct: a
 *     branch that spans two owners is a disagreement about who owns the path, and
 *     a person settles it. This script does not paper over that with Cross-lane.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const fleet = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));

const inside = (outer, file) => file === outer || file.startsWith(`${outer}/`);

export function ownerOf(file, agents = fleet.agents ?? []) {
  let best = null;
  for (const agent of agents) {
    for (const owned of agent.owned_paths ?? []) {
      if (inside(owned, file) && (!best || owned.length > best.path.length)) {
        best = { id: agent.id, path: owned };
      }
    }
  }
  return best ? best.id : null;
}

export function laneDeclaration(files, { order } = {}) {
  const owners = [];
  for (const file of files) {
    const owner = ownerOf(file);
    if (owner && !owners.includes(owner)) owners.push(owner);
  }
  if (owners.length === 0) {
    return {
      text: `Lane: anti-gravity\nOrder: ${order || 'sync of local work with main'}\nOwner: automation\n`,
      owners,
    };
  }
  if (owners.length === 1) {
    return { text: `Lane: fleet\nOwner: ${owners[0]}\n`, owners };
  }
  return {
    text: `Lane: fleet\nOwner: ${owners[0]}\n`,
    owners,
    warning: `this branch touches paths owned by ${owners.join(', ')} - the guard will fail on all but ${owners[0]}, which is the point: one branch, one owner. Split it or name the owners deliberately.`,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const input = fs.readFileSync(0, 'utf8');
  const files = input.split('\n').map((line) => line.trim()).filter(Boolean);
  const orderIndex = process.argv.indexOf('--order');
  const order = orderIndex > 0 ? process.argv[orderIndex + 1] : undefined;
  const result = laneDeclaration(files, { order });
  if (result.warning) process.stderr.write(`lane-declaration: ${result.warning}\n`);
  process.stdout.write(result.text);
}
