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
  const allFlag = argv.includes('--all');
  const index = argv.indexOf('--agent');
  const agentId = index >= 0 ? argv[index + 1] : null;
  if (!allFlag && !agentId) {
    console.error('usage: node agents/read-brain.mjs --agent <agent id from agents/fleet.json>');
    console.error('       node agents/read-brain.mjs --all');
    return 2;
  }

  const fleet = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));
  const targetIds = allFlag ? (fleet.agents ?? []).map((a) => a.id) : [agentId];
  if (!allFlag && !(fleet.agents ?? []).some((agent) => agent.id === agentId)) {
    console.error(`"${agentId}" is not an agent in agents/fleet.json, so it has nothing to read it for.`);
    return 2;
  }

  const text = fs.readFileSync(brainPath(ROOT), 'utf8');
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);

  const meta = (label) => {
    const match = new RegExp(`^- \\*\\*${label}:\\*\\*\\s*(.+)$`, 'm').exec(text);
    return match ? match[1].trim() : null;
  };

  const sha = brainSha(ROOT);
  const sections = brainSections(ROOT);
  const rebuilt = meta('Rebuilt');
  const commit = meta('Commit');
  const readAt = new Date().toISOString();
  const by = os.userInfo().username;
  const host = os.hostname();

  fs.mkdirSync(path.join(ROOT, ACK_DIR), { recursive: true });
  for (const id of targetIds) {
    const ack = {
      agent: id,
      brain_file: BRAIN_FILE,
      brain_sha: sha,
      brain_rebuilt: rebuilt,
      brain_commit: commit,
      sections,
      section_count: sections.length,
      read_at: readAt,
      by,
      host,
    };
    fs.writeFileSync(ackPath(id, ROOT), `${JSON.stringify(ack, null, 2)}\n`);
  }

  console.log(`\n---`);
  console.log(`read ${BRAIN_FILE} at ${sha.slice(0, 8)}: ${sections.length} sections.`);
  console.log(`recorded for ${targetIds.join(', ')} in ${ACK_DIR}/ at ${readAt}.`);
  console.log(
    `an agent with no record does not run; a record goes stale when the Brain gains or loses a section, or after a week.`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
