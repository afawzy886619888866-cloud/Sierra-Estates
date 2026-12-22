#!/usr/bin/env node
/**
 * Sierra Estates: read the Brain.
 *
 *   node agents/read-brain.mjs --agent analytics
 *
 * It prints BRAIN.md in full, then writes the record that `agents/brain-guard.mjs`
 * and `agents/run-agent.mjs` require before an agent runs:
 * `agents/brain-reads/<agent>.json`, carrying the sha256 of the document, the
 * title of every section it printed, and who ran it and when.
 *
 * Printing it is the point. A record without the document on screen is a
 * checkbox; this prints the map and then says where it is written, so the thing
 * that was recorded is the thing that was read.
 *
 * Exits 2 for an agent that is not in agents/fleet.json, 0 otherwise.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BRAIN_FILE, ACK_DIR, ackPath, brainPath, brainSha, brainSections } from './brain-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function main(argv) {
  const index = argv.indexOf('--agent');
  const agentId = index >= 0 ? argv[index + 1] : null;
  if (!agentId) {
    console.error('usage: node agents/read-brain.mjs --agent <agent id from agents/fleet.json>');
    return 2;
  }

  const fleet = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));
  if (!(fleet.agents ?? []).some((agent) => agent.id === agentId)) {
    console.error(`"${agentId}" is not an agent in agents/fleet.json, so it has nothing to read it for.`);
    return 2;
  }

  const text = fs.readFileSync(brainPath(ROOT), 'utf8');
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);

  const meta = (label) => {
    const match = new RegExp(`^- \\*\\*${label}:\\*\\*\\s*(.+)$`, 'm').exec(text);
    return match ? match[1].trim() : null;
  };

  const ack = {
    agent: agentId,
    brain_file: BRAIN_FILE,
    brain_sha: brainSha(ROOT),
    brain_rebuilt: meta('Rebuilt'),
    brain_commit: meta('Commit'),
    sections: brainSections(ROOT),
    section_count: brainSections(ROOT).length,
    read_at: new Date().toISOString(),
    by: os.userInfo().username,
    host: os.hostname(),
  };

  const target = ackPath(agentId, ROOT);
  fs.mkdirSync(path.join(ROOT, ACK_DIR), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(ack, null, 2)}\n`);

  console.log(`\n---`);
  console.log(`read ${BRAIN_FILE} at ${ack.brain_sha.slice(0, 8)}: ${ack.section_count} sections.`);
  console.log(`recorded for ${agentId} in ${ACK_DIR}/${agentId}.json at ${ack.read_at}.`);
  console.log(
    `an agent with no record does not run; a record goes stale when the Brain gains or loses a section, or after a week.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
