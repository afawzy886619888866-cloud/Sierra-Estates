#!/usr/bin/env node
/**
 * Sierra Estates, the domain fleet: read-only lane audit.
 *
 *   node agents/lane-audit.mjs --agent <agent-id>
 *
 * Counts real files and directories inside the agent's declared `owned_paths`
 * in `agents/fleet.json`. Issues no writes and prints only measured filesystem
 * facts. Used by `agents/run-agent.mjs` as the baseline activation job for each
 * domain agent until a deeper domain-specific job is assigned.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function walkFiles(dir) {
  let count = 0;
  let dirs = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.next') {
        continue;
      }
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        dirs += 1;
        stack.push(full);
      } else if (entry.isFile()) {
        count += 1;
      }
    }
  }
  return { files: count, dirs };
}

function main(argv) {
  const idx = argv.indexOf('--agent');
  const agentId = idx >= 0 ? argv[idx + 1] : null;
  if (!agentId) {
    console.error('usage: node agents/lane-audit.mjs --agent <agent-id>');
    return 2;
  }

  const fleet = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));
  const agent = (fleet.agents ?? []).find((a) => a.id === agentId);
  if (!agent) {
    console.error(`"${agentId}" is not in agents/fleet.json.`);
    return 2;
  }

  console.log(`agent: ${agent.id} (${agent.name})`);
  console.log(`role: ${agent.role}`);
  console.log(`owner: ${agent.owner}`);
  console.log(`checked_at: ${new Date().toISOString()}`);
  console.log('');
  console.log('path | exists | files | subdirs');
  console.log('--- | --- | ---: | ---:');

  let totalFiles = 0;
  let existingPaths = 0;
  for (const rel of agent.owned_paths ?? []) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      console.log(`${rel} | no | 0 | 0`);
      continue;
    }
    existingPaths += 1;
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      const { files, dirs } = walkFiles(abs);
      totalFiles += files;
      console.log(`${rel} | yes | ${files} | ${dirs}`);
    } else {
      totalFiles += 1;
      console.log(`${rel} | yes | 1 | 0`);
    }
  }

  console.log('');
  console.log(`summary: ${existingPaths}/${(agent.owned_paths ?? []).length} owned paths present, ${totalFiles} files total`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
